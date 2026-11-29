-- All market records are private to the service layer. Public views are
-- deliberately projected by server code; no Data API role has table grants.
create table public.market_instruments (
  market text not null check (market = 'NGX'),
  symbol text not null check (symbol ~ '^[A-Z0-9][A-Z0-9.-]{0,19}$'),
  currency text not null check (currency = 'NGN'),
  name text not null check (char_length(name) between 1 and 160),
  sector text check (char_length(sector) <= 100),
  primary key (market, symbol)
);
alter table public.market_instruments enable row level security;

create table public.market_eod_prices (
  market text not null,
  symbol text not null,
  trade_date date not null,
  currency text not null check (currency = 'NGN'),
  close numeric(20,4) not null check (close > 0),
  open numeric(20,4) check (open > 0),
  high numeric(20,4) check (high > 0),
  low numeric(20,4) check (low > 0),
  volume bigint check (volume >= 0),
  change_pct numeric(12,4),
  market_cap numeric(24,2) check (market_cap >= 0),
  source_url text not null,
  imported_at timestamptz not null default now(),
  primary key (market, symbol, trade_date),
  foreign key (market, symbol) references public.market_instruments(market, symbol),
  check (low is null or high is null or low <= high),
  check (low is null or close >= low),
  check (high is null or close <= high),
  check (open is null or low is null or open >= low),
  check (open is null or high is null or open <= high)
);
alter table public.market_eod_prices enable row level security;
create index market_eod_prices_date_idx on public.market_eod_prices (trade_date desc, market, symbol);

-- Explicit verified calendar, including non-trading days. Missing calendar days
-- result in unknown freshness, which is treated as stale by application code.
create table public.market_calendar (
  market text not null check (market = 'NGX'),
  calendar_date date not null,
  is_trading_day boolean not null,
  primary key (market, calendar_date)
);
alter table public.market_calendar enable row level security;

create table public.market_import_runs (
  id uuid primary key default gen_random_uuid(),
  market text not null check (market = 'NGX'),
  status text not null check (status in ('success','failed')),
  observed_at timestamptz not null default now(),
  source_url text not null
);
alter table public.market_import_runs enable row level security;
create index market_import_runs_observed_idx on public.market_import_runs(observed_at desc);

create table public.market_feature_flags (
  name text primary key check (name in ('public_prices','intraday_snapshots','source_rights_verified')),
  enabled boolean not null
);
alter table public.market_feature_flags enable row level security;
insert into public.market_feature_flags (name, enabled) values ('public_prices', false), ('intraday_snapshots', false);

create table public.market_saved_screens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  filters jsonb not null default '{}'::jsonb check (jsonb_typeof(filters) = 'object'),
  created_at timestamptz not null default now()
);
alter table public.market_saved_screens enable row level security;
create index market_saved_screens_user_id_idx on public.market_saved_screens(user_id);
create policy market_saved_screens_owner on public.market_saved_screens to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

revoke all on public.market_instruments, public.market_eod_prices, public.market_calendar, public.market_import_runs, public.market_feature_flags, public.market_saved_screens from public, anon, authenticated;
grant select, insert, update on public.market_instruments, public.market_eod_prices, public.market_calendar, public.market_import_runs, public.market_feature_flags, public.market_saved_screens to service_role;

-- Owner confirmed written permission for automated NGX collection and public
-- EOD distribution. Separate guard permits a rapid server-side shutdown.
insert into public.market_feature_flags (name, enabled) values ('source_rights_verified', true);

