-- Scoring uses the same complete-session manifest boundary as historical charts.
-- Browser roles retain no raw data access or RPC access.
create function public.market_verified_signal_history(p_from date,p_today date)
returns table(market text,symbol text,currency text,trade_date date,close numeric,volume bigint)
language sql stable security invoker set search_path='' as $$
 with verified as materialized (
  select v.trade_date from public.market_verified_sessions v
  join public.market_eod_prices p on p.market='NGX' and p.currency='NGN' and p.trade_date=v.trade_date
  where v.trade_date between p_from and p_today and p_today-p_from between 0 and 64
  group by v.trade_date,v.row_count having count(*)=v.row_count
 )
 select p.market,p.symbol,p.currency,p.trade_date,p.close,p.volume
 from verified v join public.market_eod_prices p on p.market='NGX' and p.currency='NGN' and p.trade_date=v.trade_date
 join public.market_calendar c on c.market='NGX' and c.calendar_date=v.trade_date and c.is_trading_day;
$$;
revoke all on function public.market_verified_signal_history(date,date) from public,anon,authenticated;
grant execute on function public.market_verified_signal_history(date,date) to service_role;
