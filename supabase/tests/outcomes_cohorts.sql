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

update public.news_sources set independence_verified=true where id in('punch','nairametrics');
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at)values('96800000-0000-4000-8000-000000000001','Synthetic outcome evidence','synthetic outcome evidence','2026-09-24','2026-09-24');
insert into public.llm_days(wat_day)values('2026-09-24')on conflict do nothing;
do $$declare article uuid;reservation uuid;sid text;ev jsonb;begin
 for i in 1..4 loop
  article:=gen_random_uuid();reservation:=gen_random_uuid();sid:=case when i%2=0 then'punch'else'nairametrics'end;
  insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)values(article,sid,'96800000-0000-4000-8000-000000000001','Synthetic outcome corroboration','https://synthetic.test/outcome-'||i,'2026-09-24',md5('outcome-evidence:'||i)||md5('outcome-item:'||i));
  insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state)values(reservation,article,'2026-09-24','anthropic','claude-haiku-5-5','2026-11-29-claude55',504000,'settled');
  insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id)values(reservation,1,1,0,1,'synthetic-outcome-'||i);
  insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,created_at)values(article,reservation,'Synthetic fixture only.','Synthetic corroboration.','[{"symbol":"OUTTEST","direction":"up"}]','["Banking"]',case when i<=2 then'earnings'else'capital'end,1,5,1,1,'2026-09-24T12:00Z');
 end loop;
 select jsonb_agg(jsonb_build_object('articleId',a.id,'publisher',s.name,'eligible',true,'taggedAt',t.created_at))into ev from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id where a.cluster_id='96800000-0000-4000-8000-000000000001';
 set local session_replication_role=replica;
 update public.paper_opportunities set signal=jsonb_set(signal,'{evidence}',ev)where id='96200000-0000-4000-8000-000000000001';
 set local session_replication_role=origin;
 if public.outcome_event_type('96200000-0000-4000-8000-000000000001')<>'capital'then raise exception'Lexicographic corroborated event selection failed';end if;
end$$;
-- A later call is the reference only; it cannot count itself or a later call in
-- similar historical aggregates, and account duplication creates no new call.
insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,created_at)select'96200000-0000-4000-8000-000000000009',repeat('z',64),symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id,'2026-09-25T17:00Z'from public.paper_opportunities where id='96200000-0000-4000-8000-000000000001';
do $$declare d jsonb;begin perform public.outcome_run_job(public.outcome_claim_job());d:=public.outcome_read_scorecard('96000000-0000-4000-8000-000000000002','OUTTEST');if d->'similar'->>'eventType'<>'capital'or d->'similar'->>'mature'<>'1'or d->'similar'->'counts'->>'target'<>'1'then raise exception'Historical cohort excluded-reference contract failed: %',d;end if;end$$;
rollback;
