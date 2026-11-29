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
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values('86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001','86300000-0000-4000-8000-000000000001',500,public.paper_defaults(),0,'{}','2026-11-27T15:00:00Z','2026-11-26T16:00:00Z'),('86400000-0000-4000-8000-000000000002','86100000-0000-4000-8000-000000000002','86300000-0000-4000-8000-000000000001',500,public.paper_defaults(),0,'{}','2026-11-27T15:00:00Z','2026-11-26T16:00:00Z');
-- Reverse insertion order demonstrates FIFO follows approval timestamp, not row order.
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values('86500000-0000-4000-8000-000000000002','86400000-0000-4000-8000-000000000002','86100000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000002','approve',500,'2026-11-27T14:01:00Z'),('86500000-0000-4000-8000-000000000001','86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001',null,'approve',500,'2026-11-27T14:00:00Z');
set local session_replication_role=origin;
select public.paper_execute();
do $$declare n bigint;d jsonb;begin
 select coalesce(sum(quantity),0)into n from public.paper_fills where symbol='PAPERTEST';if n<>100 then raise exception'Global volume cap incorrect: %',n;end if;
 if(select count(*)from public.paper_fills where account_id='86100000-0000-4000-8000-000000000002')<>0 then raise exception'FIFO lottery allowed later account fill';end if;
 if(select cash_minor from public.paper_ledger where kind='fill'and account_id='86100000-0000-4000-8000-000000000001')<>-999900 then raise exception'Exact fee/cash posting incorrect';end if;
 if(select basis_minor from public.paper_fills where account_id='86100000-0000-4000-8000-000000000001')<>999900 then raise exception'Fee-inclusive cost basis incorrect';end if;
 if not public.paper_terminal('86400000-0000-4000-8000-000000000001')or not public.paper_terminal('86400000-0000-4000-8000-000000000002')then raise exception'Deadline failed to release remainder';end if;
 perform public.paper_execute();if(select count(*)from public.paper_fills where symbol='PAPERTEST')<>1 then raise exception'Duplicate execution';end if;
 d:=public.paper_read_state('86000000-0000-4000-8000-000000000002','shared');if d::text like'%paper-execution-member%'or d::text like'%86100000-0000-4000-8000-000000000002%'then raise exception'Private scope leaked';end if;
end$$;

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

rollback;
