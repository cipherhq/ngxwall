-- Synthetic, rolled-back tests. Run only in disposable database.
begin;
do $$
declare token uuid; next_token uuid; cid uuid; payload jsonb; alert_id uuid; rejected boolean:=false; count_before integer;
begin
 if current_database()<>'news_disposable' then raise exception 'Disposable news database required';end if;
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'news_%' and c.relkind='r' and (not c.relrowsecurity or has_table_privilege('anon',c.oid,'select,insert,update,delete') or has_table_privilege('authenticated',c.oid,'select,insert,update,delete'))) then raise exception 'News RLS or API grants unsafe';end if;
 if has_function_privilege('anon','public.news_claim_source(text)','execute') or has_function_privilege('authenticated','public.news_finish_source(text,uuid,jsonb,boolean,text,text,integer)','execute') or not has_function_privilege('service_role','public.news_claim_source(text)','execute') then raise exception 'News RPC grants unsafe';end if;
 if public.news_claim_source('nairametrics') is not null then raise exception 'Disabled source claimed';end if;
 update public.news_sources set enabled=true,next_poll_at=clock_timestamp()-interval '1 minute',lease_token=null,lease_expires_at=null where id in ('nairametrics','punch');
 token:=public.news_claim_source('nairametrics');if token is null or public.news_claim_source('nairametrics') is not null then raise exception 'News exclusive claim failed';end if;
 if not public.news_admit_source('nairametrics',token) then raise exception 'Active admission denied';end if;
 payload:=jsonb_build_array(jsonb_build_object('headline','Synthetic market event','url','https://nairametrics.com/synthetic/','publishedAt',clock_timestamp()-interval '1 hour','normalizedHeadline','synthetic market event','itemKey',repeat('a',64)));
 if public.news_finish_source('nairametrics',token,payload,false,'"test"',null,1)<>1 then raise exception 'News insert failed';end if;
 if (select count(*) from public.news_articles)<>1 or (select count(*) from public.news_clusters)<>1 then raise exception 'News persistence failed';end if;
 if public.news_claim_source('nairametrics') is not null then raise exception 'Cadence bypass';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='nairametrics';token:=public.news_claim_source('nairametrics');
 if public.news_finish_source('nairametrics',token,payload,false,'"test"',null,0)<>0 then raise exception 'Duplicate item inserted';end if;
 token:=public.news_claim_source('punch');
 payload:=jsonb_build_array(jsonb_build_object('headline','Synthetic market event','url','https://punchng.com/synthetic/','publishedAt',clock_timestamp()-interval '30 minutes','normalizedHeadline','synthetic market event','itemKey',repeat('b',64)));
 perform public.news_finish_source('punch',token,payload,false,null,null,0);
 if (select count(*) from public.news_clusters)<>1 or (select count(*) from public.news_articles)<>2 then raise exception 'Exact headline grouping failed';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');
 payload:=jsonb_build_array(jsonb_build_object('headline','Synthetic market event','url','https://punchng.com/different-date/','publishedAt',clock_timestamp()-interval '80 hours','normalizedHeadline','synthetic market event','itemKey',repeat('c',64)));
 perform public.news_finish_source('punch',token,payload,false,null,null,0);
 if (select count(*) from public.news_clusters)<>2 then raise exception 'Unbounded headline merge';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');
 perform public.news_fail_source('punch',token,1800);select active_alert_id into alert_id from public.news_sources where id='punch';if alert_id is null then raise exception 'Failure alert missing';end if;
 select count(*) into count_before from public.app_operational_alerts;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');perform public.news_fail_source('punch',token,3600);
 if (select count(*) from public.app_operational_alerts)<>count_before then raise exception 'Repeated failure alert';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');perform public.news_fail_source('punch',token,172800);
 if (select next_poll_at<clock_timestamp()+interval '172799 seconds' from public.news_sources where id='punch') or public.news_claim_source('punch') is not null then raise exception 'Long Retry-After shortened';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');perform public.news_fail_source('punch',token,null);
 if (select next_poll_at is distinct from 'infinity'::timestamptz from public.news_sources where id='punch') or public.news_claim_source('punch') is not null then raise exception 'Unrepresentable Retry-After did not pause';end if;

 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');
 rejected:=false;begin perform public.news_finish_source('punch',token,'[]',true,null,null,0);exception when others then rejected:=true;end;
 if not rejected then raise exception 'Validator-less 304 accepted after previous success';end if;
 update public.news_sources set etag='"cached"' where id='punch';
 perform public.news_finish_source('punch',token,'[]',true,'"cached"',null,0);
 if not exists(select 1 from public.app_operational_alerts where id=alert_id and resolved_at is not null and acknowledged_at is null) then raise exception 'Source recovery lost history';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 minute' where id='punch';token:=public.news_claim_source('punch');
 update public.news_sources set lease_expires_at=clock_timestamp()-interval '1 second' where id='punch';
 if public.news_claim_source('punch') is not null then raise exception 'Expired worker bypassed polling interval';end if;
 update public.news_sources set next_poll_at=clock_timestamp()-interval '1 second' where id='punch';next_token:=public.news_claim_source('punch');
 if next_token is null or next_token=token or public.news_admit_source('punch',token) then raise exception 'Crash lease not reclaimed';end if;
 begin perform public.news_finish_source('punch',token,'[]',true,null,null,0);exception when others then rejected:=true;end;
 if not rejected then raise exception 'Stale worker committed';end if;
 update public.news_sources set enabled=false,lease_token=null,lease_expires_at=null where id='punch';
 if public.news_admit_source('punch',next_token) or public.news_claim_source('punch') is not null then raise exception 'Stopped source admitted';end if;
 rejected:=false;begin update public.news_articles set headline='Changed';exception when others then rejected:=true;end;if not rejected then raise exception 'News provenance mutable';end if;
 rejected:=false;begin perform public.news_set_source_enabled('00000000-0000-4000-8000-000000000001','nairametrics',true);exception when others then rejected:=true;end;if not rejected then raise exception 'Nonowner changed source';end if;
