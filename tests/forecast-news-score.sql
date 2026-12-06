\set ON_ERROR_STOP on
do $$ begin
 if current_database() not like '%disposable%' then
  raise exception 'Synthetic forecast fixtures require a disposable database';
 end if;
end $$;
begin;
-- Synthetic sources predate the synthetic article cutoff. The live migration
-- timestamps existing source policy at deployment, never retroactively.
set local session_replication_role=replica;
update public.news_sources set score_policy_updated_at='2026-12-01T00:00:00Z' where id in ('punch','nairametrics');
set local session_replication_role=origin;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('91000000-0000-4000-8000-000000000001','Synthetic issuer event','synthetic issuer event','2026-12-02 10:00Z','2026-12-02 10:00Z');
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,first_seen_at,item_key) values
 ('92000000-0000-4000-8000-000000000001','punch','91000000-0000-4000-8000-000000000001','Synthetic issuer report','https://punchng.com/forecast-fixture-1','2026-12-02 10:00Z','2026-12-02 10:00Z',repeat('1',64)),
 ('92000000-0000-4000-8000-000000000002','nairametrics','91000000-0000-4000-8000-000000000001','Synthetic issuer report','https://nairametrics.com/forecast-fixture-2','2026-12-02 10:00Z','2026-12-02 10:00Z',repeat('2',64));
insert into public.llm_days(wat_day) values('2026-12-02') on conflict do nothing;
insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values
 ('93000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','2026-12-02','anthropic','fixture','fixture',1,'settled'),
 ('93000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000002','2026-12-02','anthropic','fixture','fixture',1,'settled');
insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values
 ('93000000-0000-4000-8000-000000000001',1,1,0,0,'fixture1'),('93000000-0000-4000-8000-000000000002',1,1,0,0,'fixture2');
insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,created_at) values
 ('92000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','Synthetic summary','Synthetic reason','[{"symbol":"ALPHA","direction":"up"}]','[]','earnings',1,5,7,1,'2026-12-02 10:01Z'),
 ('92000000-0000-4000-8000-000000000002','93000000-0000-4000-8000-000000000002','Synthetic summary','Synthetic reason','[{"symbol":"ALPHA","direction":"up"}]','[]','earnings',1,5,7,1,'2026-12-02 10:01Z');
