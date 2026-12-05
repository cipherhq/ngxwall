-- Rates verified 2026-12-05: https://platform.claude.com/docs/en/about-claude/pricing
-- https://developers.openai.com/api/docs/models/gpt-4.1-mini
-- Existing locks, reservation amounts, and the daily cap are unchanged.

create or replace function public.llm_reserve_quality(p_article uuid,p_provider text,p_model text,p_version text,p_policy_version text,p_context_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; expired boolean; latest_context uuid;
begin
 select * into settings from public.llm_settings where id for update;
 if not found or settings.safety_paused or p_policy_version is distinct from 'rss-context-v2' or not exists(select 1 from public.news_tag_quality_campaigns where policy_version='rss-context-v2') then return null; end if;
 -- Account expired reserved leases first. Independent historical uncertainty
 -- and the third-event daily fence still block admission.
 if public.llm_expire_uncertain() then return null;end if;
 if clock_timestamp()>='2027-01-05T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-standard','2026-11-29-claude55','2026-12-05-reviewed') or (p_version<>'2026-12-05-reviewed' and clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz) then return null; end if;
 if p_model in ('claude-haiku-5-5','claude-sonnet-5-5') and p_version not in ('2026-11-29-claude55','2026-12-05-reviewed') then return null;end if;
 maximum:=public.llm_cost_micro(p_provider,p_model,case when p_provider='openai' then 1047576 when p_model in ('claude-haiku-5-5','claude-sonnet-5-5') then 1000000 else 200000 end,1600,0);
 if not exists(select 1 from public.news_articles where id=p_article and market='NGX' and currency='NGN' and published_at<=clock_timestamp()) or exists(select 1 from public.news_tag_policy_attempts where article_id=p_article and policy_version=p_policy_version) then return null; end if;
 select id into latest_context from public.news_article_contexts where article_id=p_article order by created_at desc,id desc limit 1;
 if latest_context is distinct from p_context_id then return null;end if;
 if exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=p_article and r.state<>'settled') then return null; end if;
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused then return null; end if;
 if day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then
  if day.committed_micro+day.reserved_micro>=settings.daily_cap_micro then update public.llm_days set paused=true where wat_day=current_day;end if;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The remaining daily LLM budget cannot admit this maximum-cost request.');
  return null;
 end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,policy_version,context_id) values(p_article,current_day,p_provider,p_model,p_version,maximum,'reserved',p_policy_version,p_context_id) returning id into token;
 insert into public.news_tag_policy_attempts(article_id,policy_version,reservation_id) values(p_article,p_policy_version,token);
 insert into public.news_tag_jobs(article_id,reservation_id) values(p_article,token) on conflict(article_id) do update set reservation_id=excluded.reservation_id,next_attempt_at=clock_timestamp();
 update public.llm_days set reserved_micro=reserved_micro+maximum where wat_day=current_day;
 if (day.committed_micro+day.reserved_micro+maximum)*5>=settings.daily_cap_micro*4 and not day.alerted_80 then
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM exposure has reached 80% of the daily budget.');
  update public.llm_days set alerted_80=true where wat_day=current_day;
 end if;
 if day.committed_micro+day.reserved_micro+maximum>=settings.daily_cap_micro then
  update public.llm_days set paused=true where wat_day=current_day;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The daily LLM budget is fully reserved or spent. Tagging is paused.');
 end if;
 return token;
end $$;

