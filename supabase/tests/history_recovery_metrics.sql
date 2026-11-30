-- Synthetic local disposable data only. All mutations roll back.
begin;
do $$begin if current_database()not like'%disposable'then raise exception'Disposable database required';end if;end $$;
alter table public.market_eod_prices disable trigger user;
create function pg_temp.recovery_assert(ok boolean,message text)returns void language plpgsql as $$begin if ok is distinct from true then raise exception'%',message;end if;end $$;
insert into public.market_instruments(market,symbol,currency,name)values('NGX','RECOVERYMETRIC','NGN','Synthetic recovery metric fixture');
create temporary table recovery_metric_dates as select calendar_date,row_number()over(order by calendar_date)::integer as n from(select calendar_date from public.market_calendar where market='NGX'and is_trading_day and calendar_date<='2026-11-30'order by calendar_date desc limit 65)d;
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)select calendar_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf',repeat('b',64),1,'[]'from recovery_metric_dates on conflict do nothing;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)select'NGX','RECOVERYMETRIC','NGN',calendar_date,n::numeric,1000000+n,'https://synthetic.test/history'from recovery_metric_dates;
insert into public.market_instruments(market,symbol,currency,name)values('NGX','RECOVERYOTHER','NGN','Other synthetic issuer');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)select'NGX','RECOVERYOTHER','NGN',calendar_date,10,1000,'https://synthetic.test/other'from recovery_metric_dates;
update public.market_verified_sessions v set row_count=(select count(*)from public.market_eod_prices p where p.market='NGX'and p.currency='NGN'and p.trade_date=v.trade_date);
create temporary table recovery_metric_proof as select*from public.market_verified_sessions where trade_date in('2026-10-30','2026-11-05','2026-11-09');
select pg_temp.recovery_assert((select avg_volume20 is not null and moving_average50 is not null and high52 is null and low52 is null from public.market_eod_summary('2026-11-30')where symbol='RECOVERYMETRIC'),'Complete repaired20/50 windows or annual boundary failed');
do $$declare d date;begin
 foreach d in array array[date'2026-10-30',date'2026-11-05',date'2026-11-09']loop
  delete from public.market_verified_sessions where trade_date=d;
  perform pg_temp.recovery_assert((select moving_average50 is null and case when d='2026-10-30'then avg_volume20 is not null else avg_volume20 is null end from public.market_eod_summary('2026-11-30')where symbol='RECOVERYMETRIC'),'Exact missing-date window boundary failed');
  insert into public.market_verified_sessions select*from recovery_metric_proof where trade_date=d;
 end loop;
end $$;
select pg_temp.recovery_assert((select avg_volume20 is not null and moving_average50 is not null and high52 is null and low52 is null from public.market_eod_summary('2026-11-30')where symbol='RECOVERYMETRIC'),'Restored three-date windows failed');
-- A complete session for other issuers cannot supply this issuer's absent close.
delete from public.market_eod_prices where symbol='RECOVERYMETRIC'and trade_date='2026-11-09';
update public.market_verified_sessions v set row_count=(select count(*)from public.market_eod_prices p where p.market='NGX'and p.currency='NGN'and p.trade_date=v.trade_date)where trade_date='2026-11-09';
select pg_temp.recovery_assert((select avg_volume20 is null and moving_average50 is null from public.market_eod_summary('2026-11-30')where symbol='RECOVERYMETRIC'),'Symbol-level gap incorrectly borrowed another issuer');
rollback;
