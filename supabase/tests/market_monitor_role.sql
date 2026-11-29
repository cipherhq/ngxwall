-- Run after migrations in an outer rollback transaction as postgres.
update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
insert into public.market_calendar(market,calendar_date,is_trading_day)
values ('NGX',(clock_timestamp() at time zone 'Africa/Lagos')::date+1,true)
on conflict (market,calendar_date) do update set is_trading_day=true;
set local role ngx_missed_monitor;
select public.market_detect_missed_runs((((clock_timestamp() at time zone 'Africa/Lagos')::date+1)+time '19:11') at time zone 'Africa/Lagos');
reset role;
do $$
declare test_day date:=(clock_timestamp() at time zone 'Africa/Lagos')::date+1;
begin
 if (select count(*) from public.market_missed_run_notices where trade_date=test_day)<>1 then raise exception 'RLS-bound monitor did not record notice'; end if;
 if not exists(select 1 from public.app_operational_alerts where kind='job_failed' and detail='A scheduled NGX price job did not run. Check scheduler logs.') then raise exception 'RLS-bound monitor did not alert'; end if;
 if has_table_privilege('ngx_missed_monitor','public.app_operational_alerts','select') or has_table_privilege('ngx_missed_monitor','public.market_eod_prices','select,insert,update,delete') or has_function_privilege('ngx_missed_monitor','public.import_market_csv(jsonb,text)','execute') then raise exception 'monitor has excess privileges'; end if;
 if (select rolcanlogin or rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname='ngx_missed_monitor') then raise exception 'monitor role has unsafe attributes'; end if;
 if not exists(select 1 from cron.job where jobname='ngxwall-missed-import-monitor' and schedule='10 18 * * *' and command='set role ngx_missed_monitor; select public.market_detect_missed_runs();') then raise exception 'monitor cron absent'; end if;
end $$;
