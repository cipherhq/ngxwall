-- Synthetic records are transaction-local and rolled back. Disposable DB only.
begin;
-- The lightweight local template has a null auth.uid stub. Transaction-locally
-- model Supabase JWT identity for the RLS ownership proof, restored by rollback.
create or replace function auth.uid()returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
insert into auth.users(id)values('77000000-0000-4000-8000-000000000001'),('77000000-0000-4000-8000-000000000002'),('77000000-0000-4000-8000-000000000003'),('77000000-0000-4000-8000-000000000004');
insert into public.app_allowlist(user_id,email,role,status)values('77000000-0000-4000-8000-000000000001','portfolio-owner@synthetic.test','owner','active'),('77000000-0000-4000-8000-000000000002','portfolio-member@synthetic.test','member','active'),('77000000-0000-4000-8000-000000000003','portfolio-other@synthetic.test','member','active'),('77000000-0000-4000-8000-000000000004','portfolio-revoked@synthetic.test','member','revoked');
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','PORTTEST','NGN','Synthetic portfolio','Banking'),('NGX','PORTOTHER','NGN','Synthetic other',null),('NGX','PORTMISS','NGN','Synthetic unavailable',null);
insert into public.market_calendar(market,calendar_date,is_trading_day)select'NGX',(clock_timestamp()at time zone'Africa/Lagos')::date-i,true from generate_series(0,3)i on conflict(market,calendar_date)do update set is_trading_day=true;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url,imported_at)select'NGX',s,'NGN',(clock_timestamp()at time zone'Africa/Lagos')::date,case when s='PORTTEST'then 10.0051 else 9007199.1234 end,10000,'https://synthetic.test/portfolio-close',clock_timestamp()from unnest(array['PORTTEST','PORTOTHER'])s;
do $$declare u uuid:='77000000-0000-4000-8000-000000000002';owner_id uuid:='77000000-0000-4000-8000-000000000001';other_id uuid:='77000000-0000-4000-8000-000000000003';today text:=(clock_timestamp()at time zone'Africa/Lagos')::date::text;h uuid;closed_id uuid;c uuid;g uuid;v uuid;v2 uuid;v3 uuid;x jsonb;n integer;
begin
 x:=public.portfolio_read_state(u);if x->>'totalValue'is not null or x->'cash'<>'null'::jsonb then raise exception 'Empty cash silently initialized';end if;
 x:=public.portfolio_read_goal(u);if x->'markDates'<>'[]'::jsonb or x->>'cashAsOf'is not null or x->>'currentValue'is not null then raise exception 'Unknown current-mark provenance fabricated';end if;
 h:=public.portfolio_save_revision(u,'holding',jsonb_build_object('symbol','PORTTEST','quantity','3','totalCost','20.00','asOf',today,'expectedRevision',null));
 x:=public.portfolio_read_state(u);if x->>'totalValue'is not null or(x->'positions'->0->>'value')::numeric<>30.0153 then raise exception 'Position precision/cash prerequisite failed: %',x;end if;
 c:=public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','100.01','asOf',today,'expectedRevision',null));
 x:=public.portfolio_read_state(u);if(x->>'totalValue')::numeric<>130.0253 or(x->>'unrealizedPnl')::numeric<>10.0153 then raise exception 'Premature rounding or unrealized basis failed: %',x;end if;
 if jsonb_array_length(public.portfolio_read_state(owner_id)->'positions')<>0 then raise exception 'Owner read another private book';end if;
 perform public.portfolio_save_revision(other_id,'holding',jsonb_build_object('symbol','PORTOTHER','quantity','1000000000000','totalCost','500','asOf',today,'expectedRevision',null));
 x:=public.portfolio_read_state(other_id);if(x->'positions'->0->>'value')::numeric<>9007199123400000000.0000 then raise exception 'Large exact position lost precision';end if;
 if jsonb_array_length(public.portfolio_read_state(u)->'positions')<>1 then raise exception 'Cross-user position leak';end if;
 begin perform public.portfolio_save_revision(other_id,'holding',jsonb_build_object('symbol','PORTTEST','quantity','1','totalCost','0','asOf',today,'expectedRevision',h));raise exception 'Forged chain accepted';exception when raise_exception then if sqlerrm='Forged chain accepted'then raise;end if;end;
 begin perform public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','1','asOf',today,'expectedRevision',null));raise exception 'Stale cash accepted';exception when raise_exception then if sqlerrm='Stale cash accepted'then raise;end if;end;
 foreach x in array array[jsonb_build_object('amount','NaN','asOf',today,'expectedRevision',c),jsonb_build_object('amount','-1','asOf',today,'expectedRevision',c),jsonb_build_object('amount','1.001','asOf',today,'expectedRevision',c),jsonb_build_object('amount','1000000000000000.01','asOf',today,'expectedRevision',c),jsonb_build_object('amount','1','asOf','2099-01-01','expectedRevision',c)]loop
  begin perform public.portfolio_save_revision(u,'cash',x);raise exception 'Invalid money/date accepted';exception when raise_exception then if sqlerrm='Invalid money/date accepted'then raise;end if;end;
 end loop;
 closed_id:=public.portfolio_save_revision(u,'holding',jsonb_build_object('symbol','PORTTEST','quantity','0','totalCost','0','asOf','2026-01-01','expectedRevision',h));
 x:=public.portfolio_read_state(u);if x->'positions'->0->>'quantity'<>'0'or(x->>'totalValue')::numeric<>100.01 then raise exception 'Older asserted date resurrected holding';end if;
 h:=public.portfolio_save_revision(u,'holding',jsonb_build_object('symbol','PORTTEST','quantity','3','totalCost','20','asOf',today,'expectedRevision',closed_id));
 g:=public.portfolio_save_revision(u,'goal',jsonb_build_object('startValue','100','targetValue','200','startDate','2026-01-01','endDate','2027-12-31','expectedRevision',null));
 x:=public.portfolio_read_goal(u);if x->'markDates'<>jsonb_build_array(today)or x->>'cashAsOf'<>today or x->>'asOf'is null then raise exception 'Goal current-mark provenance missing';end if;
 if(x->>'progressPct')::numeric<>30.0253 or(x->>'remaining')::numeric<>69.9747 or x->>'valueChangePct'is not null then raise exception 'Goal progress/reference formula failed: %',x;end if;
 c:=public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','0','asOf',today,'expectedRevision',c));
 x:=public.portfolio_read_goal(u);if(x->>'progressPct')::numeric<>-69.9847 then raise exception 'Negative target progress clamped or wrong';end if;
 c:=public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','200','asOf',today,'expectedRevision',c));
 x:=public.portfolio_read_goal(u);if(x->>'progressPct')::numeric<>130.0153 or(x->>'remaining')::numeric<>0 then raise exception 'Above-target progress or remaining wrong';end if;
 c:=public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','100.01','asOf',today,'expectedRevision',c));
 if(clock_timestamp()at time zone'Africa/Lagos')::time>=time'16:00'then
  if not(x->>'captureAllowed')::boolean then raise exception 'Current exact-session capture blocked: %',x;end if;
  v:=public.portfolio_capture_goal(u,g,null);if public.portfolio_capture_goal(u,g,v)<>v then raise exception 'Stable capture not idempotent';end if;
  c:=public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','110.01','asOf',today,'expectedRevision',c));
  v2:=public.portfolio_capture_goal(u,g,v);if v2=v then raise exception 'Changed book did not append correction';end if;
  begin perform public.portfolio_capture_goal(u,g,v);raise exception 'Stale snapshot accepted';exception when raise_exception then if sqlerrm='Stale snapshot accepted'then raise;end if;end;
  c:=public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','100.01','asOf',today,'expectedRevision',c));
  v3:=public.portfolio_capture_goal(u,g,v2);if v3 in(v,v2)or(select correction_of from public.portfolio_goal_valuations where id=v3)<>v2 then raise exception 'A-B-A restored stale fingerprint instead of correction';end if;
  x:=public.portfolio_read_goal(u);if jsonb_array_length(x->'history')<>1 or x->>'snapshotRevision'<>v3::text then raise exception 'Correction leaf projection failed';end if;
  update public.market_calendar set is_trading_day=false where market='NGX'and calendar_date=today::date;
  x:=public.portfolio_read_goal(u);if jsonb_array_length(x->'history')<>0 or(x->>'captureAllowed')::boolean then raise exception 'Closed session remained eligible';end if;
  begin perform public.portfolio_capture_goal(u,g,v3);raise exception 'Closed session captured';exception when raise_exception then if sqlerrm='Closed session captured'then raise;end if;end;
  update public.market_calendar set is_trading_day=true where market='NGX'and calendar_date=today::date;
  if jsonb_array_length(public.portfolio_read_goal(u)->'history')<>1 then raise exception 'Reopened session history not restored';end if;
  perform public.portfolio_save_revision(u,'goal',jsonb_build_object('startValue','100','targetValue','300','startDate','2026-01-01','endDate','2027-12-31','expectedRevision',g));
  x:=public.portfolio_read_goal(u);if jsonb_array_length(x->'history')<>0 or x->>'snapshotRevision'is not null then raise exception 'Goal revisions mixed historical configurations';end if;
  begin perform public.portfolio_capture_goal(u,g,v3);raise exception 'Old goal capture accepted';exception when raise_exception then if sqlerrm='Old goal capture accepted'then raise;end if;end;
 end if;
 -- No supported current-session price means total unavailable, never priced-subset equity.
 perform public.portfolio_save_revision(u,'holding',jsonb_build_object('symbol','PORTMISS','quantity','1','totalCost','1','asOf',today,'expectedRevision',null));
 x:=public.portfolio_read_state(u);if x->>'totalValue'is not null or x->>'unrealizedPnl'is not null then raise exception 'Missing price silently omitted';end if;
 insert into public.market_eod_prices(market,symbol,currency,trade_date,close,source_url,imported_at)values('NGX','PORTMISS','NGN',today::date-2,100,'https://synthetic.test/stale',clock_timestamp());
 x:=public.portfolio_read_state(u);if x->>'totalValue'is not null or not exists(select 1 from jsonb_array_elements(x->'positions')p where p->>'symbol'='PORTMISS'and(p->>'stale')::boolean and p->>'tradeDate'=(today::date-2)::text)then raise exception 'Stale mark was summed or lost its date';end if;
 begin perform public.portfolio_read_state('77000000-0000-4000-8000-000000000004');raise exception 'Revoked read accepted';exception when raise_exception then if sqlerrm='Revoked read accepted'then raise;end if;end;
 begin update public.portfolio_holding_revisions set quantity=0 where id=h;raise exception 'History mutated';exception when raise_exception then if sqlerrm='History mutated'then raise;end if;end;
 if(select count(*)from public.paper_fills)<>0 then raise exception 'Manual portfolio created paper trade';end if;
