-- Run after migrations in an outer transaction that will be rolled back.
do $$
declare test_day date:=(clock_timestamp() at time zone 'Africa/Lagos')::date+1; future_now timestamptz; n integer;
begin
 if has_function_privilege('anon','public.market_detect_missed_runs(timestamp with time zone)','execute') or has_function_privilege('authenticated','public.market_detect_missed_runs(timestamp with time zone)','execute') then raise exception 'missed run monitor exposed'; end if;
 update public.market_feature_flags set enabled=false where name='ngx_collection_enabled';
 if public.market_detect_missed_runs(clock_timestamp()+interval '3 days')<>0 then raise exception 'disabled source notified'; end if;
 update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
 insert into public.market_calendar(market,calendar_date,is_trading_day) values ('NGX',test_day,true) on conflict (market,calendar_date) do update set is_trading_day=true;
 future_now:=((test_day+time '19:09') at time zone 'Africa/Lagos');
 if public.market_detect_missed_runs(future_now)<>0 then raise exception 'alert before grace period'; end if;
 future_now:=((test_day+time '19:11') at time zone 'Africa/Lagos');
 if public.market_detect_missed_runs(future_now)<>1 then raise exception 'missing day not alerted'; end if;
 if public.market_detect_missed_runs(future_now)<>0 then raise exception 'duplicate alert'; end if;
 if (select count(*) from public.market_missed_run_notices where trade_date=test_day)<>1 then raise exception 'notice not durable'; end if;
 -- Successful first slot suppresses expected later jobs.
 insert into public.market_calendar(market,calendar_date,is_trading_day) values ('NGX',test_day+1,true) on conflict (market,calendar_date) do update set is_trading_day=true;
 insert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at) values ('NGX',test_day+1,'16:30','success',gen_random_uuid(),now()+interval '2 days');
 future_now:=((test_day+1+time '19:11') at time zone 'Africa/Lagos');
 if public.market_detect_missed_runs(future_now)<>0 then raise exception 'successful day falsely alerted'; end if;
 -- A known non-session is not a missed job even with no claims.
 insert into public.market_calendar(market,calendar_date,is_trading_day) values ('NGX',test_day+2,false) on conflict (market,calendar_date) do update set is_trading_day=false;
 future_now:=((test_day+2+time '19:11') at time zone 'Africa/Lagos');
 if public.market_detect_missed_runs(future_now)<>0 then raise exception 'holiday falsely alerted'; end if;

 -- A final still-running unexpired lease is not missed; expiry becomes a notice.
 insert into public.market_calendar(market,calendar_date,is_trading_day) values ('NGX',test_day+3,true) on conflict (market,calendar_date) do update set is_trading_day=true;
 future_now:=((test_day+3+time '19:11') at time zone 'Africa/Lagos');
 insert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at) values
 ('NGX',test_day+3,'16:30','no_session',gen_random_uuid(),future_now-interval '2 hours'),
 ('NGX',test_day+3,'17:00','no_session',gen_random_uuid(),future_now-interval '1 hour'),
 ('NGX',test_day+3,'18:00','running',gen_random_uuid(),future_now+interval '1 minute');
 if public.market_detect_missed_runs(future_now)<>0 then raise exception 'unexpired final lease falsely alerted'; end if;
 update public.market_scheduler_claims set lease_expires_at=future_now-interval '1 second' where trade_date=test_day+3 and slot='18:00';
 if public.market_detect_missed_runs(future_now)<>1 then raise exception 'expired final lease not alerted'; end if;
 if public.market_detect_missed_runs(future_now)<>0 then raise exception 'expired final lease duplicate alert'; end if;
end $$;
