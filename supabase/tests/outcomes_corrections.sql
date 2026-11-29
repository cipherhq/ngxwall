-- Synthetic, rolled-back fixtures only; never run against production.
begin;
-- Fixture-only reset of the disposable activation stop; production stays stopped.
update public.outcome_job_state set token=null,lease_until=null,last_finished=null;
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

-- Actual private decisions and actual approved fills are separate from shadow books.
insert into public.paper_accounts(id,scope,user_id,opened_at)values('96400000-0000-4000-8000-000000000001','shared',null,'2026-09-25'),('96400000-0000-4000-8000-000000000002','mine','96000000-0000-4000-8000-000000000002','2026-09-25'),('96400000-0000-4000-8000-000000000003','mine','96000000-0000-4000-8000-000000000003','2026-09-25');
set local session_replication_role=replica;
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at)select'96200000-0000-4000-8000-000000000003',repeat('c',64),symbol,'sell',bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at from public.paper_opportunities where id='96200000-0000-4000-8000-000000000001';
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)select('96500000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('96400000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'96200000-0000-4000-8000-000000000001',case when n=1 then 10 else 500 end,public.paper_defaults(),0,'{}','2026-09-28T15:00Z','2026-09-25T16:00Z'from generate_series(1,3)n;
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)select('96600000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('96500000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,('96400000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,case when n=1 then null else('96000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid end,case when n=1 then'approve'else'reject'end,case when n=1 then 10 else 0 end,'2026-09-25T16:01Z'from generate_series(1,3)n;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,lot_id,expires_at,created_at)values('96500000-0000-4000-8000-000000000004','96400000-0000-4000-8000-000000000001','96200000-0000-4000-8000-000000000003',10,public.paper_defaults(),0,'{}','96500000-0000-4000-8000-000000000001','2026-10-01T15:00Z','2026-09-29T16:00Z'),('96500000-0000-4000-8000-000000000005','96400000-0000-4000-8000-000000000002','96200000-0000-4000-8000-000000000003',10,public.paper_defaults(),0,'{}','96500000-0000-4000-8000-000000000002','2026-10-01T15:00Z','2026-09-29T16:00Z');
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values('96600000-0000-4000-8000-000000000004','96500000-0000-4000-8000-000000000004','96400000-0000-4000-8000-000000000001',null,'approve',10,'2026-09-29T16:01Z'),('96600000-0000-4000-8000-000000000005','96500000-0000-4000-8000-000000000005','96400000-0000-4000-8000-000000000002','96000000-0000-4000-8000-000000000002','reject',0,'2026-09-29T16:01Z');
insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor,created_at)values('96700000-0000-4000-8000-000000000001','96500000-0000-4000-8000-000000000001','96400000-0000-4000-8000-000000000001','96600000-0000-4000-8000-000000000001','OUTTEST','2026-09-28','2026-09-28T15:00Z',10,99,99000,99,99099,'2026-09-28T16:00Z'),('96700000-0000-4000-8000-000000000004','96500000-0000-4000-8000-000000000004','96400000-0000-4000-8000-000000000001','96600000-0000-4000-8000-000000000004','OUTTEST','2026-09-30','2026-09-30T15:00Z',10,111,111000,111,99099,'2026-09-30T16:00Z');
set local session_replication_role=origin;
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000001','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-01',1,1,0,'record_date','https://synthetic.test/dividend','2026-09-29');
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,correction_of,created_at)values('96300000-0000-4000-8000-000000000002','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-01',2,2,0,'record_date','https://synthetic.test/correction','96300000-0000-4000-8000-000000000001','2026-10-01'),('96300000-0000-4000-8000-000000000003','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-02',.5,.5,0,'record_date','https://synthetic.test/correction2','96300000-0000-4000-8000-000000000002','2026-10-02');
insert into public.paper_ledger(account_id,event_key,kind,symbol,cash_minor,created_at)select'96400000-0000-4000-8000-000000000001','corporate:'||id||':96400000-0000-4000-8000-000000000001',case when correction_of is null then'dividend'else'correction'end,'OUTTEST',case when id::text like'%000001'then 10 when id::text like'%000002'then 10 else-15 end,created_at from public.paper_corporate_cash where symbol='OUTTEST';
do $$declare d jsonb;ai jsonb;begin
 perform public.outcome_run_job(public.outcome_claim_job());
 d:=public.outcome_read_veto('96000000-0000-4000-8000-000000000002');
 if d->'counts'->>'completed'<>'1'or d->'counts'->>'unsupportedExit'<>'1'or d->>'netPnlMinor'<>'11930'or d->'aiOverlap'->>'closed'<>'1'or d->'aiOverlap'->>'netPnlMinor'<>'11795'then raise exception'Private counterfactual/AI actual attribution incorrect: %',d;end if;
 ai:=public.outcome_actual_lot('96500000-0000-4000-8000-000000000001',clock_timestamp());if ai->>'status'<>'closed'or ai->>'netPnlMinor'<>'11795'then raise exception'Actual closed-lot fee-inclusive net mismatch: %',ai;end if;
 if(select count(*)from public.paper_fills)<>2 or(select count(*)from public.paper_ledger)<>3 then raise exception'Outcome processing mutated real books';end if;
 if d::text like'%96000000-0000-4000-8000-000000000003%'or d::text like'%96600000-0000-4000-8000-000000000003%'then raise exception'Private other-account data leaked';end if;
 d:=public.outcome_read_veto('96000000-0000-4000-8000-000000000001');if d->'counts'->>'completed'<>'0'or jsonb_array_length(d->'items')<>0 then raise exception'Owner read another user private data';end if;
