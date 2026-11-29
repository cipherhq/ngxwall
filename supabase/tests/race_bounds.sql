-- Disposable only. History bounds are scoped and fail closed without truncation.
begin;
insert into auth.users(id)values('86100000-0000-4000-8000-000000000001'),('86100000-0000-4000-8000-000000000002'),('86100000-0000-4000-8000-000000000003');
insert into public.app_allowlist(user_id,email,role,status)values('86100000-0000-4000-8000-000000000001','bound-owner@synthetic.test','owner','active'),('86100000-0000-4000-8000-000000000002','bound-member@synthetic.test','member','active'),('86100000-0000-4000-8000-000000000003','bound-other@synthetic.test','member','active');
insert into public.paper_accounts(id,scope,user_id,opened_at)values('86100000-0000-4000-8000-000000000011','shared',null,((clock_timestamp()at time zone'Africa/Lagos')::date::text||'T09:00:00+01:00')::timestamptz),('86100000-0000-4000-8000-000000000012','mine','86100000-0000-4000-8000-000000000002',((clock_timestamp()at time zone'Africa/Lagos')::date::text||'T09:00:00+01:00')::timestamptz),('86100000-0000-4000-8000-000000000013','mine','86100000-0000-4000-8000-000000000003',((clock_timestamp()at time zone'Africa/Lagos')::date::text||'T09:00:00+01:00')::timestamptz);
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)select id,'race-bounds-opening:'||id,'opening',100000000 from public.paper_accounts where id in('86100000-0000-4000-8000-000000000011','86100000-0000-4000-8000-000000000012','86100000-0000-4000-8000-000000000013');
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)select '86100000-0000-4000-8000-000000000013','race-other-bound:'||n,'correction',0 from generate_series(1,2000)n;
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)select '86100000-0000-4000-8000-000000000012','race-own-bound:'||n,'correction',0 from generate_series(1,1999)n;
select public.race_read_sources('86100000-0000-4000-8000-000000000002','mine')->>'asOf' as scoped_read_succeeded;
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)values('86100000-0000-4000-8000-000000000012','race-own-bound:2000','correction',0);
insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',(clock_timestamp()at time zone'Africa/Lagos')::date,true)on conflict(market,calendar_date)do update set is_trading_day=true;
do $$declare token uuid;r jsonb;begin
 begin perform public.race_read_sources('86100000-0000-4000-8000-000000000002','mine');raise exception 'Oversized own history silently truncated';exception when raise_exception then if sqlerrm<>'Race book exceeds complete safe history bound'then raise;end if;end;
 -- The shared reader remains independent of both oversized private books.
 perform public.race_read_sources('86100000-0000-4000-8000-000000000002','shared');
 token:=public.race_claim_job('race:86101');r:=public.race_run_job('race:86101',token);
 if(r->>'processed')::int<>3 then raise exception 'Cursor failed to progress past oversized books';end if;
 if(clock_timestamp()at time zone'Africa/Lagos')::time>=time'16:00'and(r->>'blocked')::int<>2 then raise exception 'Unsafe oversized source processing';end if;
 if not exists(select 1 from public.race_work_cursor where name='accounts'and last_created='epoch')then raise exception 'Cursor did not finish bounded sweep';end if;
end$$;
rollback;
