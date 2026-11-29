-- Stage 6 research diagnostics and isolated rejected-BUY counterfactuals.
-- All histories are immutable. These functions never write real paper books.
alter table public.paper_accounts add constraint outcome_account_user_key unique(id,user_id);
alter table public.paper_opportunities add constraint outcome_opportunity_symbol_key unique(id,symbol);
create index outcome_opportunity_work_idx on public.paper_opportunities(created_at,id)where side='buy';
create index outcome_rejection_work_idx on public.paper_decisions(created_at,id)where action='reject';
create table public.outcome_calls(
 id uuid primary key default gen_random_uuid(),opportunity_id uuid not null unique references public.paper_opportunities(id),
 symbol text not null,sector text,event_type text,call_at timestamptz not null,policy_version text not null default 'eod-diagnostic-v1' check(policy_version='eod-diagnostic-v1'),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),foreign key(opportunity_id,symbol)references public.paper_opportunities(id,symbol));
create index outcome_calls_cohort_idx on public.outcome_calls(sector,event_type,call_at);
create table public.outcome_results(
 id uuid primary key default gen_random_uuid(),call_id uuid not null references public.outcome_calls(id),supersedes uuid unique references public.outcome_results(id),
 fingerprint text not null,result jsonb not null check(jsonb_typeof(result)='object'),evaluated_at timestamptz not null,created_at timestamptz not null default clock_timestamp(),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),unique(id,call_id),foreign key(supersedes,call_id)references public.outcome_results(id,call_id));
create index outcome_results_latest_idx on public.outcome_results(call_id,created_at desc,id desc);
create table public.outcome_veto_results(
 id uuid primary key default gen_random_uuid(),decision_id uuid not null references public.paper_decisions(id),account_id uuid not null references public.paper_accounts(id),user_id uuid not null references public.app_allowlist(user_id),
 supersedes uuid unique references public.outcome_veto_results(id),fingerprint text not null,result jsonb not null check(jsonb_typeof(result)='object'),evaluated_at timestamptz not null,created_at timestamptz not null default clock_timestamp(),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),unique(id,decision_id),foreign key(supersedes,decision_id)references public.outcome_veto_results(id,decision_id),foreign key(decision_id,account_id)references public.paper_decisions(id,account_id),foreign key(account_id,user_id)references public.paper_accounts(id,user_id));
create index outcome_veto_scope_idx on public.outcome_veto_results(user_id,decision_id,created_at desc,id desc);
create table public.outcome_job_state(id boolean primary key default true check(id),token uuid,lease_until timestamptz,last_kind integer not null default 0,last_created timestamptz not null default '1970-01-01',last_id uuid not null default '00000000-0000-0000-0000-000000000000',last_finished timestamptz);
alter table public.outcome_calls enable row level security;
alter table public.outcome_results enable row level security;
alter table public.outcome_veto_results enable row level security;
alter table public.outcome_job_state enable row level security;
create policy outcome_veto_user_scope on public.outcome_veto_results for select to authenticated using(user_id=(select auth.uid()));
revoke all on public.outcome_calls,public.outcome_results,public.outcome_veto_results,public.outcome_job_state from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.outcome_calls,public.outcome_results,public.outcome_veto_results,public.outcome_job_state to service_role;
create trigger outcome_calls_immutable before update or delete on public.outcome_calls for each row execute function public.strategy_reject_mutation();
create trigger outcome_results_immutable before update or delete on public.outcome_results for each row execute function public.strategy_reject_mutation();
create trigger outcome_veto_immutable before update or delete on public.outcome_veto_results for each row execute function public.strategy_reject_mutation();

