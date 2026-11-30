-- Disposable local database only. All fixture changes roll back.
begin;
-- Synthetic boundary cases deliberately alter rows; never disable production fences.
alter table public.market_eod_prices disable trigger user;
create function pg_temp.assert_true(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%',message; end if; end $$;
insert into public.market_instruments(market,symbol,currency,name) values('NGX','HISTMETRIC','NGN','Synthetic metric fixture');
create temporary table hm_dates as select calendar_date,row_number() over(order by calendar_date)::integer as n
 from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<='2026-11-27' order by calendar_date desc limit 61) d;
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
 select calendar_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf',repeat('a',64),1,'[]' from hm_dates;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
 select 'NGX','HISTMETRIC','NGN',calendar_date,n::numeric/10,n-1,'https://doclib.ngxgroup.com/test.pdf' from hm_dates;
update public.market_verified_sessions v set row_count=(select count(*) from public.market_eod_prices p where p.market='NGX' and p.currency='NGN' and p.trade_date=v.trade_date);
do $$ begin
 begin insert into public.market_verified_sessions select * from public.market_verified_sessions limit 1;
  raise exception 'Duplicate verified session accepted';
 exception when unique_violation then null; end;
end $$;
select pg_temp.assert_true((select avg_volume20=49.5 and volume_ratio20=60::numeric/49.5 and moving_average50=3.65 and change_pct=(6.1::numeric/6-1)*100 and change_pct_source='derived' and high52 is null and low52 is null and history_observed=61 and history_complete=false from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Exact 20-prior/50-including windows or derived adjacent change failed');
update public.market_verified_sessions set row_count=row_count+1 where trade_date='2026-11-27';
select pg_temp.assert_true((select avg_volume20 is null and moving_average50 is null and change_pct is null from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Mismatched complete-session row count accepted');
update public.market_verified_sessions set row_count=row_count-1 where trade_date='2026-11-27';
-- Exact boundary counts: 19 prior sessions are unavailable; 20 and21 use exactly20.
select pg_temp.assert_true((select avg_volume20 is null from public.market_eod_summary((select calendar_date from hm_dates where n=20)) where symbol='HISTMETRIC'),'19 prior volumes accepted');
select pg_temp.assert_true((select avg_volume20=9.5 from public.market_eod_summary((select calendar_date from hm_dates where n=21)) where symbol='HISTMETRIC'),'20 prior volumes failed');
select pg_temp.assert_true((select avg_volume20=10.5 from public.market_eod_summary((select calendar_date from hm_dates where n=22)) where symbol='HISTMETRIC'),'21 prior volumes expanded the window');
select pg_temp.assert_true((select moving_average50 is null from public.market_eod_summary((select calendar_date from hm_dates where n=49)) where symbol='HISTMETRIC'),'49 closes accepted');
select pg_temp.assert_true((select moving_average50=2.55 from public.market_eod_summary((select calendar_date from hm_dates where n=50)) where symbol='HISTMETRIC'),'50 closes failed');
select pg_temp.assert_true((select moving_average50=2.65 from public.market_eod_summary((select calendar_date from hm_dates where n=51)) where symbol='HISTMETRIC'),'51 closes expanded the window');
update public.market_eod_prices set change_pct=3.5 where symbol='HISTMETRIC' and trade_date='2026-11-27';
select pg_temp.assert_true((select change_pct=3.5 and change_pct_source='official' from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Official percentage was replaced');
update public.market_eod_prices set change_pct=null where symbol='HISTMETRIC' and trade_date='2026-11-27';
-- Current volume is excluded from the average, and observed zero is valid.
update public.market_eod_prices set volume=0 where symbol='HISTMETRIC' and trade_date='2026-11-27';
select pg_temp.assert_true((select avg_volume20=49.5 and volume_ratio20=0 from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Zero current volume or current exclusion failed');
update public.market_eod_prices set volume=null where symbol='HISTMETRIC' and trade_date=(select calendar_date from hm_dates where n=60);
select pg_temp.assert_true((select avg_volume20 is null and volume_ratio20 is null from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Missing one of exactly20 prior volumes accepted');
update public.market_eod_prices p set volume=d.n-1 from hm_dates d where p.symbol='HISTMETRIC' and p.trade_date=d.calendar_date;
update public.market_eod_prices set volume=0 where symbol='HISTMETRIC' and trade_date in(select calendar_date from hm_dates where n between 41 and 60);
select pg_temp.assert_true((select avg_volume20=0 and volume_ratio20 is null from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Zero denominator must be unavailable');
update public.market_eod_prices p set volume=d.n-1 from hm_dates d where p.symbol='HISTMETRIC' and p.trade_date=d.calendar_date;
-- Having exactly49 observations cannot produce MA50; sparse windows never slide.
delete from public.market_eod_prices where symbol='HISTMETRIC' and trade_date=(select calendar_date from hm_dates where n=12);
select pg_temp.assert_true((select moving_average50 is null and avg_volume20=49.5 from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'49-close window filled by older51st close');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url) select 'NGX','HISTMETRIC','NGN',calendar_date,n::numeric/10,n-1,'https://doclib.ngxgroup.com/test.pdf' from hm_dates where n=12;
-- A price without complete-session proof cannot contribute any window.
delete from public.market_verified_sessions where trade_date=(select calendar_date from hm_dates where n=60);
select pg_temp.assert_true((select moving_average50 is null and avg_volume20 is null and change_pct is null and change_pct_source is null and history_observed=1 and history_first='2026-11-27' and observed_close_min=6.1 and observed_close_max=6.1 and not history_complete from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Unverified session or bridged daily gap accepted');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) select calendar_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf',repeat('a',64),(select count(*) from public.market_eod_prices p where p.market='NGX' and p.currency='NGN' and p.trade_date=hm_dates.calendar_date),'[]' from hm_dates where n=60;
-- An unknown nontrading calendar day invalidates adjacency and long windows.
delete from public.market_calendar where market='NGX' and calendar_date='2026-11-22';
select pg_temp.assert_true((select moving_average50 is null and avg_volume20 is null and history_observed=5 and history_expected is null and history_first='2026-11-23' and observed_close_min=5.7 from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Unknown calendar gap accepted');
insert into public.market_calendar values('NGX','2026-11-22',false);
-- Stale arithmetic cannot feed current actionable volume/momentum metrics.
select pg_temp.assert_true((select avg_volume20 is null and volume_ratio20 is null and momentum20_pct is null and moving_average50=3.65 from public.market_eod_summary('2026-12-02') where symbol='HISTMETRIC'),'Stale current metric gate failed');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,source_url)values('NGX','HISTMETRIC','NGN','2026-11-30',900,'https://doclib.ngxgroup.com/test.pdf');
select pg_temp.assert_true((select close=6.1 and trade_date='2026-11-27' from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Future observation leaked');
select pg_temp.assert_true((select count(*)=61 from public.market_verified_stock_history('HISTMETRIC','2026-11-30')),'History exposed unverified/future observation');
-- Complete annual closing observations still do not prove intraday extrema.
insert into public.market_calendar select 'NGX',d::date,extract(isodow from d) between 1 and 5 from generate_series(timestamp'2025-11-28',timestamp'2026-11-27',interval'1 day')d on conflict do nothing;
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
 select calendar_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf',repeat('a',64),1,'[]' from public.market_calendar where market='NGX' and is_trading_day and calendar_date between'2025-11-28'and'2026-11-27' on conflict do nothing;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
 select 'NGX','HISTMETRIC','NGN',calendar_date,5,0,'https://doclib.ngxgroup.com/test.pdf' from public.market_calendar where market='NGX' and is_trading_day and calendar_date between'2025-11-28'and'2026-11-27' on conflict do nothing;
update public.market_verified_sessions v set row_count=(select count(*) from public.market_eod_prices p where p.market='NGX' and p.currency='NGN' and p.trade_date=v.trade_date);
select pg_temp.assert_true((select high52 is null and low52 is null and history_complete and history_observed=history_expected and history_calendar_known from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Annual closes incorrectly became intraday highlow or coverage calculation failed');
update public.market_eod_prices set high=close+1,low=close/2 where symbol='HISTMETRIC' and trade_date<='2026-11-27';
select pg_temp.assert_true((select high52=7.1 and low52=0.05 from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Complete actual intraday annual observations unavailable');
update public.market_eod_prices set high=null where symbol='HISTMETRIC' and trade_date='2026-11-26';
select pg_temp.assert_true((select high52 is null and low52 is null from public.market_eod_summary('2026-11-27') where symbol='HISTMETRIC'),'Partial actual intraday annual observations accepted');
select pg_temp.assert_true(not has_function_privilege('anon','public.market_eod_summary(date)','execute') and not has_function_privilege('authenticated','public.market_eod_summary(date)','execute') and not has_function_privilege('anon','public.market_verified_stock_history(text,date)','execute') and not has_function_privilege('authenticated','public.market_verified_stock_history(text,date)','execute'),'Metrics RPC exposed through Data API');
set local role service_role;
select count(*) from public.market_eod_summary('2026-11-27');
rollback;
