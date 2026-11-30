-- One immutable, owner-started allowance; no production job starts on migration.
create table public.market_history_run (
 singleton boolean primary key default true check(singleton),
 id uuid not null unique default gen_random_uuid(),
 authorized_by uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(),
 cutoff_date date not null,
 calendar_snapshot jsonb not null check(jsonb_typeof(calendar_snapshot)='array'),
 holiday_snapshot jsonb not null check(jsonb_typeof(holiday_snapshot)='array')
);
alter table public.market_history_run enable row level security;
revoke all on public.market_history_run from public,anon,authenticated,service_role;
grant select on public.market_history_run to service_role;
create index market_history_run_owner_idx on public.market_history_run(authorized_by);

alter table public.app_operational_alerts add column market_history_run_id uuid references public.market_history_run(id);
create unique index app_operational_alerts_history_once_idx on public.app_operational_alerts(market_history_run_id);

create table public.market_history_targets (
 trade_date date primary key,
 run_id uuid not null references public.market_history_run(id),
 status text not null default 'pending' check(status in ('pending','running','loaded','skipped','missing')),
 step text not null default 'summary' check(step in ('summary','shares','import')),
 summary_attempts integer not null default 0 check(summary_attempts between 0 and 3),
 shares_attempts integer not null default 0 check(shares_attempts between 0 and 3),
 due_at timestamptz not null default clock_timestamp(),
 lease_token uuid,
 started_at timestamptz,
 expires_at timestamptz,
 reason text check(reason in ('request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict','attempts_exhausted')),
 summary_sha256 text check(summary_sha256 ~ '^[0-9a-f]{64}$'),
 shares_date date,
 row_count integer check(row_count between 1 and 2000),
 check(status<>'running' or (lease_token is not null and started_at is not null and expires_at is not null))
);
alter table public.market_history_targets enable row level security;
revoke all on public.market_history_targets from public,anon,authenticated,service_role;
grant select on public.market_history_targets to service_role;
create index market_history_targets_run_idx on public.market_history_targets(run_id);
create index market_history_targets_due_idx on public.market_history_targets(trade_date,due_at) where status in ('pending','running');

create table public.market_verified_sessions (
 trade_date date primary key,
 source_url text not null check(source_url ~ '^https://doclib[.]ngxgroup[.]com/DownloadsContent/DAILY%20SUMMARY%20FOR%20[0-9]{2}-[0-9]{2}-[0-9]{4}[.]pdf$'),
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 row_count integer not null check(row_count between 1 and 2000),
 verified_at timestamptz not null default clock_timestamp(),
 identities jsonb not null check(jsonb_typeof(identities)='array')
);
alter table public.market_verified_sessions enable row level security;
revoke all on public.market_verified_sessions from public,anon,authenticated,service_role;
grant select on public.market_verified_sessions to service_role;

-- Identity evidence is dated and separate from canonical current metadata.
-- A report proves its own date only. Wider intervals require reviewed evidence;
-- neither current metadata nor a cached modern shares list grants one.
create table public.market_historical_identities (
 report_date date primary key,
 source_url text not null,
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 identities jsonb not null check(jsonb_typeof(identities)='array'),
 verified_at timestamptz not null default clock_timestamp()
);
alter table public.market_historical_identities enable row level security;
revoke all on public.market_historical_identities from public,anon,authenticated,service_role;
grant select on public.market_historical_identities to service_role;

create table public.market_ngx_request_clock (
 singleton boolean primary key default true check(singleton),
 last_started_at timestamptz,
 cooldown_until timestamptz
);
alter table public.market_ngx_request_clock enable row level security;
revoke all on public.market_ngx_request_clock from public,anon,authenticated,service_role;
insert into public.market_ngx_request_clock(singleton) values(true);
create table public.market_ngx_request_history (
 id uuid primary key,
 started_at timestamptz not null,
 trade_date date not null,
 document text not null check(document in ('summary','shares')),
 kind text not null check(kind in ('daily','history')),
 slot text not null
);
alter table public.market_ngx_request_history enable row level security;
revoke all on public.market_ngx_request_history from public,anon,authenticated,service_role;
grant select on public.market_ngx_request_history to service_role;
create index market_ngx_request_history_date_idx on public.market_ngx_request_history(trade_date,started_at);
create unique index market_ngx_daily_document_once_idx on public.market_ngx_request_history(trade_date,slot,document) where kind='daily';
alter table public.market_ngx_request_permits add column history_step text check(history_step in ('summary','shares'));

