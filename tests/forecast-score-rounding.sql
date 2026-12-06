-- Disposable-only half-rounding parity: SQL must agree with JS Math.round.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end$$;
insert into public.market_instruments(market,symbol,currency,name) values('NGX','ROUNDTEST','NGN','Synthetic Rounding PLC');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
 select 'NGX','ROUNDTEST','NGN',calendar_date,100,200000,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf'
 from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<'2026-12-04' order by calendar_date desc limit 20) days;
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url) values('NGX','ROUNDTEST','NGN','2026-12-04',120,8000,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
 select trade_date,source_url,repeat('a',64),1,'[{"symbol":"ROUNDTEST","name":"Synthetic Rounding PLC"}]' from public.market_eod_prices where symbol='ROUNDTEST';
do $$begin
 if public.forecast_verified_price_score('ROUNDTEST','2026-12-04',clock_timestamp())<>65 then raise exception 'Floating-point half-boundary differs from application';end if;
end$$;
rollback;