CREATE OR REPLACE FUNCTION public.forecast_reserve(p_fingerprint text, p_window text, p_snapshot jsonb, p_provider text, p_model text, p_version text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; source jsonb; cutoff timestamptz; sig jsonb; mover jsonb; action jsonb; context jsonb; house jsonb;
begin
 -- The exact same global settings lock is held by all legacy tagging paths.
 select * into settings from public.llm_settings where id for update;
 if not found or public.llm_expire_uncertain() or clock_timestamp()>='2027-01-05T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-claude55','2026-12-05-reviewed') or (p_version='2026-11-29-claude55' and clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz) then return null;end if;
 if p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_window is null or length(p_window) not between 1 and 100 then raise exception 'Invalid report identity';end if;
 if exists(select 1 from public.forecast_attempts where fingerprint=p_fingerprint or trigger_window=p_window) then return null;end if;
 if jsonb_typeof(p_snapshot)<>'object' or (select count(*) from jsonb_object_keys(p_snapshot))<>7 or p_snapshot-array['cutoff','sources','signals','movers','knownSymbols','gaps','houseRevision']<>'{}'::jsonb then raise exception 'Invalid snapshot';end if;
 if octet_length(p_snapshot::text)>200000 or jsonb_typeof(p_snapshot->'sources')<>'array' or jsonb_array_length(p_snapshot->'sources') not between 1 and 24 or jsonb_typeof(p_snapshot->'signals')<>'array' or jsonb_array_length(p_snapshot->'signals')>20 or jsonb_typeof(p_snapshot->'gaps')<>'array' or jsonb_typeof(p_snapshot->'knownSymbols')<>'array' then raise exception 'Invalid snapshot bounds';end if;
 if jsonb_typeof(p_snapshot->'cutoff') is distinct from 'string' or jsonb_typeof(p_snapshot->'houseRevision') is distinct from 'number' or p_snapshot->>'houseRevision' !~ '^[0-9]{1,9}$' then raise exception 'Invalid snapshot metadata';end if;
 if coalesce((select revision from public.strategy_rule_versions where scope='house' and created_at<=(p_snapshot->>'cutoff')::timestamptz order by revision desc limit 1),0)<>(p_snapshot->>'houseRevision')::integer then raise exception 'Stale house revision';end if;
 if (p_snapshot->>'houseRevision')::integer<>0 and not exists(select 1 from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer and created_at<=(p_snapshot->>'cutoff')::timestamptz) then raise exception 'Unknown house revision';end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'knownSymbols') k where jsonb_typeof(k)<>'string' or not exists(select 1 from public.market_instruments where market='NGX' and symbol=k#>>'{}')) or (select count(*) from jsonb_array_elements(p_snapshot->'knownSymbols'))<>(select count(distinct value) from jsonb_array_elements(p_snapshot->'knownSymbols')) then raise exception 'Invalid known universe';end if;
 if (select count(*) from jsonb_array_elements(p_snapshot->'sources'))<>(select count(distinct value->>'id') from jsonb_array_elements(p_snapshot->'sources')) then raise exception 'Duplicate sources';end if;
 cutoff:=(p_snapshot->>'cutoff')::timestamptz;
 if cutoff>clock_timestamp() or cutoff<clock_timestamp()-interval '2 minutes' then raise exception 'Stale snapshot';end if;
 if jsonb_typeof(p_snapshot->'movers') is distinct from 'array' or jsonb_array_length(p_snapshot->'movers')>10 or (select count(*) from jsonb_array_elements(p_snapshot->'movers'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'movers')) then raise exception 'Invalid mover bounds';end if;
 for mover in select value from jsonb_array_elements(p_snapshot->'movers') loop
  if jsonb_typeof(mover) is distinct from 'object' or (select count(*) from jsonb_object_keys(mover))<>4 or mover-array['symbol','tradeDate','price','changePct']<>'{}'::jsonb or not p_snapshot->'knownSymbols' @> jsonb_build_array(mover->'symbol') or jsonb_typeof(mover->'tradeDate') is distinct from 'string' or jsonb_typeof(mover->'price') is distinct from 'number' or jsonb_typeof(mover->'changePct') is distinct from 'number' or (mover->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date or (cutoff at time zone 'Africa/Lagos')::date-(mover->>'tradeDate')::date>32 or not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=mover->>'symbol' and px.trade_date=(mover->>'tradeDate')::date and px.close=(mover->>'price')::numeric and px.change_pct=(mover->>'changePct')::numeric and px.imported_at<=cutoff and vs.verified_at<=cutoff) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(mover->>'tradeDate')::date and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date and vs.verified_at<=cutoff) or exists(select 1 from generate_series((mover->>'tradeDate')::date+1,(cutoff at time zone 'Africa/Lagos')::date,interval '1 day') as calendar_day(d) left join public.market_calendar c on c.market='NGX' and c.calendar_date=calendar_day.d::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(mover->>'tradeDate')::date and calendar_date<=(cutoff at time zone 'Africa/Lagos')::date)>1 then raise exception 'Unverified mover';end if;
 end loop;
 for source in select value from jsonb_array_elements(p_snapshot->'sources') loop
  if jsonb_typeof(source)<>'object' or (select count(*) from jsonb_object_keys(source))<>7 or source-array['id','headline','summary','url','sourceName','publishedAt','impact']<>'{}'::jsonb or not exists(
   select 1 from public.news_articles a join public.news_sources s on s.id=a.source_id join lateral(select t.* from public.news_tags t where t.article_id=a.id and t.created_at<=cutoff order by t.created_at desc,t.id desc limit 1)t on true
   where a.id::text=source->>'id' and a.headline=source->>'headline' and a.url=source->>'url' and s.name=source->>'sourceName' and a.published_at=(source->>'publishedAt')::timestamptz and a.published_at<=cutoff and a.published_at>=cutoff-interval '24 hours' and t.summary=source->>'summary' and t.impact=(source->>'impact')::integer and t.impact between 1 and 5 and a.market='NGX' and a.currency='NGN'
  ) then raise exception 'Invalid stored source';end if;
 end loop;
 if jsonb_array_length(p_snapshot->'gaps')>8 or exists(select 1 from jsonb_array_elements(p_snapshot->'gaps') g where jsonb_typeof(g)<>'string' or length(g#>>'{}') not between 1 and 250) then raise exception 'Invalid data-gap projection';end if;
 select coalesce((select rules from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer),jsonb_build_object('stopPct',10,'target1Pct',15,'target2Pct',30)) into house;
 -- Only the explicit frozen public projection is accepted. No private account
 -- or arbitrary model-supplied amounts can hide in this durable snapshot.
 if (select count(*) from jsonb_array_elements(p_snapshot->'signals'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'signals')) then raise exception 'Duplicate signals';end if;
 for sig in select value from jsonb_array_elements(p_snapshot->'signals') loop
  if jsonb_typeof(sig) is distinct from 'object' or (select count(*) from jsonb_object_keys(sig))<>11 or sig-array['symbol','eligible','evidence','score','levels','tradeDate','price','changePct','policyVersion','allowedActions','positionContext']<>'{}'::jsonb then raise exception 'Invalid signal shape';end if;
  if jsonb_typeof(sig->'symbol') is distinct from 'string' or not p_snapshot->'knownSymbols' @> jsonb_build_array(sig->'symbol') or jsonb_typeof(sig->'eligible') is distinct from 'boolean' or jsonb_typeof(sig->'evidence') is distinct from 'array' or jsonb_typeof(sig->'allowedActions') is distinct from 'array' or jsonb_typeof(sig->'positionContext') is distinct from 'array' or jsonb_array_length(sig->'allowedActions')>4 or jsonb_typeof(sig->'policyVersion') is distinct from 'string' or length(sig->>'policyVersion') not between 1 and 100 or jsonb_typeof(sig->'tradeDate') is distinct from 'string' or (sig->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date then raise exception 'Invalid signal metadata';end if;
  if jsonb_typeof(sig->'score') not in ('number','null') or jsonb_typeof(sig->'price') not in ('number','null') or (sig->'score'<>'null'::jsonb and ((sig->>'score')::numeric not between 0 and 100 or (sig->>'score')::numeric<>floor((sig->>'score')::numeric))) then raise exception 'Invalid frozen numerical facts';end if;
  if sig->'price'<>'null'::jsonb and ((cutoff at time zone 'Africa/Lagos')::date-(sig->>'tradeDate')::date>32 or not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=sig->>'symbol' and px.trade_date=(sig->>'tradeDate')::date and px.close=(sig->>'price')::numeric and px.close>0 and px.imported_at<=cutoff and vs.verified_at<=cutoff) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(sig->>'tradeDate')::date and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date and vs.verified_at<=cutoff) or exists(select 1 from generate_series((sig->>'tradeDate')::date+1,(cutoff at time zone 'Africa/Lagos')::date,interval '1 day') as calendar_day(d) left join public.market_calendar c on c.market='NGX' and c.calendar_date=calendar_day.d::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(sig->>'tradeDate')::date and calendar_date<=(cutoff at time zone 'Africa/Lagos')::date)>1) then raise exception 'Unverified frozen price';end if;
  if jsonb_typeof(sig->'changePct') not in ('number','null') or (sig->'changePct'<>'null'::jsonb and (sig->'price'='null'::jsonb or not exists(select 1 from public.market_eod_prices where market='NGX' and currency='NGN' and symbol=sig->>'symbol' and trade_date=(sig->>'tradeDate')::date and change_pct=(sig->>'changePct')::numeric and imported_at<=cutoff))) then raise exception 'Unverified frozen price change';end if;
  if jsonb_typeof(sig->'levels') is distinct from 'null' then
   if sig->'price'='null'::jsonb or jsonb_typeof(sig->'levels') is distinct from 'object' or (select count(*) from jsonb_object_keys(sig->'levels'))<>5 or sig->'levels'-array['entry','stop','target1','target2','rulesRevision']<>'{}'::jsonb or exists(select 1 from jsonb_each(sig->'levels') e where jsonb_typeof(e.value)<>'number') then raise exception 'Invalid frozen level shape';end if;
   if (sig->'levels'->>'entry')::numeric<>(sig->>'price')::numeric or (sig->'levels'->>'rulesRevision')::integer<>(p_snapshot->>'houseRevision')::integer or (sig->'levels'->>'stop')::numeric<>trunc((sig->>'price')::numeric*(1-(house->>'stopPct')::numeric/100),4) or (sig->'levels'->>'target1')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target1Pct')::numeric/100),4) or (sig->'levels'->>'target2')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target2Pct')::numeric/100),4) then raise exception 'Unsupported frozen numerical level';end if;
  end if;
  if (sig->>'eligible')::boolean is distinct from (jsonb_array_length(sig->'allowedActions')>0) then raise exception 'Invalid action eligibility';end if;
  if (sig->>'eligible')::boolean and (jsonb_typeof(sig->'score') is distinct from 'number' or jsonb_typeof(sig->'price') is distinct from 'number' or jsonb_array_length(sig->'evidence')<2) then raise exception 'Incomplete action evidence';end if;
  if exists(select 1 from jsonb_array_elements(sig->'evidence') e where jsonb_typeof(e)<>'string' or not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') src where src->'id'=e)) then raise exception 'Unknown signal evidence';end if;
  for action in select value from jsonb_array_elements(sig->'allowedActions') loop
   if jsonb_typeof(action)<>'string' or action#>>'{}' not in ('buyNow','trim','sellWatch','hold') then raise exception 'Unsupported action';end if;
   if action='"buyNow"'::jsonb and ((sig->>'score')::numeric<70 or jsonb_typeof(sig->'levels') is distinct from 'object') then raise exception 'Incomplete buy signal';end if;
   if action<>'"buyNow"'::jsonb and not exists(select 1 from jsonb_array_elements(sig->'positionContext') pos where pos->'action'=action) then raise exception 'Missing shared position context';end if;
  end loop;
  for context in select value from jsonb_array_elements(sig->'positionContext') loop
   if jsonb_typeof(context)<>'object' or (select count(*) from jsonb_object_keys(context))<>4 or context-array['symbol','action','opportunityId','reason']<>'{}'::jsonb or context->'symbol'<>sig->'symbol' or not exists(select 1 from jsonb_array_elements(public.paper_shared_report_inputs()) actual where actual=context) then raise exception 'Invalid shared position context';end if;
  end loop;
 end loop;
 maximum:=public.forecast_cost_micro(p_provider,p_model,100000,6000,0);
 if maximum>400000 then raise exception 'Report reservation exceeds bounded budget';end if;
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused or day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then return null;end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,purpose,max_output_tokens) values(null,current_day,p_provider,p_model,p_version,maximum,'reserved','report',6000) returning id into token;
 insert into public.forecast_attempts(fingerprint,trigger_window,snapshot,reservation_id) values(p_fingerprint,p_window,p_snapshot,token);
 update public.llm_days set reserved_micro=reserved_micro+maximum where wat_day=current_day;
 if (day.committed_micro+day.reserved_micro+maximum)*5>=settings.daily_cap_micro*4 and not day.alerted_80 then
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','Shared LLM exposure has reached the daily alert threshold.');
  update public.llm_days set alerted_80=true where wat_day=current_day;
 end if;
 return token;
