-- Disposable only. Every synthetic source and book fixture is rolled back.
begin;
insert into auth.users(id)values('86000000-0000-4000-8000-000000000001'),('86000000-0000-4000-8000-000000000002'),('86000000-0000-4000-8000-000000000003'),('86000000-0000-4000-8000-000000000004');
insert into public.app_allowlist(user_id,email,role,status)values('86000000-0000-4000-8000-000000000001','race-owner@synthetic.test','owner','active'),('86000000-0000-4000-8000-000000000002','race-member@synthetic.test','member','active'),('86000000-0000-4000-8000-000000000003','race-other@synthetic.test','member','active'),('86000000-0000-4000-8000-000000000004','race-revoked@synthetic.test','member','revoked');
select public.paper_initialize('86000000-0000-4000-8000-000000000001','shared');
select public.paper_initialize('86000000-0000-4000-8000-000000000002','mine');
select public.paper_initialize('86000000-0000-4000-8000-000000000003','mine');
-- A genuine current-session fixture, distinct from preserved pre-opening legacy dates.
insert into auth.users(id)values('86000000-0000-4000-8000-000000000005');
insert into public.app_allowlist(user_id,email,role,status)values('86000000-0000-4000-8000-000000000005','race-book@synthetic.test','member','active');
insert into public.paper_accounts(id,scope,user_id,opened_at)values('86000000-0000-4000-8000-000000000015','mine','86000000-0000-4000-8000-000000000005',((clock_timestamp()at time zone'Africa/Lagos')::date::text||'T09:00:00+01:00')::timestamptz);
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)values('86000000-0000-4000-8000-000000000015','race-fixture-opening','opening',100000000);
insert into public.paper_valuations(account_id,equity_minor,trade_date)values('86000000-0000-4000-8000-000000000015',100000000,(clock_timestamp()at time zone'Africa/Lagos')::date-1);
insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',(clock_timestamp()at time zone'Africa/Lagos')::date,true)on conflict(market,calendar_date)do update set is_trading_day=true;
do $$declare t text;r text;f record;member uuid:='86000000-0000-4000-8000-000000000002';owner uuid:='86000000-0000-4000-8000-000000000001';x jsonb;b jsonb;firstid uuid;secondid uuid;token uuid;
begin
 foreach t in array array['race_benchmarks','race_valuations','race_job_claims','race_work_cursor']loop
  if not(select relrowsecurity from pg_class where oid=('public.'||t)::regclass)then raise exception 'RLS missing %',t;end if;
  foreach r in array array['anon','authenticated','ai_proposer','auto_approver']loop if has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')then raise exception 'Open race table % %',r,t;end if;end loop;
  if has_table_privilege('service_role','public.'||t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')then raise exception 'Service mutation %',t;end if;
 end loop;
 for f in select oid,proconfig from pg_proc where pronamespace='public'::regnamespace and proname like 'race_%'loop
  foreach r in array array['anon','authenticated','ai_proposer','auto_approver']loop if has_function_privilege(r,f.oid,'EXECUTE')then raise exception 'RPC exposed %',f.oid::regprocedure;end if;end loop;
  if f.proconfig is null then raise exception 'Unsafe search path';end if;
 end loop;
 x:=public.race_read_sources(member,'shared');if jsonb_array_length(x->'accounts')<>1 or x->'accounts'->0->>'scope'<>'shared' then raise exception 'Private data shared';end if;
 x:=public.race_read_sources(owner,'mine');if jsonb_array_length(x->'accounts')<>1 then raise exception 'Owner read another private account';end if;
 x:=public.race_read_sources(member,'mine');if jsonb_array_length(x->'accounts')<>2 then raise exception 'Missing personal comparison';end if;
 if jsonb_typeof(x->'accounts'->0->'snapshot'->'equityMinor')not in('string','null')then raise exception 'Unsafe numeric boundary';end if;
 begin perform public.race_read_sources('86000000-0000-4000-8000-000000000004','shared');raise exception 'Revoked read accepted';exception when raise_exception then if sqlerrm='Revoked read accepted'then raise;end if;end;
 begin perform public.race_read_sources('86000000-0000-4000-8000-000000000099','shared');raise exception 'Outsider accepted';exception when raise_exception then if sqlerrm='Outsider accepted'then raise;end if;end;
 b:=jsonb_build_object('series','ngx_asi','date','2026-11-27','value','123456.123456789012','publisher','NGX','convention','official_price_index','sourceUrl','https://ngxgroup.com/fixture');
 begin perform public.race_save_benchmark(member,b);raise exception 'Member wrote benchmark';exception when raise_exception then if sqlerrm='Member wrote benchmark'then raise;end if;end;
 firstid:=public.race_save_benchmark(owner,b);
 secondid:=public.race_save_benchmark(owner,b||jsonb_build_object('value','123457','correctionOf',firstid));
 begin perform public.race_save_benchmark(owner,b||jsonb_build_object('correctionOf',firstid));raise exception 'Correction fork accepted';exception when raise_exception then if sqlerrm='Correction fork accepted'then raise;end if;end;
 begin perform public.race_save_benchmark(owner,b||jsonb_build_object('date','2026-11-26','correctionOf',secondid));raise exception 'Cross-date correction accepted';exception when raise_exception then if sqlerrm='Cross-date correction accepted'then raise;end if;end;
 foreach t in array array['http://ngxgroup.com/a','https://ngxgroup.com.evil.test/a','https://user@ngxgroup.com/a','https://ngxgroup.com:443/a']loop
  begin perform public.race_save_benchmark(owner,b||jsonb_build_object('date','2026-11-26','sourceUrl',t));raise exception 'Unofficial URL accepted';exception when raise_exception then if sqlerrm='Unofficial URL accepted'then raise;end if;end;
 end loop;
 begin perform public.race_save_benchmark(owner,b||jsonb_build_object('date','2099-01-01'));raise exception 'Future observation accepted';exception when raise_exception then if sqlerrm='Future observation accepted'then raise;end if;end;
 begin perform public.race_save_benchmark(owner,b||jsonb_build_object('series','ng_tbill_364_net','publisher','DMO','sourceUrl','https://dmo.gov.ng/a','convention','yield'));raise exception 'Yield accepted as total return';exception when raise_exception then if sqlerrm='Yield accepted as total return'then raise;end if;end;
 if jsonb_array_length(public.race_benchmark_setup(owner))<>1 then raise exception 'Correction double counted';end if;
 token:=public.race_claim_job('race:86001');if token is null or public.race_claim_job('race:86001')is not null then raise exception 'Duplicate claim';end if;
 begin perform public.race_run_job('race:86001',gen_random_uuid());raise exception 'Invalid fence accepted';exception when raise_exception then if sqlerrm='Invalid fence accepted'then raise;end if;end;
 perform public.race_run_job('race:86001',token);
 if public.race_claim_job('race:86001')is not null then raise exception 'Completed job reclaimed';end if;
 if (clock_timestamp()at time zone'Africa/Lagos')::time>=time'16:00'then
  if(select count(*)from public.race_valuations where account_id='86000000-0000-4000-8000-000000000015')<>1 then raise exception 'Current genuine fixture valuation missing';end if;
  token:=public.race_claim_job('race:86002');perform public.race_run_job('race:86002',token);
  if(select count(*)from public.race_valuations where account_id='86000000-0000-4000-8000-000000000015')<>1 then raise exception 'Duplicate valuation';end if;
  insert into public.paper_ledger(account_id,event_key,kind,cash_minor)values('86000000-0000-4000-8000-000000000015','race-fixture-correction','correction',-10000);
  token:=public.race_claim_job('race:86003');perform public.race_run_job('race:86003',token);
  if(select count(*)from public.race_valuations where account_id='86000000-0000-4000-8000-000000000015')<>2 or not exists(select 1 from public.race_valuations where account_id='86000000-0000-4000-8000-000000000015'and correction_of is not null and equity_minor=99990000)then raise exception 'Source correction not appended';end if;
 end if;

 if exists(select 1 from public.race_valuations v join public.paper_accounts a on a.id=v.account_id where(v.session_date::text||'T16:00:00+01:00')::timestamptz<a.opened_at)then raise exception 'Preopening valuation';end if;
 begin update public.race_benchmarks set value=1 where id=firstid;raise exception 'Immutable benchmark changed';exception when raise_exception then if sqlerrm='Immutable benchmark changed'then raise;end if;end;
end$$;
set local role service_role;
do $$begin begin delete from public.race_benchmarks;raise exception 'Service deleted history';exception when insufficient_privilege then null;end;end$$;
reset role;
set local role anon;
do $$begin begin perform *from public.race_benchmarks;raise exception 'Anon read';exception when insufficient_privilege then null;end;end$$;
reset role;
rollback;
