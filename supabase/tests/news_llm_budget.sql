-- Run only in a disposable database; fixtures and financial changes roll back.
begin;
do $$ begin if current_database() not like '%disposable%' then raise exception 'Disposable database required'; end if; end $$;
insert into public.news_clusters(id,headline,normalized_headline,first_published_at,latest_published_at) values('10000000-0000-4000-8000-000000000001','Synthetic','synthetic',now(),now());
insert into public.news_articles(id,source_id,cluster_id,headline,url,published_at,item_key)
select ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'punch','10000000-0000-4000-8000-000000000001','Synthetic '||n,'https://punchng.com/synthetic-'||n,now(),lpad(n::text,64,'0') from generate_series(1,20)n;
insert into auth.users(id) values('30000000-0000-4000-8000-000000000001');
insert into public.app_allowlist(user_id,email,role,status) values('30000000-0000-4000-8000-000000000001','owner@synthetic.test','owner','active');
select public.news_start_quality_pass('30000000-0000-4000-8000-000000000001');
create function pg_temp.reserve(a uuid,p text,m text,v text) returns uuid language sql as $$select public.llm_reserve_quality(a,p,m,v,'rss-context-v2',null)$$;
do $$
declare tab text; fn text; r uuid; r2 uuid; maximum bigint; count_before integer; today date; yesterday date; invalid boolean;
begin
 foreach tab in array array['llm_settings','llm_days','llm_reservations','llm_usage_ledger','news_tag_jobs','news_tags','llm_owner_events'] loop
  if not (select relrowsecurity from pg_class where oid=('public.'||tab)::regclass) or has_table_privilege('anon','public.'||tab,'select,insert,update,delete') or has_table_privilege('authenticated','public.'||tab,'select,insert,update,delete') then raise exception 'RLS/privilege gate failed %',tab;end if;
 end loop;
 foreach fn in array array['llm_reserve(uuid,text,text,text)','llm_settle(uuid,integer,integer,integer,text,jsonb)','llm_mark_uncertain(uuid)','llm_expire_uncertain()','llm_owner_set_cap(uuid,bigint)','llm_owner_reconcile(uuid,uuid,integer,integer,integer,text)','llm_owner_resume(uuid)','news_pending_tag_articles()'] loop
  if has_function_privilege('anon','public.'||fn,'execute') or has_function_privilege('authenticated','public.'||fn,'execute') or not has_function_privilege('service_role','public.'||fn,'execute') then raise exception 'RPC exposed %',fn;end if;
 end loop;
 if has_table_privilege('anon','public.news_latest_tags','select') or has_table_privilege('authenticated','public.news_latest_tags','select') then raise exception 'View exposed';end if;
 maximum:=public.llm_cost_micro('openai','gpt-4.1-mini-2025-04-14',1047576,1600,0);
 if maximum<>421591 or public.llm_cost_micro('openai','gpt-4.1-mini-2025-04-14',100,100,100)<>170 then raise exception 'Cost rounding incorrect';end if;
 today:=(clock_timestamp() at time zone 'Africa/Lagos')::date;yesterday:=today-1;
 -- Three small maximum reservations cross80 once and stop at100.
 perform public.llm_owner_set_cap('30000000-0000-4000-8000-000000000001',maximum*3);
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000001','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 if r is null or pg_temp.reserve('20000000-0000-4000-8000-000000000001','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard') is not null then raise exception 'Lease replay allowed';end if;
 r2:=pg_temp.reserve('20000000-0000-4000-8000-000000000002','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 if r2 is null then raise exception 'Second reservation denied';end if;
 if pg_temp.reserve('20000000-0000-4000-8000-000000000003','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard') is null then raise exception 'Cap-fitting reservation denied';end if;
 if not (select paused and alerted_80 and reserved_micro=maximum*3 from public.llm_days where wat_day=today) then raise exception 'Threshold failed';end if;
 if (select count(*) from public.app_operational_alerts where detail='LLM exposure has reached 80% of the daily budget.')<>1 then raise exception 'Repeated80 alert';end if;
 if pg_temp.reserve('20000000-0000-4000-8000-000000000004','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard') is not null then raise exception 'Cap exceeded';end if;
 -- Settlement releases unused maximum but does not silently unpause currentday.
 perform public.llm_settle(r,100,100,0,'provider-known',null);
 if (select committed_micro<>200 or reserved_micro<>maximum*2 or not paused from public.llm_days where wat_day=today) then raise exception 'Settlement wrong';end if;
 if public.llm_settle(r,100,100,0,'provider-known',null) then raise exception 'Replayed settlement published';end if;
 invalid:=false;begin update public.llm_usage_ledger set cost_micro=0 where reservation_id=r;exception when others then invalid:=true;end;if not invalid then raise exception 'Ledger mutable';end if;
 perform public.llm_owner_set_cap('30000000-0000-4000-8000-000000000001',3000000);
 if (select paused from public.llm_days where wat_day=today) then raise exception 'Owner raise did not unpause';end if;
 -- Model output accepted only for exactarticle/known universe; no unknown ticker.
 invalid:=false;begin
 perform public.llm_settle(r2,100,100,0,'provider2','{"article_id":"20000000-0000-4000-8000-000000000002","summary":"Headline evidence only.","why":"Headline.","tickers":[{"symbol":"UNVERIFIED","direction":"up"}],"sectors":[],"event_type":"other","sentiment":0,"impact":1,"horizon":1,"confidence":0.2}');
 exception when others then invalid:=true;end;if not invalid then raise exception 'Unknown ticker accepted';end if;
 if exists(select 1 from public.llm_usage_ledger where reservation_id=r2) then raise exception 'Invalid settlement partially persisted';end if;
 if not public.llm_settle(r2,100,100,0,'provider2','{"article_id":"20000000-0000-4000-8000-000000000002","summary":"Headline evidence only.","why":"Headline.","tickers":[],"sectors":[],"event_type":"other","sentiment":0,"impact":1,"horizon":1,"confidence":0.2}') then raise exception 'Valid tag denied';end if;
 invalid:=false;begin delete from public.news_tags where article_id='20000000-0000-4000-8000-000000000002';exception when others then invalid:=true;end;if not invalid then raise exception 'Tags mutable';end if;
 -- Simulate response crossing WAT midnight: account belongs to original day.
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000004','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 insert into public.llm_days(wat_day,reserved_micro) values(yesterday,maximum);
 update public.llm_reservations set wat_day=yesterday where id=r;
 update public.llm_days set reserved_micro=reserved_micro-maximum where wat_day=today;
 perform public.llm_settle(r,100,100,0,'cross-midnight',null);
 if (select committed_micro<>200 or reserved_micro<>0 from public.llm_days where wat_day=yesterday) then raise exception 'Wrong accounting day';end if;
 -- Crash expiry preserves max and globalpause across day; reclaim never calls again.
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000005','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 update public.llm_reservations set lease_expires_at=clock_timestamp()-interval '1 second' where id=r;
 if not public.llm_expire_uncertain() then raise exception 'Expired reservation not paused';end if;
 if (select state from public.llm_reservations where id=r)<>'uncertain' then raise exception 'Exposure released';end if;
 if pg_temp.reserve('20000000-0000-4000-8000-000000000006','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard') is not null then raise exception 'Uncertain globalpause bypass';end if;
 invalid:=false;begin perform public.llm_owner_resume('30000000-0000-4000-8000-000000000001');exception when others then invalid:=true;end;if not invalid then raise exception 'Resume bypassed uncertainty';end if;
 perform public.llm_owner_reconcile('30000000-0000-4000-8000-000000000001',r,100,100,0,'verified-provider-id');
 if (select safety_paused from public.llm_settings where id) then raise exception 'Verified reconciliation not resumed';end if;
 invalid:=false;begin perform public.llm_owner_set_cap(gen_random_uuid(),1000000);exception when others then invalid:=true;end;if not invalid then raise exception 'Fake owner accepted';end if;
 -- Late response may settle money, but cannot publish after expired compute lease.
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000007','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 update public.llm_reservations set lease_expires_at=clock_timestamp()-interval '1 second' where id=r;
 if public.llm_settle(r,100,100,0,'late-provider', '{"article_id":"20000000-0000-4000-8000-000000000007"}') then raise exception 'Stale worker wrote tag';end if;
 if not exists(select 1 from public.llm_usage_ledger where reservation_id=r) then raise exception 'Late billing lost';end if;
end $$;
-- Alert persistence failure rolls back reservation and no dispatch token returns.
create function public.synthetic_alert_failure() returns trigger language plpgsql as $$ begin if new.kind='llm_cap' then raise exception 'Synthetic alert unavailable';end if;return new;end $$;
create trigger synthetic_alert_failure before insert on public.app_operational_alerts for each row execute function public.synthetic_alert_failure();
-- Failure after a provider dispatch must pause durably even before lease expiry.
do $$ declare r uuid; maximum bigint; paused boolean; admitted uuid;
begin
 maximum:=public.llm_cost_micro('openai','gpt-4.1-mini-2025-04-14',1047576,1600,0);
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000008','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 if r is null or not (select lease_expires_at>clock_timestamp() from public.llm_reservations where id=r) then raise exception 'Unexpired failure fixture not admitted';end if;
 perform public.llm_mark_uncertain(r);
 if (select state from public.llm_reservations where id=r)<>'uncertain' or not (select safety_paused from public.llm_settings where id) then raise exception 'Alert outage rolled back unexpired uncertainty fence';end if;
 if (select maximum_micro from public.llm_reservations where id=r)<>maximum or pg_temp.reserve('20000000-0000-4000-8000-000000000009','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard') is not null then raise exception 'Alert outage admitted another paid call';end if;
 perform public.llm_owner_reconcile('30000000-0000-4000-8000-000000000001',r,100,100,0,'verified-unexpired-failure');
 -- Expiry scanning must preserve the same durable pause when alert insertion fails.
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000009','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 if r is null then raise exception 'Expiry fixture not admitted';end if;
 update public.llm_reservations set lease_expires_at=clock_timestamp()-interval '1 second' where id=r;
 paused:=public.llm_expire_uncertain();
 if not paused or (select state from public.llm_reservations where id=r)<>'uncertain' or not (select safety_paused from public.llm_settings where id) then raise exception 'Alert outage rolled back expiry fence';end if;
 if pg_temp.reserve('20000000-0000-4000-8000-000000000010','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard') is not null then raise exception 'Expiry alert outage admitted another call';end if;
 perform public.llm_owner_reconcile('30000000-0000-4000-8000-000000000001',r,100,100,0,'verified-expired-failure');
 -- The independent expired-reservation guard in reserve has the same semantics.
 r:=pg_temp.reserve('20000000-0000-4000-8000-000000000010','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 if r is null then raise exception 'Reserve-expiry fixture not admitted';end if;
 update public.llm_reservations set lease_expires_at=clock_timestamp()-interval '1 second' where id=r;
 admitted:=pg_temp.reserve('20000000-0000-4000-8000-000000000011','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');
 if admitted is not null or (select state from public.llm_reservations where id=r)<>'uncertain' or not (select safety_paused from public.llm_settings where id) then raise exception 'Alert outage rolled back reserve expiry fence';end if;
 perform public.llm_owner_reconcile('30000000-0000-4000-8000-000000000001',r,100,100,0,'verified-reserve-expiry');
end $$;
do $$ declare before_count integer; denied boolean:=false;
begin
 select count(*) into before_count from public.llm_reservations;
 update public.llm_days set committed_micro=3000000,reserved_micro=0,paused=false where wat_day=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 begin perform pg_temp.reserve('20000000-0000-4000-8000-000000000012','openai','gpt-4.1-mini-2025-04-14','2026-11-29-standard');exception when others then denied:=true;end;
 if not denied or (select count(*) from public.llm_reservations)<>before_count then raise exception 'Alert failure admitted a call';end if;
end $$;
rollback;