create function public.market_history_start(p_owner uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare run uuid; cutoff date; oldest date; dates date[]; snap jsonb; holidays jsonb;
begin
 perform 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active' for share;
 if not found then raise exception 'Owner authorization required'; end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then raise exception 'Collection stopped'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-history-start',0));
 select id into run from public.market_history_run;
 if run is not null then return run; end if;
 cutoff := (clock_timestamp() at time zone 'Africa/Lagos')::date;
 if (clock_timestamp() at time zone 'Africa/Lagos')::time < time '16:00' then cutoff:=cutoff-1; end if;
 -- Lock calendar and holiday provenance through immutable target creation.
 perform 1 from public.market_calendar where market='NGX' and calendar_date between cutoff-200 and cutoff order by calendar_date for share;
 perform 1 from public.market_holidays where holiday_date between cutoff-200 and cutoff order by holiday_date for share;
 select array_agg(calendar_date order by calendar_date),min(calendar_date) into dates,oldest
 from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<=cutoff order by calendar_date desc limit 60) d;
 if cardinality(dates) is distinct from 60 or oldest<cutoff-200 or
 (select count(*) from public.market_calendar where market='NGX' and calendar_date between oldest and cutoff)<>cutoff-oldest+1 then raise exception 'Calendar coverage unavailable'; end if;
 select jsonb_agg(jsonb_build_object('date',calendar_date,'trading',is_trading_day) order by calendar_date) into snap from public.market_calendar where market='NGX' and calendar_date between oldest and cutoff;
 select coalesce(jsonb_agg(to_jsonb(h) order by holiday_date),'[]'::jsonb) into holidays from public.market_holidays h where holiday_date between oldest and cutoff;
 insert into public.market_history_run(authorized_by,cutoff_date,calendar_snapshot,holiday_snapshot) values(p_owner,cutoff,snap,holidays) returning id into run;
 insert into public.market_history_targets(trade_date,run_id) select d,run from unnest(dates) d;
 return run;
end $$;
revoke all on function public.market_history_start(uuid) from public,anon,authenticated;
grant execute on function public.market_history_start(uuid) to service_role;

create function public.market_history_claim() returns setof public.market_history_targets
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; now_at timestamptz:=clock_timestamp();
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return; end if;
 -- One earliest unfinished row overall: SKIP LOCKED would permit overtaking.
 select * into t from public.market_history_targets where status in ('pending','running') order by trade_date limit 1 for update;
 if not found then return; end if;
 if (t.status='running' and t.expires_at>now_at) or t.due_at>now_at then return; end if;
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=t.trade_date and is_trading_day) then
  update public.market_history_targets set status='missing',reason='calendar_conflict',lease_token=null where trade_date=t.trade_date; insert into public.app_operational_alerts(kind,detail,market_history_run_id) values('job_failed','Historical NGX imports need owner review. Check history operations and the missing-date CSV fallback.',t.run_id) on conflict(market_history_run_id) do nothing; return;
 end if;
 -- Complete proof was created atomically with exact price set; never count rows
 -- or rely on a prior success banner/cache entry to infer completeness.
 if exists(select 1 from public.market_verified_sessions v where v.trade_date=t.trade_date and v.row_count=(select count(*) from public.market_eod_prices p where p.market='NGX' and p.trade_date=t.trade_date)) then
  update public.market_history_targets set status='skipped',row_count=(select row_count from public.market_verified_sessions where trade_date=t.trade_date),lease_token=null where trade_date=t.trade_date; return;
 end if;
 if (t.step='summary' and t.summary_attempts>=3) or (t.step='shares' and t.shares_attempts>=3) then
  update public.market_history_targets set status='missing',reason='attempts_exhausted',lease_token=null where trade_date=t.trade_date; insert into public.app_operational_alerts(kind,detail,market_history_run_id) values('job_failed','Historical NGX imports need owner review. Check history operations and the missing-date CSV fallback.',t.run_id) on conflict(market_history_run_id) do nothing; return;
 end if;
 update public.market_history_targets set status='running',lease_token=gen_random_uuid(),started_at=now_at,expires_at=now_at+interval '90 seconds',reason=null where trade_date=t.trade_date returning * into t;
 return next t;
