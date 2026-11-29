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
rollback;
