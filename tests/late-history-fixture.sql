-- Minimal disposable schema for exercising the real late-registration SQL.
do $$ declare role_name text; begin
 foreach role_name in array array['anon','authenticated','service_role','ai_proposer','auto_approver'] loop
  if not exists(select 1 from pg_roles where rolname=role_name) then execute format('create role %I nologin',role_name); end if;
 end loop;
end $$;
create table public.market_feature_flags(name text primary key,enabled boolean not null);
insert into public.market_feature_flags values ('ngx_collection_enabled',true);
create table public.market_calendar(market text,calendar_date date,is_trading_day boolean,primary key(market,calendar_date));
insert into public.market_calendar
select 'NGX',d::date,extract(isodow from d)<6
from generate_series((clock_timestamp() at time zone 'Africa/Lagos')::date-12,
 (clock_timestamp() at time zone 'Africa/Lagos')::date,interval '1 day') d;
create table public.market_verified_sessions(trade_date date primary key);
create table public.market_history_run(id uuid primary key);
insert into public.market_history_run values('10000000-0000-4000-8000-000000000001');
create table public.market_history_targets(trade_date date primary key,run_id uuid not null references public.market_history_run(id),status text default 'pending',expires_at timestamptz);
create function public.market_history_claim() returns setof public.market_history_targets
language sql as $$ select * from public.market_history_targets where status in ('pending','running') order by trade_date limit 1 $$;
create table public.market_ngx_request_history(id uuid primary key,kind text,document text,trade_date date,slot text,started_at timestamptz);
create table public.market_publication_checks(trade_date date,slot text,status text,requests_used integer,http_status integer,revalidated boolean,observed_at timestamptz,request_id uuid references public.market_ngx_request_history(id),body_base64 text,body_sha256 text,primary key(trade_date,slot));