end $$;
revoke all on function public.market_history_claim() from public,anon,authenticated;
grant execute on function public.market_history_claim() to service_role;

create function public.market_history_begin_request(p_date date,p_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; permit uuid;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return null; end if;
 select * into t from public.market_history_targets where trade_date=p_date and lease_token=p_token and status='running' and expires_at>clock_timestamp() for share;
 if not found or t.step not in ('summary','shares') then return null; end if;
 insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step)
 values(p_date,'history',p_token,least(t.expires_at,t.started_at+interval '90 seconds'),t.step) returning id into permit;
 return permit;
end $$;
revoke all on function public.market_history_begin_request(date,uuid) from public,anon,authenticated;
grant execute on function public.market_history_begin_request(date,uuid) to service_role;

-- Serializes daily, shares, conditionals and retries on the same durable clock.
-- Admission consumes attempt before fetch; an invocation crash cannot erase it.
create or replace function public.market_admit_ngx_request(p_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits; t public.market_history_targets; expiry timestamptz; last_at timestamptz; now_at timestamptz;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for update;
 if not found then return null; end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;
 now_at:=clock_timestamp();
 if exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>now_at) or last_at>now_at-interval '10 seconds' or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>now_at) then return null; end if;
 select * into p from public.market_ngx_request_permits where id=p_token;
 if not found or p.stopping or p.requests_made<>0 or p.expires_at<=now_at then return null; end if;
 if p.slot='history' then
  select * into t from public.market_history_targets where trade_date=p.trade_date and lease_token=p.lease_token and status='running' and expires_at>now_at for update;
  if not found or t.step<>p.history_step or (t.step='summary' and t.summary_attempts>=3) or (t.step='shares' and t.shares_attempts>=3) then return null; end if;
  update public.market_history_targets set summary_attempts=summary_attempts+case when step='summary' then 1 else 0 end,
   shares_attempts=shares_attempts+case when step='shares' then 1 else 0 end where trade_date=t.trade_date;
 else
  select lease_expires_at into expiry from public.market_scheduler_claims where market='NGX' and trade_date=p.trade_date and slot=p.slot and lease_token=p.lease_token and status='running' for share;
  if expiry is null or expiry<=now_at then return null; end if;
  if exists(select 1 from public.market_ngx_request_history where kind='daily' and trade_date=p.trade_date and slot=p.slot and document=coalesce(p.history_step,'summary')) then return null; end if;
 end if;
 update public.market_ngx_request_permits set request_started_at=now_at,requests_made=1 where id=p_token and not stopping and expires_at>now_at and requests_made=0;
 if not found then return null; end if;
 update public.market_ngx_request_clock set last_started_at=now_at where singleton;
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot) values(p_token,now_at,p.trade_date,coalesce(p.history_step,'summary'),case when p.slot='history' then 'history' else 'daily' end,p.slot);
 return p_token;
end $$;

-- Cache and progress writes share the live lease fence, including after stop.
create or replace function public.market_put_ngx_document(p_token uuid,p_url text,p_body text,p_sha256 text,p_etag text,p_last_modified text) returns void
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then raise exception 'NGX collection disabled'; end if;
 select * into p from public.market_ngx_request_permits where id=p_token and expires_at>clock_timestamp() and requests_made=1 and not stopping;
 if not found then raise exception 'Request fence expired'; end if;
 if p.slot='history' then
  perform 1 from public.market_history_targets where trade_date=p.trade_date and lease_token=p.lease_token and status='running' and expires_at>clock_timestamp() for share;
 else
  perform 1 from public.market_scheduler_claims where market='NGX' and trade_date=p.trade_date and slot=p.slot and lease_token=p.lease_token and status='running' and lease_expires_at>clock_timestamp() for share;
 end if;
 if not found then raise exception 'Lease fence expired'; end if;
 perform 1 from public.market_ngx_request_permits where id=p_token and expires_at>clock_timestamp() and requests_made=1 and not stopping for share;
 if not found then raise exception 'Request fence expired'; end if;
 insert into public.market_document_cache(source_url,body_base64,body_sha256,etag,last_modified,fetched_at)
 values(p_url,p_body,p_sha256,p_etag,p_last_modified,clock_timestamp())
 on conflict(source_url) do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,fetched_at=excluded.fetched_at;
 if p.expires_at<=clock_timestamp() then raise exception 'Request fence expired'; end if;
