-- Server-only sliding-window limiter. Stored subjects are keyed hashes, never
-- IP addresses or user IDs. API roles cannot read events or call the RPC.
create table public.app_rate_limit_buckets (
  scope text not null check (scope in ('auth60', 'write60')),
  subject_hash text not null check (subject_hash ~ '^[0-9a-f]{64}$'),
  request_at timestamptz not null
);
alter table public.app_rate_limit_buckets enable row level security;
revoke all on public.app_rate_limit_buckets from public, anon, authenticated;
create index app_rate_limit_subject_window on public.app_rate_limit_buckets(scope, subject_hash, request_at);
create index app_rate_limit_bucket_expiry on public.app_rate_limit_buckets(request_at);

create function public.app_check_rate_limit(
  p_ip_hash text,
  p_user_hash text,
  p_page boolean,
  p_read_api boolean,
  p_search boolean,
  p_auth boolean,
  p_write boolean
) returns table(allowed boolean, retry_after integer)
language plpgsql security definer set search_path = ''
as $$
declare
  ts timestamptz;
  item record;
  actual bigint;
  oldest timestamptz;
  max_wait integer := 0;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$'
     or (p_user_hash is not null and p_user_hash !~ '^[0-9a-f]{64}$')
     or p_page is null or p_read_api is null or p_search is null or p_auth is null or p_write is null
     or (p_write and p_user_hash is null)
     or p_page or p_read_api or p_search
     or not (p_auth or p_write) then
    raise exception 'Invalid limiter input' using errcode = '22023';
  end if;

  -- Lock all applicable subjects in the same order before reading the clock or
  -- counts. PostgreSQL holds these locks through commit, so concurrent calls
  -- cannot both consume the last available permit. Hash collisions only make
  -- unrelated subjects wait; the stored subject remains the full keyed hash.
  for item in
    select * from (values
      ('auth60', p_ip_hash, 10, p_auth),
      ('write60', p_user_hash, 30, p_write)
    ) as limits(scope, subject, quota, applies)
    where applies order by scope, subject
  loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(item.scope || ':' || item.subject, 0));
  end loop;
  ts := pg_catalog.clock_timestamp();

  for item in
    select * from (values
      ('auth60', p_ip_hash, 10, p_auth),
      ('write60', p_user_hash, 30, p_write)
    ) as limits(scope, subject, quota, applies)
    where applies order by scope, subject
  loop
    select count(*), min(b.request_at) into actual, oldest
    from public.app_rate_limit_buckets b
    where b.scope = item.scope and b.subject_hash = item.subject
      and b.request_at > ts - interval '60 seconds';
    if actual >= item.quota then
      max_wait := greatest(max_wait, greatest(1, pg_catalog.ceil(extract(epoch from (oldest + interval '60 seconds' - ts)))::integer));
    end if;
  end loop;

  -- Only admitted requests consume a permit. Both limits are checked while
  -- holding both locks, so a denial cannot partially consume another quota.
  if max_wait = 0 then
    if p_auth then
      insert into public.app_rate_limit_buckets(scope, subject_hash, request_at) values ('auth60', p_ip_hash, ts);
    end if;
    if p_write then
      insert into public.app_rate_limit_buckets(scope, subject_hash, request_at) values ('write60', p_user_hash, ts);
    end if;
  end if;

  -- Keep cleanup bounded and avoid waiting on rows held by another request.
  -- Active-window rows can never be deleted by this opportunistic cleanup.
  if pg_catalog.random() < 0.01 then
    delete from public.app_rate_limit_buckets b
    where b.ctid in (
      select expired.ctid from public.app_rate_limit_buckets expired
      where expired.request_at < ts - interval '2 minutes'
      order by expired.request_at limit 1000 for update skip locked
    );
  end if;
  return query select max_wait = 0, max_wait;
end;
$$;
revoke all on function public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean) from public, anon, authenticated;
grant execute on function public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean) to service_role;
