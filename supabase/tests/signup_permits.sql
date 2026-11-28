-- Run against a disposable database or via MCP. All fixture writes roll back.
begin;
do $$
declare
  test_id uuid := gen_random_uuid();
  allowed_id uuid := gen_random_uuid();
  rollback_id uuid := gen_random_uuid();
  denied boolean := false;
begin
  -- An unpermitted email and a null email must be denied at auth.users.
  begin
    insert into auth.users(id, email) values (test_id, 'ngxwall-denied-283771@example.test');
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'unpermitted auth insert succeeded'; end if;
  denied := false;
  begin
    insert into auth.users(id, email) values (test_id, null);
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'null email auth insert succeeded'; end if;

  -- The existing allowlisted owner passes the guard even without a permit.
  -- A unique-email constraint may reject the duplicate after the guard runs.
  delete from public.app_signup_permits where email='bajideace@gmail.com';
  begin
    insert into auth.users(id, email) values (gen_random_uuid(), 'BAJIDEACE@gmail.com');
  exception when unique_violation then null;
  end;
  insert into public.app_signup_permits(email) values ('bajideace@gmail.com');

  insert into public.app_signup_permits(email) values ('ngxwall-allowed-283771@example.test');
  insert into auth.users(id, email) values (allowed_id, 'Ngxwall-Allowed-283771@Example.Test');
  if exists (select 1 from public.app_signup_permits where email='ngxwall-allowed-283771@example.test') then
    raise exception 'permit not consumed';
  end if;
  denied := false;
  begin
    insert into auth.users(id, email) values (gen_random_uuid(), 'ngxwall-allowed-283771@example.test');
  exception when insufficient_privilege then denied := true;
  end;
  if not denied then raise exception 'consumed permit was reused'; end if;

  insert into public.app_signup_permits(email) values ('ngxwall-rollback-283771@example.test');
  begin
    insert into auth.users(id, email) values (rollback_id, 'ngxwall-rollback-283771@example.test');
    raise exception 'deliberate fixture rollback' using errcode='P0002';
  exception when no_data_found then null;
  end;
  if not exists (select 1 from public.app_signup_permits where email='ngxwall-rollback-283771@example.test') then
    raise exception 'permit consumption did not roll back';
  end if;
  if exists (select 1 from auth.users where id=rollback_id) then raise exception 'rollback left user'; end if;
  if not exists (select 1 from public.app_signup_permits where email='bajideace@gmail.com') then raise exception 'owner permit absent'; end if;

  if has_table_privilege('anon','public.app_signup_permits','SELECT,INSERT,UPDATE,DELETE') or
     has_table_privilege('authenticated','public.app_signup_permits','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'public API role has permit access';
  end if;
  if has_function_privilege('anon','app_private.guard_auth_signup()','EXECUTE') or
     has_function_privilege('authenticated','app_private.guard_auth_signup()','EXECUTE') then
    raise exception 'public API role has trigger function access';
  end if;
  if not exists (select 1 from pg_trigger where tgrelid='auth.users'::regclass and tgname='ngxwall_guard_auth_signup' and not tgisinternal and tgenabled <> 'D') then
    raise exception 'auth signup trigger absent or disabled';
  end if;
  if not exists (select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid='app_private.guard_auth_signup()'::regprocedure and p.prosecdef and p.proconfig @> array['search_path=""'] and r.rolname='app_signup_guard' and not r.rolcanlogin and not r.rolbypassrls) then
    raise exception 'trigger function security configuration incorrect';
  end if;
end;
$$;
rollback;