end $$;

create function public.market_history_advance(p_date date,p_token uuid,p_sha text default null,p_identities jsonb default null,p_error text default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; next_due timestamptz; attempts integer;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 select * into t from public.market_history_targets where trade_date=p_date and lease_token=p_token and status='running' and expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 select greatest(clock_timestamp(),coalesce(last_started_at+interval '10 seconds',clock_timestamp()),coalesce(cooldown_until,clock_timestamp())) into next_due from public.market_ngx_request_clock where singleton;
 if p_error is not null then
  if p_error not in ('deferred','request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict') then raise exception 'Invalid reason'; end if;
  attempts:=case when t.step='summary' then t.summary_attempts else t.shares_attempts end;
  update public.market_history_targets set status=case when p_error in ('invalid_document','identity_unresolved','historical_conflict','calendar_conflict') or (p_error='request_failed' and attempts>=3) then 'missing' else 'pending' end,
   reason=case when p_error='deferred' then null else p_error end,
   due_at=case when p_error='request_failed' then greatest(next_due,clock_timestamp()+make_interval(secs=>power(2,attempts)::integer*10)) else next_due end,
   lease_token=null where trade_date=p_date;
  if exists(select 1 from public.market_history_targets where trade_date=p_date and status='missing') then insert into public.app_operational_alerts(kind,detail,market_history_run_id) values('job_failed','Historical NGX imports need owner review. Check history operations and the missing-date CSV fallback.',t.run_id) on conflict(market_history_run_id) do nothing; end if;
  if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
  return true;
 end if;
 if t.step='summary' then
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' or not exists(select 1 from public.market_document_cache where body_sha256=p_sha and source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf') then raise exception 'Summary evidence missing'; end if;
  update public.market_history_targets set summary_sha256=p_sha,step='shares',status='pending',due_at=next_due,lease_token=null where trade_date=p_date;
 elsif t.step='shares' then
  if p_sha is null or p_sha !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_identities)<>'array' or jsonb_array_length(p_identities) not between 1 and 2000 or
    not exists(select 1 from public.market_document_cache where body_sha256=p_sha and source_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf') then raise exception 'Identity evidence missing'; end if;
  if exists(select 1 from public.market_historical_identities where report_date=p_date and (body_sha256<>p_sha or identities<>p_identities)) then raise exception 'Identity evidence conflict'; end if;
  insert into public.market_historical_identities(report_date,source_url,body_sha256,identities) values(p_date,'https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf',p_sha,p_identities) on conflict do nothing;
  update public.market_history_targets set shares_date=p_date,step='import',status='pending',due_at=clock_timestamp(),lease_token=null where trade_date=p_date;
 else raise exception 'Invalid step'; end if;
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 return true;
end $$;
revoke all on function public.market_history_advance(date,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.market_history_advance(date,uuid,text,jsonb,text) to service_role;

-- All ingestion paths acquire identical date locks, including owner CSV.
create function public.market_serialize_price_date() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||new.trade_date::text,0));
 if TG_OP='UPDATE' and exists(select 1 from public.market_verified_sessions where trade_date=old.trade_date) then raise exception 'Verified history is immutable'; end if;
 if TG_OP='INSERT' and exists(select 1 from public.market_verified_sessions where trade_date=new.trade_date) and not exists(select 1 from public.market_eod_prices where market=new.market and symbol=new.symbol and trade_date=new.trade_date) then raise exception 'Verified session is immutable'; end if;
 return new;
end $$;
revoke all on function public.market_serialize_price_date() from public,anon,authenticated,service_role;
create trigger market_price_date_serialization before insert or update on public.market_eod_prices for each row execute function public.market_serialize_price_date();

