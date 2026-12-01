-- P1-P6 / data-primary-evidence-precision-v1. No acquisition or receipt writes.
-- Existing v1 validators/history retain their exact semantics. New v2 is only
-- independently reviewed partial reported-market-cap M/E, never dividend proof.
create function public.primary_precise_instant(p text)returns timestamptz language plpgsql immutable set search_path=''as $$
declare value timestamptz;canonical text;
begin
 if p is null or p!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{1,6}Z$'or left(p,4)='0000'then raise exception'Invalid lossless primary instant';end if;
 value:=p::timestamptz;canonical:=left(p,20)||rpad(substring(p from 21 for length(p)-21),6,'0')||'Z';
 if to_char(value at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')is distinct from canonical then raise exception'Invalid lossless primary instant';end if;return value;
end$$;
create function public.primary_citations_v2(p jsonb,p_symbol text,p_cutoff timestamptz,p_reviewed timestamptz)returns void language plpgsql stable set search_path=''as $$
declare c jsonb;publication jsonb;observed timestamptz;published timestamptz;publication_day date;
begin
 if jsonb_typeof(p)is distinct from'array'or jsonb_array_length(p)not between 1 and 40 then raise exception'Primary citations required';end if;
 for c in select value from jsonb_array_elements(p)loop
  perform public.primary_keys(c,array['target','sha256','page','table','column','publication','firstObservedAt']);
  if not exists(select 1 from public.primary_targets where id=c->>'target'and symbol=p_symbol and active)or c->>'sha256'is null or(c->>'sha256')!~'^[0-9a-f]{64}$'or jsonb_typeof(c->'page')is distinct from'number'or(c->>'page')!~'^[0-9]+$'or(c->>'page')::integer not between 1 and 400 or jsonb_typeof(c->'table')is distinct from'string'or jsonb_typeof(c->'column')is distinct from'string'or length(coalesce(c->>'table',''))not between 1 and 300 or length(coalesce(c->>'column',''))not between 1 and 300 or jsonb_typeof(c->'firstObservedAt')is distinct from'string'then raise exception'Invalid primary v2 citation';end if;
  observed:=public.primary_precise_instant(c->>'firstObservedAt');if p_reviewed is null or p_cutoff is null or observed>p_reviewed or p_reviewed>p_cutoff then raise exception'Primary observation exceeds actual review/cutoff';end if;
  publication:=c->'publication';perform public.primary_keys(publication,array['precision','date','instant']);
  if publication->>'precision'='unknown'then
   if publication->'date'is distinct from'null'::jsonb or publication->'instant'is distinct from'null'::jsonb then raise exception'Unknown publication cannot carry a date or instant';end if;
  elsif publication->>'precision'='date'then
   if jsonb_typeof(publication->'date')is distinct from'string'or publication->'instant'is distinct from'null'::jsonb then raise exception'Invalid publication date precision';end if;
   publication_day:=public.primary_day(publication->>'date');if publication_day>(observed at time zone'Africa/Lagos')::date or publication_day>(p_cutoff at time zone'Africa/Lagos')::date then raise exception'Publication date exceeds observed availability';end if;
  elsif publication->>'precision'='instant'then
   if publication->'date'is distinct from'null'::jsonb or jsonb_typeof(publication->'instant')is distinct from'string'then raise exception'Invalid publication instant precision';end if;
   published:=public.primary_precise_instant(publication->>'instant');if published>observed or published>p_cutoff then raise exception'Publication instant exceeds observed availability';end if;
  else raise exception'Unknown publication precision';end if;
 end loop;
end$$;
create function public.primary_profit_v2(p jsonb,p_symbol text,p_cutoff timestamptz,p_reviewed timestamptz)returns numeric language plpgsql stable set search_path=''as $$
begin perform public.primary_keys(p,array['start','end','amount','citations']);if public.primary_day(p->>'start')>public.primary_day(p->>'end')then raise exception'Invalid financial interval';end if;perform public.primary_citations_v2(p->'citations',p_symbol,p_cutoff,p_reviewed);return public.primary_amount(p->'amount');end$$;
create function public.primary_evaluate_packet_v2(p jsonb,p_now timestamptz)returns jsonb language plpgsql stable set search_path=''as $$
declare q jsonb;e jsonb;c jsonb;d jsonb;m jsonb;event jsonb;normalization jsonb;identity jsonb;symbol text;method text;cutoff timestamptz;quote_date date;ttm_start date;ttm_end date;close_n numeric;earnings numeric;numerator numeric;capital_digest text;packet_digest text;pe text;pe_reason text;yield_value text;yield_reason text;cash numeric:=0;v numeric;den numeric;pe_ok boolean;yield_ok boolean;pe_actionable boolean;yield_actionable boolean;fresh boolean;event_ids text[]:=array[]::text[];economic_ids text[]:=array[]::text[];economic_id text;
begin
 perform public.primary_keys(p,array['version','market','currency','symbol','entity','method','informationCutoff','reviewedAt','supersedes','quote','earnings','capital','dividends']);if octet_length(public.primary_canonical(p))>131072 then raise exception'Primary packet exceeds bound';end if;
 symbol:=p->>'symbol';method:=p->>'method';cutoff:=public.primary_instant(p->>'informationCutoff');
 if p->>'version'is distinct from'primary-fundamentals-packet-v2'or p->>'market'is distinct from'NGX'or p->>'currency'is distinct from'NGN'or symbol is null or symbol not in('GTCO','ZENITHBANK')or method is null or method not in('primary_marketcap_ttm_ordinary_v1','ttm_attributable_earnings_current_issued_shares_v1')or jsonb_typeof(p->'entity')is distinct from'string'or length(coalesce(p->>'entity',''))not between 1 and 300 or(p->'supersedes'<>'null'::jsonb and coalesce(p->>'supersedes','')!~'^[0-9a-f]{64}$')or public.primary_instant(p->>'reviewedAt')>cutoff or cutoff>p_now then raise exception'Invalid primary packet identity';end if;
 if method is distinct from'primary_marketcap_ttm_ordinary_v1'or p->'dividends'->'complete'is distinct from'false'::jsonb or p->'dividends'->'noEligibleProof'is distinct from'false'::jsonb or p->'dividends'->'events'is distinct from'[]'::jsonb then raise exception'V2 permits partial market-cap P/E only; no dividend events or complete inventory';end if;
 q:=p->'quote';perform public.primary_keys(q,array['date','close','sessionHash','rowSetHash','rowHash','sourceUrl','cap']);quote_date:=public.primary_day(q->>'date');close_n:=public.primary_scaled(q->>'close');
 if jsonb_typeof(q->'close')is distinct from'string'or close_n<=0 or quote_date>(cutoff at time zone'Africa/Lagos')::date or coalesce(q->>'sessionHash','')!~'^[0-9a-f]{64}$'or coalesce(q->>'rowSetHash','')!~'^[0-9a-f]{64}$'or coalesce(q->>'rowHash','')!~'^[0-9a-f]{64}$'or q->>'sourceUrl'is distinct from'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(quote_date,'DD-MM-YYYY')||'.pdf'then raise exception'Invalid primary quote';end if;
 e:=p->'earnings';perform public.primary_keys(e,array['entity','scope','accounting','restatement','compatible','current','priorFY','comparative']);
 if e->>'entity'is distinct from p->>'entity'or e->>'scope'is distinct from'group_ordinary_attributable'or e->>'accounting'is distinct from'IFRS'or e->'compatible'is distinct from'true'::jsonb or jsonb_typeof(e->'restatement')is distinct from'string'or length(coalesce(e->>'restatement',''))not between 1 and 300 then raise exception'Ordinary group earnings proof required';end if;
 earnings:=public.primary_profit_v2(e->'current',symbol,cutoff,public.primary_instant(p->>'reviewedAt'))+public.primary_profit_v2(e->'priorFY',symbol,cutoff,public.primary_instant(p->>'reviewedAt'))-public.primary_profit_v2(e->'comparative',symbol,cutoff,public.primary_instant(p->>'reviewedAt'));
 if abs(earnings)>=1e36::numeric or public.primary_day(e->'priorFY'->>'end')<>public.primary_day(e->'current'->>'start')-1 or public.primary_day(e->'priorFY'->>'start')<>(public.primary_day(e->'current'->>'start')-interval'1 year')::date or public.primary_day(e->'comparative'->>'start')<>public.primary_day(e->'priorFY'->>'start')or public.primary_day(e->'comparative'->>'end')<>(public.primary_day(e->'current'->>'end')-interval'1 year')::date or public.primary_day(e->'current'->>'end')>quote_date then raise exception'Incompatible TTM periods';end if;
 ttm_start:=public.primary_day(e->'comparative'->>'end')+1;ttm_end:=public.primary_day(e->'current'->>'end');
 c:=p->'capital';perform public.primary_keys(c,array['from','through','entity','scope','singleOrdinaryClass','pariPassu','preferenceExcluded','floatSubsetExcluded','treasuryResolved','fungibilityResolved','issuedShares','sharesDate','continuityProven','citations']);
 if public.primary_day(c->>'from')>quote_date or public.primary_day(c->>'through')<quote_date or c->>'entity'is distinct from p->>'entity'or c->>'scope'is distinct from'whole_parent_ordinary'or c->'singleOrdinaryClass'is distinct from'true'::jsonb or c->'pariPassu'is distinct from'true'::jsonb or c->'preferenceExcluded'is distinct from'true'::jsonb or c->'floatSubsetExcluded'is distinct from'true'::jsonb or c->'treasuryResolved'is distinct from'true'::jsonb or c->'fungibilityResolved'is distinct from'true'::jsonb then raise exception'Whole ordinary capital basis required';end if;
 perform public.primary_citations_v2(c->'citations',symbol,cutoff,public.primary_instant(p->>'reviewedAt'));capital_digest:=public.primary_digest(c);
 if method='primary_marketcap_ttm_ordinary_v1'then
  if c->'issuedShares'is distinct from'null'::jsonb or c->'sharesDate'is distinct from'null'::jsonb or c->'continuityProven'is distinct from'false'::jsonb then raise exception'No hybrid share method';end if;
  m:=q->'cap';perform public.primary_keys(m,array['amount','granularity','page','table','column','approximate']);numerator:=public.primary_amount(m->'amount');
  if jsonb_typeof(m->'granularity')is distinct from'string'or numerator<=0 or m->'amount'->>'unit'is distinct from'NGN_millions'or public.primary_scaled(m->>'granularity')<=0 or mod(public.primary_scaled(m->'amount'->>'raw'),public.primary_scaled(m->>'granularity'))<>0 or jsonb_typeof(m->'page')is distinct from'number'or coalesce(m->>'page','')!~'^[0-9]+$'or(m->>'page')::integer not between 1 and 60 or m->'approximate'is distinct from'true'::jsonb or jsonb_typeof(m->'table')is distinct from'string'or jsonb_typeof(m->'column')is distinct from'string'or length(coalesce(m->>'table',''))not between 1 and 300 or length(coalesce(m->>'column',''))not between 1 and 300 then raise exception'Invalid reported capitalization';end if;
 else
  if q->'cap'is distinct from'null'::jsonb or jsonb_typeof(c->'issuedShares')is distinct from'string'or coalesce(c->>'issuedShares','')!~'^[1-9][0-9]{0,23}$'or(c->>'issuedShares')::numeric>=1e24::numeric or public.primary_day(c->>'sharesDate')>quote_date or jsonb_typeof(c->'continuityProven')is distinct from'boolean'or(public.primary_day(c->>'sharesDate')<>quote_date and c->'continuityProven'is distinct from'true'::jsonb)then raise exception'Current issued share proof required';end if;numerator:=close_n*(c->>'issuedShares')::numeric;
 end if;
 if earnings<=0 then pe_reason:='nonpositive_earnings';else begin pe:=public.primary_round_ratio(numerator,earnings);exception when raise_exception then pe_reason:='ratio_out_of_range';end;end if;
 d:=p->'dividends';perform public.primary_keys(d,array['complete','reason','windowStart','windowEnd','noEligibleProof','inventory','events']);
 if jsonb_typeof(d->'complete')is distinct from'boolean'or jsonb_typeof(d->'noEligibleProof')is distinct from'boolean'or public.primary_day(d->>'windowStart')<>(quote_date-interval'1 year')::date or public.primary_day(d->>'windowEnd')<>quote_date or coalesce(d->>'reason','')not in('incomplete_inventory','missing_ex_date','unapproved_or_unpaid','basis_unresolved','complete')or jsonb_typeof(d->'events')is distinct from'array'or jsonb_array_length(d->'events')>100 or jsonb_typeof(d->'inventory')is distinct from'array'or jsonb_array_length(d->'inventory')>40 then raise exception'Invalid dividend inventory';end if;
 if(d->'complete'='true'::jsonb)is distinct from(d->>'reason'='complete')or(d->'complete'='false'::jsonb and d->'noEligibleProof'='true'::jsonb)then raise exception'Conflicting dividend completeness';end if;
 if d->'complete'='true'::jsonb then if d->>'reason'<>'complete'then raise exception'Invalid complete dividend reason';end if;perform public.primary_citations_v2(d->'inventory',symbol,cutoff,public.primary_instant(p->>'reviewedAt'));else yield_reason:=d->>'reason';if jsonb_array_length(d->'inventory')>0 then perform public.primary_citations_v2(d->'inventory',symbol,cutoff,public.primary_instant(p->>'reviewedAt'));end if;end if;
 for event in select value from jsonb_array_elements(d->'events')loop
  perform public.primary_keys(event,array['id','kind','status','exDate','approvedAt','paidAt','publishedAt','amount','normalization','capitalDigest','citations']);
  if jsonb_typeof(event->'id')is distinct from'string'or coalesce(event->>'id','')!~'^[A-Za-z0-9_.:/-]{1,100}$'or(event->>'id')=any(event_ids)then raise exception'Duplicate or invalid dividend identity';end if;event_ids:=array_append(event_ids,event->>'id');
  if coalesce(event->>'kind','')not in('ordinary_cash','scrip','capital_return','foreign_class')or coalesce(event->>'status','')not in('approved_paid','proposed','unknown')or public.primary_instant(event->>'publishedAt')>cutoff or(event->'approvedAt'<>'null'::jsonb and public.primary_instant(event->>'approvedAt')>cutoff)or(event->'paidAt'<>'null'::jsonb and public.primary_instant(event->>'paidAt')>cutoff)or(event->'capitalDigest'<>'null'::jsonb and coalesce(event->>'capitalDigest','')!~'^[0-9a-f]{64}$')then raise exception'Invalid dividend event';end if;
  if event->'exDate'<>'null'::jsonb then perform public.primary_day(event->>'exDate');end if;perform public.primary_citations_v2(event->'citations',symbol,cutoff,public.primary_instant(p->>'reviewedAt'));v:=public.primary_amount(event->'amount');if v<0 then raise exception'Negative dividend';end if;
  normalization:=event->'normalization';perform public.primary_keys(normalization,array['numerator','denominator','citations']);if jsonb_typeof(normalization->'numerator')is distinct from'string'or jsonb_typeof(normalization->'denominator')is distinct from'string'or coalesce(normalization->>'numerator','')!~'^[1-9][0-9]{0,23}$'or coalesce(normalization->>'denominator','')!~'^[1-9][0-9]{0,23}$'then raise exception'Invalid dividend share normalization';end if;perform public.primary_citations_v2(normalization->'citations',symbol,cutoff,public.primary_instant(p->>'reviewedAt'));
  if event->>'kind'<>'ordinary_cash'or event->>'status'='proposed'then continue;end if;
  if event->'exDate'='null'::jsonb then yield_reason:='missing_ex_date';continue;end if;
  if public.primary_day(event->>'exDate')<=public.primary_day(d->>'windowStart')or public.primary_day(event->>'exDate')>quote_date then continue;end if;
  if event->>'status'<>'approved_paid'or event->'approvedAt'='null'::jsonb or event->'paidAt'='null'::jsonb then yield_reason:='unapproved_or_unpaid';continue;end if;
  if event->>'capitalDigest'is distinct from capital_digest then yield_reason:='basis_unresolved';continue;end if;
  v:=v*(normalization->>'numerator')::numeric;den:=(normalization->>'denominator')::numeric;if mod(v,den)<>0 then yield_reason:='basis_unresolved';continue;end if;economic_id:=public.primary_digest(jsonb_build_array(event->>'kind',event->>'exDate',event->>'approvedAt',event->>'paidAt',event->>'capitalDigest',div(v,den)::text));if economic_id=any(economic_ids)then raise exception'Duplicate economic dividend';end if;economic_ids:=array_append(economic_ids,economic_id);cash:=cash+div(v,den);if cash>=1e36::numeric then raise exception'Dividend overflow';end if;
 end loop;
 if yield_reason is null and d->'complete'='true'::jsonb and cash=0 and d->'noEligibleProof'<>'true'::jsonb then yield_reason:='incomplete_inventory';end if;
 if d->'noEligibleProof'='true'::jsonb and cash<>0 then raise exception'Conflicting zero dividend proof';end if;
 if yield_reason is null then begin yield_value:=public.primary_round_ratio(cash*100,close_n);exception when raise_exception then yield_reason:='ratio_out_of_range';end;end if;
 fresh:=(p_now at time zone'Africa/Lagos')::date-ttm_end<=180;pe_actionable:=earnings>0 and numerator>0 and numerator<=earnings*1000000;yield_actionable:=yield_reason is null and cash*100<=close_n*1000;pe_ok:=pe_actionable and pe is not null and pe::numeric>0;yield_ok:=yield_actionable and yield_value is not null and yield_value::numeric>=0;
 packet_digest:=public.primary_digest(p);
 identity:=jsonb_build_object('market','NGX','currency','NGN','symbol',symbol,'price_trade_date',q->>'date','price_session_hash',q->>'sessionHash','price_row_set_hash',q->>'rowSetHash','price_row_hash',q->>'rowHash','financial_period_start',to_char(ttm_start,'YYYY-MM-DD'),'financial_period_end',to_char(ttm_end,'YYYY-MM-DD'),'capital_basis_digest',capital_digest,'capital_operand',case when method='primary_marketcap_ttm_ordinary_v1'then q->'cap'else c->'issuedShares'end,'accepted_packet_digest',packet_digest,'method_version',method,'information_cutoff',p->>'informationCutoff','packet_version',p->>'version');
 return jsonb_build_object('packetDigest',packet_digest,'peActionable',pe_actionable,'yieldActionable',yield_actionable,'identity',identity,'identityDigest',public.primary_digest(identity),'capitalDigest',capital_digest,'ttmStart',to_char(ttm_start,'YYYY-MM-DD'),'ttmEnd',to_char(ttm_end,'YYYY-MM-DD'),'earnings',public.primary_decimal(earnings),'pe',pe,'peReason',pe_reason,'dividendYield',yield_value,'yieldReason',yield_reason,'peNumerator',numerator::text,'peDenominator',earnings::text,'yieldNumerator',(cash*100)::text,'yieldDenominator',close_n::text,'complete',pe_ok and yield_ok and fresh,'peNumber',case when pe_ok and fresh then pe::numeric end,'yieldNumber',case when yield_ok and fresh then yield_value::numeric end);
end$$;
-- Collect typed provenance without rewriting unknown/date publication into an
-- invented instant. Only approved/validated v2 packets reach stored projection.
create function public.primary_publications_v2(p jsonb)returns jsonb language plpgsql immutable set search_path=''as $$
declare item jsonb;result jsonb:='[]';
begin
 if jsonb_typeof(p)='object'then
  if p?'target'and p?'sha256'and p?'page'and p?'publication'and p?'firstObservedAt'then return jsonb_build_array(p);end if;
  for item in select value from jsonb_each(p)loop result:=result||public.primary_publications_v2(item);end loop;
 elsif jsonb_typeof(p)='array'then for item in select value from jsonb_array_elements(p)loop result:=result||public.primary_publications_v2(item);end loop;end if;return result;
end$$;
-- Cache-only, deterministic retained-evidence check. Locks are held through the
-- registry/accept transaction; each distinct body is hashed once, not per page.
create function public.primary_check_receipts_v2(p jsonb,p_reviewed timestamptz)returns void language plpgsql set search_path=''as $$
declare c jsonb;t public.primary_targets;r public.primary_source_receipts;i public.primary_capture_intents;a public.primary_source_attempts;v public.primary_source_validations;checked text[]:=array[]::text[];body bytea;n integer;last_sequence integer;total bigint;
begin
 for c in select value from(select distinct value from jsonb_array_elements(public.primary_publications_v2(p)))d order by value->>'target',value::text loop
  perform public.primary_citations_v2(jsonb_build_array(c),p->>'symbol',public.primary_instant(p->>'informationCutoff'),p_reviewed);
  select *into t from public.primary_targets where id=c->>'target'and symbol=p->>'symbol'and active for share;if not found then raise exception'Exact primary target required';end if;
  select *into r from public.primary_source_receipts where target_id=t.id and source_url=t.source_url and body_sha256=c->>'sha256'for share;
  if not found or public.primary_precise_instant(c->>'firstObservedAt')is distinct from r.http_completed_at or r.http_completed_at>p_reviewed or r.retained_at>p_reviewed then raise exception'Exact original first observation and retained receipt required';end if;
  select *into i from public.primary_capture_intents where target_id=t.id and request_id=r.request_id and(expected_sha256,expected_bytes,http_status,media_type,http_started_at,http_completed_at)is not distinct from(r.body_sha256,r.bytes,r.http_status,r.media_type,r.http_started_at,r.http_completed_at)and recorded_at<=p_reviewed for share;if not found then raise exception'Exact sealed capture identity required';end if;
  select *into a from public.primary_source_attempts where request_id=r.request_id and target_id=t.id and run_revision=t.run_revision and source_revision=t.source_revision for share;
  if not found or not exists(select 1 from public.market_ngx_request_history h where h.id=a.request_id and h.started_at=a.started_at and h.kind='primary'and h.document='disclosure')or not exists(select 1 from public.primary_policy_bindings b where b.request_id=a.request_id and b.target_id=a.target_id and b.source_url=t.source_url and b.run_revision=a.run_revision and b.source_revision=a.source_revision and b.policy_date=a.policy_date and b.policy_sha256=a.policy_sha256 and b.allowed)then raise exception'Original primary request evidence required';end if;
  select *into v from public.primary_source_validations where target_id=t.id and body_sha256=r.body_sha256 and valid and pages>=(c->>'page')::integer and pages<=400 and validated_at<=p_reviewed for share;if not found then raise exception'Actual validated primary page required';end if;
  if t.id=any(checked)then continue;end if;
  perform 1 from public.primary_capture_chunks where target_id=t.id order by sequence for share;
  select count(*),max(sequence),sum(bytes)into n,last_sequence,total from public.primary_capture_chunks where target_id=t.id;
  if n<>ceil(r.bytes::numeric/1048576)or last_sequence<>n or total is distinct from r.bytes::bigint or exists(select 1 from public.primary_capture_chunks bc where bc.target_id=t.id and(bc.recorded_at>p_reviewed or bc.bytes<>octet_length(decode(bc.body_base64,'base64'))or bc.sha256<>encode(sha256(decode(bc.body_base64,'base64')),'hex')or(bc.sequence<n and bc.bytes<>1048576)))then raise exception'Current sealed primary chunks required';end if;
  select string_agg(decode(body_base64,'base64'),''::bytea order by sequence)into body from public.primary_capture_chunks where target_id=t.id;
  if body is null or octet_length(body)<>r.bytes or encode(sha256(body),'hex')is distinct from r.body_sha256 or substr(body,1,5)<>convert_to('%PDF-','UTF8')then raise exception'Current retained primary body hash required';end if;
  checked:=array_append(checked,t.id);
 end loop;
 if coalesce(array_length(checked,1),0)=0 then raise exception'Actual primary citations required';end if;
end$$;
create function public.primary_record_review_packet_v2(p_packet jsonb,p_digest text,p_approved boolean,p_reference text,p_reason text)returns text language plpgsql security definer set search_path=''as $$
declare previous public.primary_packet_reviews;r public.primary_packet_reviews;review_symbol text;reviewed timestamptz;result jsonb;
begin
 if p_digest is null or p_digest is distinct from public.primary_digest(p_packet)or p_approved is null or p_reference is null or p_reference!~'^r2:[0-9a-f]{64}$'or p_reason is null or p_reason not in('approved','evidence_unavailable','restatement_unresolved','capital_basis_unresolved','dividend_unresolved','quote_unverified','packet_invalid')or p_approved<>(p_reason='approved')or octet_length(public.primary_canonical(p_packet))>131072 then raise exception'Invalid independent review receipt';end if;
 review_symbol:=p_packet->>'symbol';reviewed:=public.primary_instant(p_packet->>'reviewedAt');if review_symbol is null or review_symbol not in('GTCO','ZENITHBANK')or p_packet->>'version'is distinct from'primary-fundamentals-packet-v2'or p_packet->>'market'is distinct from'NGX'or p_packet->>'currency'is distinct from'NGN'or reviewed>public.primary_instant(p_packet->>'informationCutoff')or public.primary_instant(p_packet->>'informationCutoff')>clock_timestamp()then raise exception'Invalid reviewed packet identity';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('primary-packet:'||review_symbol,0));
 select *into r from public.primary_packet_reviews where packet_digest=p_digest;if found then if(r.packet,r.approved,r.review_reference,r.reason)is distinct from(p_packet,p_approved,p_reference,p_reason)then raise exception'Independent review conflict';end if;return p_digest;end if;
 select *into previous from public.primary_packet_reviews where primary_packet_reviews.symbol=review_symbol order by registered_at desc,packet_digest desc limit 1;
 if p_packet->>'supersedes'is distinct from previous.packet_digest then raise exception'Explicit latest packet supersession required';end if;
 if p_approved then result:=public.primary_evaluate_packet_v2(p_packet,clock_timestamp());perform public.primary_check_receipts_v2(p_packet,reviewed);end if;
 insert into public.primary_packet_reviews(packet_digest,symbol,packet,approved,reviewer,review_reference,reason,reviewed_at)values(p_digest,review_symbol,p_packet,p_approved,'/root/r2_data_spec',p_reference,p_reason,reviewed);return p_digest;