-- A single evaluator uses the frozen opportunity, but separate quantities and
-- diagnostic cash events; no fill, reservation, or global-volume RPC is called.
create function public.outcome_evaluate(p_opportunity uuid,p_admitted timestamptz,p_expiry timestamptz,p_quantity bigint,p_cutoff timestamptz,p_shadow boolean)returns jsonb
language plpgsql stable security definer set search_path=''as $$
declare o public.paper_opportunities;ep jsonb;px public.market_eod_prices;prior public.market_eod_prices;day record;c public.paper_corporate_cash;
 first_day date;previous_day date;last_day date;end_day date;horizon date;entry_date date;exit_date date;entry_raw numeric;entry_price numeric;adjusted numeric;entry_qty bigint;remaining bigint;qty bigint;gross bigint;fee bigint;cash numeric:=0;dividend numeric:=0;held bigint;credit numeric;prior_credit numeric;trigger_kind text;status text:='pending';reason text:='Awaiting verified future closes';
 events jsonb:='[]';proof jsonb:='[]';corporate_proof jsonb:='[]';corporate_values jsonb:='{}';path_count integer:=0;entry_observation timestamptz;observation timestamptz;result jsonb;
begin
 select *into o from public.paper_opportunities where id=p_opportunity;
 if o.id is null or o.side<>'buy'then return jsonb_build_object('status','unsupported','reason','Only BUY diagnostics are supported','events',events);end if;
 select policy into ep from public.paper_execution_policies where id=o.policy_id;
 if not public.paper_policy_valid(ep)or p_quantity<=0 or p_quantity>1000000000000 or p_admitted>p_cutoff or o.stop>=o.target1 or o.stop>=o.limit_price or o.target1<=o.limit_price then return jsonb_build_object('status','incomplete','reason','Frozen policy or price bounds unavailable','events',events);end if;
 if p_expiry is null then return jsonb_build_object('status','incomplete','reason','Complete entry calendar unavailable','events',events);end if;
 select min(calendar_date)into first_day from public.market_calendar where market='NGX'and is_trading_day and calendar_date>o.observed_date and(calendar_date::text||'T16:00:00+01:00')::timestamptz>p_admitted and(calendar_date::text||'T16:00:00+01:00')::timestamptz<=p_expiry;
 if first_day is null or(select count(*)from public.market_calendar where market='NGX'and calendar_date between o.observed_date and first_day)<>first_day-o.observed_date+1 or(select count(*)from public.market_calendar where market='NGX'and calendar_date between(p_admitted at time zone'Africa/Lagos')::date and first_day)<>first_day-(p_admitted at time zone'Africa/Lagos')::date+1 then return jsonb_build_object('status','incomplete','reason','Complete entry calendar unavailable','events',events);end if;
 entry_observation:=(first_day::text||'T16:00:00+01:00')::timestamptz;
 if p_cutoff<entry_observation then return jsonb_build_object('status','pending','reason','Awaiting next eligible session','events',events);end if;
 select *into px from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=first_day and imported_at<=least(p_cutoff,p_expiry+interval'2 hours 2 minutes');
 if px.symbol is null then return jsonb_build_object('status',case when p_cutoff<p_expiry+interval'2 hours 2 minutes'then'pending'else'incomplete'end,'reason','Required first entry close unavailable by reconciliation deadline','events',events);end if;
 select max(calendar_date)into previous_day from public.market_calendar where market='NGX'and is_trading_day and calendar_date<first_day;
 select *into prior from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=previous_day and imported_at<=p_cutoff;
 proof:=proof||jsonb_build_array(jsonb_build_object('date',px.trade_date,'close',px.close::text,'volume',px.volume::text,'importedAt',to_char(px.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source',px.source_url,'priorDate',prior.trade_date,'priorClose',prior.close::text,'priorImportedAt',to_char(prior.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'priorSource',prior.source_url));
 if exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported and created_at<=p_cutoff and cutoff_at<=entry_observation)then return jsonb_build_object('status','incomplete','reason','Unsupported corporate action affects entry','events',events,'proof',proof);end if;
 if prior.symbol is null or px.volume is null or px.volume<=0 or(ep->>'limitEffectiveDate')::date>px.trade_date or px.close<prior.close*(1-(ep->>'lowerLimitPct')::numeric/100)or px.close>prior.close*(1+(ep->>'upperLimitPct')::numeric/100)then return jsonb_build_object('status','incomplete','reason','Entry volume or verified daily bands unavailable','events',events,'proof',proof);end if;
 adjusted:=ceil(px.close*(1+(ep->>'slippageBps')::numeric/10000)*10000)/10000;
 if adjusted>o.limit_price or px.close<=o.stop or px.close>=o.target1 or adjusted<=o.stop or adjusted>=o.target1 then return jsonb_build_object('status','unfilled','reason','First entry close violates frozen limit or strict stop/target bounds','events',events,'proof',proof);end if;
 entry_qty:=case when p_shadow then least(p_quantity,floor(px.volume::numeric/10)::bigint)else 1 end;
 if entry_qty<=0 then return jsonb_build_object('status','unfilled','reason','Independent first-session volume supports no whole shares','events',events,'proof',proof);end if;
 entry_date:=first_day;entry_raw:=px.close;entry_price:=adjusted;remaining:=entry_qty;horizon:=entry_date+56;
 gross:=ceil(entry_qty*entry_price*100);fee:=public.paper_fee(ep,'buy',gross);cash:=-gross-fee;
 events:=jsonb_build_array(jsonb_build_object('kind','entry','date',entry_date,'observedAt',to_char(entry_observation at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'quantity',entry_qty::text,'price',entry_price::text,'grossMinor',gross::text,'feeMinor',fee::text));
 select max(calendar_date)into last_day from public.market_calendar where market='NGX'and is_trading_day and(calendar_date::text||'T16:00:00+01:00')::timestamptz<=p_cutoff;
 end_day:=(p_cutoff at time zone'Africa/Lagos')::date;
 if end_day-entry_date>370 then end_day:=entry_date+370;end if;
 for day in select d::date calendar_date from generate_series(entry_date+1,end_day,interval'1 day')d order by d loop
   if not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=day.calendar_date)then status:='incomplete';reason:='Required path calendar has gaps';exit;end if;
   if not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=day.calendar_date and is_trading_day)or(day.calendar_date::text||'T16:00:00+01:00')::timestamptz>p_cutoff then continue;end if;
   path_count:=path_count+1;observation:=(day.calendar_date::text||'T16:00:00+01:00')::timestamptz;
   select *into px from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=day.calendar_date and imported_at<=p_cutoff;
   if px.symbol is null then status:='incomplete';reason:='Required outcome path close unavailable';exit;end if;
   select max(calendar_date)into previous_day from public.market_calendar where market='NGX'and is_trading_day and calendar_date<day.calendar_date;
   select *into prior from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=previous_day and imported_at<=p_cutoff;
   proof:=proof||jsonb_build_array(jsonb_build_object('date',px.trade_date,'close',px.close::text,'volume',px.volume::text,'importedAt',to_char(px.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source',px.source_url,'priorDate',prior.trade_date,'priorClose',prior.close::text,'priorImportedAt',to_char(prior.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'priorSource',prior.source_url));
   if prior.symbol is null or px.volume is null or px.volume<=0 or px.close<prior.close*(1-(ep->>'lowerLimitPct')::numeric/100)or px.close>prior.close*(1+(ep->>'upperLimitPct')::numeric/100)then status:='incomplete';reason:='Outcome path volume or daily bands unavailable';exit;end if;
   if exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported and created_at<=p_cutoff and cutoff_at between entry_observation and observation)then status:='incomplete';reason:='Unsupported corporate action affects outcome';exit;end if;
   if trigger_kind is null then
    if px.close<=o.stop then trigger_kind:='stop';elsif px.close>=o.target1 then trigger_kind:='target';elsif px.trade_date>=horizon then trigger_kind:='horizon';end if;
   end if;
   if trigger_kind is not null then
    if not p_shadow then exit_date:=px.trade_date;status:=trigger_kind;reason:='Mature EOD research diagnostic';exit;end if;
    qty:=least(remaining,floor(px.volume::numeric/10)::bigint);
    adjusted:=floor(px.close*(1-(ep->>'slippageBps')::numeric/10000)*10000)/10000;
    if qty>0 and adjusted>0 then
     gross:=floor(qty*adjusted*100);fee:=public.paper_fee(ep,'sell',gross);
     if gross<fee then status:='incomplete';reason:='Exit fees exceed hypothetical proceeds';exit;end if;
     cash:=cash+gross-fee;remaining:=remaining-qty;
     events:=events||jsonb_build_array(jsonb_build_object('kind','exit','date',px.trade_date,'observedAt',to_char(observation at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'quantity',qty::text,'price',adjusted::text,'grossMinor',gross::text,'feeMinor',fee::text));
    end if;
    if remaining=0 then exit_date:=px.trade_date;status:='completed';reason:='Independent first-target/stop/horizon BUY counterfactual';exit;end if;
   end if;
 end loop;
 if status='pending'and end_day>=entry_date+370 then status:='incomplete';reason:='Bounded exit path requires unavailable completion';end if;
 if p_shadow then
  if status='pending'then status:=case when remaining<entry_qty then'partial'else'open'end;end if;
  if(select count(*)from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff)>1000 then return jsonb_build_object('status','incomplete','reason','Corporate history exceeds verified evaluation bound','events',events,'proof',proof);end if;
  -- Corporate credits use actual hypothetical holdings at the verified cutoff.
  -- Every correction appends the difference from its complete ancestry.
  for c in select *from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff and not unsupported and payment_date<=(p_cutoff at time zone'Africa/Lagos')::date and cutoff_at>=entry_observation order by created_at,id loop
   held:=entry_qty-coalesce((select sum((e->>'quantity')::bigint)from jsonb_array_elements(events)e where e->>'kind'='exit'and(e->>'observedAt')::timestamptz<=c.cutoff_at),0);
   if c.net_minor_per_share is null or c.convention not in('ex_date','record_date')then status:='incomplete';reason:='Verified corporate cash terms unavailable';exit;end if;
   credit:=floor(greatest(0,held)*c.net_minor_per_share);prior_credit:=0;
   if c.correction_of is not null then
    with recursive ancestry as(select id,correction_of from public.paper_corporate_cash where id=c.correction_of union all select x.id,x.correction_of from public.paper_corporate_cash x join ancestry a on a.correction_of=x.id)
    select coalesce(sum((corporate_values->>id::text)::numeric),0)into prior_credit from ancestry;
   end if;
   dividend:=dividend+credit-prior_credit;corporate_values:=corporate_values||jsonb_build_object(c.id::text,credit-prior_credit);
   corporate_proof:=corporate_proof||jsonb_build_array(jsonb_build_object('id',c.id,'cutoffAt',to_char(c.cutoff_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'paymentDate',c.payment_date,'netMinorPerShare',c.net_minor_per_share::text,'held',held::text,'creditMinor',(credit-prior_credit)::text,'correctionOf',c.correction_of,'source',c.source_url));
  end loop;
 end if;
 result:=jsonb_build_object('status',status,'reason',reason,'entryDate',entry_date,'exitDate',exit_date,'trigger',trigger_kind,'quantity',entry_qty::text,'unfilledQuantity',(p_quantity-entry_qty)::text,'rawEntry',entry_raw::text,'rawExit',case when exit_date is not null then px.close::text else null end,'grossReturnPct',case when not p_shadow and exit_date is not null then round((px.close/entry_raw-1)*100,10)::text else null end,'netPnlMinor',case when p_shadow and status='completed'then(cash+dividend)::text else null end,'events',events,'proof',proof,'corporate',corporate_proof,'pathCount',path_count,'policyVersion','eod-diagnostic-v1');
 return result;
end$$;

create function public.outcome_event_type(p_opportunity uuid)returns text language sql stable security definer set search_path=''as $$
 select min(event_type)from(
 select tag.event_type from public.paper_opportunities o cross join lateral jsonb_array_elements(o.signal->'evidence')e
 join public.news_articles ar on ar.id=(e->>'articleId')::uuid join public.news_sources src on src.id=ar.source_id
 join public.news_tags tag on tag.article_id=ar.id and tag.created_at=(e->>'taggedAt')::timestamptz
 where o.id=p_opportunity and(e->>'eligible')::boolean and tag.created_at<=o.created_at and src.name=e->>'publisher'and src.independence_verified and exists(select 1 from jsonb_array_elements(tag.tickers)t where t->>'symbol'=o.symbol)
 group by tag.event_type having count(distinct src.publisher_group)>=2)qualified
$$;

create function public.outcome_claim_job()returns uuid language plpgsql security definer set search_path=''as $$
declare state public.outcome_job_state;t uuid:=gen_random_uuid();begin
 insert into public.outcome_job_state(id)values(true)on conflict do nothing;
 select *into state from public.outcome_job_state where id for update;
 if state.lease_until>clock_timestamp()or state.last_finished>clock_timestamp()-interval'30 seconds'then return null;end if;
 update public.outcome_job_state set token=t,lease_until=clock_timestamp()+interval'45 seconds'where id;return t;
end$$;
create function public.outcome_run_job(p_token uuid)returns integer language plpgsql security definer set search_path=''as $$
declare state public.outcome_job_state;work record;v_opportunity public.paper_opportunities;v_call_id uuid;prior_id uuid;prior_finger text;payload jsonb;finger text;expiry timestamptz;cutoff timestamptz:=clock_timestamp();n integer:=0;
begin
 select *into state from public.outcome_job_state where id for update;
 if p_token is null or state.token is distinct from p_token or state.lease_until<=clock_timestamp()then raise exception'Outcome lease unavailable';end if;
 for work in select *from(
 select 0 kind,o.created_at stamp,o.id item_id,o.id opportunity,null::uuid account_id,null::uuid user_id,null::timestamptz expiry,1::bigint quantity from public.paper_opportunities o where o.side='buy'and o.created_at<=cutoff and o.signal->>'score'is not null and(o.signal->>'score')::numeric>=70 and(o.signal->>'coverage')::numeric=100 and(o.signal->>'stale')::boolean=false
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
end$$;

create function public.outcome_summary(p_rows jsonb)returns jsonb language sql immutable set search_path=''as $$
 with rows as(select value r from jsonb_array_elements(p_rows)),stats as(
 select count(*)filter(where r->>'status'='target')target,count(*)filter(where r->>'status'='stop')stop,count(*)filter(where r->>'status'='horizon')horizon,
 count(*)filter(where r->>'status'='pending')pending,count(*)filter(where r->>'status'='unfilled')unfilled,count(*)filter(where r->>'status'not in('target','stop','horizon','pending','unfilled'))incomplete,
 avg((r->>'grossReturnPct')::numeric)filter(where r->>'status'in('target','stop','horizon'))av from rows)
 select jsonb_build_object('counts',jsonb_build_object('target',target,'stop',stop,'horizon',horizon,'pending',pending,'unfilled',unfilled,'incomplete',incomplete),'mature',target+stop+horizon,'targetHitRate',case when target+stop+horizon>0 then round(target::numeric/(target+stop+horizon)*100,6)::text else null end,'averageGrossReturnPct',round(av,6)::text)from stats
$$;
create function public.outcome_read_scorecard(p_actor uuid,p_symbol text default null)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare rows jsonb;similar_rows jsonb;similar_result jsonb;reference public.outcome_calls;asof timestamptz;items jsonb;begin
 if not public.paper_active(p_actor)or(p_symbol is not null and p_symbol!~'^[A-Z0-9][A-Z0-9.-]{0,19}$')then raise exception'Outcome read denied';end if;
 if(select count(*)from public.outcome_calls where p_symbol is null or symbol=p_symbol)>10000 then raise exception'Complete scorecard exceeds safe bound';end if;
 select coalesce(jsonb_agg(coalesce(r.result,jsonb_build_object('status','pending'))),'[]'),max(r.evaluated_at)into rows,asof from public.outcome_calls c left join lateral(select result,evaluated_at from public.outcome_results where call_id=c.id order by created_at desc,id desc limit 1)r on true where p_symbol is null or c.symbol=p_symbol;
 select coalesce(jsonb_agg(item),'[]')into items from(select jsonb_build_object('id',c.id,'symbol',c.symbol,'createdAt',c.call_at,'status',coalesce(r.result->>'status','pending'),'entryDate',r.result->>'entryDate','exitDate',r.result->>'exitDate','grossReturnPct',r.result->>'grossReturnPct')item from public.outcome_calls c left join lateral(select result from public.outcome_results where call_id=c.id order by created_at desc,id desc limit 1)r on true where p_symbol is null or c.symbol=p_symbol order by c.call_at desc,c.id desc limit 50)bounded;
 if p_symbol is not null then
  select *into reference from public.outcome_calls where symbol=p_symbol order by call_at desc,id desc limit 1;
  if reference.sector is not null and reference.event_type is not null then
   if(select count(*)from public.outcome_calls where sector=reference.sector and event_type=reference.event_type and policy_version=reference.policy_version and call_at<reference.call_at)>10000 then raise exception'Complete cohort exceeds safe bound';end if;
   select coalesce(jsonb_agg(coalesce(r.result,jsonb_build_object('status','pending'))),'[]')into similar_rows from public.outcome_calls c left join lateral(select result from public.outcome_results where call_id=c.id and evaluated_at<=coalesce(asof,clock_timestamp())order by created_at desc,id desc limit 1)r on true where c.sector=reference.sector and c.event_type=reference.event_type and c.policy_version=reference.policy_version and c.call_at<reference.call_at;
   similar_result:=public.outcome_summary(similar_rows)||jsonb_build_object('sector',reference.sector,'eventType',reference.event_type,'before',reference.call_at);
  end if;
 end if;
 return public.outcome_summary(rows)||jsonb_build_object('asOf',asof,'policyVersion','eod-diagnostic-v1','similar',similar_result,'items',items);
end$$;

-- Attribute actual closed-lot net cash from actual fills and dated posted
-- corporate events, including correction ancestry. This is a read-only path.
create function public.outcome_actual_lot(p_proposal uuid,p_cutoff timestamptz)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare p public.paper_proposals;o public.paper_opportunities;d public.paper_decisions;buy_qty bigint;sold_qty bigint;buy_basis numeric;proceeds numeric;first_at timestamptz;last_at timestamptz;c public.paper_corporate_cash;held bigint;total_held bigint;absolute_credit numeric;share_credit numeric;floor_total numeric;remainder bigint;ordinal bigint;previous_credit numeric;dividends numeric:=0;values_by_event jsonb:='{}';status text;begin
 select *into p from public.paper_proposals where id=p_proposal;select *into o from public.paper_opportunities where id=p.opportunity_id;select *into d from public.paper_decisions where proposal_id=p.id;
 if o.side<>'buy'or d.action<>'approve'then return jsonb_build_object('status','unsupported');end if;
 select coalesce(sum(quantity),0),coalesce(sum(basis_minor),0),min(observed_at)into buy_qty,buy_basis,first_at from public.paper_fills where proposal_id=p.id and created_at<=p_cutoff;
 select coalesce(sum(f.quantity),0),coalesce(sum(f.gross_minor-f.fee_minor),0),max(f.observed_at)into sold_qty,proceeds,last_at from public.paper_fills f join public.paper_proposals x on x.id=f.proposal_id where x.lot_id=p.id and f.created_at<=p_cutoff;
 status:=case when buy_qty=0 then'unfilled'when sold_qty=buy_qty and(buy_qty=d.quantity or p.expires_at+interval'2 hours 2 minutes'<=p_cutoff or exists(select 1 from public.paper_order_events where proposal_id=p.id and kind in('filled','expired','canceled')and created_at<=p_cutoff))then'closed'when sold_qty>0 then'partial'else'open'end;
 if(select count(*)from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff)>1000 or(select count(*)from public.paper_proposals where account_id=p.account_id)>1000 then raise exception'Complete actual-lot history exceeds safe bound';end if;
 for c in select x.*from public.paper_corporate_cash x join public.paper_ledger l on l.account_id=p.account_id and l.event_key='corporate:'||x.id||':'||p.account_id where x.symbol=o.symbol and l.created_at<=p_cutoff and x.created_at<=p_cutoff order by x.created_at,x.id loop
  with holdings as(select b.id,greatest(0,coalesce((select sum(quantity)from public.paper_fills where proposal_id=b.id and observed_at<=c.cutoff_at and created_at<=p_cutoff),0)-coalesce((select sum(f.quantity)from public.paper_fills f join public.paper_proposals s on s.id=f.proposal_id where s.lot_id=b.id and f.observed_at<=c.cutoff_at and f.created_at<=p_cutoff),0))q from public.paper_proposals b join public.paper_opportunities op on op.id=b.opportunity_id where b.account_id=p.account_id and op.side='buy'and op.symbol=o.symbol)
  select coalesce(sum(q),0),coalesce(sum(floor(q*c.net_minor_per_share)),0),coalesce(max(q)filter(where id=p.id),0),count(*)filter(where q>0 and id<p.id)into total_held,floor_total,held,ordinal from holdings;
  absolute_credit:=floor(total_held*c.net_minor_per_share);remainder:=(absolute_credit-floor_total)::bigint;share_credit:=floor(held*c.net_minor_per_share)+case when held>0 and ordinal<remainder then 1 else 0 end;previous_credit:=0;
  if c.correction_of is not null then with recursive ancestry as(select id,correction_of from public.paper_corporate_cash where id=c.correction_of union all select x.id,x.correction_of from public.paper_corporate_cash x join ancestry a on a.correction_of=x.id)select coalesce(sum((values_by_event->>id::text)::numeric),0)into previous_credit from ancestry;end if;
  dividends:=dividends+share_credit-previous_credit;values_by_event:=values_by_event||jsonb_build_object(c.id::text,share_credit-previous_credit);
 end loop;
 return jsonb_build_object('status',status,'netPnlMinor',case when status='closed'then(proceeds-buy_basis+dividends)::text else null end,'quantity',buy_qty::text,'firstAt',first_at,'lastAt',last_at,'opportunityId',o.id);
end$$;
create function public.outcome_net_summary(p_rows jsonb)returns jsonb language sql immutable set search_path=''as $$
 with rows as(select(value->>'netPnlMinor')::numeric n from jsonb_array_elements(p_rows)where value->>'netPnlMinor'is not null),s as(select count(*)completed,count(*)filter(where n>0)wins,count(*)filter(where n<0)losses,count(*)filter(where n=0)breakeven,sum(n)total,avg(n)filter(where n>0)avwin,avg(-n)filter(where n<0)avloss from rows)
 select jsonb_build_object('completed',completed,'wins',wins,'losses',losses,'breakEven',breakeven,'netPnlMinor',total::text,'profitableHitRate',case when completed>0 then round(wins::numeric/completed*100,6)::text else null end,'averageWinLossRatio',case when avloss>0 and avwin is not null then round(avwin/avloss,6)::text else null end)from s
$$;
create function public.outcome_read_veto(p_actor uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare aid uuid;rows jsonb;approved_rows jsonb;overlap_rows jsonb;items jsonb;asof timestamptz;counts jsonb;approved_counts jsonb;begin
 if not public.paper_active(p_actor)then raise exception'Private outcome read denied';end if;
 select id into aid from public.paper_accounts where scope='mine'and user_id=p_actor;
 if(select count(*)from public.paper_proposals where account_id=aid)>1000 or(select count(*)from public.paper_proposals p join public.paper_accounts a on a.id=p.account_id where a.scope='shared')>1000 then raise exception'Complete veto history exceeds safe bound';end if;
 select coalesce(jsonb_agg(coalesce(r.result,jsonb_build_object('status',case when o.side='buy'then'pending'else'unsupported'end))),'[]'),max(r.evaluated_at)into rows,asof from public.paper_decisions d join public.paper_proposals p on p.id=d.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id left join lateral(select result,evaluated_at from public.outcome_veto_results where decision_id=d.id and account_id=aid and user_id=p_actor order by created_at desc,id desc limit 1)r on true where d.account_id=aid and d.action='reject';
 select jsonb_build_object('completed',count(*)filter(where value->>'status'='completed'),'pending',count(*)filter(where value->>'status'='pending'),'open',count(*)filter(where value->>'status'='open'),'partial',count(*)filter(where value->>'status'='partial'),'unfilled',count(*)filter(where value->>'status'='unfilled'),'incomplete',count(*)filter(where value->>'status'='incomplete'),'unsupportedExit',count(*)filter(where value->>'status'='unsupported'))into counts from jsonb_array_elements(rows);
 select coalesce(jsonb_agg(public.outcome_actual_lot(p.id,clock_timestamp())),'[]')into approved_rows from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id join public.paper_decisions d on d.proposal_id=p.id where p.account_id=aid and o.side='buy'and d.action='approve';
 select jsonb_build_object('closed',count(*)filter(where value->>'status'='closed'),'open',count(*)filter(where value->>'status'='open'),'partial',count(*)filter(where value->>'status'='partial'),'unfilled',count(*)filter(where value->>'status'='unfilled'))into approved_counts from jsonb_array_elements(approved_rows);
 select coalesce(jsonb_agg(public.outcome_actual_lot(p.id,clock_timestamp())),'[]')into overlap_rows from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id join public.paper_accounts a on a.id=p.account_id where a.scope='shared'and o.side='buy'and exists(select 1 from public.paper_proposals mine join public.paper_decisions rejection on rejection.proposal_id=mine.id where mine.account_id=aid and mine.opportunity_id=o.id and rejection.action='reject'and rejection.created_at<(select min(observed_at)from public.paper_fills where proposal_id=p.id));
 select coalesce(jsonb_agg(item),'[]')into items from(select jsonb_build_object('id',d.id,'symbol',o.symbol,'status',coalesce(r.result->>'status',case when o.side='buy'then'pending'else'unsupported'end),'entryDate',r.result->>'entryDate','exitDate',r.result->>'exitDate','quantity',r.result->>'quantity','netPnlMinor',r.result->>'netPnlMinor')item from public.paper_decisions d join public.paper_proposals p on p.id=d.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id left join lateral(select result from public.outcome_veto_results where decision_id=d.id and user_id=p_actor and account_id=aid order by created_at desc,id desc limit 1)r on true where d.account_id=aid and d.action='reject'order by d.created_at desc,d.id desc limit 50)bounded;
 return(public.outcome_net_summary(rows)-'completed')||jsonb_build_object('asOf',asof,'buyOnly',true,'counts',counts||(public.outcome_net_summary(rows)-array['completed','netPnlMinor','profitableHitRate','averageWinLossRatio']),'approved',public.outcome_net_summary(approved_rows)||approved_counts,'aiOverlap',public.outcome_net_summary(overlap_rows)||jsonb_build_object('closed',(public.outcome_net_summary(overlap_rows)->>'completed')::integer),'items',items);
end$$;

revoke all on function public.outcome_evaluate(uuid,timestamptz,timestamptz,bigint,timestamptz,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_event_type(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_claim_job() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_run_job(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_summary(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_read_scorecard(uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_actual_lot(uuid,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_net_summary(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.outcome_read_veto(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.outcome_claim_job() to service_role;
grant execute on function public.outcome_run_job(uuid) to service_role;
grant execute on function public.outcome_read_scorecard(uuid,text) to service_role;
grant execute on function public.outcome_read_veto(uuid) to service_role;
