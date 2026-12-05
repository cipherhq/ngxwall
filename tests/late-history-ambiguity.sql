-- Run only after late-history-fixture.sql, the actual publication validator,
-- and the late-recovery migration in a disposable local database.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required'; end if; end$$;
do $$
declare today date := (clock_timestamp() at time zone 'Africa/Lagos')::date;
  older date; newer date; old_item jsonb; new_item jsonb; body text; digest text;
begin
  select calendar_date into newer from public.market_calendar where is_trading_day and calendar_date<today order by calendar_date desc limit 1;
  select calendar_date into older from public.market_calendar where is_trading_day and calendar_date<today order by calendar_date desc offset 1 limit 1;
  old_item:=jsonb_build_object('Title','DAILY SUMMARY FOR '||to_char(older,'DD-MM-YYYY'),'EncodedAbsUrl','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(older,'DD-MM-YYYY')||'.pdf','Expiry_Date',null);
  new_item:=jsonb_build_object('Title','DAILY SUMMARY FOR '||to_char(newer,'DD-MM-YYYY'),'EncodedAbsUrl','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(newer,'DD-MM-YYYY')||'.pdf','Expiry_Date',null);
  body:=replace(encode(convert_to(jsonb_build_object('d',jsonb_build_object('results',jsonb_build_array(old_item,old_item,new_item)))::text,'UTF8'),'base64'),E'\n','');
  digest:=encode(sha256(decode(body,'base64')),'hex');
  insert into public.market_ngx_request_history values
    ('c0000000-0000-4000-8000-000000000001','publication','publication_index',today,'21:00',clock_timestamp()-interval '1 minute'),
    ('c0000000-0000-4000-8000-000000000002','publication','publication_index',older,'21:00',clock_timestamp()-interval '1 day'),
    ('c0000000-0000-4000-8000-000000000003','publication','publication_index',newer,'21:00',clock_timestamp()-interval '1 day');
  insert into public.market_publication_checks values
    (today,'21:00','awaiting_publication',1,200,false,clock_timestamp(),'c0000000-0000-4000-8000-000000000001',body,digest),
    (older,'21:00','awaiting_publication',1,200,false,clock_timestamp(),'c0000000-0000-4000-8000-000000000002',body,digest),
    (newer,'21:00','awaiting_publication',1,200,false,clock_timestamp(),'c0000000-0000-4000-8000-000000000003',body,digest);
  if not public.market_register_late_history() then raise exception 'Valid later session was stalled by ambiguous older listing'; end if;
  if not exists(select 1 from public.market_history_targets where trade_date=newer) then raise exception 'Valid listing was not selected'; end if;
  if exists(select 1 from public.market_history_targets where trade_date=older) then raise exception 'Ambiguous listing was admitted'; end if;
end $$;
rollback;
