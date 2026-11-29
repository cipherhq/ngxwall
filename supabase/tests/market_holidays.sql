-- Caller wraps this entire script and all migrations in a rolled-back transaction.
do $$
declare n integer;
begin
 if not (select relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='market_holidays') then raise exception 'holiday RLS missing'; end if;
 if has_table_privilege('anon','public.market_holidays','select,insert,update,delete') or has_table_privilege('authenticated','public.market_holidays','select,insert,update,delete') then raise exception 'holiday table is exposed'; end if;
 if has_function_privilege('anon','public.market_set_holiday(date,boolean,text)','execute') or has_function_privilege('authenticated','public.market_set_holiday(date,boolean,text)','execute') then raise exception 'holiday edit is exposed'; end if;
 if has_table_privilege('service_role','public.market_calendar','insert,update,delete') then raise exception 'service role can bypass holiday table'; end if;
 select count(*) into n from public.market_calendar where market='NGX' and calendar_date between '2026-01-01' and '2027-12-31';
 if n<>730 then raise exception 'calendar coverage incomplete: %',n; end if;
 if exists(select 1 from public.market_calendar where market='NGX' and calendar_date in ('2026-03-19','2026-03-20','2026-03-23','2026-08-25','2027-03-10','2027-03-11') and is_trading_day) then raise exception 'provisional holiday treated as trading day'; end if;
 if not exists(select 1 from public.market_holidays where holiday_date='2026-03-20' and cardinality(source_urls)=2) then raise exception 'conflicting source provenance lost'; end if;
 if not exists(select 1 from public.market_holidays where holiday_date='2027-01-01' and source_status='provisional' and array_to_string(source_urls,',') like '%mobse.abiastate.gov.ng%') then raise exception '2027 New Year dated source missing'; end if;
 if exists(select 1 from public.market_holidays where holiday_date>='2027-01-01' and array_to_string(source_urls,',') like '%NISER-2025-Calendar%') then raise exception '2025 source misrepresented as dated 2027 evidence'; end if;
 if (select count(*) from public.market_holidays where holiday_date in ('2027-10-01','2027-12-25','2027-12-26') and source_status='provisional' and name like '%annual date%' and array_to_string(source_urls,',') like '%nigerianembassy.cotonou.gov.ng%') <> 3 then raise exception 'annual dates need provisional provenance'; end if;
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date='2026-11-29' and not is_trading_day) or not exists(select 1 from public.market_calendar where market='NGX' and calendar_date='2026-11-30' and is_trading_day) then raise exception 'weekday/weekend misclassified'; end if;
 if exists(select 1 from public.market_calendar where market='NGX' and calendar_date='2028-01-03') then raise exception 'unsupported year treated as known'; end if;
end $$;
set local role service_role;
select public.market_set_holiday('2026-03-23',false,'Exchange open as confirmed by owner');
select public.market_set_holiday('2026-11-30',true,'Unexpected closure');
reset role;
do $$ begin
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date='2026-03-23' and is_trading_day) then raise exception 'owner opening override ignored'; end if;
 if not exists(select 1 from public.market_holidays where holiday_date='2026-03-23' and source_urls <> '{}' and source_status='provisional' and owner_override=false) then raise exception 'original provenance lost'; end if;
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date='2026-11-30' and not is_trading_day) then raise exception 'owner closure override ignored'; end if;
end $$;
