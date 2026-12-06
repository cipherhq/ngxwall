-- Run only in a fully migrated disposable database; all fixtures roll back.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required'; end if; end$$;
set local session_replication_role=replica;
insert into auth.users(id,email) values('d0000000-0000-4000-8000-000000000001','pricing@synthetic.test');
insert into public.app_allowlist(user_id,email,role,status) values('d0000000-0000-4000-8000-000000000001','pricing@synthetic.test','owner','active');
set local session_replication_role=origin;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('d1000000-0000-4000-8000-000000000001','Synthetic','synthetic',now(),now());
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) values('d2000000-0000-4000-8000-000000000001','punch','d1000000-0000-4000-8000-000000000001','Synthetic','https://punchng.com/synthetic-pricing',now()-interval '1 minute',repeat('d',64));
select public.news_start_quality_pass('d0000000-0000-4000-8000-000000000001');
insert into public.market_instruments(market,symbol,currency,name) values('NGX','PRICETEST','NGN','Synthetic Price PLC');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url) values('NGX','PRICETEST','NGN','2026-12-04',10,100,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) values('2026-12-04','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf',repeat('a',64),1,'[{"symbol":"PRICETEST","name":"Synthetic Price PLC"}]');
do $$
declare tag_id uuid; report_id uuid; proof jsonb; snapshot jsonb; content jsonb; cap bigint;
begin
  proof:=public.news_tag_current_reference();
  tag_id:=public.llm_reserve_quality_deadline('d2000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-12-05-reviewed','rss-context-v2',null,proof,clock_timestamp()+interval '55 seconds');
  if tag_id is null or (select maximum_micro from public.llm_reservations where id=tag_id)<>504000 then raise exception 'New tag version did not reserve exact maximum';end if;
  if not public.llm_settle(tag_id,100,100,0,'synthetic-tag','{"article_id":"d2000000-0000-4000-8000-000000000001","summary":"Synthetic bounded evidence.","why":"Synthetic headline evidence.","tickers":[],"sectors":["Macro"],"event_type":"macro","sentiment":0,"impact":4,"horizon":1,"confidence":0.8}'::jsonb) then raise exception 'New-version tag did not settle';end if;
  snapshot:=jsonb_build_object('cutoff',clock_timestamp(),'sources',(select jsonb_agg(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'impact',t.impact,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at)) from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id),'signals','[]'::jsonb,'movers','[]'::jsonb,'knownSymbols','[]'::jsonb,'gaps','["Missing full signals"]'::jsonb,'houseRevision',0);
  snapshot:=snapshot||'{"knownSymbols":["PRICETEST"],"signals":[{"symbol":"PRICETEST","tradeDate":"2026-12-04","price":10,"changePct":null,"score":75,"policyVersion":"fixture","allowedActions":[],"eligible":false,"evidence":[],"positionContext":[],"levels":{"entry":10,"stop":9,"target1":11.5,"target2":13,"rulesRevision":0}}]}'::jsonb;
  report_id:=public.forecast_reserve(repeat('e',64),'synthetic-pricing',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');
  if report_id is null or (select maximum_micro from public.llm_reservations where id=report_id)<>260000 then raise exception 'New report version did not reserve exact maximum';end if;
  content:=jsonb_build_object('headline',jsonb_build_object('text','Synthetic bounded evidence.','evidence',jsonb_build_array('d2000000-0000-4000-8000-000000000001')),'whatChanged','[]'::jsonb,'buyNow','[]'::jsonb,'trim','[]'::jsonb,'sellWatch','[]'::jsonb,'hold','[]'::jsonb,'bull','[]'::jsonb,'base','[]'::jsonb,'bear','[]'::jsonb,'risks','[]'::jsonb,'calendar','[]'::jsonb,'scorecard','[]'::jsonb);
  if not public.forecast_settle(report_id,1000,100,0,'synthetic-report',content) then raise exception 'New-version report did not publish';end if;
  select daily_cap_micro into cap from public.llm_settings;
  if cap<>3000000 or exists(select 1 from public.llm_days where committed_micro+reserved_micro>cap) then raise exception 'Daily cap was exceeded';end if;
  if (select count(*) from public.llm_usage_ledger where reservation_id in (tag_id,report_id))<>2 then raise exception 'Usage was not settled';end if;
  -- Old versions expire at their original boundary; the new version has its
  -- own later boundary. These are database guards, independent of app code.
  if position($guard$(p_version<>'2026-12-05-reviewed' and clock_timestamp()>='2026-12-06T00:00:00Z'$guard$ in pg_get_functiondef('public.llm_reserve_quality(uuid,text,text,text,text,uuid)'::regprocedure))=0 then raise exception 'Old tag versions lost their original cutoff';end if;
  if position($guard$(p_version='2026-11-29-claude55' and clock_timestamp()>='2026-12-06T00:00:00Z'$guard$ in pg_get_functiondef('public.forecast_reserve(text,text,jsonb,text,text,text)'::regprocedure))=0 then raise exception 'Old report version lost its original cutoff';end if;
end $$;
rollback;
