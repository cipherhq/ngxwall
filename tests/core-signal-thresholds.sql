\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values('f1000000-0000-4000-8000-000000000001');
insert into public.app_allowlist(user_id,email,role,status) values('f1000000-0000-4000-8000-000000000001','signal-synthetic@example.test','owner','active');
select public.paper_set_enabled('f1000000-0000-4000-8000-000000000001',true);
select public.paper_initialize('f1000000-0000-4000-8000-000000000001','shared');
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','SIGNALTEST','NGN','Synthetic signal issuer','Banking');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)select 'NGX','SIGNALTEST','NGN',max(calendar_date),100,1000000,'https://synthetic.test/price' from public.market_calendar where market='NGX' and is_trading_day and (calendar_date::text||'T16:00:00+01:00')::timestamptz<=clock_timestamp();
insert into public.paper_execution_policies(actor_id,effective_date,policy) values('f1000000-0000-4000-8000-000000000001','2026-01-01','{"slippageBps":0,"buy":{"components":[{"name":"fixture","bps":0}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sell":{"components":[{"name":"fixture","bps":0}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sourceUrl":"https://synthetic.test/fees","limitSourceUrl":"https://synthetic.test/limits","limitEffectiveDate":"2026-01-01","lowerLimitPct":10,"upperLimitPct":10,"exceptions":[],"signalThresholds":{"minScore":60,"minCoverage":80}}');
select public.paper_policy_valid(policy),public.paper_signal_thresholds(policy) from public.paper_execution_policies;
select public.paper_issue(null,'shared',repeat('a',64),jsonb_build_object('symbol','SIGNALTEST','sector','Banking','tradeDate',(select max(trade_date)from public.market_eod_prices where symbol='SIGNALTEST'),'score',60,'coverage',80,'stale',false,'volume',1000000,'avgDailyValue',100000000,'levels',jsonb_build_object('entry',100,'stop',90,'target1',115,'target2',130,'rulesRevision',0),'evidence','[]'::jsonb),'satellite');
do $test$
declare signal jsonb;err text;
begin
 if (select count(*) from public.paper_proposals)<>1 then raise exception 'qualifying uncorroborated proposal missing';end if;
 signal:=jsonb_build_object('symbol','SIGNALTEST','sector','Banking','tradeDate',(select max(trade_date)from public.market_eod_prices where symbol='SIGNALTEST'),'score',59,'coverage',80,'stale',false,'volume',1000000,'avgDailyValue',100000000,'levels',jsonb_build_object('entry',100,'stop',90,'target1',115,'target2',130,'rulesRevision',0),'evidence','[]'::jsonb);
 begin perform public.paper_issue(null,'shared',repeat('b',64),signal,'satellite');exception when raise_exception then err:=sqlerrm;end;
 if err is distinct from 'Fresh signal threshold requirements not met' then raise exception 'score rejection missing: %',err;end if;
 signal:=jsonb_set(jsonb_set(signal,'{score}','60'),'{coverage}','79');err:=null;
 begin perform public.paper_issue(null,'shared',repeat('c',64),signal,'satellite');exception when raise_exception then err:=sqlerrm;end;
 if err is distinct from 'Fresh signal threshold requirements not met' then raise exception 'coverage rejection missing: %',err;end if;
 if public.paper_policy_valid((select policy from public.paper_execution_policies limit 1)||'{"signalThresholds":{"minScore":101,"minCoverage":80}}') then raise exception 'invalid config accepted';end if;
 if public.paper_signal_thresholds('{}'::jsonb) is distinct from '{"minScore":60,"minCoverage":80}'::jsonb then raise exception 'defaults wrong';end if;
end$test$;
insert into public.paper_execution_policies(actor_id,effective_date,policy)
 select actor_id,effective_date,jsonb_set(policy,'{signalThresholds}','{"minScore":70,"minCoverage":90}'::jsonb) from public.paper_execution_policies order by created_at desc limit 1;
do $test$
declare signal jsonb;err text;
begin
 signal:=jsonb_build_object('symbol','SIGNALTEST','sector','Banking','tradeDate',(select max(trade_date)from public.market_eod_prices where symbol='SIGNALTEST'),'score',69,'coverage',90,'stale',false,'volume',1000000,'avgDailyValue',100000000,'levels',jsonb_build_object('entry',100,'stop',90,'target1',115,'target2',130,'rulesRevision',0),'evidence','[]'::jsonb);
 begin perform public.paper_issue(null,'shared',repeat('d',64),signal,'satellite');exception when raise_exception then err:=sqlerrm;end;
 if err is distinct from 'Fresh signal threshold requirements not met' then raise exception 'custom score rejection missing: %',err;end if;
 signal:=jsonb_set(jsonb_set(signal,'{score}','70'),'{coverage}','89');err:=null;
 begin perform public.paper_issue(null,'shared',repeat('e',64),signal,'satellite');exception when raise_exception then err:=sqlerrm;end;
 if err is distinct from 'Fresh signal threshold requirements not met' then raise exception 'custom coverage rejection missing: %',err;end if;
end$test$;
select count(*) as proposals from public.paper_proposals;
rollback;
