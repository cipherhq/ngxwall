-- Service-only bounded copies of official documents used for conditional GETs.
create table public.market_document_cache (
  source_url text primary key check (source_url ~ '^https://doclib[.]ngxgroup[.]com/DownloadsContent/'),
  body_base64 text not null check (length(body_base64) between 8 and 20000000),
  body_sha256 text not null check (body_sha256 ~ '^[0-9a-f]{64}$'),
  etag text check (length(etag) <= 512),
  last_modified text check (length(last_modified) <= 128),
  fetched_at timestamptz not null default now()
);
alter table public.market_document_cache enable row level security;
revoke all on public.market_document_cache from public, anon, authenticated;
grant select, insert, update, delete on public.market_document_cache to service_role;