end $$;

-- An alert-table outage must not roll back a source's Retry-After or lease cleanup.
create function pg_temp.reject_news_failure_alert() returns trigger language plpgsql as $$
begin
 if current_setting('ngxwall.test_alert_insert_failure',true)='on' then raise exception 'Synthetic alert storage outage';end if;
 return new;
end $$;
create trigger news_test_alert_storage_failure before insert on public.app_operational_alerts for each row execute function pg_temp.reject_news_failure_alert();
do $$
declare token uuid; count_before integer;
begin
 update public.news_sources set enabled=true,next_poll_at=clock_timestamp()-interval '1 minute',lease_token=null,lease_expires_at=null,active_alert_id=null where id='nairametrics';
 token:=public.news_claim_source('nairametrics');if token is null then raise exception 'Outage fixture claim failed';end if;
 select count(*) into count_before from public.app_operational_alerts;
 perform set_config('ngxwall.test_alert_insert_failure','on',true);
 if not public.news_fail_source('nairametrics',token,604800) then raise exception 'Alert outage prevented failure result';end if;
 perform set_config('ngxwall.test_alert_insert_failure','off',true);
 if (select next_poll_at<clock_timestamp()+interval '604799 seconds' or lease_token is not null or lease_expires_at is not null or last_failure_at is null or failures<>1 or active_alert_id is not null from public.news_sources where id='nairametrics') then raise exception 'Alert outage lost source backoff or lease cleanup';end if;
 if public.news_claim_source('nairametrics') is not null then raise exception 'Alert outage allowed early Retry-After claim';end if;
 if (select count(*) from public.app_operational_alerts)<>count_before then raise exception 'Outage fixture unexpectedly stored alert';end if;
end $$;
rollback;
