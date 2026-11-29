-- Disposable synthetic accounting fixtures. Historical proposal timestamps are
-- seeded by the privileged fixture operator; production RPCs cannot backdate.
begin;
insert into auth.users(id)values('86000000-0000-4000-8000-000000000001'),('86000000-0000-4000-8000-000000000002');
insert into public.app_allowlist(user_id,email,role,status)values('86000000-0000-4000-8000-000000000001','paper-execution-owner@synthetic.test','owner','active'),('86000000-0000-4000-8000-000000000002','paper-execution-member@synthetic.test','member','active');
select public.paper_set_enabled('86000000-0000-4000-8000-000000000001',true);
insert into public.paper_accounts(id,scope,user_id)values('86100000-0000-4000-8000-000000000001','shared',null),('86100000-0000-4000-8000-000000000002','mine','86000000-0000-4000-8000-000000000002');
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)select id,'opening:'||id,'opening',100000000 from public.paper_accounts where id::text like'861%';
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','PAPERTEST','NGN','Synthetic paper fixture','Banking');
insert into public.market_eod_prices(market,symbol,trade_date,currency,close,volume,source_url,imported_at)values('NGX','PAPERTEST','2026-11-26','NGN',99,1000,'https://synthetic.test/close','2026-11-26T16:00:00Z'),('NGX','PAPERTEST','2026-11-27','NGN',99,1000,'https://synthetic.test/close','2026-11-27T16:00:00Z');
insert into public.paper_execution_policies(id,actor_id,effective_date,policy)values('86200000-0000-4000-8000-000000000001','86000000-0000-4000-8000-000000000001','2026-11-01','{"slippageBps":0,"buy":{"components":[{"name":"synthetic fee","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sell":{"components":[{"name":"synthetic fee","bps":100}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sourceUrl":"https://synthetic.test/fee","limitSourceUrl":"https://synthetic.test/limits","limitEffectiveDate":"2026-11-01","lowerLimitPct":10,"upperLimitPct":10,"exceptions":[]}');
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values('86300000-0000-4000-8000-000000000001',repeat('a',64),'PAPERTEST','buy','satellite','Banking','2026-11-25',100,90,115,130,'{"score":80,"stale":false,"coverage":100,"volume":1000,"avgDailyValue":1000000}',public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001');
set local session_replication_role=replica;
insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at,created_at)values('86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001','86300000-0000-4000-8000-000000000001',500,public.paper_defaults(),0,'{}',clock_timestamp()+interval'1 day','2026-11-25T16:00:00Z'),('86400000-0000-4000-8000-000000000002','86100000-0000-4000-8000-000000000002','86300000-0000-4000-8000-000000000001',500,public.paper_defaults(),0,'{}',clock_timestamp()+interval'1 day','2026-11-25T16:00:00Z');
-- Reverse insertion order demonstrates FIFO follows approval timestamp, not row order.
insert into public.paper_decisions(id,proposal_id,account_id,actor_id,action,quantity,created_at)values('86500000-0000-4000-8000-000000000002','86400000-0000-4000-8000-000000000002','86100000-0000-4000-8000-000000000002','86000000-0000-4000-8000-000000000002','approve',500,'2026-11-26T14:01:00Z'),('86500000-0000-4000-8000-000000000001','86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001',null,'approve',500,'2026-11-26T14:00:00Z');
set local session_replication_role=origin;

insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor)values('86600000-0000-4000-8000-000000000001','86400000-0000-4000-8000-000000000001','86100000-0000-4000-8000-000000000001','86500000-0000-4000-8000-000000000001','PAPERTEST','2026-11-26','2026-11-26T15:00:00Z',100,99,990000,9900,999900);
insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor)values('86100000-0000-4000-8000-000000000001','partial-review','fill','86600000-0000-4000-8000-000000000001','PAPERTEST',-999900,100,999900);

-- The order's existing partial holding remains exposure even when its pending
-- cash reservation is excluded for a fresh executable-size calculation.
savepoint partial_scenario;
select public.strategy_save_rules('86000000-0000-4000-8000-000000000001','house',0,jsonb_set(public.paper_defaults(),'{maxSatellitePosition}','1'));
do $$begin
 if public.paper_safe_quantity('86100000-0000-4000-8000-000000000001','86300000-0000-4000-8000-000000000001',jsonb_set(public.paper_defaults(),'{maxSatellitePosition}','1'),'86400000-0000-4000-8000-000000000001')<>0 then raise exception'Own partially filled holding excluded from position exposure';end if;
end$$;
-- The next genuine eligible observation is evaluated through the real executor.
select public.paper_execute();
do $$begin
 if(select coalesce(sum(quantity),0)from public.paper_fills where proposal_id='86400000-0000-4000-8000-000000000001')<>100 then raise exception'Tightened rule allowed unsafe partial-order continuation';end if;
 if not exists(select 1 from public.paper_order_events where proposal_id='86400000-0000-4000-8000-000000000001'and kind='blocked'and trade_date='2026-11-27'and reason='No remaining safe cash, shares or global volume')then raise exception'Real continuation did not record current exposure block';end if;
 if(select sum(cash_minor)from public.paper_ledger where account_id='86100000-0000-4000-8000-000000000001')<>99000100 then raise exception'Blocked continuation changed account cash';end if;
end$$;
rollback to savepoint partial_scenario;
-- Independently tighten only risk: own filled fee-inclusive stop loss already
-- exceeds 0.1% equity, so a continuation cannot obtain a fresh risk allowance.
select public.strategy_save_rules('86000000-0000-4000-8000-000000000001','house',0,jsonb_set(public.paper_defaults(),'{riskPerTrade}','0.1'));
do $$begin if public.paper_safe_quantity('86100000-0000-4000-8000-000000000001','86300000-0000-4000-8000-000000000001',public.paper_defaults(),'86400000-0000-4000-8000-000000000001')<>0 then raise exception'Continuation regained full per-trade risk allowance';end if;end$$;
select public.paper_execute();
do $$begin if(select sum(quantity)from public.paper_fills where proposal_id='86400000-0000-4000-8000-000000000001')<>100 then raise exception'Risk-tightened continuation filled beyond total lot risk';end if;if not exists(select 1 from public.paper_order_events where proposal_id='86400000-0000-4000-8000-000000000001'and kind='blocked'and trade_date='2026-11-27')then raise exception'Executor did not block exhausted total lot risk';end if;end$$;
rollback;