end$$;
create function public.primary_accept_packet_v2(p_owner uuid,p_digest text,p_operation_revision bigint,p_source_revision bigint)returns text language plpgsql security definer set search_path=''as $$
declare r public.primary_packet_reviews;s public.primary_derived_snapshots;operation public.primary_operation;q jsonb;actual jsonb;result jsonb;payload jsonb;started timestamptz:=clock_timestamp();rev bigint;locked_rows integer;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found or rev is distinct from p_source_revision then raise exception'Primary source revision changed';end if;
 select *into operation from public.primary_operation where singleton and enabled and activated_at is not null and revision=p_operation_revision and authorized_by=p_owner for share;if not found then raise exception'Primary operation revision changed';end if;
 perform 1 from public.app_allowlist where user_id=p_owner and role='owner'and status='active'for share;if not found then raise exception'Owner required';end if;
 select *into r from public.primary_packet_reviews where packet_digest=p_digest;if not found or not r.approved then raise exception'Independent R2 approval required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('primary-packet:'||r.symbol,0));
 if p_digest is distinct from(select packet_digest from public.primary_packet_reviews where symbol=r.symbol order by registered_at desc,packet_digest desc limit 1)then raise exception'Latest reviewed packet required';end if;
 -- Same metadata lock order as tagging/current official session writes. No HTTP
 -- crosses this transaction. Exact retained quote body is locked as well.
 lock table public.market_instruments in share mode;lock table public.market_eod_prices in share mode;lock table public.market_verified_sessions in share mode;
 q:=r.packet->'quote';perform 1 from public.market_calendar where market='NGX'and calendar_date=public.primary_day(q->>'date')and is_trading_day for share;if not found then raise exception'Verified quote calendar changed';end if;
 perform 1 from public.market_document_cache where source_url=q->>'sourceUrl'for share;get diagnostics locked_rows=row_count;if locked_rows<>1 then raise exception'Exact quote body missing';end if;
 actual:=public.primary_verified_quote(r.symbol,public.primary_day(q->>'date'));
 if actual is null or actual->>'sessionHash'is distinct from q->>'sessionHash'or actual->>'rowSetHash'is distinct from q->>'rowSetHash'or actual->>'rowHash'is distinct from q->>'rowHash'or actual->>'close'is null or public.primary_scaled(actual->>'close')<=0 or public.primary_scaled(actual->>'close')is distinct from public.primary_scaled(q->>'close')then raise exception'Exact verified quote changed';end if;
 if r.packet->>'method'='primary_marketcap_ttm_ordinary_v1'and(actual->>'marketCap'is null or public.primary_scaled(actual->>'marketCap')<=0 or public.primary_scaled(actual->>'marketCap')is distinct from public.primary_amount(q->'cap'->'amount'))then raise exception'Exact reported capitalization changed';end if;
 result:=public.primary_evaluate_packet_v2(r.packet,clock_timestamp());perform public.primary_check_receipts_v2(r.packet,r.reviewed_at);
 payload:=result-'peNumber'-'yieldNumber'-'complete';
 select *into s from public.primary_derived_snapshots where identity_digest=result->>'identityDigest';if found then if(s.packet_digest,s.payload)is distinct from(p_digest,payload)then raise exception'Immutable derived identity conflict';end if;return s.identity_digest;end if;
 if clock_timestamp()>=started+interval'90 seconds'then raise exception'Primary acceptance expired';end if;
 insert into public.primary_derived_snapshots(identity_digest,packet_digest,symbol,provenance,payload,price_date,period_end,pe,dividend_yield,actor)values(result->>'identityDigest',p_digest,r.symbol,'agent_primary_review',payload,public.primary_day(q->>'date'),public.primary_day(result->>'ttmEnd'),result->>'pe',result->>'dividendYield',p_owner);
 if clock_timestamp()>=started+interval'90 seconds'then raise exception'Primary acceptance expired';end if;return result->>'identityDigest';
