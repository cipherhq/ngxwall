-- All fixtures roll back; never run on a live database.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end$$;
insert into auth.users(id) values('70000000-0000-4000-8000-000000000001'),('70000000-0000-4000-8000-000000000002');
insert into public.app_allowlist(user_id,email,role,status) values('70000000-0000-4000-8000-000000000001','quality@synthetic.test','owner','active'),('70000000-0000-4000-8000-000000000002','member@synthetic.test','member','active');
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('71000000-0000-4000-8000-000000000001','Quality synthetic','quality synthetic',now(),now());
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)
select ('72000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','71000000-0000-4000-8000-000000000001','Quality synthetic '||n,'https://punchng.com/quality-'||n,now()-interval '1 day',lpad(n::text,64,'0') from generate_series(1,5)n;
do $$declare tab text;fn text;denied boolean;r uuid;c uuid;s jsonb;before_count integer;bad jsonb;template jsonb;begin
 foreach tab in array array['news_article_contexts','news_tag_quality_campaigns','news_tag_quality_cohort','news_tag_policy_attempts'] loop
 if not(select relrowsecurity from pg_class where oid=('public.'||tab)::regclass) or has_table_privilege('anon','public.'||tab,'select,insert,update,delete') or has_table_privilege('authenticated','public.'||tab,'select,insert,update,delete') or has_table_privilege('service_role','public.'||tab,'insert,update,delete') then raise exception 'Unsafe table %',tab;end if;end loop;
 foreach fn in array array['news_quality_pending_article()','news_start_quality_pass(uuid)','news_quality_status(uuid)','llm_reserve_quality(uuid,text,text,text,text,uuid)','news_claim_source_context(text)','news_finish_source_context(text,uuid,jsonb,boolean,text,text,integer)'] loop
 if has_function_privilege('anon','public.'||fn,'execute') or has_function_privilege('authenticated','public.'||fn,'execute') then raise exception 'Unsafe RPC %',fn;end if;end loop;
 if public.llm_reserve('72000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-claude55') is not null or public.news_claim_source('punch') is not null then raise exception 'Legacy admission not fenced';end if;
 if exists(select 1 from public.news_quality_pending_article()) or public.llm_reserve_quality('72000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-claude55','rss-context-v2',null) is not null then raise exception 'Admitted before snapshot';end if;
 denied:=false;begin perform public.news_start_quality_pass('70000000-0000-4000-8000-000000000002');exception when others then denied:=true;end;if not denied then raise exception 'Member captured campaign';end if;
 insert into public.news_article_contexts(article_id,excerpt) values('72000000-0000-4000-8000-000000000001','CBN raised interest rates.') returning id into c;
 -- Reconstruct a reservation admitted by the previous deployment; capture must drain it.
 insert into public.llm_days(wat_day,reserved_micro) values((clock_timestamp() at time zone 'Africa/Lagos')::date,504000);
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values('72000000-0000-4000-8000-000000000002',(clock_timestamp() at time zone 'Africa/Lagos')::date,'anthropic','claude-haiku-5-5','2026-11-29-claude55',504000,'reserved') returning id into r;
 insert into public.news_tag_jobs(article_id,reservation_id) values('72000000-0000-4000-8000-000000000002',r);
 denied:=false;begin perform public.news_start_quality_pass('70000000-0000-4000-8000-000000000001');exception when others then denied:=true;end;if not denied then raise exception 'Snapshot raced live legacy billing';end if;
 perform public.llm_mark_uncertain(r);
 denied:=false;begin perform public.news_start_quality_pass('70000000-0000-4000-8000-000000000001');exception when others then denied:=true;end;if not denied then raise exception 'Snapshot ignored unresolved billing';end if;
 perform public.llm_settle(r,100,100,0,'legacy-valid','{"article_id":"72000000-0000-4000-8000-000000000002","summary":"Earlier valid summary.","why":"Earlier evidence.","tickers":[],"sectors":[],"event_type":"other","sentiment":0,"impact":1,"horizon":1,"confidence":0.2}');
 perform public.llm_owner_resume('70000000-0000-4000-8000-000000000001');
 if not public.news_start_quality_pass('70000000-0000-4000-8000-000000000001') or public.news_start_quality_pass('70000000-0000-4000-8000-000000000001') then raise exception 'Nonidempotent campaign';end if;
 s:=public.news_quality_status('70000000-0000-4000-8000-000000000001');if (s->>'totalArticles')::int<>5 or (s->>'totalStories')::int<>1 or (s->>'contextArticles')::int<>1 then raise exception 'Frozen baseline wrong %',s;end if;
 if public.llm_reserve_quality('72000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-claude55','rss-context-v2',null) is not null then raise exception 'Changed context admitted';end if;
 if exists(select 1 from public.news_tag_policy_attempts) then raise exception 'Denied call consumed attempt';end if;
 r:=public.llm_reserve_quality('72000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-claude55','rss-context-v2',c);if r is null then raise exception 'Valid admission failed';end if;
 if (select context_id<>c or policy_version<>'rss-context-v2' from public.llm_reservations where id=r) then raise exception 'Provenance lost';end if;
 -- Direct SQL publication rejects nulls and nonexact ticker objects. Each rejected
 -- settlement must roll back billing so the application can settle measured invalid output with SQL NULL.
 insert into public.market_instruments(market,symbol,currency,name) values('NGX','QUALITYTEST','NGN','Quality synthetic instrument');
 template:='{"article_id":"72000000-0000-4000-8000-000000000001","summary":"Rates increased.","why":"Banks are affected.","tickers":[],"sectors":[],"event_type":"macro","sentiment":0,"impact":2,"horizon":5,"confidence":0.5}';
 foreach bad in array array[
 jsonb_set(template,'{tickers}','[{"symbol":"QUALITYTEST","direction":null}]'),
 jsonb_set(template,'{tickers}','[{"symbol":"QUALITYTEST"}]'),
 jsonb_set(template,'{tickers}','[{"symbol":"QUALITYTEST","unexpected":"up"}]'),
 jsonb_set(template,'{tickers}','[{"symbol":"QUALITYTEST","direction":"up","unexpected":true}]'),
 jsonb_set(template,'{tickers}','[{"symbol":"QUALITYTEST","direction":4}]'),
 jsonb_set(template,'{tickers}','[{"symbol":null,"direction":"up"}]'),
 jsonb_set(template,'{sectors}','[null]'),
 jsonb_set(template,'{sectors}','null'),
 jsonb_set(template,'{tickers}','null')
 ] loop
 denied:=false;begin perform public.llm_settle(r,100,100,0,'quality-malformed',bad);exception when others then denied:=true;end;
 if not denied or exists(select 1 from public.llm_usage_ledger where reservation_id=r) or (select state<>'reserved' from public.llm_reservations where id=r) or exists(select 1 from public.news_tags where reservation_id=r) then raise exception 'Malformed tag accepted or partially billed %',bad;end if;
 end loop;
 -- Macro sector accepted independent of market_instruments sector metadata.
 if not public.llm_settle(r,100,100,0,'quality-valid','{"article_id":"72000000-0000-4000-8000-000000000001","summary":"Interest rates increased.","why":"Higher rates affect bank margins.","tickers":[],"sectors":["Banking","Macro"],"event_type":"macro","sentiment":0,"impact":2,"horizon":5,"confidence":0.5}') then raise exception 'Fixed sector tagging failed';end if;
 if public.llm_reserve_quality('72000000-0000-4000-8000-000000000001','anthropic','claude-haiku-5-5','2026-11-29-claude55','rss-context-v2',c) is not null then raise exception 'Second paid attempt admitted';end if;
 r:=public.llm_reserve_quality('72000000-0000-4000-8000-000000000002','anthropic','claude-haiku-5-5','2026-11-29-claude55','rss-context-v2',null);perform public.llm_settle(r,100,100,0,'quality-invalid',null);
 if public.llm_reserve_quality('72000000-0000-4000-8000-000000000002','anthropic','claude-haiku-5-5','2026-11-29-claude55','rss-context-v2',null) is not null then raise exception 'Invalid measured output retried';end if;
 if (select count(*) from public.news_tags where article_id='72000000-0000-4000-8000-000000000002' and policy_version='headline-v1')<>1 then raise exception 'Invalid v2 removed old valid tag';end if;
 s:=public.news_quality_status('70000000-0000-4000-8000-000000000001');if (s->>'valid')::int<>1 or (s->>'invalid')::int<>1 or (s->>'remaining')::int<>3 or (s->>'afterSectorStories')::int<>1 or (s->>'afterSectors')::int<>1 then raise exception 'Quality result counts wrong %',s;end if;
 foreach tab in array array['news_article_contexts','news_tag_quality_campaigns','news_tag_quality_cohort','news_tag_policy_attempts','news_tags'] loop denied:=false;begin execute format('delete from public.%I',tab);exception when others then denied:=true;end;if not denied then raise exception 'Mutable provenance %',tab;end if;end loop;
end$$;
-- A new arrival is eligible for ordinary v2 tagging but cannot change the frozen denominator.
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key) values('72000000-0000-4000-8000-000000000006','punch','71000000-0000-4000-8000-000000000001','Later arrival','https://punchng.com/quality-later',now()-interval '1 hour',repeat('9',64));
do $$begin if (public.news_quality_status('70000000-0000-4000-8000-000000000001')->>'totalArticles')::int<>5 then raise exception 'Cohort drift';end if;end$$;
rollback;
