-- Signup permissions are not application access grants. A permit is consumed
-- atomically by the Auth insert; failed Auth transactions restore the permit.
create table public.app_signup_permits (
  email text primary key check (email = lower(email) and email <> ''),
  created_at timestamptz not null default now(),
  operation_id uuid not null default gen_random_uuid()
);
alter table public.app_signup_permits enable row level security;
revoke all on public.app_signup_permits from public, anon, authenticated;
grant select, insert, delete on public.app_signup_permits to service_role;
insert into public.app_signup_permits (email) values ('bajideace@gmail.com') on conflict (email) do nothing;

-- The definer has only the access needed by the guard, never login or RLS bypass.
create role app_signup_guard nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
grant usage on schema public to app_signup_guard;
grant select on public.app_allowlist to app_signup_guard;
grant select, delete on public.app_signup_permits to app_signup_guard;
create policy signup_guard_read_allowlist on public.app_allowlist for select to app_signup_guard using (true);
create policy signup_guard_read_permits on public.app_signup_permits for select to app_signup_guard using (true);
create policy signup_guard_consume_permits on public.app_signup_permits for delete to app_signup_guard using (true);

create schema app_private;
revoke all on schema app_private from public, anon, authenticated;
grant usage, create on schema app_private to app_signup_guard;
grant app_signup_guard to postgres with set true;
set local role app_signup_guard;
create function app_private.guard_auth_signup() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.email is null or pg_catalog.btrim(new.email) = '' then
    raise exception 'Signup not permitted' using errcode = '42501';
  end if;
  if exists (select 1 from public.app_allowlist where email = pg_catalog.lower(new.email)) then
    return new;
  end if;
  delete from public.app_signup_permits where email = pg_catalog.lower(new.email);
  if not found then
    raise exception 'Signup not permitted' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function app_private.guard_auth_signup() from public, anon, authenticated;
reset role;
revoke create on schema app_private from app_signup_guard;
grant app_signup_guard to postgres with set false;
create trigger ngxwall_guard_auth_signup before insert on auth.users
for each row execute function app_private.guard_auth_signup();
