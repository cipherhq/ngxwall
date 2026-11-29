-- Disposable synthetic accounting fixtures. Historical proposal timestamps are
-- seeded by the privileged fixture operator; production RPCs cannot backdate.
begin;
insert into auth.users(id)values('86000000-0000-4000-8000-000000000001'),('86000000-0000-4000-8000-000000000002');
insert into public.app_allowlist(user_id,email,role,status)values('86000000-0000-4000-8000-000000000001','paper-execution-owner@synthetic.test','owner','active'),('86000000-0000-4000-8000-000000000002','paper-execution-member@synthetic.test','member','active');
select public.paper_set_enabled('86000000-0000-4000-8000-000000000001',true);
insert into public.paper_accounts(id,scope,user_id,opened_at)values('86100000-0000-4000-8000-000000000001','shared',null,'2026-11-25T09:00:00Z'),('86100000-0000-4000-8000-000000000002','mine','86000000-0000-4000-8000-000000000002','2026-11-25T09:00:00Z');
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)select id,'opening:'||id,'opening',100000000 from public.paper_accounts where id::text like'861%';
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','PAPERTEST','NGN','Synthetic paper fixture','Banking');
insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,source_url,imported_at)values('NGX','PAPERTEST','2026-11-26','NGN',100,1000,'https://synthetic.test/close','2026-11-26T16:00:00Z'),('NGX','PAPERTEST','2026-11-27','NGN',99,1000,'https://synthetic.test/close','2026-11-27T16:00:00Z');
insert into public.paper_execution_policies(id,actor_id,effective_date,policy)values('86200000-0000-4000-8000-000000000001','86000000-0000-4000-8000-000000000001','2026-11-01','{"slippageBps":0,"buy":{"components":[{"name":"synthetic fee","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sell":{"components":[{"name":"synthetic fee","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sourceUrl":"https://synthetic.test/fee","limitSourceUrl":"https://synthetic.test/limits","limitEffectiveDate":"2026-11-01","lowerLimitPct":10,"upperLimitPct":10,"exceptions":[]}');
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values('86300000-0000-4000-8000-000000000001',repeat('a',64),'PAPERTEST','buy','satellite','Banking','2026-11-26',100,90,115,130,'{"score":80,"stale":false,"coverage":100,"volume":1000,"avgDailyValue":1000000}',public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001');
set local session_replication_role=replica;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values('86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001','86300000-0000-4000-8000-000000000001',500,public.paper_defaults(),0,'{}',clock_timestamp()+interval'1 day','2026-11-26T16:00:00Z'),('86400000-0000-4000-8000-000000000002','86100000-0000-4000-8000-000000000002','86300000-0000-4000-8000-000000000001',500,public.paper_defaults(),0,'{}',clock_timestamp()+interval'1 day','2026-11-26T16:00:00Z');
-- Reverse insertion order demonstrates FIFO follows approval timestamp, not row order.
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values('86500000-0000-4000-8000-000000000002','86400000-0000-4000-8000-000000000002','86100000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000002','approve',500,'2026-11-27T14:01:00Z'),('86500000-0000-4000-8000-000000000001','86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001',null,'approve',500,'2026-11-27T14:00:00Z');
set local session_replication_role=origin;
select public.paper_execute();
do $$declare n bigint;d jsonb;begin
 select coalesce(sum(quantity),0)into n from public.paper_fills where symbol='PAPERTEST';if n<>100 then raise exception'Global volume cap incorrect: %',n;end if;
 if(select count(*)from public.paper_fills where account_id='86100000-0000-4000-8000-000000000002')<>0 then raise exception'FIFO lottery allowed later account fill';end if;
 if(select cash_minor from public.paper_ledger where kind='fill'and account_id='86100000-0000-4000-8000-000000000001')<>-999900 then raise exception'Exact fee/cash posting incorrect';end if;
 if(select basis_minor from public.paper_fills where account_id='86100000-0000-4000-8000-000000000001')<>999900 then raise exception'Fee-inclusive cost basis incorrect';end if;
 if public.paper_remaining('86400000-0000-4000-8000-000000000001')<>400 then raise exception'Partial fill did not preserve remainder';end if;
 perform public.paper_execute();if(select count(*)from public.paper_fills where symbol='PAPERTEST')<>1 then raise exception'Duplicate execution';end if;
 d:=public.paper_read_state('86000000-0000-4000-8000-000000000002','shared');if d::text like'%paper-execution-member%'or d::text like'%86100000-0000-4000-8000-000000000002%'then raise exception'Private scope leaked';end if;
end$$;


-- A worker resuming more than two hours two minutes after expiry must never
-- use an already imported eligible close. Reservations release without a job.
insert into public.paper_accounts(id,scope,user_id,opened_at)values('86100000-0000-4000-8000-000000000009','mine','86000000-0000-4000-8000-000000000001','2026-11-25');
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)values('86100000-0000-4000-8000-000000000009','late-opening','opening',100000000);
set local session_replication_role=replica;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values('86400000-0000-4000-8000-000000000009','86100000-0000-4000-8000-000000000009','86300000-0000-4000-8000-000000000001',100,public.paper_defaults(),0,'{}',clock_timestamp()-interval'2 hours 10 minutes','2026-11-26T16:00:00Z');
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values('86500000-0000-4000-8000-000000000009','86400000-0000-4000-8000-000000000009','86100000-0000-4000-8000-000000000009','86000000-0000-4000-8000-000000000001','approve',100,'2026-11-27T14:00:00Z');
set local session_replication_role=origin;
do $$begin if public.paper_remaining('86400000-0000-4000-8000-000000000009')<>0 or public.paper_account_snapshot('86100000-0000-4000-8000-000000000009')->>'reservedMinor'<>'0'then raise exception'Absent-worker deadline retained reservation';end if;end$$;
select public.paper_execute();
do $$begin if exists(select 1 from public.paper_fills where proposal_id='86400000-0000-4000-8000-000000000009')or not public.paper_terminal('86400000-0000-4000-8000-000000000009')then raise exception'Late resumed worker filled expired order';end if;end$$;

