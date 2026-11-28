-- Application identity data is server-managed. Deny API roles by default;
-- service-side authorization is checked on every protected request.
create table public.app_allowlist (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique check (email = lower(email)),
  role text not null check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('active', 'revoked')),
  access_epoch uuid not null default gen_random_uuid(),
  display_name text,
  last_sign_in timestamptz,
  created_at timestamptz not null default now()
);
alter table public.app_allowlist enable row level security;
create unique index app_one_owner on public.app_allowlist (role) where role = 'owner';

create table public.app_sessions (
  session_id uuid primary key,
  user_id uuid not null references public.app_allowlist(user_id) on delete cascade,
  access_epoch uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  revoked_at timestamptz
);
alter table public.app_sessions enable row level security;
create index app_sessions_user_id_idx on public.app_sessions(user_id);

create table public.app_plans (
  id text primary key
);
alter table public.app_plans enable row level security;
insert into public.app_plans (id) values ('founder');
create table public.app_entitlements (
  user_id uuid primary key references public.app_allowlist(user_id) on delete cascade,
  plan_id text not null references public.app_plans(id) default 'founder'
);
alter table public.app_entitlements enable row level security;
create index app_entitlements_plan_id_idx on public.app_entitlements(plan_id);
create table public.app_feature_flags (
  plan_id text not null references public.app_plans(id),
  feature text not null,
  enabled boolean not null default true,
  primary key (plan_id, feature)
);
alter table public.app_feature_flags enable row level security;
insert into public.app_feature_flags (plan_id, feature) values ('founder', 'app_access');
revoke all on public.app_allowlist, public.app_sessions, public.app_plans, public.app_entitlements, public.app_feature_flags from public, anon, authenticated;

-- Reject pre-existing roles: silently reusing a role could preserve elevated
-- attributes, inherited memberships, or privileges from another application.
do $$
begin
  if exists (select 1 from pg_roles where rolname in ('ai_proposer', 'auto_approver')) then
    raise exception 'Restricted application roles already exist; audit and resolve before applying migration';
  end if;
  create role ai_proposer nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
  create role auto_approver nologin noinherit nobypassrls nosuperuser nocreatedb nocreaterole noreplication;
end
$$;
