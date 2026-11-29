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
-- Pending entry, open held position and a latched partial exit are distinct.
do $$begin
 if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-09-28T14:00Z',true)->>'status'<>'pending'then raise exception'Pending entry mislabeled';end if;
 if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-09-29T18:00Z',true)->>'status'<>'open'then raise exception'Open hypothetical mislabeled';end if;
 if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-09-30T18:00Z',true)->>'status'<>'partial'then raise exception'Partial hypothetical mislabeled';end if;
end$$;
-- An already known close, late first-entry import, and a missing earlier path
-- observation must never be replaced by a later favorable close.
savepoint evidence;
set local session_replication_role=replica;
update public.market_eod_prices set imported_at='2026-09-28T17:02:01Z'where symbol='OUTTEST'and trade_date='2026-09-28';
set local session_replication_role=origin;
do $$begin if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-10-02T18:00Z',false)->>'status'<>'incomplete'then raise exception'Late first-entry import admitted';end if;end$$;
rollback to evidence;
savepoint missing;
set local session_replication_role=replica;
delete from public.market_eod_prices where symbol='OUTTEST'and trade_date='2026-09-29';
set local session_replication_role=origin;
do $$begin if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-10-02T18:00Z',false)->>'status'<>'incomplete'then raise exception'Missing path skipped to target';end if;end$$;
rollback to missing;
savepoint bound;
set local session_replication_role=replica;
update public.market_eod_prices set close=90 where symbol='OUTTEST'and trade_date='2026-09-28';
set local session_replication_role=origin;
do $$begin if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-10-02T18:00Z',false)->>'status'<>'unfilled'then raise exception'Entry at frozen stop admitted';end if;end$$;
rollback to bound;
-- Later EOD equality/stop outcomes remain distinct from entry rejection.
savepoint later_stop;
set local session_replication_role=replica;
update public.market_eod_prices set close=90 where symbol='OUTTEST'and trade_date='2026-09-29';
set local session_replication_role=origin;
do $$declare d jsonb;begin d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-10-02T18:00Z',false);if d->>'status'<>'stop'or d->>'exitDate'<>'2026-09-29'then raise exception'Equality at later EOD stop failed: %',d;end if;end$$;
rollback to later_stop;
savepoint zero_volume;
set local session_replication_role=replica;
update public.market_eod_prices set volume=0 where symbol='OUTTEST'and trade_date='2026-09-29';
set local session_replication_role=origin;
do $$begin if public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-10-02T18:00Z',false)->>'status'<>'incomplete'then raise exception'Zero-volume path admitted';end if;end$$;
rollback to zero_volume;
-- Horizon: retain every required close and choose first session on/after day56.
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url,imported_at)select'NGX','OUTHORIZON','NGN',calendar_date,100,1000,'https://synthetic.test/close',(calendar_date::text||'T16:00Z')::timestamptz from public.market_calendar where market='NGX'and is_trading_day and calendar_date between'2026-09-25'and'2026-11-24';
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at)select'96200000-0000-4000-8000-000000000002',repeat('b',64),'OUTHORIZON',side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at from public.paper_opportunities where id='96200000-0000-4000-8000-000000000001';
do $$declare d jsonb;begin d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000002','2026-09-25T16:00Z','2026-09-28T15:00Z',1,'2026-11-24T18:00Z',false);if d->>'status'<>'horizon'or d->>'exitDate'<>'2026-11-23'or(d->>'grossReturnPct')::numeric<>0 then raise exception'Exact56day horizon failed: %',d;end if;end$$;
-- Cash entitlements and both generations of correction remain in isolated proof.
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-01',1,1,0,'record_date','https://synthetic.test/dividend','2026-09-29');
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,correction_of,created_at)values('96300000-0000-4000-8000-000000000002','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-01',2,2,0,'record_date','https://synthetic.test/correction','96300000-0000-4000-8000-000000000001','2026-10-01'),('96300000-0000-4000-8000-000000000003','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-02',.5,.5,0,'record_date','https://synthetic.test/correction2','96300000-0000-4000-8000-000000000002','2026-10-02');
do $$declare d jsonb;begin d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-10-02T18:00Z',true);if d->>'netPnlMinor'<>'11930'or jsonb_array_length(d->'corporate')<>3 then raise exception'Correction ancestry cash attribution failed: %',d;end if;end$$;
-- The job creates exactly one call identity per opportunity, records immutable
-- revisions, and its shared serialization never contains private history.
do $$declare t uuid;n integer;d jsonb;begin
 t:=public.outcome_claim_job();n:=public.outcome_run_job(t);if n<>2 then raise exception'Unexpected job batch %',n;end if;
 if(select count(*)from public.outcome_calls)<>2 or(select count(*)from public.outcome_results)<>2 then raise exception'Call identity failed';end if;
 d:=public.outcome_read_scorecard('96000000-0000-4000-8000-000000000002',null);if(d->>'mature')::integer<>2 or d::text like'%account_id%'or d::text like'%user_id%'then raise exception'Shared scorecard mismatch';end if;
 set local timezone='UTC';update public.outcome_job_state set last_finished=null;t:=public.outcome_claim_job();perform public.outcome_run_job(t);
 if(select count(*)from public.outcome_results)<>2 then raise exception'Unchanged replay appended duplicate results';end if;
end$$;
-- A source/calendar correction may return to an earlier identical result;
-- append a new superseding revision rather than leaving a stale projection.
select public.market_set_holiday('2026-09-29',true,'Synthetic closure correction');
update public.outcome_job_state set last_finished=null;
select public.outcome_run_job(public.outcome_claim_job());
select public.market_set_holiday('2026-09-29',false,'Synthetic closure correction reversed');
update public.outcome_job_state set last_finished=null;
select public.outcome_run_job(public.outcome_claim_job());
do $$begin if(select count(*)from public.outcome_results r join public.outcome_calls c on c.id=r.call_id where c.opportunity_id='96200000-0000-4000-8000-000000000001')<>3 then raise exception'Reverted-input correction did not append complete lineage';end if;end$$;
rollback;
