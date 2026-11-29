-- Disposable integration test: historical matches do not impose an application scan cap.
begin;
do $$ begin if current_database()<>'news_disposable' then raise exception 'Disposable news database required';end if;end $$;
create temporary table news_filter_fixture as
 select i,gen_random_uuid() as cluster_id,gen_random_uuid() as article_id,gen_random_uuid() as reservation_id,
 clock_timestamp()-make_interval(secs=>i) as published
 from generate_series(1,10020) i;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at)
 select cluster_id,'Synthetic filter headline '||i,'synthetic filter headline '||i,published,published from news_filter_fixture;
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)
 select article_id,'nairametrics',cluster_id,'Synthetic filter headline '||i,'https://nairametrics.com/filter-fixture-'||i,published,md5(i::text)||md5('fixture-'||i) from news_filter_fixture;
insert into public.llm_days(wat_day) values('2020-01-01') on conflict do nothing;
insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state)
 select reservation_id,article_id,'2020-01-01','openai','synthetic-test','synthetic-test',1,'settled' from news_filter_fixture;
insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id)
 select reservation_id,0,0,0,0,'synthetic-filter-'||i from news_filter_fixture;
insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence)
 select article_id,reservation_id,'Synthetic headline evidence','Synthetic test only','[{"symbol":"ZENITHBANK","direction":"neutral"}]','[]','other',0,5,1,0.5 from news_filter_fixture;
do $$
declare actual uuid;expected uuid;total integer;invalid boolean:=false;
begin
 if has_function_privilege('anon','public.news_filtered_clusters(text,integer,text,integer,integer)','execute') or has_function_privilege('authenticated','public.news_filtered_clusters(text,integer,text,integer,integer)','execute') or not has_function_privilege('service_role','public.news_filtered_clusters(text,integer,text,integer,integer)','execute') then raise exception 'Filtered news RPC grants unsafe';end if;
 select cluster_id into expected from news_filter_fixture where i=1;
 select count(*) into total from public.news_filtered_clusters('news',4,'ZENITHBANK',0,50);
 if total<>51 then raise exception 'Historical match count broke first page: %',total;end if;
 select id into actual from public.news_filtered_clusters('news',4,'ZENITHBANK',0,50) limit 1;
 if actual<>expected then raise exception 'Filtered first page ordering failed';end if;
 select cluster_id into expected from news_filter_fixture where i=51;
 select id into actual from public.news_filtered_clusters('news',4,'ZENITHBANK',1,50) limit 1;
 if actual<>expected then raise exception 'Filtered second page offset failed';end if;
 if exists(select 1 from public.news_filtered_clusters('news',4,'ZENITH',0,50)) then raise exception 'Ticker prefix matched';end if;
 if exists(select 1 from public.news_filtered_clusters('filing',4,'ZENITHBANK',0,50)) then raise exception 'Unverified source category matched';end if;
 begin perform public.news_filtered_clusters(null,null,null,9999,50);exception when others then invalid:=true;end;
 if not invalid then raise exception 'Out-of-bound page silently wrapped';end if;
end $$;
-- Latest tags must replace historical eligibility; combined category/ticker/impact
-- predicates cannot be satisfied by different members of one cluster.
do $$
declare article uuid; cluster uuid; reservation uuid; other_article uuid:=gen_random_uuid();
begin
 select article_id,cluster_id into article,cluster from news_filter_fixture where i=1;
 reservation:=gen_random_uuid();
 insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values(reservation,article,'2020-01-01','openai','synthetic-test','synthetic-test',1,'settled');
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(reservation,0,0,0,0,'synthetic-replacement');
 insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence) values(article,reservation,'Latest low-impact evidence','Synthetic only','[{"symbol":"ACCESSCORP","direction":"neutral"}]','[]','other',0,1,1,0.5);
 if exists(select 1 from public.news_filtered_clusters('news',4,'ZENITHBANK',0,50) r where r.id=cluster) then raise exception 'Historical tag still qualified cluster';end if;
 update public.news_sources set source_type='macro' where id='punch';
 insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) values(other_article,'punch',cluster,'Synthetic filter headline 1','https://punchng.com/cross-member-fixture/',clock_timestamp()-interval '1 second',repeat('f',64));
 reservation:=gen_random_uuid();
 insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values(reservation,other_article,'2020-01-01','openai','synthetic-test','synthetic-test',1,'settled');
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(reservation,0,0,0,0,'synthetic-cross-member');
 insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence) values(other_article,reservation,'Macro high-impact evidence','Synthetic only','[{"symbol":"ZENITHBANK","direction":"neutral"}]','[]','other',0,5,1,0.5);
 if exists(select 1 from public.news_filtered_clusters('news',4,'ZENITHBANK',0,50) r where r.id=cluster) then raise exception 'Different cluster members satisfied combined filters';end if;
 if not exists(select 1 from public.news_filtered_clusters('macro',4,'ZENITHBANK',0,50) r where r.id=cluster) then raise exception 'Same-article combined match omitted';end if;
end $$;
-- Run the same filtered query with the actual server role, not only the operator.
set local role service_role;
do $$ begin if (select count(*) from public.news_filtered_clusters('news',4,'ZENITHBANK',0,50))<>51 then raise exception 'Service-role filtered read failed';end if;end $$;
reset role;
rollback;