-- Atomic, service-only owner CSV ingestion. Conflicting prior values abort the
-- entire batch instead of silently changing historical prices. Uploaded CSV
-- is an assertion of provenance, not evidence of redistribution permission.
create function public.import_market_csv(p_records jsonb, p_source_url text) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare item jsonb; imported integer := 0;
begin
  if not exists (select 1 from public.market_feature_flags where name='source_rights_verified' and enabled) then
    raise exception 'Source rights are not verified';
  end if;
  if p_source_url !~ '^https://doclib[.]ngxgroup[.]com/' or pg_catalog.length(p_source_url) > 1000 then
    raise exception 'Invalid source';
  end if;
  if pg_catalog.jsonb_typeof(p_records) <> 'array' or pg_catalog.jsonb_array_length(p_records) = 0 or pg_catalog.jsonb_array_length(p_records) > 5000 then
    raise exception 'Invalid records';
  end if;
  for item in select value from pg_catalog.jsonb_array_elements(p_records) loop
    if item->>'market' <> 'NGX' or item->>'currency' <> 'NGN' or (item->>'tradeDate')::date > (now() at time zone 'Africa/Lagos')::date then
      raise exception 'Invalid market record';
    end if;
    insert into public.market_instruments(market,symbol,currency,name,sector)
    values (item->>'market',item->>'symbol',item->>'currency',item->>'name',item->>'sector') on conflict (market,symbol) do nothing;
    if exists (select 1 from public.market_instruments i where i.market=item->>'market' and i.symbol=item->>'symbol'
      and (i.currency is distinct from item->>'currency' or i.name is distinct from item->>'name' or i.sector is distinct from item->>'sector')) then
      raise exception 'Instrument metadata conflict';
    end if;
    insert into public.market_eod_prices(market,symbol,trade_date,currency,close,open,high,low,volume,change_pct,market_cap,source_url)
    values (item->>'market',item->>'symbol',(item->>'tradeDate')::date,item->>'currency',(item->>'close')::numeric,
      (item->>'open')::numeric,(item->>'high')::numeric,(item->>'low')::numeric,(item->>'volume')::bigint,
      (item->>'changePct')::numeric,(item->>'marketCap')::numeric,p_source_url)
    on conflict (market,symbol,trade_date) do nothing;
    if exists (select 1 from public.market_eod_prices p where p.market=item->>'market' and p.symbol=item->>'symbol' and p.trade_date=(item->>'tradeDate')::date
      and (p.currency is distinct from item->>'currency' or p.close is distinct from (item->>'close')::numeric
        or p.open is distinct from (item->>'open')::numeric or p.high is distinct from (item->>'high')::numeric or p.low is distinct from (item->>'low')::numeric
        or p.volume is distinct from (item->>'volume')::bigint or p.change_pct is distinct from (item->>'changePct')::numeric
        or p.market_cap is distinct from (item->>'marketCap')::numeric)) then
      raise exception 'Conflicting historical price';
    end if;
    imported := imported + 1;
  end loop;
  insert into public.market_import_runs(market,status,source_url) values ('NGX','success',p_source_url);
  return imported;
end;
$$;
revoke all on function public.import_market_csv(jsonb,text) from public, anon, authenticated;
grant execute on function public.import_market_csv(jsonb,text) to service_role;

-- A unique claim prevents concurrent scheduler deliveries from triggering
-- multiple imports for the same trading date and configured retry slot.
create table public.market_scheduler_claims (
  market text not null check (market = 'NGX'),
  trade_date date not null,
  slot text not null check (slot in ('16:30','17:00','18:00')),
  status text not null check (status in ('running','success','failed')),
  started_at timestamptz not null default now(),
  primary key (market, trade_date, slot)
);
alter table public.market_scheduler_claims enable row level security;
revoke all on public.market_scheduler_claims from public, anon, authenticated;
grant select, insert, update on public.market_scheduler_claims to service_role;