create function public.market_history_import(p_date date,p_token uuid,p_records jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; ids jsonb; item jsonb; n integer; preexisting integer; url text;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then raise exception 'Collection disabled'; end if;
 select * into t from public.market_history_targets where trade_date=p_date and lease_token=p_token and status='running' and expires_at>clock_timestamp() and step='import' for update;
 if not found then raise exception 'History lease expired'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||p_date::text,0));
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=p_date and is_trading_day) then raise exception 'Calendar conflict'; end if;
 select identities into ids from public.market_historical_identities where report_date=t.shares_date and report_date=p_date;
 if ids is null or jsonb_typeof(p_records)<>'array' then raise exception 'Identity evidence missing'; end if;
 n:=jsonb_array_length(p_records);
 if n not between 1 and 2000 or n<>jsonb_array_length(ids) or n<>(select count(distinct x->>'symbol') from jsonb_array_elements(p_records) x) then raise exception 'Incomplete universe'; end if;
 url:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf';
 if not exists(select 1 from public.market_document_cache where source_url=url and body_sha256=t.summary_sha256) then raise exception 'Source evidence missing'; end if;
 if exists(select 1 from public.market_eod_prices p where p.market='NGX' and p.trade_date=p_date and not exists(select 1 from jsonb_array_elements(p_records) x where x->>'symbol'=p.symbol)) then raise exception 'Conflicting historical universe'; end if;
 select count(*) into preexisting from public.market_eod_prices where market='NGX' and trade_date=p_date;
 for item in select value from jsonb_array_elements(p_records) loop
  if item->>'market' is distinct from 'NGX' or item->>'currency' is distinct from 'NGN' or (item->>'tradeDate')::date is distinct from p_date or item->>'open' is not null or item->>'high' is not null or item->>'low' is not null or
   not exists(select 1 from jsonb_array_elements(ids) x where x->>'symbol'=item->>'symbol' and x->>'name'=item->>'name') then raise exception 'Historical identity mismatch'; end if;
  if exists(select 1 from public.market_instruments i where i.market='NGX' and i.symbol=item->>'symbol' and i.name<>item->>'name') then raise exception 'Unresolved historical issuer continuity'; end if;
  -- Only fill previously absent instruments; historical aliases never rewrite
  -- a modern canonical name/sector. Capitalization is source-observed per date.
  insert into public.market_instruments(market,symbol,currency,name,sector) values('NGX',item->>'symbol','NGN',item->>'name',item->>'sector') on conflict do nothing;
  insert into public.market_eod_prices(market,symbol,trade_date,currency,close,open,high,low,volume,change_pct,market_cap,source_url)
  values('NGX',item->>'symbol',p_date,'NGN',(item->>'close')::numeric,null,null,null,(item->>'volume')::bigint,(item->>'changePct')::numeric,(item->>'marketCap')::numeric,url) on conflict do nothing;
  if exists(select 1 from public.market_eod_prices p where p.market='NGX' and p.symbol=item->>'symbol' and p.trade_date=p_date and (p.close is distinct from (item->>'close')::numeric or p.open is not null or p.high is not null or p.low is not null or p.volume is distinct from (item->>'volume')::bigint or p.change_pct is distinct from (item->>'changePct')::numeric or p.market_cap is distinct from (item->>'marketCap')::numeric)) then raise exception 'Conflicting historical price'; end if;
 end loop;
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) values(p_date,url,t.summary_sha256,n,ids) on conflict do nothing;
 if exists(select 1 from public.market_verified_sessions where trade_date=p_date and (body_sha256<>t.summary_sha256 or row_count<>n or identities<>ids)) then raise exception 'Verified session conflict'; end if;
 update public.market_history_targets set status=case when preexisting=n then 'skipped' else 'loaded' end,row_count=n,lease_token=null where trade_date=p_date;
 -- Deliberately no market_import_runs / scheduler / reports / paper side effects.
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 return n;
end $$;
revoke all on function public.market_history_import(date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.market_history_import(date,uuid,jsonb) to service_role;

-- CSV batches lock all dates in order before individual inserts, preventing
-- inversions when concurrent multi-date owner uploads overlap a backfill.
alter function public.import_market_csv(jsonb,text) rename to market_import_csv_rows;
revoke all on function public.market_import_csv_rows(jsonb,text) from public,anon,authenticated,service_role;
create function public.import_market_csv(p_records jsonb,p_source_url text) returns integer
language plpgsql security definer set search_path='' as $$
declare d date;
begin
 if jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records) not between 1 and 5000 then raise exception 'Invalid records'; end if;
 for d in select distinct (x->>'tradeDate')::date from jsonb_array_elements(p_records) x order by 1 loop
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||d::text,0));
 end loop;
 return public.market_import_csv_rows(p_records,p_source_url);
