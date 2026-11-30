-- Run only against an isolated disposable clone. Synthetic fixtures roll back.
begin;
create function pg_temp.signal_assert(ok boolean,message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%',message; end if; end $$;
insert into public.market_instruments(market,symbol,currency,name)values('NGX','SIGNALFIX','NGN','Synthetic signal fixture');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
 values('NGX','SIGNALFIX','NGN','2026-11-25',100,0,'https://doclib.ngxgroup.com/synthetic'),
 ('NGX','SIGNALFIX','NGN','2026-11-26',101,120,'https://doclib.ngxgroup.com/synthetic'),
 ('NGX','SIGNALFIX','NGN','2026-11-27',102,130,'https://doclib.ngxgroup.com/synthetic');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
 select '2026-11-25','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2025-11-2026.pdf',repeat('a',64),count(*),'[]'from public.market_eod_prices where market='NGX'and currency='NGN'and trade_date='2026-11-25';
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
 values('2026-11-26','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2026-11-2026.pdf',repeat('b',64),999,'[]');
set local role service_role;
select pg_temp.signal_assert((select count(*)=1 and min(trade_date)='2026-11-25' and min(volume)=0 from public.market_verified_signal_history('2026-11-24','2026-11-27')where symbol='SIGNALFIX'),'Unverified or incomplete session was admitted, or genuine zero volume lost');
select pg_temp.signal_assert((select count(*)=0 from public.market_verified_signal_history('2026-11-26','2026-11-27')where symbol='SIGNALFIX'),'Date bounds leaked older rows');
select pg_temp.signal_assert((select count(*)=0 from public.market_verified_signal_history('2026-08-01','2026-11-27')),'Unbounded history accepted');
reset role;
update public.market_calendar set is_trading_day=false where market='NGX'and calendar_date='2026-11-25';
set local role service_role;
select pg_temp.signal_assert((select count(*)=0 from public.market_verified_signal_history('2026-11-24','2026-11-27')where symbol='SIGNALFIX'),'Nontrading observation admitted');
reset role;
select pg_temp.signal_assert((select not bool_or(has_function_privilege(r.rolname,'public.market_verified_signal_history(date,date)','execute'))from pg_roles r where r.rolname in('anon','authenticated','ai_proposer','auto_approver')),'Browser or AI role can execute signal history');
select pg_temp.signal_assert((select not bool_or(has_table_privilege(r.rolname,'public.market_verified_sessions','select'))from pg_roles r where r.rolname in('anon','authenticated','ai_proposer','auto_approver')),'Browser or AI role can read manifests');
rollback;
