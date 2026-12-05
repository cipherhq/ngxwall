do $$
declare today date := (clock_timestamp() at time zone 'Africa/Lagos')::date;
 target date; older date; far date; body text; sha text; slot text := '21:00';
 request_id uuid := '20000000-0000-4000-8000-000000000001';
begin
 select calendar_date into target from public.market_calendar
 where is_trading_day and calendar_date<today order by calendar_date desc limit 1;
 select calendar_date into older from public.market_calendar
 where is_trading_day and calendar_date<today order by calendar_date desc offset 1 limit 1;
 body := encode(convert_to(jsonb_build_object('d',jsonb_build_object('results',jsonb_build_array(
   jsonb_build_object('Title','DAILY SUMMARY FOR '||to_char(target,'DD-MM-YYYY'),
    'EncodedAbsUrl','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(target,'DD-MM-YYYY')||'.pdf',
    'Expiry_Date',null))))::text,'UTF8'),'base64');
 body := replace(body,E'\n','');
 sha := encode(sha256(decode(body,'base64')),'hex');
 insert into public.market_ngx_request_history values(request_id,'publication','publication_index',today,slot,clock_timestamp());
 insert into public.market_publication_checks values(today,slot,'awaiting_publication',1,200,false,clock_timestamp(),request_id,body,sha);
 insert into public.market_ngx_request_history values('20000000-0000-4000-8000-000000000002','publication','publication_index',target,slot,clock_timestamp()-interval '1 day');
 insert into public.market_publication_checks values(target,slot,'awaiting_publication',1,200,false,clock_timestamp()-interval '1 day','20000000-0000-4000-8000-000000000002',body,sha);
 update public.market_feature_flags set enabled=false;
 if public.market_register_late_history() then raise exception 'stop ignored'; end if;
 update public.market_feature_flags set enabled=true;
 update public.market_publication_checks set body_sha256=repeat('0',64);
 if public.market_register_late_history() then raise exception 'bad digest accepted'; end if;
 update public.market_publication_checks set body_sha256=sha;
 if not public.market_register_late_history() then raise exception 'valid listing not registered'; end if;
 if public.market_register_late_history() then raise exception 'duplicate registration'; end if;
 if not exists(select 1 from public.market_history_targets where trade_date=target and run_id is null and late_check_date=today and late_check_slot=slot) then raise exception 'wrong target'; end if;
 if exists(select 1 from public.market_history_targets where trade_date=older) then raise exception 'unlisted target registered'; end if;
 update public.market_feature_flags set enabled=false;
 if exists(select 1 from public.market_history_claim_late()) then raise exception 'claim ignored stop'; end if;
 update public.market_feature_flags set enabled=true;
 insert into public.market_history_targets(trade_date,run_id) values(older,'10000000-0000-4000-8000-000000000001');
 if exists(select 1 from public.market_history_claim_late()) then raise exception 'late tick consumed frozen history'; end if;
 update public.market_history_targets set status='loaded' where trade_date=older;
 if not exists(select 1 from public.market_history_claim_late() where trade_date=target) then raise exception 'late claim unavailable'; end if;
 select calendar_date into far from public.market_calendar
 where is_trading_day and calendar_date<today order by calendar_date desc offset 6 limit 1;
 insert into public.market_ngx_request_history values('20000000-0000-4000-8000-000000000003','publication','publication_index',far,slot,clock_timestamp()-interval '7 days');
 insert into public.market_publication_checks values(far,slot,'awaiting_publication',1,200,false,clock_timestamp()-interval '7 days','20000000-0000-4000-8000-000000000003',body,sha);
 body := replace(encode(convert_to(jsonb_build_object('d',jsonb_build_object('results',jsonb_build_array(
   jsonb_build_object('Title','DAILY SUMMARY FOR '||to_char(far,'DD-MM-YYYY'),
    'EncodedAbsUrl','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(far,'DD-MM-YYYY')||'.pdf',
    'Expiry_Date',null))))::text,'UTF8'),'base64'),E'\n','');
 update public.market_publication_checks set body_base64=body,body_sha256=encode(sha256(decode(body,'base64')),'hex') where trade_date=today and market_publication_checks.slot='21:00';
 if not public.market_register_late_history() then raise exception 'older late publication was excluded'; end if;
 if not exists(select 1 from public.market_history_targets where trade_date=far and run_id is null) then raise exception 'older late target missing'; end if;
 if has_function_privilege('anon','public.market_register_late_history()','execute') or has_function_privilege('authenticated','public.market_register_late_history()','execute') or not has_function_privilege('service_role','public.market_register_late_history()','execute') then raise exception 'incorrect function privileges'; end if;
 if has_function_privilege('anon','public.market_history_claim_late()','execute') or has_function_privilege('authenticated','public.market_history_claim_late()','execute') or not has_function_privilege('service_role','public.market_history_claim_late()','execute') then raise exception 'incorrect claim privileges'; end if;
end $$;
