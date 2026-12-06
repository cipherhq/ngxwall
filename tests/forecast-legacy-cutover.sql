\set ON_ERROR_STOP on
-- An existing v1 attempt settles usage without publishing after activation.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end$$;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('96000000-0000-4000-8000-000000000001','Synthetic market update','synthetic market update',clock_timestamp()-interval '1 minute',clock_timestamp()-interval '1 minute');
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,first_seen_at,item_key) values('96000000-0000-4000-8000-000000000002','punch','96000000-0000-4000-8000-000000000001','Synthetic market update','https://punchng.com/cutover-fixture',clock_timestamp()-interval '1 minute',clock_timestamp()-interval '1 minute',repeat('9',64));
insert into public.llm_days(wat_day) values((clock_timestamp() at time zone 'Africa/Lagos')::date) on conflict do nothing;
insert into public.llm_reservations(id,article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values('96000000-0000-4000-8000-000000000003','96000000-0000-4000-8000-000000000002',(clock_timestamp() at time zone 'Africa/Lagos')::date,'anthropic','fixture','fixture',1,'settled');
insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values('96000000-0000-4000-8000-000000000003',1,1,0,0,'cutover-fixture');
insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence,created_at) values('96000000-0000-4000-8000-000000000002','96000000-0000-4000-8000-000000000003','Market update','Synthetic reason','[]','[]','other',0,2,1,1,clock_timestamp());
create temporary table legacy_cutover_fixture(token uuid,content jsonb);
insert into legacy_cutover_fixture
select public.forecast_reserve(repeat('a',64),'legacy-in-flight',jsonb_build_object('cutoff',clock_timestamp(),'sources',jsonb_build_array(jsonb_build_object('id',a.id,'headline',a.headline,'summary',t.summary,'url',a.url,'sourceName',s.name,'publishedAt',a.published_at,'impact',t.impact)),'signals','[]'::jsonb,'movers','[]'::jsonb,'knownSymbols','[]'::jsonb,'gaps','[]'::jsonb,'houseRevision',0),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed'),jsonb_build_object('headline',jsonb_build_object('text','Synthetic market update.','evidence',jsonb_build_array(a.id)),'whatChanged','[]'::jsonb,'buyNow','[]'::jsonb,'trim','[]'::jsonb,'sellWatch','[]'::jsonb,'hold','[]'::jsonb,'bull','[]'::jsonb,'base','[]'::jsonb,'bear','[]'::jsonb,'risks','[]'::jsonb,'calendar','[]'::jsonb,'scorecard','[]'::jsonb)
from public.news_articles a join public.news_tags t on t.article_id=a.id join public.news_sources s on s.id=a.source_id where a.id='96000000-0000-4000-8000-000000000002';
do $$begin if not exists(select 1 from legacy_cutover_fixture where token is not null) then raise exception 'Legacy fixture did not reserve';end if;end$$;
grant select on legacy_cutover_fixture to service_role;
\ir ../supabase/migrations/20261206045353_disable_legacy_forecast_admission.sql
do $$begin
 if has_function_privilege('service_role','public.forecast_reserve(text,text,jsonb,text,text,text)','execute') then raise exception 'Legacy admission remains available';end if;
 if not has_function_privilege('service_role','public.forecast_reserve_grounded(text,text,jsonb,text,text,text)','execute') then raise exception 'Grounded admission unavailable';end if;
end$$;
set local role service_role;
do $$begin
 begin perform public.forecast_reserve(repeat('b',64),'new-legacy','{}','anthropic','fixture','fixture');raise exception 'Legacy admission succeeded';exception when insufficient_privilege then null;end;
 if public.forecast_settle((select token from legacy_cutover_fixture),1000,100,0,'legacy-in-flight',(select content from legacy_cutover_fixture)) then raise exception 'In-flight legacy output published after activation';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from public.llm_reservations r join legacy_cutover_fixture f on r.id=f.token where r.state='settled') or not exists(select 1 from public.llm_usage_ledger l join legacy_cutover_fixture f on l.reservation_id=f.token) then raise exception 'Legacy usage was not settled';end if;
 if exists(select 1 from public.forecast_reports r join legacy_cutover_fixture f on r.reservation_id=f.token) then raise exception 'Ungrounded legacy output was published';end if;
end$$;
rollback;
