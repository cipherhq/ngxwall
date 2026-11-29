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

insert into public.paper_accounts(id,scope,user_id)values('86100000-0000-4000-8000-000000000009','mine','86000000-0000-4000-8000-000000000001');
insert into public.paper_ledger(account_id,event_key,kind,cash_minor)values('86100000-0000-4000-8000-000000000009','admission-opening','opening',100000000);
update public.news_sources set independence_verified=true where id in('punch','nairametrics');
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at)values('49000000-0000-4000-8000-000000000001','Synthetic admission evidence','synthetic admission evidence',clock_timestamp()-interval'3 hours',clock_timestamp()-interval'3 hours');
insert into public.llm_days(wat_day)values((clock_timestamp()at time zone'Africa/Lagos')::date)on conflict do nothing;
do $$declare i integer;article uuid;reservation uuid;sid text;signal jsonb;begin
 for i in 1..2 loop
  article:=gen_random_uuid();reservation:=gen_random_uuid();sid:=case when i=1 then'punch'else'nairametrics'end;
  insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)values(article,sid,'49000000-0000-4000-8000-000000000001','Synthetic admission corroboration','https://synthetic.test/admission-'||i,clock_timestamp()-interval'3 hours',md5('admission:'||i)||md5('item:'||i));
  insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state)values(reservation,article,(clock_timestamp()at time zone'Africa/Lagos')::date,'anthropic','claude-haiku-5-5','2026-11-29-claude55',504000,'settled');
  insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id)values(reservation,1,1,0,1,'synthetic-admission-'||i);
  insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,created_at)values(article,reservation,'Synthetic fixture only.','Synthetic corroboration.','[{"symbol":"PAPERTEST","direction":"up"}]','["Banking"]','earnings',1,5,1,1,clock_timestamp()-interval'2 hours');
 end loop;
 select jsonb_build_object('symbol','PAPERTEST','sector','Banking','tradeDate','2026-11-27','score',80,'stale',false,'coverage',100,'volume',1000,'avgDailyValue',1000000,'levels',jsonb_build_object('entry',99,'stop',89.1,'target1',113.85,'target2',128.7,'rulesRevision',0),'asOf',clock_timestamp()-interval'1 hour','evidence',(select jsonb_agg(jsonb_build_object('articleId',a.id,'publisher',src.name,'eligible',true,'direction','up','taggedAt',t.created_at))from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources src on src.id=a.source_id where a.cluster_id='49000000-0000-4000-8000-000000000001'))into signal;
 insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at)values('86300000-0000-4000-8000-000000000019',md5(repeat('d',64)||'86200000-0000-4000-8000-000000000001')||md5('86200000-0000-4000-8000-000000000001'||repeat('d',64)),'PAPERTEST','buy','satellite','Banking','2026-11-27',99,89.1,113.85,128.7,signal,public.paper_defaults(),0,'86200000-0000-4000-8000-000000000001',clock_timestamp()-interval'1 hour');
end$$;
-- Restricted proposer cannot mint a coordinator receipt or revive an old idea.
set local role ai_proposer;
do $$begin
 begin insert into public.paper_admissions(account_id,opportunity_id)values('86100000-0000-4000-8000-000000000009','86300000-0000-4000-8000-000000000019');raise exception'AI minted admission receipt';exception when insufficient_privilege then null;end;
 begin insert into public.paper_proposals(account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at)values('86100000-0000-4000-8000-000000000009','86300000-0000-4000-8000-000000000019',1,'{"coreAllocation":60,"satelliteAllocation":30,"cashAllocation":10,"maxCorePosition":15,"maxSatellitePosition":6,"maxSector":30,"riskPerTrade":1,"maxDailyValue":10,"stopPct":10,"target1Pct":15,"target2Pct":30,"trailingPct":10,"timeStopWeeks":8,"halfRiskDrawdown":10,"haltDrawdown":15,"maxApprovalProposals":5,"maxAutoTrades":3,"pauseNewTrades":false}',0,'{}','2026-11-30T16:00:00+01:00');raise exception'Stale AI proposal admitted';exception when raise_exception then if sqlerrm<>'Complete fresh corroborated signal required'then raise;end if;end;
end$$;
reset role;
-- Both current revalidated users reuse the same immutable hour-old opportunity.
do $$declare signal jsonb;first_id uuid;second_id uuid;begin
 select o.signal||jsonb_build_object('asOf',clock_timestamp())into signal from public.paper_opportunities o where id='86300000-0000-4000-8000-000000000019';
 first_id:=public.paper_issue('86000000-0000-4000-8000-000000000001','mine',repeat('d',64),signal,'satellite');
 second_id:=public.paper_issue('86000000-0000-4000-8000-000000000002','mine',repeat('d',64),signal,'satellite');
 if(select count(*)from public.paper_proposals where id in(first_id,second_id)and opportunity_id='86300000-0000-4000-8000-000000000019')<>2 then raise exception'Fresh admission failed to reuse immutable opportunity';end if;
 if(select created_at from public.paper_opportunities where id='86300000-0000-4000-8000-000000000019')>=clock_timestamp()-interval'15 minutes'then raise exception'Immutable opportunity history refreshed';end if;
 if(select count(*)from public.paper_admissions where opportunity_id='86300000-0000-4000-8000-000000000019')<>2 then raise exception'Fresh coordinator admission receipts missing';end if;
end$$;
rollback;
