-- DB-only monitoring; ordinary Supabase compute/storage usage may apply.
-- This does not make HTTP requests or hold a source credential.
create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
 if not exists(select 1 from pg_catalog.pg_roles where rolname='ngx_missed_monitor') then
  create role ngx_missed_monitor nologin noinherit nobypassrls;
 elsif exists(select 1 from pg_catalog.pg_roles where rolname='ngx_missed_monitor' and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb)) then
  raise exception 'Existing monitor role has unexpected privileges';
 end if;
end $$;
grant ngx_missed_monitor to postgres;
grant usage on schema public to ngx_missed_monitor;
grant select on public.market_feature_flags,public.market_calendar,public.market_scheduler_claims to ngx_missed_monitor;
grant select,insert on public.market_missed_run_notices to ngx_missed_monitor;
grant insert on public.app_operational_alerts to ngx_missed_monitor;
grant execute on function public.market_detect_missed_runs(timestamptz) to ngx_missed_monitor;

create policy monitor_flags on public.market_feature_flags for select to ngx_missed_monitor using (name='ngx_collection_enabled');
create policy monitor_calendar on public.market_calendar for select to ngx_missed_monitor using (market='NGX');
create policy monitor_claims on public.market_scheduler_claims for select to ngx_missed_monitor using (market='NGX');
create policy monitor_notices_select on public.market_missed_run_notices for select to ngx_missed_monitor using (true);
create policy monitor_notices_insert on public.market_missed_run_notices for insert to ngx_missed_monitor with check (true);
create policy monitor_alert_insert on public.app_operational_alerts for insert to ngx_missed_monitor with check
 (kind='job_failed' and detail='A scheduled NGX price job did not run. Check scheduler logs.');

-- pg_cron manages named jobs idempotently for the same scheduling user. The
-- command drops from postgres to the non-login, RLS-bound monitor role.
select cron.schedule('ngxwall-missed-import-monitor','10 18 * * *',
 'set role ngx_missed_monitor; select public.market_detect_missed_runs();');
