-- Server-only operational events. Never grant Data API roles table access.
create table public.app_operational_alerts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('price_import_failed', 'llm_cap', 'auth_anomaly', 'job_failed', 'protection_unavailable')),
  detail text not null check (length(detail) between 1 and 500),
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.app_operational_alerts enable row level security;
revoke all on public.app_operational_alerts from public, anon, authenticated;
grant select, insert, update on public.app_operational_alerts to service_role;
create index app_operational_alerts_recent on public.app_operational_alerts(created_at desc);
