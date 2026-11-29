-- Synthetic, rolled-back fixtures only; never run against production.
begin;
insert into auth.users(id)values('96000000-0000-4000-8000-000000000001'),('96000000-0000-4000-8000-000000000002'),('96000000-0000-4000-8000-000000000003');
insert into public.app_allowlist(user_id,email,role,status)values('96000000-0000-4000-8000-000000000001','outcome-owner@synthetic.test','owner','active'),('96000000-0000-4000-8000-000000000002','outcome-member@synthetic.test','member','active'),('96000000-0000-4000-8000-000000000003','outcome-other@synthetic.test','member','active');
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','OUTTEST','NGN','Synthetic outcome','Banking'),('NGX','OUTHORIZON','NGN','Synthetic horizon','Banking');
insert into public.paper_execution_policies(id,actor_id,effective_date,policy,created_at)values('96100000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000001','2026-01-01','{"slippageBps":0,"buy":{"components":[{"name":"fixture","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sell":{"components":[{"name":"fixture","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sourceUrl":"https://synthetic.test/fees","limitSourceUrl":"https://synthetic.test/limits","limitEffectiveDate":"2026-01-01","lowerLimitPct":10,"upperLimitPct":10,"exceptions":[]}','2026-01-01');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url,imported_at)values
('NGX','OUTTEST','NGN','2026-09-25',100,1000,'https://synthetic.test/close','2026-09-25T16:00Z'),
('NGX','OUTTEST','NGN','2026-09-28',99,1000,'https://synthetic.test/close','2026-09-28T16:00Z'),
('NGX','OUTTEST','NGN','2026-09-29',109,1000,'https://synthetic.test/close','2026-09-29T16:00Z'),
('NGX','OUTTEST','NGN','2026-09-30',111,200,'https://synthetic.test/close','2026-09-30T16:00Z'),
('NGX','OUTTEST','NGN','2026-10-02',100,800,'https://synthetic.test/close','2026-10-02T16:00Z');
-- 99 ->109 exceeds a ten-percent daily band; fix this fixture policy to allow
-- the actual diagnostic path while still exercising configured bounds below.
set local session_replication_role=replica;
update public.paper_execution_policies set policy=jsonb_set(jsonb_set(policy,'{lowerLimitPct}','20'),'{upperLimitPct}','20')where id='96100000-0000-4000-8000-000000000001';
set local session_replication_role=origin;
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at)values
('96200000-0000-4000-8000-000000000001',repeat('a',64),'OUTTEST','buy','satellite','Banking','2026-09-25',100,90,110,130,'{"score":80,"coverage":100,"stale":false,"evidence":[]}',public.paper_defaults(),0,'96100000-0000-4000-8000-000000000001','2026-09-25T16:00Z');
do $$declare d jsonb;begin
 d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-10-02T18:00Z',false);
 if d->>'status'<>'target'or d->>'entryDate'<>'2026-09-28'or d->>'exitDate'<>'2026-09-30'or(d->>'grossReturnPct')::numeric<>round((111::numeric/99-1)*100,10)then raise exception'Raw-close target diagnostic failed: %',d;end if;
 d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-10-02T18:00Z',true);
 if d->>'status'<>'completed'or d->>'quantity'<>'100'or d->>'unfilledQuantity'<>'400'or d->>'netPnlMinor'<>'11880'or jsonb_array_length(d->'events')<>3 or d->>'exitDate'<>'2026-10-02'then raise exception'Independent cap/latched partial exit failed: %',d;end if;
 if(select count(*)from public.paper_fills)<>0 or(select count(*)from public.paper_ledger)<>0 then raise exception'Counterfactual mutated real books';end if;
end$$;

-- Completed and future-pending histories cannot pin the bounded scan forever.
insert into public.paper_opportunities(fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at)
select md5('cursor:'||n)||md5('outcome:'||n),symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,case when n<=100 then'2026-09-25T16:00Z'::timestamptz+n*interval'1 second'else'2026-11-28T16:00Z'::timestamptz+n*interval'1 second'end from public.paper_opportunities cross join generate_series(1,201)n where id='96200000-0000-4000-8000-000000000001';
do $$declare n integer;token uuid;stale uuid;before_count integer;begin
 for i in 1..3 loop update public.outcome_job_state set last_finished=null;token:=public.outcome_claim_job();n:=public.outcome_run_job(token);end loop;
 if(select count(*)from public.outcome_calls)<>202 or(select count(*)from public.outcome_results)<>202 then raise exception'Bounded work failed to reach call202';end if;
 if not exists(select 1 from public.outcome_calls c join public.paper_opportunities o on o.id=c.opportunity_id where o.fingerprint=md5('cursor:201')||md5('outcome:201'))then raise exception'New work starved behind completed and pending';end if;
 update public.outcome_job_state set last_finished=null;stale:=public.outcome_claim_job();update public.outcome_job_state set lease_until=clock_timestamp()-interval'1 second';token:=public.outcome_claim_job();
 begin perform public.outcome_run_job(stale);raise exception'Stale worker admitted';exception when raise_exception then if sqlerrm='Stale worker admitted'then raise;end if;end;
 select count(*)into before_count from public.outcome_results;perform public.outcome_run_job(token);if(select count(*)from public.outcome_results)<>before_count then raise exception'Replay duplicated immutable results';end if;
end$$;
rollback;