-- A blocked first observation must not pin selection to that processed row.
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','FILLNEXT','NGN','Synthetic next-close fixture','Banking');
insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,source_url,imported_at)values('NGX','FILLNEXT','2026-11-26','NGN',100,1000000,'https://synthetic.test/close','2026-11-26T16:00:00Z'),('NGX','FILLNEXT','2026-11-27','NGN',99,1000000,'https://synthetic.test/close','2026-11-27T16:00:00Z');
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values('86300000-0000-4000-8000-000000000010',repeat('c',64),'FILLNEXT','buy','satellite','Banking','2026-11-25',100,90,115,130,'{"score":80,"stale":false,"coverage":100,"volume":1000000,"avgDailyValue":1000000}',public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001');
set local session_replication_role=replica;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values('86400000-0000-4000-8000-000000000010','86100000-0000-4000-8000-000000000009','86300000-0000-4000-8000-000000000010',1,public.paper_defaults(),0,'{}',clock_timestamp()+interval'1 day','2026-11-25T10:00:00Z');
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values('86500000-0000-4000-8000-000000000010','86400000-0000-4000-8000-000000000010','86100000-0000-4000-8000-000000000009','86000000-0000-4000-8000-000000000001','approve',1,'2026-11-25T14:00:00Z');
set local session_replication_role=origin;
select public.paper_execute();
do $$begin if not exists(select 1 from public.paper_order_events where proposal_id='86400000-0000-4000-8000-000000000010'and kind='blocked'and trade_date='2026-11-26')then raise exception'First blocked observation not recorded';end if;end$$;
select public.paper_execute();
do $$begin if not exists(select 1 from public.paper_fills where proposal_id='86400000-0000-4000-8000-000000000010'and quantity=1 and trade_date='2026-11-27')then raise exception'Processed first observation pinned next eligible close';end if;end$$;

-- Net entitlements and repeated corrections preserve every posting and replay.
select public.paper_save_corporate_cash('86000000-0000-4000-8000-000000000001','{"symbol":"PAPERTEST","cutoffAt":"2026-11-28T00:00:00Z","paymentDate":"2026-11-29","grossMinorPerShare":"100","withholdingPct":"10","convention":"record_date","sourceUrl":"https://synthetic.test/dividend"}')as corp_id \gset
select public.paper_post_corporate_cash();
select public.paper_save_corporate_cash('86000000-0000-4000-8000-000000000001',jsonb_build_object('symbol','PAPERTEST','cutoffAt','2026-11-28T00:00:00Z','paymentDate','2026-11-29','grossMinorPerShare','50','withholdingPct','10','convention','record_date','sourceUrl','https://synthetic.test/correction','correctionOf',:'corp_id'))as correction_id \gset
select public.paper_post_corporate_cash();
select public.paper_save_corporate_cash('86000000-0000-4000-8000-000000000001',jsonb_build_object('symbol','PAPERTEST','cutoffAt','2026-11-28T00:00:00Z','paymentDate','2026-11-29','grossMinorPerShare','20','withholdingPct','10','convention','record_date','sourceUrl','https://synthetic.test/correction2','correctionOf',:'correction_id'));
select public.paper_post_corporate_cash();
select public.paper_post_corporate_cash();
do $$begin
 if(select sum(cash_minor)from public.paper_ledger where account_id='86100000-0000-4000-8000-000000000001'and kind in('dividend','correction'))<>1800 then raise exception'Correction ancestry reversed incorrectly';end if;
 if(select count(*)from public.paper_ledger where account_id='86100000-0000-4000-8000-000000000001'and kind in('dividend','correction'))<>3 then raise exception'Duplicate dividend postings';end if;
end$$;
-- Larger entry with both targets: combined 1/3+1/3 entitlement and immutable anchor.
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','EXITTEST','NGN','Synthetic exit fixture','Banking');
insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,source_url,imported_at)values('NGX','EXITTEST','2026-11-26','NGN',70,10000,'https://synthetic.test/close','2026-11-26T16:00:00Z'),('NGX','EXITTEST','2026-11-27','NGN',75,10000,'https://synthetic.test/close','2026-11-27T16:00:00Z');
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values('86300000-0000-4000-8000-000000000003',repeat('b',64),'EXITTEST','buy','satellite','Banking','2026-11-26',50,45,57.5,65,'{"score":80,"stale":false,"coverage":100,"volume":10000,"avgDailyValue":1000000}',public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001');
set local session_replication_role=replica;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values('86400000-0000-4000-8000-000000000003','86100000-0000-4000-8000-000000000001','86300000-0000-4000-8000-000000000003',100,public.paper_defaults(),0,'{}','2026-11-27T15:00:00Z','2026-11-26T16:00:00Z');
insert into public.paper_decisions(id,proposal_id,account_id,action,quantity,created_at)values('86500000-0000-4000-8000-000000000003','86400000-0000-4000-8000-000000000003','86100000-0000-4000-8000-000000000001','approve',100,'2026-11-27T14:00:00Z');
set local session_replication_role=origin;
insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor)values('86600000-0000-4000-8000-000000000003','86400000-0000-4000-8000-000000000003','86100000-0000-4000-8000-000000000001','86500000-0000-4000-8000-000000000003','EXITTEST','2026-11-27','2026-11-27T15:00:00Z',100,50,500000,5000,505000);
insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor)values('86100000-0000-4000-8000-000000000001','fill:synthetic-exit','fill','86600000-0000-4000-8000-000000000003','EXITTEST',-505000,100,505000);
insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values('86400000-0000-4000-8000-000000000003','86100000-0000-4000-8000-000000000001','filled','Synthetic fixture','2026-11-27');
select public.paper_generate_exits();
select public.paper_generate_exits();
do $$begin
 if(select count(*)from public.paper_proposals where lot_id='86400000-0000-4000-8000-000000000003')<>1 then raise exception'Exit duplicated or missing';end if;
 if not exists(select 1 from public.paper_proposals where lot_id='86400000-0000-4000-8000-000000000003'and quantity=66 and allocations='{"t1":33,"t2":33}')then raise exception'Profit tranches incorrect';end if;
 if not exists(select 1 from public.paper_order_events where proposal_id='86400000-0000-4000-8000-000000000003'and kind='lot_finalized'and details->>'originalQuantity'='100'and details->>'basisMinor'='505000')then raise exception'Entry anchor missing';end if;
