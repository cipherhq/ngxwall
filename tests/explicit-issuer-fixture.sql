begin;
set local session_replication_role=replica;
insert into public.news_sources(id,name,feed_url,feed_hosts,article_hosts,source_type,publisher_group,readiness,readiness_note) values('aliasfixture','Fixture','https://alias.test/feed',array['alias.test'],array['alias.test'],'news','aliasfixture','ready','fixture');
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('d1000000-0000-4000-8000-000000000001','Fixture','fixture',now(),now()),('d1000000-0000-4000-8000-000000000002','Merger','merger',now(),now()),('d1000000-0000-4000-8000-000000000003','Generic','generic',now(),now());
insert into public.market_instruments(market,symbol,currency,name) values('NGX','DANGREF','NGN','DANGREF PLC'),('NGX','HONYFLOUR','NGN','HONYFLOURONE PLC'),('NGX','AIICO','NGN','AIICO INSURANCE PLC') on conflict do nothing;
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) values('d2000000-0000-4000-8000-000000000001','aliasfixture','d1000000-0000-4000-8000-000000000001','Dangote Refinery reports results','https://alias.test/oando',now(),repeat('a',64)),('d2000000-0000-4000-8000-000000000002','aliasfixture','d1000000-0000-4000-8000-000000000002','Honeywell Flour Mills results','https://alias.test/merger',now(),repeat('b',64)),('d2000000-0000-4000-8000-000000000003','aliasfixture','d1000000-0000-4000-8000-000000000003','Trust is the cornerstone of reform','https://alias.test/generic',now(),repeat('c',64));
insert into public.news_article_contexts(id,article_id,excerpt) values('d3000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','Dangote Refinery announces results');
insert into public.llm_usage_ledger(reservation_id,cost_micro,input_tokens,output_tokens,cached_tokens,provider_request_id) values('d4000000-0000-4000-8000-000000000001',0,1,1,0,'fixture');
insert into public.news_tags(id,article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,context_id) values('d5000000-0000-4000-8000-000000000001','d2000000-0000-4000-8000-000000000001','d4000000-0000-4000-8000-000000000001','Original summary','why','[{"symbol":"DANGREF","direction":"up"}]','[]','other',0,1,0,0.5,'d3000000-0000-4000-8000-000000000001');
set local session_replication_role=origin;
set local role service_role;
select public.news_backfill_deterministic_articles('[{"id":"d2000000-0000-4000-8000-000000000001","tickers":[]},{"id":"d2000000-0000-4000-8000-000000000002","tickers":[{"symbol":"AIICO","direction":"neutral"}]},{"id":"d2000000-0000-4000-8000-000000000003","tickers":[]}]');
select public.news_backfill_deterministic_tickers('[{"id":"d5000000-0000-4000-8000-000000000001","tickers":[]}]');
do $$ declare first jsonb; replay jsonb; begin
 first:=public.news_repair_reviewed_issuer_aliases();replay:=public.news_repair_reviewed_issuer_aliases();
 if first<>jsonb_build_object('articles_updated',2,'tags_updated',1) or replay<>jsonb_build_object('articles_updated',0,'tags_updated',0) then raise exception 'Unexpected repair counts: %, %',first,replay;end if;
 if not exists(select 1 from public.news_tags where id='d5000000-0000-4000-8000-000000000001' and summary='Original summary' and tickers='[{"symbol":"DANGREF","direction":"up"}]'::jsonb and deterministic_tickers='[]'::jsonb and reviewed_ticker_additions='[{"symbol":"DANGREF","direction":"up"}]'::jsonb and reviewed_ticker_added_at>=deterministic_matched_at) then raise exception 'Tag provenance or direction changed';end if;
 if not exists(select 1 from public.news_latest_tags where id='d5000000-0000-4000-8000-000000000001' and tickers @> '[{"symbol":"DANGREF"}]'::jsonb) then raise exception 'Corrected tag not visible';end if;
 if not exists(select 1 from public.news_filtered_clusters(null,null,'HONYFLOUR',0,50) where id='d1000000-0000-4000-8000-000000000002') then raise exception 'Corrected untagged article missing';end if;
 if exists(select 1 from public.news_articles where id='d2000000-0000-4000-8000-000000000003' and reviewed_ticker_additions is not null) then raise exception 'Generic word incorrectly linked';end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.news_repair_reviewed_issuer_aliases()','execute') or has_function_privilege('authenticated','public.news_repair_reviewed_issuer_aliases()','execute') or has_table_privilege('service_role','public.news_articles','update') or has_table_privilege('service_role','public.news_tags','update') then raise exception 'Privilege regression';end if;
 begin update public.news_tags set summary='tampered' where id='d5000000-0000-4000-8000-000000000001';raise exception 'Original tag changed';exception when raise_exception then if sqlerrm<>'Append-only record' then raise;end if;end;
 begin update public.news_articles set reviewed_ticker_additions='[{"symbol":"AIICO","direction":"up"}]',reviewed_ticker_added_at=now() where id='d2000000-0000-4000-8000-000000000003';raise exception 'Arbitrary correction accepted';exception when raise_exception then if sqlerrm<>'News provenance is append only' then raise;end if;end;
 begin update public.news_articles set reviewed_ticker_additions='[{"symbol":"DANGREF","direction":"neutral"}]',reviewed_ticker_added_at=now() where id='d2000000-0000-4000-8000-000000000003';raise exception 'Unsupported reviewed symbol accepted';exception when raise_exception then if sqlerrm<>'News provenance is append only' then raise;end if;end;
end $$;
rollback;
