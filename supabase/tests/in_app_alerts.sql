-- Run after migration in a transaction which the caller rolls back.
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.app_operational_alerts'::regclass) then
    raise exception 'alert RLS disabled';
  end if;
  if has_table_privilege('anon', 'public.app_operational_alerts', 'select') or
     has_table_privilege('authenticated', 'public.app_operational_alerts', 'select') or
     has_table_privilege('anon', 'public.app_operational_alerts', 'insert') or
     has_table_privilege('authenticated', 'public.app_operational_alerts', 'insert') or
     not has_table_privilege('service_role', 'public.app_operational_alerts', 'insert') then
    raise exception 'incorrect alert privileges';
  end if;
  insert into public.app_operational_alerts(kind,detail) values('job_failed','test event');
  begin
    insert into public.app_operational_alerts(kind,detail) values('unknown','test event');
    raise exception 'invalid alert accepted';
  exception when check_violation then null;
  end;
end;
$$;