insert into public.market_instruments(market,symbol,currency,name) values('NGX','ALPHA','NGN','Synthetic Issuer PLC');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url,imported_at)
 select 'NGX','ALPHA','NGN',calendar_date,100,200000,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf','2026-12-04 18:00Z'
 from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<'2026-12-04' order by calendar_date desc limit 20) days;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url,imported_at) values('NGX','ALPHA','NGN','2026-12-04',120,200000,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf','2026-12-04 18:00Z');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities,verified_at)
 select trade_date,source_url,repeat('a',64),1,'[{"symbol":"ALPHA","name":"Synthetic Issuer PLC"}]','2026-12-04 18:01Z' from public.market_eod_prices where symbol='ALPHA';
do $$ begin
 if public.forecast_verified_full_score('ALPHA','2026-12-04','2026-12-04 20:00Z') is distinct from 88 then raise exception 'Full price + news score mismatch'; end if;
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is distinct from 10::float8 then raise exception 'Corroborated positive bonus mismatch'; end if;
 if public.forecast_verified_news_bonus('BETA','2026-12-02 12:00Z') is not null then raise exception 'Unmatched issuer received bonus'; end if;
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 10:00Z') is not null then raise exception 'Future tag affected cutoff'; end if;
 if public.forecast_verified_news_bonus('ALPHA','2026-12-10 12:00Z') is not null then raise exception 'Expired evidence affected score'; end if;
end $$;
-- A source policy changed after a historical cutoff cannot retroactively
-- supply verified independence at that cutoff, even if other rows are old.
update public.news_sources set publisher_group='after-cutoff' where id='punch';
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is not null then raise exception 'Later source-policy edit was treated as historical'; end if;
 begin update public.news_sources set score_policy_updated_at='2026-12-01T00:00:00Z' where id='punch';raise exception 'Policy timestamp was backdated';exception when raise_exception then if sqlerrm<>'Source policy time is system managed' then raise;end if;end;
end $$;
set local session_replication_role=replica;
update public.news_sources set publisher_group='punch',score_policy_updated_at='2026-12-01T00:00:00Z' where id='punch';
set local session_replication_role=origin;
set local session_replication_role=replica;
update public.market_eod_prices set volume=9007199254740992 where market='NGX' and symbol='ALPHA' and trade_date='2026-12-04';
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_price_parts('ALPHA','2026-12-04','2026-12-04 20:00Z') is not null then raise exception 'Unsafe current volume promoted a signal'; end if;
end $$;
set local session_replication_role=replica;
update public.market_eod_prices set volume=200000 where market='NGX' and symbol='ALPHA' and trade_date='2026-12-04';
set local session_replication_role=origin;
-- SQL must not count malformed URLs or disagree with source independence,
-- conflicting directions or the social-plus-filing requirement.
do $$ begin
 if not public.forecast_safe_evidence_url('https://example.com:443/story') then raise exception 'Normal secure URL rejected'; end if;
 if public.forecast_safe_evidence_url('https://example.com:99999/story')
  or public.forecast_safe_evidence_url('https://xn--a.com/story')
  or public.forecast_safe_evidence_url('https://user@example.com/story')
  or public.forecast_safe_evidence_url('https://bad..example.com/story')
  or public.forecast_safe_evidence_url('https://example.com'||chr(92)||'@evil.test/story') then raise exception 'Malformed or ambiguous URL accepted'; end if;
end $$;
-- JavaScript's Date.parse compares milliseconds, then tag UUID. A later
-- microsecond in the same millisecond must not win against the higher UUID.
set local session_replication_role=replica;
update public.news_tags set id='ffffffff-ffff-4fff-8fff-ffffffffffff',created_at='2026-12-02 10:01:00.000001Z' where article_id='92000000-0000-4000-8000-000000000001';
insert into public.news_tags(id,article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,created_at)
 values('00000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000003','Synthetic summary','Synthetic reason','[{"symbol":"ALPHA","direction":"down"}]','[]','earnings',1,5,7,1,'2026-12-02 10:01:00.000999Z');
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is distinct from 10::float8 then raise exception 'Sub-millisecond tag tie-break differs from JS'; end if;
end $$;
set local session_replication_role=replica;
delete from public.news_tags where id='00000000-0000-4000-8000-000000000001';
set local session_replication_role=origin;
set local session_replication_role=replica;
update public.news_tags set tickers='[{"symbol":"ALPHA","direction":"down"}]' where article_id='92000000-0000-4000-8000-000000000002';
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is distinct from 5::float8 then raise exception 'Conflicting news directions mismatch'; end if;
end $$;
set local session_replication_role=replica;
update public.news_tags set tickers='[{"symbol":"ALPHA","direction":"up"}]' where article_id='92000000-0000-4000-8000-000000000002';
update public.news_sources set publisher_group='punch' where id='nairametrics';
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is not null then raise exception 'Duplicate publisher groups counted as independent'; end if;
end $$;
set local session_replication_role=replica;
update public.news_sources set publisher_group='nairametrics' where id='nairametrics';
update public.news_sources set source_type='social' where id='punch';
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is not null then raise exception 'Social evidence counted without filing'; end if;
end $$;
set local session_replication_role=replica;
update public.news_sources set source_type='filing' where id='nairametrics';
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is distinct from 10::float8 then raise exception 'Filing did not qualify social evidence'; end if;
end $$;
set local session_replication_role=replica;
update public.news_articles set url='https://example.com:99999/story' where id='92000000-0000-4000-8000-000000000001';
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_news_bonus('ALPHA','2026-12-02 12:00Z') is not null then raise exception 'Malformed source promoted a signal'; end if;
end $$;
set local session_replication_role=replica;
update public.news_articles set url='https://punchng.com/forecast-fixture-1' where id='92000000-0000-4000-8000-000000000001';
update public.news_sources set source_type='news' where id in ('punch','nairametrics');
set local session_replication_role=origin;
set local session_replication_role=replica;
update public.market_eod_prices set volume=400000 where market='NGX' and symbol='ALPHA' and trade_date<'2026-12-04';
update public.market_eod_prices set close=106.6667,volume=266667 where market='NGX' and symbol='ALPHA' and trade_date='2026-12-04';
update public.news_tags set impact=1 where article_id in ('92000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000002');
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_price_score('ALPHA','2026-12-04','2026-12-04 20:00Z') is distinct from 55 then raise exception 'Expected 55 price-only points'; end if;
 if public.forecast_verified_full_score('ALPHA','2026-12-04','2026-12-04 20:00Z') is distinct from 61 then raise exception 'Expected 61 with corroborated bonus'; end if;
end $$;
do $$
declare proof jsonb; sig jsonb; source jsonb; snapshot jsonb; content jsonb; persisted jsonb; reservation uuid; failed boolean;
begin
 select coalesce(jsonb_agg(jsonb_build_object('articleId',article_id,'tagId',tag_id,'taggedAt',tagged_at,'direction',direction,'clusterId',cluster_id,'sourceId',source_id,'sourceName',source_name,'publisherGroup',publisher_group,'sourceType',source_type,'independenceVerified',independence_verified,'sourcePolicyUpdatedAt',source_policy_updated_at,'headline',headline,'url',url,'publishedAt',published_at,'sentiment',sentiment,'confidence',confidence,'impact',impact,'horizon',horizon) order by article_id),'[]'::jsonb) into proof from public.forecast_verified_news_evidence('ALPHA',clock_timestamp());
 if jsonb_array_length(proof)<>2 then raise exception 'Corroborating evidence missing'; end if;
 select jsonb_build_object('id','ngx-eod:'||trade_date,'headline','NGX daily summary '||trade_date,'summary','Verified NGX end-of-day closing prices and trading volume.','url',source_url,'sourceName','Nigerian Exchange','publishedAt',verified_at,'impact',1) into source from public.market_verified_sessions where trade_date='2026-12-04';
 sig:=jsonb_build_object('symbol','ALPHA','eligible',true,'evidence',jsonb_build_array('ngx-eod:2026-12-04'),'score',61,'priceFacts',public.forecast_verified_price_facts('ALPHA','2026-12-04',clock_timestamp()),'scoreFundamental',null,'scoreNewsBonus',6,'scoreNews',proof,'levels',jsonb_build_object('entry',106.6667,'stop',96,'target1',122.6667,'target2',138.6667,'rulesRevision',0),'tradeDate','2026-12-04','price',106.6667,'changePct',null,'policyVersion','synthetic','allowedActions',jsonb_build_array('buyNow'),'positionContext','[]'::jsonb);
 snapshot:=jsonb_build_object('reportPolicy','grounded-report-v2','signalThresholds',jsonb_build_object('minScore',60,'minCoverage',80,'sourceId',null),'cutoff',clock_timestamp(),'sources',jsonb_build_array(source),'signals',jsonb_build_array(sig),'movers','[]'::jsonb,'knownSymbols',jsonb_build_array('ALPHA'),'gaps',jsonb_build_array('Company financial evidence is incomplete for long-term investment research.'),'houseRevision',0);
 content:=jsonb_build_object('headlineSourceId','ngx-eod:2026-12-04','selections',jsonb_build_array(jsonb_build_object('symbol','ALPHA','action','buyNow','drivers',jsonb_build_array('momentum','news'),'scenarioFocus','balanced','sourceId',null)));
 if not public.forecast_validate(content,snapshot) then raise exception 'Verified tagged-news input rejected';end if;
 if public.forecast_validate(jsonb_set(content,'{selections,0,sourceId}','"92000000-0000-4000-8000-000000000001"'),snapshot) then raise exception 'Older-than-24h headline selected for model analysis';end if;
 if public.forecast_validate(jsonb_set(content,'{selections,0,sourceId}','"92000000-0000-4000-8000-000000000099"'),snapshot) then raise exception 'Unrelated issuer news was accepted';end if;
 if not public.forecast_validate(jsonb_set(content,'{selections,0,sourceId}','"92000000-0000-4000-8000-000000000001"'),jsonb_set(snapshot,'{signals,0,scoreNews,0,publishedAt}',to_jsonb((snapshot->>'cutoff')::timestamptz-interval '24 hours'))) then raise exception 'Exact 24-hour source was rejected';end if;
 if public.forecast_validate(jsonb_set(content,'{selections,0,sourceId}','"92000000-0000-4000-8000-000000000001"'),jsonb_set(snapshot,'{signals,0,scoreNews,0,publishedAt}',to_jsonb((snapshot->>'cutoff')::timestamptz-interval '24 hours 0.001 seconds'))) then raise exception 'Out-of-window source was accepted';end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('c',64),'omitted-news-proof',jsonb_set(snapshot,'{signals,0,scoreNews}','[]'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal news evidence';end;
 if not failed then raise exception 'Omitted score news proof accepted';end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('b',64),'tampered-news-proof',jsonb_set(snapshot,'{signals,0,scoreNews,0,direction}','"down"'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal news evidence';end;
 if not failed then raise exception 'Tampered score news proof accepted';end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('e',64),'tampered-independence-proof',jsonb_set(snapshot,'{signals,0,scoreNews,0,publisherGroup}','"forged"'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal news evidence';end;
 if not failed then raise exception 'Tampered publisher independence proof accepted';end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('8',64),'forged-news-bonus',jsonb_set(snapshot,'{signals,0,scoreNewsBonus}','9'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal news evidence';end;
 if not failed then raise exception 'Forged news bonus accepted';end if;
 reservation:=public.forecast_reserve_grounded(repeat('a',64),'corroborated-news-proof',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');
 if reservation is null then raise exception 'Corroborated score proof failed reservation';end if;
 select a.snapshot into persisted from public.forecast_attempts a where a.reservation_id=reservation;
 perform set_config('session_replication_role','replica',true);
 update public.news_sources set publisher_group='changed-after-freeze' where id='punch';
 perform set_config('session_replication_role','origin',true);
 if persisted#>>'{signals,0,scoreNews,0,publisherGroup}'<>'punch' or (select a.snapshot#>>'{signals,0,scoreNews,0,publisherGroup}' from public.forecast_attempts a where a.reservation_id=reservation)<>'punch' then raise exception 'Frozen source-independence proof changed'; end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('d',64),'changed-independence-proof',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal news evidence';end;
 if not failed then raise exception 'Changed source independence accepted against older proof';end if;
 perform set_config('session_replication_role','replica',true);
 update public.news_sources set publisher_group='punch' where id='punch';
 perform set_config('session_replication_role','origin',true);
end $$;
set local session_replication_role=replica;
update public.market_eod_prices set volume=200000 where market='NGX' and symbol='ALPHA' and trade_date<'2026-12-04';
update public.market_eod_prices set close=120,volume=200000 where market='NGX' and symbol='ALPHA' and trade_date='2026-12-04';
update public.news_tags set impact=5 where article_id in ('92000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000002');
insert into auth.users(id) values('94000000-0000-4000-8000-000000000001');
insert into public.app_allowlist(user_id,email,role,status) values('94000000-0000-4000-8000-000000000001','forecast-score@synthetic.test','owner','active');
set local session_replication_role=origin;
insert into public.market_fundamental_snapshots(market,currency,symbol,pe,dividend_yield,as_of,source_url,actor_id,created_at) values('NGX','NGN','ALPHA',5,10,'2026-12-01','https://example.test/source','94000000-0000-4000-8000-000000000001','2026-12-02 10:00Z');
do $$ begin
 if public.forecast_verified_full_score('ALPHA','2026-12-04','2026-12-04 20:00Z') is distinct from 95 then raise exception 'Full price + fundamentals + news score mismatch'; end if;
end $$;
do $$
declare proof jsonb; sig jsonb; source jsonb; snapshot jsonb; reservation uuid; failed boolean;
begin
 select coalesce(jsonb_agg(jsonb_build_object('articleId',article_id,'tagId',tag_id,'taggedAt',tagged_at,'direction',direction,'clusterId',cluster_id,'sourceId',source_id,'sourceName',source_name,'publisherGroup',publisher_group,'sourceType',source_type,'independenceVerified',independence_verified,'sourcePolicyUpdatedAt',source_policy_updated_at,'headline',headline,'url',url,'publishedAt',published_at,'sentiment',sentiment,'confidence',confidence,'impact',impact,'horizon',horizon) order by article_id),'[]'::jsonb) into proof from public.forecast_verified_news_evidence('ALPHA',clock_timestamp());
 select jsonb_build_object('id','ngx-eod:'||trade_date,'headline','NGX daily summary '||trade_date,'summary','Verified NGX end-of-day closing prices and trading volume.','url',source_url,'sourceName','Nigerian Exchange','publishedAt',verified_at,'impact',1) into source from public.market_verified_sessions where trade_date='2026-12-04';
 sig:=jsonb_build_object('symbol','ALPHA','eligible',true,'evidence',jsonb_build_array('ngx-eod:2026-12-04'),'score',95,'priceFacts',public.forecast_verified_price_facts('ALPHA','2026-12-04',clock_timestamp()),'scoreFundamental',public.forecast_verified_fundamental('ALPHA','2026-12-04',clock_timestamp()),'scoreNewsBonus',10,'scoreNews',proof,'levels',jsonb_build_object('entry',120,'stop',108,'target1',138,'target2',156,'rulesRevision',0),'tradeDate','2026-12-04','price',120,'changePct',null,'policyVersion','synthetic','allowedActions',jsonb_build_array('buyNow'),'positionContext','[]'::jsonb);
 snapshot:=jsonb_build_object('reportPolicy','grounded-report-v2','signalThresholds',jsonb_build_object('minScore',60,'minCoverage',80,'sourceId',null),'cutoff',clock_timestamp(),'sources',jsonb_build_array(source),'signals',jsonb_build_array(sig),'movers','[]'::jsonb,'knownSymbols',jsonb_build_array('ALPHA'),'gaps',jsonb_build_array('Company financial evidence is incomplete for long-term investment research.'),'houseRevision',0);
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('f',64),'omitted-fundamental',jsonb_set(snapshot,'{signals,0,scoreFundamental}','null'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal fundamental';end;
 if not failed then raise exception 'Omitted fundamental proof accepted';end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('b',64),'forged-fundamental',jsonb_set(snapshot,'{signals,0,scoreFundamental,pe}','6'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal fundamental';end;
 if not failed then raise exception 'Forged fundamental proof accepted';end if;
 reservation:=public.forecast_reserve_grounded(repeat('c',64),'full-evidence-proof',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');
 if reservation is null then raise exception 'Full evidence proof failed reservation';end if;
end $$;
set local session_replication_role=replica;
update public.market_fundamental_snapshots set id='ffffffff-ffff-4fff-8fff-ffffffffffff',created_at='2026-12-02 10:00:00.000001Z' where symbol='ALPHA';
insert into public.market_fundamental_snapshots(id,market,symbol,currency,pe,dividend_yield,as_of,source_url,actor_id,created_at) values('00000000-0000-4000-8000-000000000001','NGX','ALPHA','NGN',30,0,'2026-12-01','https://example.test/source','94000000-0000-4000-8000-000000000001','2026-12-02 10:00:00.000999Z');
set local session_replication_role=origin;
do $$ begin
 if public.forecast_verified_full_score('ALPHA','2026-12-04','2026-12-04 20:00Z') is distinct from 95 then raise exception 'Sub-millisecond fundamental tie-break differs from JS'; end if;
end $$;
rollback;
