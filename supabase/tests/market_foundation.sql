-- Run on a disposable database after migration; all fixtures roll back.
begin;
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

-- Repeated triggers and later slots after success must not run a second import.
do $$ begin
 if has_function_privilege('anon','public.market_claim_scheduler_slot(date,text)','execute') or has_function_privilege('authenticated','public.market_claim_scheduler_slot(date,text)','execute') then raise exception 'scheduler claim exposed'; end if;
 if not public.market_claim_scheduler_slot('2025-01-02','16:30') then raise exception 'initial claim failed'; end if;
 if public.market_claim_scheduler_slot('2025-01-02','17:00') then raise exception 'overlap accepted'; end if;
 update public.market_scheduler_claims set status='failed' where trade_date='2025-01-02' and slot='16:30';
 if not public.market_claim_scheduler_slot('2025-01-02','17:00') then raise exception 'retry after failure denied'; end if;
 update public.market_scheduler_claims set status='success' where trade_date='2025-01-02' and slot='17:00';
 if public.market_claim_scheduler_slot('2025-01-02','18:00') then raise exception 'retry after success accepted'; end if;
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
