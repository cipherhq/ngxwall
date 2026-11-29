-- Run on a disposable database after migration; all fixtures roll back.
begin;
update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
do $$
declare denied boolean := false; payload jsonb;
begin
  if exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('market_instruments','market_eod_prices','market_calendar','market_import_runs','market_feature_flags','market_saved_screens') and not c.relrowsecurity) then
    raise exception 'market table lacks RLS';
  end if;
  if exists (select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname like 'market_%' and (has_table_privilege('anon',c.oid,'select,insert,update,delete') or has_table_privilege('authenticated',c.oid,'select,insert,update,delete'))) then
    raise exception 'API roles can access market tables';
  end if;
  if has_function_privilege('anon','public.import_market_csv(jsonb,text)','execute') or has_function_privilege('authenticated','public.import_market_csv(jsonb,text)','execute') then
    raise exception 'API roles can execute import';
  end if;
  payload := '[{"market":"NGX","currency":"NGN","symbol":"TESTX","name":"SYNTHETIC TEST","sector":null,"tradeDate":"2026-01-01","close":12.5,"open":null,"high":null,"low":null,"volume":100,"changePct":null,"marketCap":null}]'::jsonb;
  if public.import_market_csv(payload,'https://doclib.ngxgroup.com/test.pdf') <> 1 then raise exception 'expected one import'; end if;
  if public.import_market_csv(payload,'https://doclib.ngxgroup.com/test.pdf') <> 1 then raise exception 'idempotent import failed'; end if;
  begin
    perform public.import_market_csv(jsonb_set(payload,'{0,close}','13'::jsonb),'https://doclib.ngxgroup.com/test.pdf');
  exception when others then denied := true;
  end;
  if not denied then raise exception 'conflicting price was accepted'; end if;
  if (select close from public.market_eod_prices where market='NGX' and symbol='TESTX' and trade_date='2026-01-01') <> 12.5 then raise exception 'existing price changed'; end if;
end;
$$;

-- Expired leases may be reclaimed and stale workers cannot write or finish.
do $$
declare first_token uuid; retry_token uuid; denied boolean:=false; payload jsonb;
begin
 if has_function_privilege('anon','public.market_claim_scheduler_slot(date,text)','execute') or has_function_privilege('authenticated','public.market_claim_scheduler_slot(date,text)','execute') then raise exception 'scheduler claim exposed'; end if;
 if has_function_privilege('anon','public.market_import_scheduled(date,text,uuid,jsonb,text)','execute') or has_function_privilege('authenticated','public.market_finish_scheduler_slot(date,text,uuid,text,text)','execute') then raise exception 'scheduler writer exposed'; end if;
 first_token:=public.market_claim_scheduler_slot('2025-01-02','16:30');
 if first_token is null then raise exception 'initial claim failed'; end if;
 if public.market_claim_scheduler_slot('2025-01-02','17:00') is not null then raise exception 'overlap accepted'; end if;
 update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval '1 second' where trade_date='2025-01-02' and slot='16:30';
 retry_token:=public.market_claim_scheduler_slot('2025-01-02','17:00');
 if retry_token is null or retry_token=first_token then raise exception 'expired lease not reclaimed'; end if;
 payload := '[{"market":"NGX","currency":"NGN","symbol":"LEASE","name":"LEASE TEST","sector":null,"tradeDate":"2025-01-02","close":12.5,"open":null,"high":null,"low":null,"volume":100,"changePct":null,"marketCap":null}]'::jsonb;
 begin perform public.market_import_scheduled('2025-01-02','16:30',first_token,payload,'https://doclib.ngxgroup.com/test.pdf'); exception when others then denied:=true; end;
 if not denied or exists(select 1 from public.market_eod_prices where symbol='LEASE') then raise exception 'stale lease wrote prices'; end if;
 if public.market_finish_scheduler_slot('2025-01-02','16:30',first_token,'failed','https://doclib.ngxgroup.com/test.pdf') then raise exception 'stale lease finished'; end if;
 if public.market_import_scheduled('2025-01-02','17:00',retry_token,payload,'https://doclib.ngxgroup.com/test.pdf')<>1 then raise exception 'retry import failed'; end if;
 if public.market_claim_scheduler_slot('2025-01-02','18:00') is not null then raise exception 'retry after success accepted'; end if;
end $$;

-- Duplicate deliveries cannot consume later slots; expired crashes reclaim later.
do $$
declare first_token uuid; second_token uuid;
begin
 first_token:=public.market_claim_scheduler_slot('2025-01-05','16:30');
 if not public.market_finish_scheduler_slot('2025-01-05','16:30',first_token,'failed','https://doclib.ngxgroup.com/test.pdf') then raise exception 'failure not recorded'; end if;
 if public.market_claim_scheduler_slot('2025-01-05','16:30') is not null then raise exception 'duplicate failed slot consumed attempt'; end if;
 second_token:=public.market_claim_scheduler_slot('2025-01-05','17:00');
 update public.market_scheduler_claims set lease_expires_at=clock_timestamp()-interval '1 second' where trade_date='2025-01-05' and slot='17:00';
 if public.market_claim_scheduler_slot('2025-01-05','17:00') is not null then raise exception 'expired slot claimed twice'; end if;
 first_token:=public.market_claim_scheduler_slot('2025-01-05','18:00');
 if first_token is null or first_token=second_token then raise exception 'expired lease not reclaimed at next slot'; end if;
end $$;