-- Serialize daily claims. A completed success or in-flight import suppresses
-- later retries, while a failed slot permits the next scheduled attempt.
create function public.market_claim_scheduler_slot(p_trade_date date,p_slot text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_trade_date is null or p_slot not in ('16:30','17:00','18:00') then
    raise exception 'Invalid schedule claim' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-eod:' || p_trade_date::text,0));
  if exists(select 1 from public.market_scheduler_claims where market='NGX' and trade_date=p_trade_date and (status in ('running','success') or slot=p_slot)) then return false; end if;
  insert into public.market_scheduler_claims(market,trade_date,slot,status) values ('NGX',p_trade_date,p_slot,'running');
  return true;
end;
$$;
revoke all on function public.market_claim_scheduler_slot(date,text) from public, anon, authenticated;
grant execute on function public.market_claim_scheduler_slot(date,text) to service_role;


-- One latest observation per instrument, with bounded calendar-backed metrics.
-- This function is available only to the trusted service layer.
create function public.market_eod_summary(p_today date)
returns table (market text, symbol text, currency text, trade_date date, close numeric,
  change_pct numeric, volume bigint, market_cap numeric, avg_volume20 numeric,
  momentum20_pct numeric, high52 numeric, low52 numeric)
language sql stable security invoker set search_path = '' as $$
  with latest as (
    select p.market,p.symbol,p.currency,p.trade_date,p.close,p.change_pct,p.volume,p.market_cap
    from public.market_instruments i
    cross join lateral (
      select x.market,x.symbol,x.currency,x.trade_date,x.close,x.change_pct,x.volume,x.market_cap
      from public.market_eod_prices x
      where x.market=i.market and x.symbol=i.symbol and x.currency='NGN' and x.trade_date<=p_today
      order by x.trade_date desc limit 1
    ) p
    where i.market='NGX' and i.currency='NGN'
  )
  select l.market,l.symbol,l.currency,l.trade_date,l.close,l.change_pct,l.volume,l.market_cap,
    case when prior.days=20 and prior.calendar_days=l.trade_date-prior.oldest and prior.prices=20 and prior.volumes=20 then prior.avg_volume end,
    case when prior.days=20 and prior.calendar_days=l.trade_date-prior.oldest and prior.prices=20 and prior.oldest_close>0 then (l.close/prior.oldest_close-1)*100 end,
    case when annual.calendar_days=365 and annual.trading_days>0 and annual.complete_days=annual.trading_days then annual.highest end,
    case when annual.calendar_days=365 and annual.trading_days>0 and annual.complete_days=annual.trading_days then annual.lowest end
  from latest l
  cross join lateral (
    select count(*)::int as days, min(d.calendar_date) as oldest,
      (select count(*)::int from public.market_calendar c where c.market=l.market and c.calendar_date>=min(d.calendar_date) and c.calendar_date<l.trade_date) as calendar_days,
      count(p.close)::int as prices, count(p.volume)::int as volumes, avg(p.volume) as avg_volume,
      (array_agg(p.close order by d.calendar_date asc))[1] as oldest_close
    from (select c.calendar_date from public.market_calendar c where c.market=l.market and c.is_trading_day and c.calendar_date<l.trade_date order by c.calendar_date desc limit 20) d
    left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.trade_date=d.calendar_date
  ) prior
  cross join lateral (
    select count(*)::int as calendar_days, count(*) filter (where c.is_trading_day)::int as trading_days,
      count(*) filter (where c.is_trading_day and p.high is not null and p.low is not null)::int as complete_days,
      max(p.high) filter (where c.is_trading_day) as highest, min(p.low) filter (where c.is_trading_day) as lowest
    from public.market_calendar c left join public.market_eod_prices p on p.market=l.market and p.symbol=l.symbol and p.trade_date=c.calendar_date
    where c.market=l.market and c.calendar_date between l.trade_date-364 and l.trade_date
  ) annual;
$$;
revoke all on function public.market_eod_summary(date) from public, anon, authenticated;
grant execute on function public.market_eod_summary(date) to service_role;

-- Auditable source provenance, supplied by the owner for verified setup data.
create table public.market_setup_imports (
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('instruments','calendar')),
 source_url text not null, record_count integer not null, created_at timestamptz not null default now()
);
alter table public.market_setup_imports enable row level security;
revoke all on public.market_setup_imports from public, anon, authenticated;
grant select,insert on public.market_setup_imports to service_role;
create function public.import_market_setup(p_kind text,p_records jsonb,p_source text) returns integer
language plpgsql security invoker set search_path='' as $$
declare item jsonb; n integer:=0;
begin
 if p_kind not in ('instruments','calendar') or p_source !~ '^https://(doclib[.]ngxgroup[.]com|ngxgroup[.]com)/' or length(p_source)>1000 or jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records) not between 1 and 2000 then raise exception 'Invalid setup'; end if;
 for item in select value from jsonb_array_elements(p_records) loop
  if p_kind='instruments' then
   if exists(select 1 from public.market_instruments i where i.market='NGX' and (i.symbol=item->>'symbol' or i.name=item->>'name') and (i.symbol is distinct from item->>'symbol' or i.name is distinct from item->>'name' or i.sector is distinct from item->>'sector')) then raise exception 'Conflicting instrument'; end if;
   insert into public.market_instruments(market,symbol,currency,name,sector) values('NGX',item->>'symbol','NGN',item->>'name',item->>'sector') on conflict(market,symbol) do nothing;
  else
   if exists(select 1 from public.market_calendar c where c.market='NGX' and c.calendar_date=(item->>'date')::date and c.is_trading_day is distinct from (item->>'isTradingDay')::boolean) then raise exception 'Conflicting calendar day'; end if;
   insert into public.market_calendar(market,calendar_date,is_trading_day) values('NGX',(item->>'date')::date,(item->>'isTradingDay')::boolean) on conflict(market,calendar_date) do nothing;
  end if;
  n:=n+1;
 end loop;
 insert into public.market_setup_imports(kind,source_url,record_count) values(p_kind,p_source,n);
 return n;
end $$;
revoke all on function public.import_market_setup(text,jsonb,text) from public,anon,authenticated;
grant execute on function public.import_market_setup(text,jsonb,text) to service_role;
