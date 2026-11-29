-- Owner-approved platform assumption: scheduled imports run only on Vercel
-- with maxDuration=60 seconds. Lease start follows invocation start, so lease
-- start + 90 seconds gives a 30-second cushion before a crashed permit expires.
create table public.market_ngx_request_permits (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  trade_date date not null,
  slot text not null,
  lease_token uuid not null,
  stopping boolean not null default false,
  request_started_at timestamptz,
  requests_made integer not null default 0 check (requests_made between 0 and 1)
);
alter table public.market_ngx_request_permits enable row level security;
revoke all on public.market_ngx_request_permits from public, anon, authenticated, service_role;
create index market_ngx_request_permit_expiry_idx on public.market_ngx_request_permits(expires_at);

create function public.market_begin_ngx_request(p_trade_date date,p_slot text,p_lease_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare token uuid; expiry timestamptz; lease_start timestamptz; permit_deadline timestamptz;
begin
  -- Take locks in the same flag-then-lease order as scheduled imports.
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
  if not found then return null; end if;
  select lease_expires_at,started_at into expiry,lease_start from public.market_scheduler_claims
    where market='NGX' and trade_date=p_trade_date and slot=p_slot
      and status='running' and lease_token=p_lease_token for share;
  permit_deadline := lease_start + interval '90 seconds';
  if expiry is null or expiry <= clock_timestamp() or permit_deadline <= clock_timestamp() then return null; end if;
  insert into public.market_ngx_request_permits(expires_at,trade_date,slot,lease_token) values(permit_deadline,p_trade_date,p_slot,p_lease_token) returning id into token;
  return token;
end $$;
revoke all on function public.market_begin_ngx_request(date,text,uuid) from public, anon, authenticated;
grant execute on function public.market_begin_ngx_request(date,text,uuid) to service_role;

-- The owner accepts the tiny gap between this committed admission and the
-- socket call. Each permit grants at most one request. Stop locks the flag and
-- marks these same rows stopping, serializing with this compare-and-set.
create function public.market_admit_ngx_request(p_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare p record; expiry timestamptz; admitted uuid;
begin
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for update;
  if not found then return null; end if;
  if exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>clock_timestamp()) then return null; end if;
  select trade_date,slot,lease_token into p from public.market_ngx_request_permits where id=p_token;
  if not found then return null; end if;
  select lease_expires_at into expiry from public.market_scheduler_claims
    where market='NGX' and trade_date=p.trade_date and slot=p.slot and lease_token=p.lease_token and status='running' for share;
  if expiry is null or expiry <= clock_timestamp() then return null; end if;
  update public.market_ngx_request_permits set request_started_at=clock_timestamp(),requests_made=requests_made+1
    where id=p_token and not stopping and expires_at>clock_timestamp() and requests_made=0 returning id into admitted;
  return admitted;
end $$;
revoke all on function public.market_admit_ngx_request(uuid) from public, anon, authenticated;
grant execute on function public.market_admit_ngx_request(uuid) to service_role;

create function public.market_end_ngx_request(p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  delete from public.market_ngx_request_permits where id=p_token;
  return found;
end $$;
revoke all on function public.market_end_ngx_request(uuid) from public, anon, authenticated;
grant execute on function public.market_end_ngx_request(uuid) to service_role;

-- A saved stop can be draining; it is complete only when no admitted request
-- remains. Resuming while draining is forbidden so that status stays honest.
create function public.market_set_ngx_collection(p_enabled boolean) returns text
language plpgsql security definer set search_path='' as $$
declare active integer;
begin
  if p_enabled is null then raise exception 'Invalid collection setting'; end if;
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled' for update;
  if not found then raise exception 'Collection flag missing'; end if;
  delete from public.market_ngx_request_permits p where p.id in (
    select id from public.market_ngx_request_permits where expires_at <= clock_timestamp() order by expires_at limit 1000 for update skip locked
  );
  select count(*) into active from public.market_ngx_request_permits where expires_at > clock_timestamp();
  if p_enabled and active <> 0 then raise exception 'Collection is draining'; end if;
  if not p_enabled then update public.market_ngx_request_permits set stopping=true where not stopping and expires_at>clock_timestamp(); end if;
  update public.market_feature_flags set enabled=p_enabled where name='ngx_collection_enabled';
  return case when p_enabled then 'enabled' when active > 0 then 'draining' else 'stopped' end;
end $$;
revoke all on function public.market_set_ngx_collection(boolean) from public, anon, authenticated;
grant execute on function public.market_set_ngx_collection(boolean) to service_role;

create function public.market_ngx_collection_state() returns text
language plpgsql security definer set search_path='' as $$
declare on_state boolean;
begin
  select enabled into on_state from public.market_feature_flags where name='ngx_collection_enabled';
  if on_state is null then raise exception 'Collection flag missing'; end if;
  if on_state then return 'enabled'; end if;
  if exists(select 1 from public.market_ngx_request_permits where expires_at > clock_timestamp()) then return 'draining'; end if;
  return 'stopped';
end $$;
revoke all on function public.market_ngx_collection_state() from public, anon, authenticated;
grant execute on function public.market_ngx_collection_state() to service_role;

-- Even a delayed cache writer must still hold a permit. Row locking makes
-- release wait for this write and prevents a write after the permit is gone.
create function public.market_put_ngx_document(p_token uuid,p_url text,p_body text,p_sha256 text,p_etag text,p_last_modified text) returns void
language plpgsql security definer set search_path='' as $$
begin
  -- Any in-flight cache transaction must commit before a stop closes the gate.
  -- After the gate is closed, no further cache writes are allowed.
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
  if not found then raise exception 'NGX collection is disabled'; end if;
  perform 1 from public.market_ngx_request_permits where id=p_token and expires_at > clock_timestamp() and requests_made=1 for share;
  if not found then raise exception 'NGX request permit missing'; end if;
  insert into public.market_document_cache(source_url,body_base64,body_sha256,etag,last_modified,fetched_at)
  values(p_url,p_body,p_sha256,p_etag,p_last_modified,clock_timestamp())
  on conflict(source_url) do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,
    etag=excluded.etag,last_modified=excluded.last_modified,fetched_at=excluded.fetched_at;
end $$;
revoke all on function public.market_put_ngx_document(uuid,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.market_put_ngx_document(uuid,text,text,text,text,text) to service_role;
revoke insert,update,delete on public.market_document_cache from service_role;
