-- Core signal thresholds stored in existing versioned execution policy.
CREATE OR REPLACE FUNCTION public.paper_policy_valid(p jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
declare s text; f jsonb;
begin
 if p ? 'signalThresholds' then
  if jsonb_typeof(p->'signalThresholds') is distinct from 'object' or (select count(*) from jsonb_object_keys(p->'signalThresholds'))<>2 or not (p->'signalThresholds') ?& array['minScore','minCoverage'] or jsonb_typeof(p->'signalThresholds'->'minScore') is distinct from 'number' or jsonb_typeof(p->'signalThresholds'->'minCoverage') is distinct from 'number' or (p->'signalThresholds'->>'minScore')::numeric not between 0 and 100 or (p->'signalThresholds'->>'minCoverage')::numeric not between 0 and 100 then return false; end if;
  p:=p-'signalThresholds';
 end if;
 if p is null or jsonb_typeof(p)<>'object' or not p?&array['slippageBps','buy','sell','sourceUrl','limitSourceUrl','limitEffectiveDate','lowerLimitPct','upperLimitPct','exceptions'] or(select count(*)from jsonb_object_keys(p))<>9 then return false;end if;
 if jsonb_typeof(p->'exceptions')<>'array' or jsonb_array_length(p->'exceptions')<>0 then return false;end if;
 if exists(select 1 from unnest(array['slippageBps','lowerLimitPct','upperLimitPct'])k where jsonb_typeof(p->k)is distinct from'number'or(p->>k)::numeric<>round((p->>k)::numeric,4))then return false;end if;
 if (p->>'slippageBps')::numeric not between 0 and 10000 or(p->>'lowerLimitPct')::numeric not between 0 and 100 or(p->>'upperLimitPct')::numeric not between 0 and 100 then return false;end if;
 if not(p->>'sourceUrl' ~ '^https://[^/@?#[:space:]<>"''\\]+\.[^/@?#[:space:]<>"''\\]+(/[^#[:space:]<>"''\\]*)?$')or not(p->>'limitSourceUrl' ~ '^https://[^/@?#[:space:]<>"''\\]+\.[^/@?#[:space:]<>"''\\]+(/[^#[:space:]<>"''\\]*)?$')then return false;end if;
 if(p->>'limitEffectiveDate')::date is null or p->>'sourceUrl'is null or p->>'limitSourceUrl'is null then return false;end if;
 foreach s in array array['buy','sell']loop
  f:=p->s;
  if jsonb_typeof(f)is distinct from'object' or jsonb_typeof(f->'rounding')is distinct from'string'or jsonb_typeof(f->'fixedMinor')is distinct from'number'or jsonb_typeof(f->'minimumMinor')is distinct from'number'or not f?&array['components','fixedMinor','minimumMinor','rounding']or(select count(*)from jsonb_object_keys(f))<>4 or f->>'rounding'<>'ceil' or(f->>'fixedMinor')::numeric not between 0 and 1000000000000 or(f->>'minimumMinor')::numeric not between 0 and 1000000000000 or(f->>'fixedMinor')::numeric<>trunc((f->>'fixedMinor')::numeric)or(f->>'minimumMinor')::numeric<>trunc((f->>'minimumMinor')::numeric)or jsonb_typeof(f->'components')<>'array' or jsonb_array_length(f->'components')not between 1 and 20 then return false;end if;
  if exists(select 1 from jsonb_array_elements(f->'components')v where jsonb_typeof(v)is distinct from'object' or jsonb_typeof(v->'bps')is distinct from'number'or jsonb_typeof(v->'name')is distinct from'string'or not v?&array['name','bps']or(select count(*)from jsonb_object_keys(v))<>2 or length(v->>'name')not between 1 and 80 or(v->>'bps')::numeric not between 0 and 10000)then return false;end if;
 end loop;return true;
 exception when others then return false;
end $function$
;
create function public.paper_signal_thresholds(p_policy jsonb) returns jsonb language sql immutable set search_path='' as $$ select coalesce(p_policy->'signalThresholds','{"minScore":60,"minCoverage":80}'::jsonb) $$;
revoke all on function public.paper_signal_thresholds(jsonb) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.paper_signal_thresholds(jsonb) to service_role;
CREATE OR REPLACE FUNCTION public.paper_proposal_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.paper_accounts;o public.paper_opportunities;n integer;rules jsonb;expected timestamptz;cap bigint;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 select *into a from public.paper_accounts where id=new.account_id;
 select *into o from public.paper_opportunities where id=new.opportunity_id;
 if not public.paper_enabled()or a.id is null or o.id is null or new.market<>'NGX'or new.currency<>'NGN'or new.quantity is null or new.quantity<=0 then raise exception'Invalid proposal scope';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
 if a.scope='mine'and not public.paper_active(a.user_id)then raise exception'Inactive account';end if;
 expected:=public.paper_expiry(clock_timestamp());
 if new.created_at>clock_timestamp()or new.created_at<clock_timestamp()-interval'30 seconds'or new.expires_at is distinct from expected or new.rules is null or not public.strategy_rules_valid(new.rules)then raise exception'Invalid immutable proposal';end if;
 if o.side='buy'then
  if(o.created_at<clock_timestamp()-interval'15 minutes'and not exists(select 1 from public.paper_admissions receipt where receipt.account_id=a.id and receipt.opportunity_id=o.id and receipt.created_at>=clock_timestamp()-interval'30 seconds'))or o.signal->>'score'is null or(o.signal->>'score')::numeric<coalesce((select (public.paper_signal_thresholds(ep.policy)->>'minScore')::numeric from public.paper_execution_policies ep where ep.id=o.policy_id),60) or(o.signal->>'stale')::boolean is distinct from false or o.signal->>'coverage'is null or(o.signal->>'coverage')::numeric<coalesce((select (public.paper_signal_thresholds(ep.policy)->>'minCoverage')::numeric from public.paper_execution_policies ep where ep.id=o.policy_id),80) or coalesce((o.signal->>'volume')::numeric,0)<=0 or coalesce((o.signal->>'avgDailyValue')::numeric,0)<=0 or o.sector not in('Banking','Telecom','Oil & gas','Industrial goods','Consumer goods','Agriculture','Insurance','Financial services','Healthcare','Real estate')or new.lot_id is not null then raise exception'Fresh signal threshold requirements not met';end if;
  if not exists(select 1 from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=o.observed_date and close=o.limit_price and volume>0)then raise exception'Observed verified close required';end if;
 else
  if new.lot_id is null or not exists(select 1 from public.paper_proposals p join public.paper_opportunities x on x.id=p.opportunity_id where p.id=new.lot_id and p.account_id=a.id and x.symbol=o.symbol and x.side='buy')then raise exception'Exit lot required';end if;
 end if;
 if o.side='sell'and new.quantity>(select coalesce(sum(case when x.id=new.lot_id then f.quantity else-f.quantity end),0)from public.paper_fills f join public.paper_proposals x on x.id=f.proposal_id where x.id=new.lot_id or x.lot_id=new.lot_id)-(select coalesce(sum(public.paper_remaining(id)),0)from public.paper_proposals where lot_id=new.lot_id)then raise exception'Lot share reservation exceeded';end if;
 rules:=public.paper_current_rules(a.id);
 if o.side='buy'and new.rule_revision is distinct from(select coalesce(max(revision),0)from public.strategy_rule_versions where scope=case when a.scope='shared'then'house'else'personal'end and user_id is not distinct from a.user_id)then raise exception'Current rule revision required';end if;
 if o.side='buy'and new.rules is distinct from rules then raise exception'Current rule snapshot required';end if;
 new.snapshot:=public.paper_account_snapshot(a.id);
 select count(*)into n from public.paper_proposals p where p.account_id=a.id and public.paper_remaining(p.id)>0;
 if n>=least(5,(rules->>'maxApprovalProposals')::integer)then raise exception'Pending proposal limit';end if;
 cap:=public.paper_safe_quantity(a.id,o.id,new.rules);
 if new.quantity>cap or cap<=0 then raise exception'Current safe quantity exceeded';end if;
 return new;
end$function$
;
CREATE OR REPLACE FUNCTION public.paper_issue(p_actor uuid, p_scope text, p_fingerprint text, p_signal jsonb, p_bucket text DEFAULT 'satellite'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.paper_accounts;o public.paper_opportunities;ep public.paper_execution_policies;house jsonb;rules jsonb;rev integer;pid uuid;qty bigint;sigdate date;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 if not public.paper_enabled()or p_scope is null or p_scope not in('shared','mine')or(p_scope='mine'and not public.paper_active(p_actor))or(p_scope='shared'and p_actor is not null)or p_bucket not in('satellite','core')then raise exception'Invalid proposal actor';end if;
 select *into a from public.paper_accounts where scope=p_scope and user_id is not distinct from case when p_scope='mine'then p_actor else null end;if not found then raise exception'Start account first';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
 select *into ep from public.paper_execution_policies where effective_date<=today order by created_at desc,id desc limit 1;if ep.id is null or not public.paper_policy_valid(ep.policy)then raise exception'Owner execution setup required';end if;
 p_fingerprint:=md5(p_fingerprint||ep.id)||md5(ep.id||p_fingerprint);
 sigdate:=(p_signal->>'tradeDate')::date;
 if p_signal is null or not p_signal?&array['symbol','sector','tradeDate','score','coverage','stale','volume','avgDailyValue','levels','evidence'] or jsonb_typeof(p_signal->'score')is distinct from'number'or jsonb_typeof(p_signal->'coverage')is distinct from'number'or jsonb_typeof(p_signal->'stale')is distinct from'boolean'or jsonb_typeof(p_signal->'volume')is distinct from'number'or jsonb_typeof(p_signal->'avgDailyValue')is distinct from'number'or jsonb_typeof(p_signal->'levels')is distinct from'object'or(p_signal->>'score')::numeric<(public.paper_signal_thresholds(ep.policy)->>'minScore')::numeric or(p_signal->>'stale')::boolean is distinct from false or(p_signal->>'coverage')::numeric<(public.paper_signal_thresholds(ep.policy)->>'minCoverage')::numeric or p_signal->'levels'='null'::jsonb or jsonb_typeof(p_signal->'evidence')<>'array' then raise exception'Fresh signal threshold requirements not met';end if;
 if(select count(*)from public.market_calendar where market='NGX'and calendar_date between sigdate and today)<>today-sigdate+1 or exists(select 1 from public.market_calendar where market='NGX'and is_trading_day and calendar_date>sigdate and calendar_date<=today and(calendar_date<today or clock_timestamp()>=(today::text||'T16:00:00+01:00')::timestamptz))then raise exception'Signal is stale';end if;
 select coalesce((select r.rules from public.strategy_rule_versions r where scope='house'order by revision desc limit 1),public.paper_defaults())into house;
 if(p_signal->'levels'->>'rulesRevision')::integer is distinct from(select coalesce(max(revision),0)from public.strategy_rule_versions where scope='house')then raise exception'House rules changed; revalidate signal';end if;
 insert into public.paper_opportunities(fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values(p_fingerprint,p_signal->>'symbol','buy',p_bucket,p_signal->>'sector',sigdate,(p_signal->'levels'->>'entry')::numeric,(p_signal->'levels'->>'stop')::numeric,(p_signal->'levels'->>'target1')::numeric,(p_signal->'levels'->>'target2')::numeric,p_signal,house,coalesce((p_signal->'levels'->>'rulesRevision')::integer,0),ep.id)on conflict(fingerprint)do nothing;
 select *into o from public.paper_opportunities where fingerprint=p_fingerprint;
 if(o.signal-'asOf')is distinct from(p_signal-'asOf')then raise exception'Opportunity changed; new validated identity required';end if;
 select id into pid from public.paper_proposals where account_id=a.id and opportunity_id=o.id;if pid is not null then return pid;end if;
 rules:=public.paper_current_rules(a.id);select coalesce(max(revision),0)into rev from public.strategy_rule_versions where scope=case when a.scope='shared'then'house'else'personal'end and user_id is not distinct from a.user_id;
 qty:=public.paper_safe_quantity(a.id,o.id,rules);if qty<=0 then raise exception'Current safe size unavailable';end if;
 insert into public.paper_admissions(account_id,opportunity_id)values(a.id,o.id);
 insert into public.paper_proposals(account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at)values(a.id,o.id,qty,rules,rev,public.paper_account_snapshot(a.id),public.paper_expiry(clock_timestamp()))returning id into pid;
 if a.scope='shared'then insert into public.paper_decisions(proposal_id,account_id,action,quantity)values(pid,a.id,'approve',qty);end if;
 return pid;
end$function$
;

-- Match each opportunity against the threshold policy frozen when it was issued.
CREATE OR REPLACE FUNCTION public.outcome_run_job(p_token uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare state public.outcome_job_state;work record;v_opportunity public.paper_opportunities;v_call_id uuid;prior_id uuid;prior_finger text;payload jsonb;finger text;expiry timestamptz;cutoff timestamptz:=clock_timestamp();n integer:=0;
begin
 select *into state from public.outcome_job_state where id for update;
 if p_token is null or state.token is distinct from p_token or state.lease_until<=clock_timestamp()then raise exception'Outcome lease unavailable';end if;
 for work in select *from(
 select 0 kind,o.created_at stamp,o.id item_id,o.id opportunity,null::uuid account_id,null::uuid user_id,null::timestamptz expiry,1::bigint quantity from public.paper_opportunities o join public.paper_execution_policies ep on ep.id=o.policy_id where o.side='buy'and o.created_at<=cutoff and o.signal->>'score'is not null and(o.signal->>'coverage') is not null and(o.signal->>'score')::numeric>=case when o.signal->>'policyVersion'='signals-v2-2026-12-02' then (public.paper_signal_thresholds(ep.policy)->>'minScore')::numeric else 70 end and(o.signal->>'coverage')::numeric>=case when o.signal->>'policyVersion'='signals-v2-2026-12-02' then (public.paper_signal_thresholds(ep.policy)->>'minCoverage')::numeric else 100 end and(o.signal->>'stale')::boolean=false
 union all
 select 1,d.created_at,d.id,o.id,a.id,a.user_id,p.expires_at,p.quantity from public.paper_decisions d join public.paper_proposals p on p.id=d.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id join public.paper_accounts a on a.id=p.account_id where d.action='reject'and a.scope='mine'and d.created_at<=cutoff
 )items where(kind,stamp,item_id)>(state.last_kind,state.last_created,state.last_id)order by kind,stamp,item_id limit 100 loop
  select *into v_opportunity from public.paper_opportunities where id=work.opportunity;
  if work.kind=0 then
   insert into public.outcome_calls(opportunity_id,symbol,sector,event_type,call_at)values(v_opportunity.id,v_opportunity.symbol,v_opportunity.sector,public.outcome_event_type(v_opportunity.id),v_opportunity.created_at)on conflict do nothing;
   select id into v_call_id from public.outcome_calls where opportunity_id=v_opportunity.id;
   expiry:=null;begin expiry:=public.paper_expiry(v_opportunity.created_at);exception when raise_exception then null;end;
  else expiry:=work.expiry;end if;
  payload:=public.outcome_evaluate(v_opportunity.id,work.stamp,expiry,work.quantity,cutoff,work.kind=1);finger:=md5(payload::text);
  if work.kind=0 then
   select id,fingerprint into prior_id,prior_finger from public.outcome_results where outcome_results.call_id=v_call_id order by created_at desc,id desc limit 1;
   if prior_finger is distinct from finger then insert into public.outcome_results(call_id,supersedes,fingerprint,result,evaluated_at)values(v_call_id,prior_id,finger,payload,cutoff);end if;
  else
   select id,fingerprint into prior_id,prior_finger from public.outcome_veto_results where decision_id=work.item_id order by created_at desc,id desc limit 1;
   if prior_finger is distinct from finger then insert into public.outcome_veto_results(decision_id,account_id,user_id,supersedes,fingerprint,result,evaluated_at)values(work.item_id,work.account_id,work.user_id,prior_id,finger,payload,cutoff);end if;
  end if;
  update public.outcome_job_state set last_kind=work.kind,last_created=work.stamp,last_id=work.item_id where id;n:=n+1;
 end loop;
 if not exists(select 1 from public.outcome_job_state where id and token=p_token and lease_until>clock_timestamp())then raise exception'Outcome lease expired';end if;
 update public.outcome_job_state set last_finished=clock_timestamp(),lease_until=null,token=null,last_kind=case when n<100 then 0 else last_kind end,last_created=case when n<100 then'1970-01-01'::timestamptz else last_created end,last_id=case when n<100 then'00000000-0000-0000-0000-000000000000'::uuid else last_id end where id;
 return n;
end$function$
;
