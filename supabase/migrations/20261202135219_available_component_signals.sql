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
 select 0 kind,o.created_at stamp,o.id item_id,o.id opportunity,null::uuid account_id,null::uuid user_id,null::timestamptz expiry,1::bigint quantity from public.paper_opportunities o join public.paper_execution_policies ep on ep.id=o.policy_id where o.side='buy'and o.created_at<=cutoff and o.signal->>'score'is not null and(o.signal->>'coverage') is not null and(o.signal->>'score')::numeric>=case when o.signal->>'policyVersion' in ('signals-v2-2026-12-02','signals-v3-2026-12-02') then (public.paper_signal_thresholds(ep.policy)->>'minScore')::numeric else 70 end and(o.signal->>'coverage')::numeric>=case when o.signal->>'policyVersion' in ('signals-v2-2026-12-02','signals-v3-2026-12-02') then (public.paper_signal_thresholds(ep.policy)->>'minCoverage')::numeric else 100 end and(o.signal->>'stale')::boolean=false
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

