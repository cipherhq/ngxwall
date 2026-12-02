begin;
set local session_replication_role=replica;
insert into public.market_instruments(market,symbol,currency,name) values('NGX','TESTBACK','NGN','Test Bank PLC') on conflict do nothing;
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) values('c1000000-0000-4000-8000-000000000002','synthetic','c1000000-0000-4000-8000-000000000004','Test Bank announces earnings','https://synthetic.test/article',clock_timestamp(),repeat('a',64));
insert into public.llm_usage_ledger(reservation_id,cost_micro,input_tokens,output_tokens,cached_tokens,provider_request_id) values('c1000000-0000-4000-8000-000000000003',0,1,1,0,'synthetic');
insert into public.news_tags(id,article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence) values ('c1000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000002','c1000000-0000-4000-8000-000000000003','summary','why','[]','[]','other',0,1,0,0.5);
set local session_replication_role=origin;
set local role service_role;
do $$ begin
 begin perform public.news_backfill_deterministic_tickers('[{"id":"c1000000-0000-4000-8000-000000000001","tickers":[{"symbol":"TESTBACK","direction":null}]}]');raise exception 'invalid direction accepted';exception when raise_exception then if sqlerrm <> 'Invalid backfill ticker' then raise;end if;end;
 begin perform public.news_backfill_deterministic_tickers('[{"id":null,"tickers":[]}]');raise exception 'invalid id accepted';exception when raise_exception then if sqlerrm <> 'Invalid ticker backfill row' then raise;end if;end;
end $$;
select public.news_backfill_deterministic_tickers('[{"id":"c1000000-0000-4000-8000-000000000001","tickers":[{"symbol":"TESTBACK","direction":"neutral"}]}]');
select public.news_backfill_deterministic_tickers('[{"id":"c1000000-0000-4000-8000-000000000001","tickers":[{"symbol":"TESTBACK","direction":"neutral"}]}]');
select tickers,deterministic_tickers from public.news_tags where id='c1000000-0000-4000-8000-000000000001';
select tickers from public.news_latest_tags where id='c1000000-0000-4000-8000-000000000001';
reset role;
do $$ begin
 if has_function_privilege('anon','public.news_backfill_deterministic_tickers(jsonb)','execute') or has_table_privilege('service_role','public.news_tags','update') then raise exception 'role escape'; end if;
 begin update public.news_tags set summary='changed' where id='c1000000-0000-4000-8000-000000000001'; raise exception 'immutability missing'; exception when raise_exception then if sqlerrm <> 'Append-only record' then raise; end if;end;
end $$;
rollback;