end$$;

-- First eligible Monday close has its own Monday 18:02 WAT import deadline,
-- even if a Monday-created proposal/rejection expires on Tuesday's close.
savepoint first_session;
set local session_replication_role=replica;
update public.market_eod_prices set imported_at='2026-09-28T17:02:01Z'where symbol='OUTTEST'and trade_date='2026-09-28';
set local session_replication_role=origin;
do $$declare d jsonb;begin
 d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-28T10:00Z','2026-09-29T15:00Z',500,'2026-09-28T17:03Z',true);
 if d->>'status'<>'incomplete'then raise exception'Later expiry extended first-session import deadline: %',d;end if;
 d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-28T10:00Z','2026-09-29T15:00Z',1,'2026-09-28T17:02Z',false);
 if d->>'status'<>'incomplete'then raise exception'Missing first close remained pending after own session deadline: %',d;end if;
end$$;
set local session_replication_role=replica;
update public.market_eod_prices set imported_at='2026-09-28T17:02Z'where symbol='OUTTEST'and trade_date='2026-09-28';
set local session_replication_role=origin;
do $$declare d jsonb;begin
 d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-28T10:00Z','2026-09-29T15:00Z',500,'2026-09-28T17:02Z',true);
 if d->>'status'<>'open'or d->>'entryDate'<>'2026-09-28'then raise exception'Exact first-session deadline rejected verified close: %',d;end if;
