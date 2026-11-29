-- Run after migration in a transaction which the caller rolls back.
do $$
declare
  ip text := repeat('a', 64);
  ip2 text := repeat('b', 64);
  usr text := repeat('c', 64);
  boundary_ip text := repeat('d', 64);
  expired_ip text := repeat('e', 64);
  combined_ip text := repeat('f', 64);
  combined_usr text := repeat('1', 64);
  result record;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.app_rate_limit_buckets'::regclass) then
    raise exception 'rate bucket RLS disabled';
  end if;
  if has_table_privilege('anon', 'public.app_rate_limit_buckets', 'select') or has_table_privilege('authenticated', 'public.app_rate_limit_buckets', 'select') then
    raise exception 'public roles can read rate buckets';
  end if;
  if has_function_privilege('anon', 'public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean)', 'execute') or has_function_privilege('authenticated', 'public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean)', 'execute') or not has_function_privilege('service_role', 'public.app_check_rate_limit(text,text,boolean,boolean,boolean,boolean,boolean)', 'execute') then
    raise exception 'rate RPC execution privilege incorrect';
  end if;
  for i in 1..10 loop
    select * into result from public.app_check_rate_limit(ip, null, false, false, false, true, false);
    if not result.allowed then raise exception 'auth rejected early'; end if;
  end loop;
  select * into result from public.app_check_rate_limit(ip, null, false, false, false, true, false);
  if result.allowed or result.retry_after < 1 or result.retry_after > 60 then raise exception 'auth limit not enforced'; end if;
  for i in 1..30 loop
    select * into result from public.app_check_rate_limit(ip2, usr, false, false, false, false, true);
    if not result.allowed then raise exception 'write limit rejected early'; end if;
  end loop;
  select * into result from public.app_check_rate_limit(ip2, usr, false, false, false, false, true);
  if result.allowed or result.retry_after < 1 or result.retry_after > 60 then raise exception 'write limit not enforced'; end if;
  -- Events from the previous clock-minute still count if they are less than
  -- 60 seconds old. This setup is independent of the test's wall-clock minute.
  insert into public.app_rate_limit_buckets(scope, subject_hash, request_at)
    select 'auth60', boundary_ip, clock_timestamp() - interval '59 seconds' from generate_series(1,10);
  select * into result from public.app_check_rate_limit(boundary_ip, null, false, false, false, true, false);
  if result.allowed or result.retry_after < 1 or result.retry_after > 2 then raise exception 'sliding boundary not enforced'; end if;
  -- An event outside the rolling window does not consume capacity.
  insert into public.app_rate_limit_buckets(scope, subject_hash, request_at)
    select 'auth60', expired_ip, clock_timestamp() - interval '61 seconds' from generate_series(1,10);
  select * into result from public.app_check_rate_limit(expired_ip, null, false, false, false, true, false);
  if not result.allowed or result.retry_after <> 0 then raise exception 'expired events counted'; end if;
  -- A request matching two categories must not consume one when the other
  -- denies it; this also exercises deterministic lock ordering.
  insert into public.app_rate_limit_buckets(scope, subject_hash, request_at)
    select 'auth60', combined_ip, clock_timestamp() from generate_series(1,10);
  select * into result from public.app_check_rate_limit(combined_ip, combined_usr, false, false, false, true, true);
  if result.allowed or exists (select 1 from public.app_rate_limit_buckets where scope = 'write60' and subject_hash = combined_usr) then
    raise exception 'combined denied request consumed another quota';
  end if;
  begin
    perform public.app_check_rate_limit(ip2, null, false, false, false, false, true);
    raise exception 'anonymous write accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
