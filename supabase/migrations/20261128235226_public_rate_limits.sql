-- Atomic app-level fallback for verified request identities. No public API role
-- can read buckets or execute the RPC; only the server's service role can.
create table public.app_rate_limit_buckets (
  scope text not null,
  subject_hash text not null check (subject_hash ~ '^[0-9a-f]{64}$'),
  window_start bigint not null,
  hits integer not null check (hits > 0),
  primary key (scope, subject_hash, window_start)
);
alter table public.app_rate_limit_buckets enable row level security;
revoke all on public.app_rate_limit_buckets from public, anon, authenticated;
create index app_rate_limit_bucket_expiry on public.app_rate_limit_buckets(window_start);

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
  ts bigint := pg_catalog.floor(extract(epoch from pg_catalog.clock_timestamp()))::bigint;
  item record;
  bucket bigint;
  actual integer;
  max_wait integer := 0;
begin
  if p_ip_hash is null or p_ip_hash !~ '^[0-9a-f]{64}$'
     or (p_user_hash is not null and p_user_hash !~ '^[0-9a-f]{64}$')
     or p_page is null or p_read_api is null or p_search is null or p_auth is null or p_write is null
     or (p_write and p_user_hash is null)
     or not (p_page or p_read_api or p_search or p_auth or p_write) then
    raise exception 'Invalid limiter input' using errcode = '22023';
  end if;
  -- Every matching limit is updated in deterministic scope order. Upserts lock
  -- each bucket row until commit, preserving correctness under concurrency.
  for item in
    select * from (values
      ('api60', p_ip_hash, 60, 60, p_read_api),
      ('api_burst', p_ip_hash, 10, 20, p_read_api),
      ('auth60', p_ip_hash, 60, 10, p_auth),
      ('page60', p_ip_hash, 60, 120, p_page),
      ('search60', p_ip_hash, 60, 30, p_search),
      ('write60', p_user_hash, 60, 30, p_write)
    ) as limits(scope, subject, seconds, quota, applies)
    where applies order by scope
  loop
    bucket := (ts / item.seconds) * item.seconds;
    insert into public.app_rate_limit_buckets(scope, subject_hash, window_start, hits)
    values (item.scope, item.subject, bucket, 1)
    on conflict (scope, subject_hash, window_start) do update
      set hits = least(public.app_rate_limit_buckets.hits + 1, item.quota + 1)
    returning hits into actual;
    if actual > item.quota then
      max_wait := greatest(max_wait, (bucket + item.seconds - ts)::integer);
    end if;
  end loop;
  -- Bounded retention: prune old windows opportunistically via the expiry index.
  if pg_catalog.random() < 0.01 then
    delete from public.app_rate_limit_buckets where window_start < ts - 120;
  end if;
  return query select max_wait = 0, max_wait;
end;
$$;
revoke all on function public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean) from public, anon, authenticated;
grant execute on function public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean) to service_role;