end$$;
rollback to first_session;
-- The shadow book mirrors strict-before entitlement at both entry and exit.
savepoint shadow_entry_boundary;
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000009','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-28T15:00Z','2026-10-02',1,1,0,'record_date','https://synthetic.test/entry-equality','2026-10-02');
do $$declare d jsonb;begin d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-10-02T18:00Z',true);if d->>'netPnlMinor'<>'11930'or d->'corporate'->-1->>'held'<>'0'then raise exception'Entry exactly at entitlement cutoff was credited: %',d;end if;end$$;
rollback to shadow_entry_boundary;
savepoint shadow_exit_boundary;
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000009','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-30T15:00Z','2026-10-02',1,1,0,'record_date','https://synthetic.test/exit-equality','2026-10-02');
do $$declare d jsonb;begin d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-10-02T18:00Z',true);if d->>'netPnlMinor'<>'12030'or d->'corporate'->-1->>'held'<>'100'then raise exception'Exit exactly at entitlement cutoff removed prior holding: %',d;end if;end$$;
rollback to shadow_exit_boundary;
-- A correction can move its cutoff before entry: it must still reverse the
-- earlier entitlement. Dropping it from the event scan invents retained cash.
savepoint moved_cutoff;
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000009','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-29T12:00Z','2026-10-02',1,1,0,'record_date','https://synthetic.test/original-cutoff','2026-10-02T05:00Z');
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,correction_of,created_at)values('96300000-0000-4000-8000-000000000010','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-27T12:00Z','2026-10-02',1,1,0,'record_date','https://synthetic.test/moved-before-entry','96300000-0000-4000-8000-000000000009','2026-10-02T06:00Z');
do $$declare d jsonb;begin
 d:=public.outcome_evaluate('96200000-0000-4000-8000-000000000001','2026-09-25T16:00Z','2026-09-28T15:00Z',500,'2026-10-02T18:00Z',true);
 if d->>'netPnlMinor'<>'11930'or d->'corporate'->-1->>'creditMinor'<>'-100'or d->'corporate'->-1->>'held'<>'0'then raise exception'Correction before entry failed to reverse prior credited cash: %',d;end if;
end$$;
update public.outcome_job_state set last_finished=null;
select public.outcome_run_job(public.outcome_claim_job());
do $$declare d jsonb;begin
 d:=public.outcome_read_veto('96000000-0000-4000-8000-000000000002');
 if d->>'netPnlMinor'<>'11930'or(select count(*)from public.outcome_veto_results where decision_id='96600000-0000-4000-8000-000000000002')<>2 or not exists(select 1 from public.outcome_veto_results where decision_id='96600000-0000-4000-8000-000000000002'and supersedes is not null)then raise exception'Corrected source did not append an effective immutable veto revision';end if;
end$$;
rollback to moved_cutoff;
-- Actual attribution must match paper_post_corporate_cash's strictly earlier
-- observed fills, including entry/exit exactly at the entitlement cutoff.
savepoint actual_entry_boundary;
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000009','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-28T15:00Z','2026-10-02',1,1,0,'record_date','https://synthetic.test/actual-entry-equality','2026-10-02');
select public.paper_post_corporate_cash();
do $$declare d jsonb;begin
 if(select cash_minor from public.paper_ledger where event_key='corporate:96300000-0000-4000-8000-000000000009:96400000-0000-4000-8000-000000000001')<>0 then raise exception'Fixture real ledger entitlement must be zero';end if;
 d:=public.outcome_actual_lot('96500000-0000-4000-8000-000000000001',clock_timestamp());if d->>'netPnlMinor'<>'11795'then raise exception'Actual attribution credited entry at cutoff: %',d;end if;
end$$;
rollback to actual_entry_boundary;
savepoint actual_exit_boundary;
insert into public.paper_corporate_cash(id,actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)values('96300000-0000-4000-8000-000000000009','96000000-0000-4000-8000-000000000001','OUTTEST','2026-09-30T15:00Z','2026-10-02',1,1,0,'record_date','https://synthetic.test/actual-exit-equality','2026-10-02');
select public.paper_post_corporate_cash();
do $$declare d jsonb;begin
 if(select cash_minor from public.paper_ledger where event_key='corporate:96300000-0000-4000-8000-000000000009:96400000-0000-4000-8000-000000000001')<>10 then raise exception'Fixture real ledger must retain pre-cutoff shares';end if;
 d:=public.outcome_actual_lot('96500000-0000-4000-8000-000000000001',clock_timestamp());if d->>'netPnlMinor'<>'11805'then raise exception'Actual attribution removed exit exactly at cutoff: %',d;end if;
end$$;
rollback to actual_exit_boundary;
rollback;