-- Scheduler attempts are capped at three per trade date, even repeated calls.
do $$
declare a uuid; i int;
begin
 for i in 1..3 loop
   a:=public.market_claim_scheduler_slot('2025-01-04',(array['16:30','17:00','18:00'])[i]);
   if a is null then raise exception 'attempt prematurely rejected'; end if;
   if not public.market_finish_scheduler_slot('2025-01-04',(array['16:30','17:00','18:00'])[i],a,'failed','https://doclib.ngxgroup.com/test.pdf') then raise exception 'failure not recorded'; end if;
 end loop;
 if public.market_claim_scheduler_slot('2025-01-04','16:30') is not null then raise exception 'daily attempt cap bypass'; end if;
end $$;

-- The automatic-collection switch does not disable owner CSV import.
do $$
declare a uuid; denied boolean:=false; payload jsonb;
begin
 a:=public.market_claim_scheduler_slot('2025-01-06','16:30');
 if a is null then raise exception 'pre-stop claim failed'; end if;
 update public.market_feature_flags set enabled=false where name='ngx_collection_enabled';
 if public.market_claim_scheduler_slot('2025-01-06','17:00') is not null or public.market_claim_scheduler_slot('2025-01-07','16:30') is not null then raise exception 'claim allowed after stop'; end if;
 payload := '[{"market":"NGX","currency":"NGN","symbol":"OFFCSV","name":"OFF TEST","sector":null,"tradeDate":"2025-01-06","close":12.5,"open":null,"high":null,"low":null,"volume":100,"changePct":null,"marketCap":null}]'::jsonb;
 if public.import_market_csv(payload,'https://doclib.ngxgroup.com/test.csv')<>1 then raise exception 'CSV blocked while auto disabled'; end if;
 begin perform public.market_import_scheduled('2025-01-06','16:30',a,payload,'https://doclib.ngxgroup.com/test.pdf'); exception when others then denied:=true; end;
 if not denied then raise exception 'automatic import not blocked'; end if;
 update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
end $$;

-- A confirmed no-session result is fenced and does not suppress later slots.
do $$
declare first_token uuid; retry_token uuid;
begin
 first_token:=public.market_claim_scheduler_slot('2025-01-03','16:30');
 if not public.market_finish_scheduler_slot('2025-01-03','16:30',first_token,'no_session','https://doclib.ngxgroup.com/test.pdf') then raise exception 'no session not recorded'; end if;
 if public.market_claim_scheduler_slot('2025-01-03','16:30') is not null then raise exception 'duplicate no session claim'; end if;
 retry_token:=public.market_claim_scheduler_slot('2025-01-03','17:00');
 if retry_token is null then raise exception 'later retry after no session was blocked'; end if;
 if not public.market_finish_scheduler_slot('2025-01-03','17:00',retry_token,'failed','https://doclib.ngxgroup.com/test.pdf') then raise exception 'failure not recorded'; end if;
end $$;

insert into public.market_instruments(market,symbol,currency,name) values ('NGX','HISTORY','NGN','SYNTHETIC HISTORY');
insert into public.market_calendar(market,calendar_date,is_trading_day)
select 'NGX', d::date, extract(isodow from d)<6 from generate_series('2025-01-02'::date,'2026-01-01'::date,'1 day'::interval) d;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,high,low,volume,source_url)
select 'NGX','HISTORY','NGN',calendar_date,10,12,9,100,'https://doclib.ngxgroup.com/test.pdf' from public.market_calendar where is_trading_day;
do $$
declare r record;
begin
 if has_function_privilege('anon','public.market_eod_summary(date)','execute') or has_function_privilege('authenticated','public.market_eod_summary(date)','execute') then raise exception 'summary exposed'; end if;
 select * into r from public.market_eod_summary('2026-01-01') where symbol='HISTORY';
 if r.high52<>12 or r.low52<>9 or r.avg_volume20<>100 or r.momentum20_pct<>0 then raise exception 'complete window wrong: %',row_to_json(r); end if;
 delete from public.market_calendar where calendar_date='2025-01-04';
 select * into r from public.market_eod_summary('2026-01-01') where symbol='HISTORY';
 if r.high52 is not null or r.low52 is not null then raise exception 'calendar gap accepted'; end if;
 insert into public.market_calendar values ('NGX','2025-01-04',false);
 update public.market_eod_prices set high=null where symbol='HISTORY' and trade_date='2025-01-03';
 select * into r from public.market_eod_summary('2026-01-01') where symbol='HISTORY';
 if r.high52 is not null or r.low52 is not null then raise exception 'missing high accepted'; end if;
 delete from public.market_eod_prices where symbol='HISTORY' and trade_date='2025-12-31';
 select * into r from public.market_eod_summary('2026-01-01') where symbol='HISTORY';
 if r.avg_volume20 is not null or r.momentum20_pct is not null then raise exception 'missing prior price accepted'; end if;
end $$;

do $$
declare denied boolean:=false;
begin
 if has_function_privilege('anon','public.import_market_setup(text,jsonb,text)','execute') or has_function_privilege('authenticated','public.import_market_setup(text,jsonb,text)','execute') then raise exception 'setup exposed'; end if;
 perform public.import_market_setup('instruments','[{"symbol":"SETUP","name":"SETUP COMPANY","sector":null}]','https://ngxgroup.com/source');
 perform public.import_market_setup('calendar','[{"date":"2027-01-01","isTradingDay":false}]','https://ngxgroup.com/source');
 begin perform public.import_market_setup('calendar','[{"date":"2027-01-01","isTradingDay":true}]','https://ngxgroup.com/source'); exception when others then denied:=true; end;
 if not denied or (select is_trading_day from public.market_calendar where market='NGX' and calendar_date='2027-01-01') then raise exception 'calendar conflict accepted'; end if;
end $$;
rollback;
