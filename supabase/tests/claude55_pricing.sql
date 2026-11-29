-- Synthetic, rolled-back tests; no real provider calls or production state.
begin;
do $$ begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end $$;
do $$
declare denied boolean:=false;
begin
 if public.llm_cost_micro('anthropic','claude-haiku-5-5',100000,1000,0)<>10500 or public.llm_cost_micro('anthropic','claude-haiku-5-5',100001,1000,0)<>52501 or public.llm_cost_micro('anthropic','claude-haiku-5-5',100001,1000,100000)<>7501 then raise exception 'Haiku tier or cache math wrong';end if;
 if public.llm_cost_micro('anthropic','claude-haiku-5-5',1000000,1600,0)<>504000 or public.llm_cost_micro('anthropic','claude-sonnet-5-5',1000000,1600,0)<>2016000 then raise exception 'Wrong maximum reserve';end if;
 if public.llm_cost_micro('anthropic','claude-sonnet-5-5',1000,1000,500)<>11050 or public.llm_cost_micro('anthropic','claude-haiku-5-5',1,0,0)<>1 then raise exception 'Exact rounding wrong';end if;
 if public.llm_cost_micro('anthropic','claude-haiku-4-5-20251001',200000,1600,0)<>208000 or public.llm_cost_micro('openai','gpt-4.1-mini-2025-04-14',1047576,1600,0)<>421591 then raise exception 'Historical pricing changed';end if;
 begin perform public.llm_cost_micro('anthropic','unknown',1,1,0);exception when others then denied:=true;end;if not denied then raise exception 'Unknown price allowed';end if;
 denied:=false;begin perform public.llm_cost_micro('anthropic','claude-haiku-5-5',1000001,1,0);exception when others then denied:=true;end;if not denied then raise exception 'Context bound lost';end if;
 denied:=false;begin perform public.llm_cost_micro('anthropic','claude-sonnet-5-5',1,1601,0);exception when others then denied:=true;end;if not denied then raise exception 'Output bound lost';end if;
 if has_function_privilege('anon','public.llm_reserve(uuid,text,text,text)','execute') or has_function_privilege('authenticated','public.llm_cost_micro(text,text,integer,integer,integer)','execute') then raise exception 'Price API grant exposed';end if;
end $$;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('60000000-0000-4000-8000-000000000001','Synthetic Claude55','synthetic claude55',now(),now());
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key,first_seen_at)
select ('61000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','60000000-0000-4000-8000-000000000001','Synthetic Claude55 '||n,'https://punchng.com/synthetic-claude55-'||n,now()-n*interval '1 second',lpad((100+n)::text,64,'0'),now()-n*interval '1 second' from generate_series(1,8)n;
insert into auth.users(id) values('30000000-0000-4000-8000-000000000001');
insert into public.app_allowlist(user_id,email,role,status) values('30000000-0000-4000-8000-000000000001','owner@pricing.test','owner','active');
select public.news_start_quality_pass('30000000-0000-4000-8000-000000000001');
create function pg_temp.reserve(a uuid,p text,m text,v text) returns uuid language sql as $$select public.llm_reserve_quality(a,p,m,v,'rss-context-v2',null)$$;
do $$
declare r uuid; actual bigint; old_version text;
begin
 if (select id from public.news_quality_pending_article())<>'61000000-0000-4000-8000-000000000008'::uuid then raise exception 'Queue not oldest first';end if;
 if pg_temp.reserve('61000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-standard') is not null then raise exception 'New model under old version allowed';end if;
 if pg_temp.reserve('61000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','unknown') is not null then raise exception 'Unknown version allowed';end if;
 r:=pg_temp.reserve('61000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-claude55');
 if r is null or (select maximum_micro from public.llm_reservations where id=r)<>504000 then raise exception 'Haiku reservation failed';end if;
 perform public.llm_settle(r,100001,1000,100000,'claude55-synthetic-request',null);
 select cost_micro into actual from public.llm_usage_ledger where reservation_id=r;if actual<>7501 then raise exception 'Measured tier did not settle';end if;
 if (select pricing_version from public.llm_reservations where id=r)<>'2026-11-29-claude55' then raise exception 'Version lost';end if;
 -- A pre-upgrade version remains intact and can settle after this migration.
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values('61000000-0000-4000-8000-000000000002',(clock_timestamp() at time zone 'Africa/Lagos')::date,'anthropic','claude-haiku-4-5-20251001','2026-11-29-standard',208000,'reserved') returning id into r;
 update public.llm_days set reserved_micro=reserved_micro+208000 where wat_day=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 if r is null then raise exception 'Legacy test claim unavailable';end if;
 perform public.llm_mark_uncertain(r);perform public.llm_settle(r,100,100,0,'legacy-after-upgrade',null);
 if (select pricing_version from public.llm_reservations where id=r)<>'2026-11-29-standard' or (select cost_micro from public.llm_usage_ledger where reservation_id=r)<>600 then raise exception 'Historical settlement changed';end if;
end $$;
rollback;
