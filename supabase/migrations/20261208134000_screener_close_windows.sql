-- One bounded aggregate for the authenticated Screener. No raw history sent to clients.
create function public.screener_close_windows(p_date date)
returns table(symbol text,close5 numeric,low_close numeric,high_close numeric,samples bigint)
language sql stable security invoker set search_path='' as $$
 with days as materialized (
  select calendar_date as dt,row_number() over(order by calendar_date desc) n
  from public.market_calendar where market='NGX' and is_trading_day and calendar_date<=p_date
  order by calendar_date desc limit 60
 ), verified as materialized (
  select d.dt,d.n from days d join public.market_verified_sessions v on v.trade_date=d.dt
  join public.market_eod_prices p on p.trade_date=d.dt and p.market='NGX' and p.currency='NGN'
  group by d.dt,d.n,v.row_count having count(*)=v.row_count
 )
 select p.symbol,max(p.close) filter(where v.n=6),min(p.close),max(p.close),count(*)
 from verified v join public.market_eod_prices p on p.trade_date=v.dt and p.market='NGX' and p.currency='NGN'
 where (select count(*) from days)=60 and (select max(dt) from days)=p_date
 and (select count(*) from public.market_calendar where market='NGX' and calendar_date between (select min(dt) from days) and p_date)=p_date-(select min(dt) from days)+1
 group by p.symbol having bool_or(v.dt=p_date);
$$;
revoke all on function public.screener_close_windows(date) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.screener_close_windows(date) to service_role;
