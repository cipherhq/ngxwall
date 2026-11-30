-- Shared market metrics use only atomically verified complete sessions. Raw
-- observations remain unchanged; close extrema never populate intraday fields.
drop function public.market_eod_summary(date);
create function public.market_eod_summary(p_today date)
returns table (market text, symbol text, currency text, trade_date date, close numeric,
 change_pct numeric, volume bigint, market_cap numeric, avg_volume20 numeric,
 momentum20_pct numeric, high52 numeric, low52 numeric, change_pct_source text,
 moving_average50 numeric, volume_ratio20 numeric, observed_close_min numeric,
 observed_close_max numeric, history_first date, history_last date,
 history_observed integer, history_expected integer, history_calendar_known boolean,
 history_complete boolean)
language sql stable security invoker set search_path='' as $$
 with verified as materialized (
  select v.trade_date from public.market_verified_sessions v
  join public.market_eod_prices p on p.market='NGX' and p.currency='NGN' and p.trade_date=v.trade_date
  group by v.trade_date,v.row_count having count(*)=v.row_count
 ), latest as (
  select p.* from public.market_instruments i cross join lateral (
   select x.* from public.market_eod_prices x where x.market=i.market and x.symbol=i.symbol
    and x.currency='NGN' and x.trade_date<=p_today order by x.trade_date desc limit 1
  ) p where i.market='NGX' and i.currency='NGN'
 )
 select l.market,l.symbol,l.currency,l.trade_date,l.close,
  coalesce(l.change_pct,case when current_verified.ok and adjacent.valid and adjacent.prior_close>0 then (l.close/adjacent.prior_close-1)*100 end),
  l.volume,l.market_cap,
  case when fresh.ok and current_verified.ok and prior.valid then prior.avg_volume end,
  case when fresh.ok and current_verified.ok and prior.valid and prior.oldest_close>0 then (l.close/prior.oldest_close-1)*100 end,
  case when fresh.ok and annual.calendar_days=365 and annual.trading_days>0 and annual.complete_days=annual.trading_days then annual.highest end,
  case when fresh.ok and annual.calendar_days=365 and annual.trading_days>0 and annual.complete_days=annual.trading_days then annual.lowest end,
  case when l.change_pct is not null then 'official' when current_verified.ok and adjacent.valid and adjacent.prior_close>0 then 'derived' end,
  case when current_verified.ok and moving.valid then moving.average_close end,
  case when fresh.ok and current_verified.ok and prior.valid and prior.avg_volume>0 and l.volume is not null then l.volume/prior.avg_volume end,
  observed.lowest,observed.highest,observed.first_date,observed.last_date,observed.observed_days,
  case when observed.calendar_days=364 then observed.expected_days end,
  observed.calendar_days=364,
  observed.calendar_days=364 and observed.expected_days>0 and observed.observed_days=observed.expected_days
 from latest l
 cross join lateral (
  select exists(select 1 from verified v join public.market_calendar c
   on c.market=l.market and c.calendar_date=v.trade_date and c.is_trading_day where v.trade_date=l.trade_date) as ok
 ) current_verified
 cross join lateral (
  select p_today-l.trade_date between 0 and 32
   and count(*)=p_today-l.trade_date and count(*) filter(where c.is_trading_day)<=1 as ok
  from public.market_calendar c where c.market=l.market and c.calendar_date>l.trade_date and c.calendar_date<=p_today
 ) fresh
 cross join lateral (
  select count(*)=20 and count(p.close)=20 and count(p.volume)=20 and count(v.trade_date)=20
   and (select count(*) from public.market_calendar c where c.market=l.market and c.calendar_date>=min(d.calendar_date) and c.calendar_date<=l.trade_date)=l.trade_date-min(d.calendar_date)+1 as valid,
   avg(p.volume) as avg_volume,(array_agg(p.close order by d.calendar_date))[1] as oldest_close
  from (select c.calendar_date from public.market_calendar c where c.market=l.market and c.is_trading_day and c.calendar_date<l.trade_date order by c.calendar_date desc limit 20) d
  left join verified v on v.trade_date=d.calendar_date
  left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.trade_date=d.calendar_date and p.currency='NGN'
 ) prior
 cross join lateral (
  select count(*)=50 and count(p.close)=50 and count(v.trade_date)=50
   and (select count(*) from public.market_calendar c where c.market=l.market and c.calendar_date>=min(d.calendar_date) and c.calendar_date<=l.trade_date)=l.trade_date-min(d.calendar_date)+1 as valid,
   avg(p.close) as average_close
  from (select c.calendar_date from public.market_calendar c where c.market=l.market and c.is_trading_day and c.calendar_date<=l.trade_date order by c.calendar_date desc limit 50) d
  left join verified v on v.trade_date=d.calendar_date
  left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.trade_date=d.calendar_date and p.currency='NGN'
 ) moving
 cross join lateral (
  select v.trade_date is not null and p.close>0
   and (select count(*) from public.market_calendar c where c.market=l.market and c.calendar_date between d.calendar_date and l.trade_date)=l.trade_date-d.calendar_date+1 as valid,
   p.close as prior_close
  from (select max(c.calendar_date) as calendar_date from public.market_calendar c where c.market=l.market and c.is_trading_day and c.calendar_date<l.trade_date) d
  left join verified v on v.trade_date=d.calendar_date
  left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.currency='NGN' and p.trade_date=d.calendar_date
 ) adjacent
 cross join lateral (
  select count(*)::int as calendar_days,count(*) filter(where c.is_trading_day)::int as trading_days,
   count(*) filter(where c.is_trading_day and v.trade_date is not null and p.high is not null and p.low is not null)::int as complete_days,
   max(p.high) filter(where c.is_trading_day and v.trade_date is not null) as highest,
   min(p.low) filter(where c.is_trading_day and v.trade_date is not null) as lowest
  from public.market_calendar c left join verified v on v.trade_date=c.calendar_date
  left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.currency='NGN' and p.trade_date=c.calendar_date
  where c.market=l.market and c.calendar_date between l.trade_date-364 and l.trade_date
 ) annual
 -- Only the latest contiguous verified suffix can contribute a closing range.
 -- A missing calendar date is itself a gap; never assume it was a closure.
 cross join lateral (
  select max(d::date) as last_gap
  from pg_catalog.generate_series((l.trade_date-363)::timestamp,l.trade_date::timestamp,interval '1 day') d
  left join public.market_calendar c on c.market=l.market and c.calendar_date=d::date
  left join verified v on v.trade_date=d::date
  left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.currency='NGN' and p.trade_date=d::date
  where c.calendar_date is null or (c.is_trading_day and (v.trade_date is null or p.close is null))
 ) continuity
 cross join lateral (
  select count(*)::int as calendar_days,count(*) filter(where c.is_trading_day)::int as expected_days,
   count(p.close) filter(where c.is_trading_day and v.trade_date is not null and (continuity.last_gap is null or c.calendar_date>continuity.last_gap))::int as observed_days,
   min(p.close) filter(where c.is_trading_day and v.trade_date is not null and (continuity.last_gap is null or c.calendar_date>continuity.last_gap)) as lowest,
   max(p.close) filter(where c.is_trading_day and v.trade_date is not null and (continuity.last_gap is null or c.calendar_date>continuity.last_gap)) as highest,
   min(p.trade_date) filter(where c.is_trading_day and v.trade_date is not null and (continuity.last_gap is null or c.calendar_date>continuity.last_gap)) as first_date,
   max(p.trade_date) filter(where c.is_trading_day and v.trade_date is not null and (continuity.last_gap is null or c.calendar_date>continuity.last_gap)) as last_date
  from public.market_calendar c left join verified v on v.trade_date=c.calendar_date
  left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.currency='NGN' and p.trade_date=c.calendar_date
  where c.market=l.market and c.calendar_date between l.trade_date-363 and l.trade_date
 ) observed;
$$;
revoke all on function public.market_eod_summary(date) from public,anon,authenticated;
grant execute on function public.market_eod_summary(date) to service_role;

create function public.market_verified_stock_history(p_symbol text,p_today date)
returns table(trade_date date,close numeric)
language sql stable security invoker set search_path='' as $$
 select p.trade_date,p.close from public.market_eod_prices p
 join public.market_verified_sessions v on v.trade_date=p.trade_date
 join public.market_calendar c on c.market=p.market and c.calendar_date=p.trade_date and c.is_trading_day
 where p.market='NGX' and p.currency='NGN' and p.symbol=p_symbol and p.trade_date<=p_today
  and v.row_count=(select count(*) from public.market_eod_prices x where x.market='NGX' and x.currency='NGN' and x.trade_date=v.trade_date);
$$;
revoke all on function public.market_verified_stock_history(text,date) from public,anon,authenticated;
grant execute on function public.market_verified_stock_history(text,date) to service_role;