end$$;
-- Preserve deployed v1 bodies and close every renamed direct-call bypass.
alter function public.primary_record_review(jsonb,text,boolean,text,text)rename to primary_record_review_packet_v1;
revoke all on function public.primary_record_review_packet_v1(jsonb,text,boolean,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.primary_record_review(p_packet jsonb,p_digest text,p_approved boolean,p_reference text,p_reason text)returns text language plpgsql security definer set search_path=''as $$
begin
 if p_packet->>'version'='primary-fundamentals-packet-v1'then return public.primary_record_review_packet_v1(p_packet,p_digest,p_approved,p_reference,p_reason);
 elsif p_packet->>'version'='primary-fundamentals-packet-v2'then return public.primary_record_review_packet_v2(p_packet,p_digest,p_approved,p_reference,p_reason);
 else raise exception'Unsupported primary packet version';end if;
end$$;
alter function public.primary_accept(uuid,text,bigint,bigint)rename to primary_accept_packet_v1;
revoke all on function public.primary_accept_packet_v1(uuid,text,bigint,bigint) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.primary_accept(p_owner uuid,p_digest text,p_operation_revision bigint,p_source_revision bigint)returns text language plpgsql security definer set search_path=''as $$
declare version text;
begin
 select packet->>'version'into version from public.primary_packet_reviews where packet_digest=p_digest;
 if version='primary-fundamentals-packet-v1'then return public.primary_accept_packet_v1(p_owner,p_digest,p_operation_revision,p_source_revision);
 elsif version='primary-fundamentals-packet-v2'then return public.primary_accept_packet_v2(p_owner,p_digest,p_operation_revision,p_source_revision);
 else raise exception'Independent R2 approval required';end if;
end$$;
alter function public.primary_fundamental_projection(timestamptz)rename to primary_projection_before_precision;
revoke all on function public.primary_projection_before_precision(timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.primary_fundamental_projection(p_now timestamptz)returns setof jsonb language plpgsql stable security definer set search_path=''as $$
declare item jsonb;packet jsonb;publications jsonb;
begin
 for item in select *from public.primary_projection_before_precision(p_now)loop
  if item->>'status'='accepted'then
   select r.packet into packet from public.primary_packet_reviews r where r.packet_digest=item->>'packetDigest';
   if packet->>'version'='primary-fundamentals-packet-v2'then
    select jsonb_agg(value order by value::text)into publications from(select distinct value from jsonb_array_elements(public.primary_publications_v2(packet)))d;
    item:=item||jsonb_build_object('packetVersion','primary-fundamentals-packet-v2','citationVersion','primary-citation-publication-v2','publications',publications);
   end if;
  end if;return next item;
 end loop;
end$$;
-- Static grants only. No new service API: registry stays migration-owner-only;
-- existing acceptance and read projection retain their exact signatures.
revoke all on function public.primary_precise_instant(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_citations_v2(jsonb,text,timestamptz,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_profit_v2(jsonb,text,timestamptz,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_evaluate_packet_v2(jsonb,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_publications_v2(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_check_receipts_v2(jsonb,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_record_review_packet_v2(jsonb,text,boolean,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_accept_packet_v2(uuid,text,bigint,bigint) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_record_review(jsonb,text,boolean,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_accept(uuid,text,bigint,bigint) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_fundamental_projection(timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.primary_accept(uuid,text,bigint,bigint) to service_role;
grant execute on function public.primary_fundamental_projection(timestamptz) to service_role;