end$$;

-- More than the bounded lot batch stays genuinely open, with no exit trigger.
-- The next triggered lot must still be visited by durable cursor progress.
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','HOLDTEST','NGN','Synthetic backlog fixture','Banking');
insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,source_url,imported_at)values('NGX','HOLDTEST','2026-11-26','NGN',100,1000000,'https://synthetic.test/close','2026-11-26T16:00:00Z'),('NGX','HOLDTEST','2026-11-27','NGN',100,1000000,'https://synthetic.test/close','2026-11-27T16:00:00Z');
set local session_replication_role=replica;
do $$declare i integer;oid uuid;pid uuid;did uuid;fid uuid;entry numeric;begin
 for i in 1..201 loop
  oid:=gen_random_uuid();pid:=gen_random_uuid();did:=gen_random_uuid();fid:=gen_random_uuid();entry:=case when i=201 then 50 else 100 end;
  insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values(oid,md5('backlog:'||i)||md5('b:'||i),'HOLDTEST','buy','satellite','Banking','2026-11-26',entry,entry*.9,entry*1.15,entry*1.3,'{"score":80,"stale":false,"coverage":100,"volume":1000000,"avgDailyValue":1000000}',public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001');
  insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values(pid,'86100000-0000-4000-8000-000000000001',oid,3,public.paper_defaults(),0,'{}','2026-11-27T15:00:00Z','2026-11-26T10:00:00Z'::timestamptz+i*interval'1 second');
  insert into public.paper_decisions(id,proposal_id,account_id,action,quantity,created_at)values(did,pid,'86100000-0000-4000-8000-000000000001','approve',3,'2026-11-27T14:00:00Z');
  insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor)values(fid,pid,'86100000-0000-4000-8000-000000000001',did,'HOLDTEST','2026-11-27','2026-11-27T15:00:00Z',3,entry,(300*entry)::bigint,0,(300*entry)::bigint);
  insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor)values('86100000-0000-4000-8000-000000000001','backlog-fill:'||fid,'fill',fid,'HOLDTEST',(-300*entry)::bigint,3,(300*entry)::bigint);
  insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(pid,'86100000-0000-4000-8000-000000000001','filled','Synthetic fixture','2026-11-27');
 end loop;