end $function$;

create or replace function public.llm_owner_resume(p_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active') then raise exception 'Owner required'; end if;
 perform 1 from public.llm_settings where id for update;
 if clock_timestamp()>='2027-01-05T00:00:00Z'::timestamptz or exists(select 1 from public.llm_reservations where state='uncertain' or (state='reserved' and lease_expires_at<=clock_timestamp())) then raise exception 'Unresolved usage or pricing'; end if;
 update public.llm_settings set safety_paused=false where id;
 insert into public.llm_owner_events(owner_id,event,amount_micro) values(p_owner,'resume',0);
end $$;

create or replace function public.llm_owner_recover_unverified_max(p_owner uuid,p_reservation uuid,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; charged boolean;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active') then raise exception 'Owner required';end if;
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation for update;
 if not found then raise exception 'Unknown LLM reservation';end if;
 if r.state='settled' then return false;end if;
 if r.state<>'uncertain' and not(r.state='reserved' and r.lease_expires_at<=clock_timestamp()) then raise exception 'Historical recovery required';end if;
 charged:=public.llm_settle_unverified_max_internal(p_reservation,p_reason,true);
 if charged then
  insert into public.llm_owner_events(owner_id,event,reservation_id,amount_micro) values(p_owner,'recover_unverified_max',r.id,r.maximum_micro);
  if r.state='uncertain' and clock_timestamp()<'2027-01-05T00:00:00Z'::timestamptz
   and not exists(select 1 from public.llm_reservations where state='uncertain' or(state='reserved' and lease_expires_at<=clock_timestamp()))
   and not coalesce((select unverified_max_count>=3 from public.llm_days where wat_day=(clock_timestamp() at time zone 'Africa/Lagos')::date),false)
  then
   perform public.llm_owner_resume(p_owner);
   update public.app_operational_alerts set resolved_at=clock_timestamp() where kind='llm_cap' and resolved_at is null and detail='LLM usage is uncertain. Tagging is paused until owner reconciliation.';
  end if;
 end if;
 return charged;
end $$;

notify pgrst,'reload schema';