end $$;
revoke all on function public.import_market_csv(jsonb,text) from public,anon,authenticated;
grant execute on function public.import_market_csv(jsonb,text) to service_role;

create table public.market_daily_continuations (
 trade_date date not null,
 slot text not null,
 summary_sha256 text check(summary_sha256 ~ '^[0-9a-f]{64}$'),
 due_at timestamptz not null,
 authorization_deadline timestamptz,
 primary key(trade_date,slot),
 market text not null default 'NGX' check(market='NGX'),
 foreign key(market,trade_date,slot) references public.market_scheduler_claims(market,trade_date,slot)
);
alter table public.market_daily_continuations enable row level security;
revoke all on public.market_daily_continuations from public,anon,authenticated,service_role;
grant select on public.market_daily_continuations to service_role;
create index market_daily_continuations_claim_idx on public.market_daily_continuations(market,trade_date,slot);

create function public.market_checkpoint_daily(p_date date,p_slot text,p_token uuid,p_sha text) returns boolean
language plpgsql security definer set search_path='' as $$
declare deadline timestamptz; original_start timestamptz;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 select started_at into original_start from public.market_scheduler_claims where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token and status='running' and lease_expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 if p_sha is not null and not exists(select 1 from public.market_document_cache where source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf' and body_sha256=p_sha) then raise exception 'Summary evidence missing'; end if;
 if p_date=date '2026-11-27' and (original_start at time zone 'Africa/Lagos')::date=date '2026-11-29' then deadline:=public.market_manual_eod_deadline(original_start); end if;
 insert into public.market_daily_continuations(trade_date,slot,summary_sha256,due_at,authorization_deadline)
 values(p_date,p_slot,p_sha,(select greatest(clock_timestamp(),coalesce(last_started_at+interval '10 seconds',clock_timestamp()),coalesce(cooldown_until,clock_timestamp())) from public.market_ngx_request_clock where singleton),deadline)
 on conflict(trade_date,slot) do update set summary_sha256=excluded.summary_sha256,due_at=excluded.due_at;
 return true;
end $$;
revoke all on function public.market_checkpoint_daily(date,text,uuid,text) from public,anon,authenticated;
grant execute on function public.market_checkpoint_daily(date,text,uuid,text) to service_role;

create function public.market_claim_daily_continuation() returns table(trade_date date,slot text,token uuid)
language plpgsql security definer set search_path='' as $$
declare c public.market_scheduler_claims; d public.market_daily_continuations; t uuid:=gen_random_uuid();
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return; end if;
 select q.* into d from public.market_daily_continuations q join public.market_scheduler_claims s using(trade_date,slot) where s.market='NGX' and s.status='running' and q.due_at<=clock_timestamp() order by q.trade_date,q.slot limit 1;
 if not found then return; end if;
 select * into c from public.market_scheduler_claims s where s.market='NGX' and s.trade_date=d.trade_date and s.slot=d.slot for update;
 -- Original invocation is guaranteed gone at start+60. 90s fences every
 -- abandoned permit before rotating; continuation spends no extra slot.
 if c.status<>'running' or c.started_at+interval '90 seconds'>clock_timestamp() then return; end if;
 if d.authorization_deadline<=clock_timestamp() then
  update public.market_scheduler_claims s set status='expired' where s.market='NGX' and s.trade_date=d.trade_date and s.slot=d.slot; return;
 end if;
 update public.market_scheduler_claims s set lease_token=t,started_at=clock_timestamp(),lease_expires_at=least(clock_timestamp()+interval '90 seconds',d.authorization_deadline) where s.market='NGX' and s.trade_date=d.trade_date and s.slot=d.slot;
 return query select d.trade_date,d.slot,t;
end $$;
revoke all on function public.market_claim_daily_continuation() from public,anon,authenticated;
grant execute on function public.market_claim_daily_continuation() to service_role;

alter function public.market_import_scheduled(date,text,uuid,jsonb,text) rename to market_import_scheduled_rows;
revoke all on function public.market_import_scheduled_rows(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role;
create function public.market_import_scheduled(p_trade_date date,p_slot text,p_token uuid,p_records jsonb,p_source_url text) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer; sha text; identities jsonb;
begin
 n:=public.market_import_scheduled_rows(p_trade_date,p_slot,p_token,p_records,p_source_url);
 select summary_sha256 into sha from public.market_daily_continuations where trade_date=p_trade_date and slot=p_slot;
 if sha is null or not exists(select 1 from public.market_document_cache where source_url=p_source_url and body_sha256=sha) then raise exception 'Verified source body changed'; end if;
 select jsonb_agg(jsonb_build_object('symbol',x->>'symbol','name',x->>'name') order by x->>'symbol') into identities from jsonb_array_elements(p_records) x;
 if (select count(*) from public.market_eod_prices where market='NGX' and trade_date=p_trade_date)<>n then raise exception 'Conflicting session universe'; end if;
 insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) values(p_trade_date,p_source_url,sha,n,identities) on conflict do nothing;
 if exists(select 1 from public.market_verified_sessions where trade_date=p_trade_date and (body_sha256<>sha or row_count<>n or identities<>market_import_scheduled.identities)) then raise exception 'Verified session conflict'; end if;
 return n;
end $$;
revoke all on function public.market_import_scheduled(date,text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.market_import_scheduled(date,text,uuid,jsonb,text) to service_role;

-- Bind audit provenance to the exact fixed-date document before the same CAS.
create function public.market_admit_ngx_document(p_token uuid,p_url text) returns uuid
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits; doc text;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for update;
 if not found then return null; end if;
 select * into p from public.market_ngx_request_permits where id=p_token and requests_made=0 and not stopping and expires_at>clock_timestamp();
 if not found then return null; end if;
 if p_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then doc:='summary';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then doc:='shares';
 else raise exception 'Source date mismatch'; end if;
 if p.slot='history' and p.history_step<>doc then raise exception 'Document step mismatch'; end if;
 update public.market_ngx_request_permits set history_step=doc where id=p_token;
 return public.market_admit_ngx_request(p_token);
end $$;
revoke all on function public.market_admit_ngx_document(uuid,text) from public,anon,authenticated;
grant execute on function public.market_admit_ngx_document(uuid,text) to service_role;

create function public.market_ngx_throttle(p_token uuid,p_seconds integer) returns boolean
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits;
begin
 if p_seconds not between 1 and 604800 then raise exception 'Invalid throttle interval'; end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 select * into p from public.market_ngx_request_permits where id=p_token and requests_made=1 and expires_at>clock_timestamp() and not stopping;
 if not found then return false; end if;
 if p.slot='history' then
  perform 1 from public.market_history_targets where trade_date=p.trade_date and lease_token=p.lease_token and status='running' and expires_at>clock_timestamp() for share;
 else
  perform 1 from public.market_scheduler_claims where market='NGX' and trade_date=p.trade_date and slot=p.slot and lease_token=p.lease_token and status='running' and lease_expires_at>clock_timestamp() for share;
 end if;
 if not found then return false; end if;
 perform 1 from public.market_ngx_request_permits where id=p_token and requests_made=1 and expires_at>clock_timestamp() and not stopping for share;
 if not found then return false; end if;
 update public.market_ngx_request_clock set cooldown_until=greatest(coalesce(cooldown_until,clock_timestamp()),clock_timestamp()+make_interval(secs=>p_seconds)) where singleton;
 return true;
end $$;
revoke all on function public.market_ngx_throttle(uuid,integer) from public,anon,authenticated;
grant execute on function public.market_ngx_throttle(uuid,integer) to service_role;


-- Stop may close the source gate before the admitted worker records an alert.
-- This grants only a bounded notice insert under the still-live claim fence;
-- no cache, price or run-progress write is admitted while collection is off.
create function public.market_history_alert(p_date date,p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets;
begin
 select * into t from public.market_history_targets where trade_date=p_date and lease_token=p_token and status='running' and expires_at>clock_timestamp() for share;
 if not found then return false; end if;
 insert into public.app_operational_alerts(kind,detail,market_history_run_id) values('job_failed','Historical NGX imports need owner review. Check history operations and the missing-date CSV fallback.',t.run_id) on conflict(market_history_run_id) do nothing;
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 return true;
end $$;
revoke all on function public.market_history_alert(date,uuid) from public,anon,authenticated;
grant execute on function public.market_history_alert(date,uuid) to service_role;