end$$;
-- A known source date is not evidence of an eligible close. Keep the Portfolio
-- last-known date for Price unavailable, but never label it a Goal mark date.
insert into auth.users(id)values('77000000-0000-4000-8000-000000000005');
insert into public.app_allowlist(user_id,email,role,status)values('77000000-0000-4000-8000-000000000005','portfolio-invalid-date@synthetic.test','member','active');
insert into public.market_instruments(market,symbol,currency,name)values('NGX','PORTINVALID','NGN','Synthetic unverified close');
insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',(clock_timestamp()at time zone'Africa/Lagos')::date-1,false)on conflict(market,calendar_date)do update set is_trading_day=false;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,source_url,imported_at)values('NGX','PORTINVALID','NGN',(clock_timestamp()at time zone'Africa/Lagos')::date-1,123.4567,'https://synthetic.test/unverified-date',clock_timestamp());
do $$declare u uuid:='77000000-0000-4000-8000-000000000005';today text:=(clock_timestamp()at time zone'Africa/Lagos')::date::text;s jsonb;g jsonb;begin
 perform public.portfolio_save_revision(u,'holding',jsonb_build_object('symbol','PORTINVALID','quantity','1','totalCost','100','asOf',today,'expectedRevision',null));
 perform public.portfolio_save_revision(u,'cash',jsonb_build_object('amount','0','asOf',today,'expectedRevision',null));
 s:=public.portfolio_read_state(u);g:=public.portfolio_read_goal(u);
 if s->'positions'->0->>'price'is not null or s->'positions'->0->>'value'is not null or s->'positions'->0->>'tradeDate'<>(today::date-1)::text or s->>'totalValue'is not null then raise exception 'Unavailable mark lost last-known date or fabricated value';end if;
 if g->'markDates'<>'[]'::jsonb or g->>'currentValue'is not null then raise exception 'Known invalid source date labelled as eligible Goal close';end if;