end$$;
set local session_replication_role=origin;
select public.paper_generate_exits();
select public.paper_generate_exits();
do $$begin if not exists(select 1 from public.paper_proposals sell join public.paper_proposals buy on buy.id=sell.lot_id join public.paper_opportunities o on o.id=buy.opportunity_id where o.fingerprint=md5('backlog:201')||md5('b:201')and sell.quantity=2)then raise exception'201st live lot starved behind untriggered open lots';end if;end$$;
-- Old due events without any eligible account must not occupy a work batch.
insert into public.paper_corporate_cash(actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)
select '86000000-0000-4000-8000-000000000001','PAPERTEST','2026-01-01','2026-01-02',0,0,0,'record_date','https://synthetic.test/none','2026-01-01'::timestamptz+i*interval'1 second'from generate_series(1,100)i;
insert into public.paper_corporate_cash(actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,created_at)
select '86000000-0000-4000-8000-000000000001','PAPERTEST','2026-11-28','2026-11-29',1,1,0,'record_date','https://synthetic.test/backlog','2026-11-01'::timestamptz+i*interval'1 second'from generate_series(1,101)i;
select public.paper_post_corporate_cash();
select public.paper_post_corporate_cash();
do $$begin if(select count(*)from public.paper_ledger l join public.paper_corporate_cash c on l.event_key='corporate:'||c.id||':'||l.account_id where c.source_url='https://synthetic.test/backlog'and l.account_id='86100000-0000-4000-8000-000000000001')<>101 then raise exception'101st due corporate event starved behind posted or ineligible history';end if;end$$;

