-- Run after migration in a transaction which the caller rolls back.
do $$
declare
  ip text := repeat('a', 64);
  ip2 text := repeat('b', 64);
  usr text := repeat('c', 64);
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
  for i in 1..20 loop
    select * into result from public.app_check_rate_limit(ip, null, false, true, false, false, false);
    if not result.allowed then raise exception 'read burst rejected early'; end if;
  end loop;
  select * into result from public.app_check_rate_limit(ip, null, false, true, false, false, false);
  if result.allowed or result.retry_after < 1 or result.retry_after > 10 then raise exception 'burst limit not enforced'; end if;
  for i in 1..30 loop
    select * into result from public.app_check_rate_limit(ip2, usr, false, false, false, false, true);
    if not result.allowed then raise exception 'write limit rejected early'; end if;
  end loop;
  select * into result from public.app_check_rate_limit(ip2, usr, false, false, false, false, true);
  if result.allowed or result.retry_after < 1 or result.retry_after > 60 then raise exception 'write limit not enforced'; end if;
  begin
    perform public.app_check_rate_limit(ip2, null, false, false, false, false, true);
    raise exception 'anonymous write accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