end$$;
-- Browser roles and restricted agents cannot read, mutate or invoke private RPCs.
do $$declare t text;r text;f record;begin
 foreach t in array array['portfolio_holding_revisions','portfolio_cash_revisions','portfolio_goal_revisions','portfolio_goal_valuations']loop
  if not(select relrowsecurity from pg_class where oid=('public.'||t)::regclass)then raise exception 'RLS missing';end if;
  foreach r in array array['anon','authenticated','service_role','ai_proposer','auto_approver']loop if has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')then raise exception 'Private raw history privilege % %',r,t;end if;end loop;
 end loop;
 for f in select oid,proname,proconfig from pg_proc where pronamespace='public'::regnamespace and proname like 'portfolio_%'loop
  if f.proconfig is null then raise exception 'Unsafe helper search path';end if;
  foreach r in array array['anon','authenticated','ai_proposer','auto_approver']loop if has_function_privilege(r,f.oid,'EXECUTE')then raise exception 'Exposed private function %',f.proname;end if;end loop;
 end loop;
end$$;
set local role authenticated;
do $$begin begin perform public.portfolio_read_state('77000000-0000-4000-8000-000000000003');raise exception 'Authenticated forged actor RPC';exception when insufficient_privilege then null;end;end$$;
reset role;
-- Prove row ownership as defense in depth under a disposable temporary SELECT grant.
grant select on public.portfolio_holding_revisions to authenticated;
select set_config('request.jwt.claim.sub','77000000-0000-4000-8000-000000000002',true);
set local role authenticated;
do $$begin if exists(select 1 from public.portfolio_holding_revisions where user_id<>'77000000-0000-4000-8000-000000000002')or(select count(*)from public.portfolio_holding_revisions)=0 then raise exception 'Per-user RLS does not isolate member';end if;end$$;
reset role;
select set_config('request.jwt.claim.sub','77000000-0000-4000-8000-000000000001',true);
set local role authenticated;
do $$begin if exists(select 1 from public.portfolio_holding_revisions)then raise exception 'Owner RLS widened private access';end if;end$$;
reset role;
rollback;