-- Repeated protective evaluation retains a live safety order. A different full
-- private account defers its exit without rolling back this global job.
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','STOPTEST','NGN','Synthetic stop fixture','Banking');
insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,source_url,imported_at)values('NGX','STOPTEST','2026-11-26','NGN',80,100000,'https://synthetic.test/close','2026-11-26T16:00:00Z'),('NGX','STOPTEST','2026-11-27','NGN',75,100000,'https://synthetic.test/close','2026-11-27T16:00:00Z');
set local session_replication_role=replica;
do $$declare i integer;oid uuid;pid uuid;did uuid;fid uuid;aid uuid;begin
 for i in 1..2 loop
  aid:=('86100000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;oid:=gen_random_uuid();pid:=gen_random_uuid();did:=gen_random_uuid();fid:=gen_random_uuid();
  insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values(oid,md5('stop:'||i)||md5('s:'||i),'STOPTEST','buy','satellite','Banking','2026-11-25',100,90,115,130,'{"score":80,"stale":false,"coverage":100,"volume":100000,"avgDailyValue":1000000}',public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001');
  insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values(pid,aid,oid,3,public.paper_defaults(),0,'{}','2026-11-27T15:00:00Z','2026-11-25T16:00:00Z');
  insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values(did,pid,aid,case when i=2 then'86000000-0000-4000-8000-000000000002'::uuid else null end,'approve',3,'2026-11-26T14:00:00Z');
  insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor)values(fid,pid,aid,did,'STOPTEST','2026-11-26','2026-11-26T15:00:00Z',3,100,30000,0,30000);
  insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor)values(aid,'stop-fill:'||fid,'fill',fid,'STOPTEST',-30000,3,30000);
  insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(pid,aid,'filled','Synthetic fixture','2026-11-26');
 end loop;
 for i in 1..4 loop
  oid:=gen_random_uuid();
  insert into public.paper_opportunities select oid,md5('pending:'||i)||md5('p:'||i),market,currency,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at from public.paper_opportunities where id='86300000-0000-4000-8000-000000000001';
  insert into public.paper_proposals(account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at)values('86100000-0000-4000-8000-000000000002',oid,1,public.paper_defaults(),0,'{}',clock_timestamp()+interval'1 day');
 end loop;
end$$;
set local session_replication_role=origin;
select public.paper_generate_exits();
select public.paper_generate_exits();
do $$begin
 if(select count(*)from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id where o.symbol='STOPTEST'and o.side='sell'and p.account_id='86100000-0000-4000-8000-000000000001'and public.paper_remaining(p.id)>0)<>1 then raise exception'Repeated stop canceled or duplicated live protective exit';end if;
 if exists(select 1 from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id where o.symbol='STOPTEST'and o.side='sell'and p.account_id='86100000-0000-4000-8000-000000000002')then raise exception'Full private account exceeded pending cap';end if;
end$$;
select public.paper_save_corporate_cash('86000000-0000-4000-8000-000000000001','{"symbol":"PAPERTEST","cutoffAt":"2026-11-28T00:00:00Z","paymentDate":"2026-11-29","grossMinorPerShare":"1","withholdingPct":"0","convention":"record_date","sourceUrl":"https://synthetic.test/isolated-job"}')as isolated_corporate \gset
select public.paper_claim_job('exit-cap-isolation')as isolated_token \gset
select public.paper_run_job('exit-cap-isolation',:'isolated_token','[]');
do $$begin if not exists(select 1 from public.paper_job_claims where job_key='exit-cap-isolation'and status='done')then raise exception'Full private account aborted global job';end if;if not exists(select 1 from public.paper_ledger l join public.paper_corporate_cash c on l.event_key='corporate:'||c.id||':'||l.account_id where c.source_url='https://synthetic.test/isolated-job'and l.account_id='86100000-0000-4000-8000-000000000001'and l.cash_minor=100)then raise exception'Exit capacity rolled back unrelated dividend';end if;end$$;

rollback;
