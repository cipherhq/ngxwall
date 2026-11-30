-- Private, official strip observations. No source is activated by migration.
create table public.strip_sources (
 id text primary key check(id in ('ngx','nfem','ntb','nbs','eia')),
 enabled boolean not null default false,
 stopped boolean not null default false,
 last_attempt_at timestamptz,
 last_success_at timestamptz,
 error_category text check(error_category in ('fetch_failed','invalid_document','policy_unavailable','source_denied','throttled')),
 backoff_until timestamptz,
 policy_checked_at timestamptz,
 policy_evidence jsonb,
 initial_claim_available boolean not null default true,
 revision bigint not null default 0
);
insert into public.strip_sources(id)values('ngx'),('nfem'),('ntb'),('nbs'),('eia');
alter table public.strip_sources enable row level security;
revoke all on public.strip_sources from public,anon,authenticated,service_role;
grant select on public.strip_sources to service_role;

create table public.strip_jobs (
 source_id text not null references public.strip_sources(id),
 job_date date not null,
 token uuid not null default gen_random_uuid(),
 status text not null check(status in ('running','success','failed')),
 started_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 admitted_urls text[] not null default '{}',
 primary key(source_id,job_date)
);
alter table public.strip_jobs enable row level security;
revoke all on public.strip_jobs from public,anon,authenticated,service_role;
grant select on public.strip_jobs to service_role;

create function public.strip_url_valid(p_source text,p_url text) returns boolean language sql immutable set search_path='' as $$
 select case p_source
 when 'nfem' then p_url in ('https://www.cbn.gov.ng/robots.txt','https://www.cbn.gov.ng/api/GetAllNFEM_Rates')
 when 'ntb' then p_url in ('https://www.cbn.gov.ng/robots.txt','https://www.cbn.gov.ng/api/GetAllSecuritiesNTB')
 when 'nbs' then p_url in ('https://microdata.nigerianstat.gov.ng/robots.txt','https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials') or p_url ~ '^https://microdata[.]nigerianstat[.]gov[.]ng/index[.]php/catalog/154/download/[0-9]{1,8}$'
 when 'eia' then p_url in ('https://www.eia.gov/robots.txt','https://www.eia.gov/dnav/pet/hist/RBRTEd.htm')
 when 'ngx' then p_url ~ '^https://doclib[.]ngxgroup[.]com/DownloadsContent/COVERPAGE%20FOR%20[0-9]{2}-[0-9]{2}-[0-9]{4}[.]pdf$'
 else false end
$$;
revoke all on function public.strip_url_valid(text,text) from public,anon,authenticated;
grant execute on function public.strip_url_valid(text,text) to service_role;

create table public.strip_cache (
 source_id text not null references public.strip_sources(id),
 source_url text not null,
 body_base64 text not null check(length(body_base64)<=24000000),
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 etag text check(length(etag)<=512 and etag !~ E'[\\r\\n]'),
 last_modified text check(length(last_modified)<=128 and last_modified !~ E'[\\r\\n]'),
 fetched_at timestamptz not null default clock_timestamp(),
 primary key(source_id,source_url),
 check(public.strip_url_valid(source_id,source_url))
);
alter table public.strip_cache enable row level security;
revoke all on public.strip_cache from public,anon,authenticated,service_role;
grant select on public.strip_cache to service_role;

create table public.strip_observations (
 id bigint generated always as identity primary key,
 source_id text not null references public.strip_sources(id),
 series text not null check(series in ('ngx_asi_price','ngx_30_price','cbn_nfem_weighted_ngn_per_usd','cbn_ntb_364_issue_pct','nbs_headline_yoy_base2024','eia_brent_spot_fob_usd_bbl')),
 value numeric not null check(value>=-100 and value<=100000000 and scale(value)<=20),
 observed_on date not null,
 reference_month text check(reference_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 released_on date,
 maturity_on date,
 next_release_on date,
 source_url text not null,
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 parser_version text not null check(parser_version='official-strip-v1'),
 validated_at timestamptz not null default clock_timestamp(),
 supersedes bigint references public.strip_observations(id),
 unique(series,observed_on,body_sha256),
 check(public.strip_url_valid(source_id,source_url)),
 check((source_id='ngx' and series in('ngx_asi_price','ngx_30_price')) or (source_id='nfem' and series='cbn_nfem_weighted_ngn_per_usd') or (source_id='ntb' and series='cbn_ntb_364_issue_pct') or (source_id='nbs' and series='nbs_headline_yoy_base2024') or (source_id='eia' and series='eia_brent_spot_fob_usd_bbl')),
 check((source_id='nbs' and value>=-100) or (source_id in('ntb','eia') and value>=0) or (source_id in('ngx','nfem') and value>0))
);
alter table public.strip_observations enable row level security;
revoke all on public.strip_observations from public,anon,authenticated,service_role;
grant select on public.strip_observations to service_role;
create index strip_observations_latest_idx on public.strip_observations(series,observed_on desc,id desc);
create index strip_observations_source_idx on public.strip_observations(source_id);
create index strip_observations_supersedes_idx on public.strip_observations(supersedes);
create function public.strip_append_only() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'Strip observations are append only'; end $$;
revoke all on function public.strip_append_only() from public,anon,authenticated,service_role;
create trigger strip_observations_immutable before update or delete on public.strip_observations for each row execute function public.strip_append_only();

alter table public.app_operational_alerts add column strip_source_id text references public.strip_sources(id);
create index app_operational_alerts_strip_idx on public.app_operational_alerts(strip_source_id);

create table public.strip_control_events (
 id bigint generated always as identity primary key,
 actor uuid not null references auth.users(id),
 source_id text not null references public.strip_sources(id),
 enabled boolean not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table public.strip_control_events enable row level security;
revoke all on public.strip_control_events from public,anon,authenticated,service_role;
grant select on public.strip_control_events to service_role;
create index strip_control_events_actor_idx on public.strip_control_events(actor);
create index strip_control_events_source_idx on public.strip_control_events(source_id);
create trigger strip_control_events_immutable before update or delete on public.strip_control_events for each row execute function public.strip_append_only();

create function public.strip_set_source(p_actor uuid,p_source text,p_enabled boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner' and status='active' for share;
 if not found then raise exception 'Owner required'; end if;
 update public.strip_sources set enabled=p_enabled,stopped=not p_enabled,revision=revision+1 where id=p_source;
 if not found then raise exception 'Unknown source'; end if;
 -- An owner stop fences all existing work; resume never renews a spent day.
 if not p_enabled then update public.strip_jobs set status='failed',expires_at=clock_timestamp() where source_id=p_source and status='running'; end if;
 insert into public.strip_control_events(actor,source_id,enabled)values(p_actor,p_source,p_enabled);
 return true;
end $$;
revoke all on function public.strip_set_source(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.strip_set_source(uuid,text,boolean) to service_role;

create function public.strip_claim(p_source text,p_actor uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare d date:=(clock_timestamp() at time zone 'Africa/Lagos')::date; j public.strip_jobs; t uuid:=gen_random_uuid();
begin
 if p_source='ngx' then return null; end if;
 if p_actor is not null then
  perform 1 from public.app_allowlist where user_id=p_actor and role='owner' and status='active' for share;
  if not found then raise exception 'Owner required'; end if;
 elsif (clock_timestamp() at time zone 'Africa/Lagos')::time<time '18:15' or (clock_timestamp() at time zone 'Africa/Lagos')::time>=time '19:15' then return null; end if;
 perform 1 from public.strip_sources where id=p_source and enabled and not stopped and (p_actor is null or initial_claim_available) and coalesce(backoff_until,'-infinity')<=clock_timestamp() for update;
 if not found then return null; end if;
 select * into j from public.strip_jobs where source_id=p_source and job_date=d for update;
 if found then
  -- Expired workers may finish only missing stages; durable admitted URLs cannot repeat.
  if j.status<>'running' or j.expires_at>clock_timestamp() then return null; end if;
  update public.strip_jobs set token=t,started_at=clock_timestamp(),expires_at=clock_timestamp()+interval '90 seconds' where source_id=p_source and job_date=d;
 else
  insert into public.strip_jobs(source_id,job_date,token,status,expires_at)values(p_source,d,t,'running',clock_timestamp()+interval '90 seconds');
 end if;
 update public.strip_sources set last_attempt_at=clock_timestamp(),initial_claim_available=false where id=p_source;
 return t;
end $$;
revoke all on function public.strip_claim(text,uuid) from public,anon,authenticated;
grant execute on function public.strip_claim(text,uuid) to service_role;

create function public.strip_admit(p_source text,p_token uuid,p_url text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_source='ngx' or not public.strip_url_valid(p_source,p_url) then return false; end if;
 perform 1 from public.strip_sources where id=p_source and enabled and not stopped for share;
 if not found then return false; end if;
 update public.strip_jobs set admitted_urls=array_append(admitted_urls,p_url) where source_id=p_source and token=p_token and status='running' and expires_at>clock_timestamp() and not(p_url=any(admitted_urls));
 return found;
end $$;
revoke all on function public.strip_admit(text,uuid,text) from public,anon,authenticated;
grant execute on function public.strip_admit(text,uuid,text) to service_role;

-- Invoked only inside a live source/NGX bundle transaction; not an RPC.
create function public.strip_insert_observations(p_source text,p_records jsonb,p_sha text) returns void
language plpgsql security definer set search_path='' as $$
declare r jsonb; old_id bigint; current_value numeric; today date:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
begin
 if jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records)<>(case when p_source='ngx' then 2 else 1 end) or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'Invalid strip records'; end if;
 if p_source='ngx' and ((select count(distinct x->>'series') from jsonb_array_elements(p_records)x)<>2 or (select count(distinct x->>'observedOn') from jsonb_array_elements(p_records)x)<>1) then raise exception 'Invalid index pair'; end if;
 for r in select * from jsonb_array_elements(p_records) loop
  if not r?&array['series','value','observedOn','sourceUrl'] or exists(select 1 from jsonb_object_keys(r)k where k not in('series','value','observedOn','sourceUrl','referenceMonth','releasedOn','maturityOn','nextReleaseOn')) or r->>'value' !~ '^-?[0-9]+([.][0-9]{1,20})?$' or (r->>'observedOn')::date>today or (r->>'observedOn')::date<date '1990-01-01' or (r->>'releasedOn')::date>today or (r->>'maturityOn')::date<=(r->>'observedOn')::date or (r->>'nextReleaseOn')::date<(r->>'releasedOn')::date then raise exception 'Invalid strip observation'; end if;
  if p_source='nbs' and (r->>'referenceMonth' is null or r->>'referenceMonth'<>to_char((r->>'observedOn')::date,'YYYY-MM') or r->>'releasedOn' is null) then raise exception 'Inflation period missing'; end if;
  if p_source='ntb' and (r->>'maturityOn' is null or (r->>'value')::numeric>100) then raise exception 'Bill convention missing'; end if;
  select id,value into old_id,current_value from public.strip_observations where series=r->>'series' and observed_on=(r->>'observedOn')::date order by id desc limit 1;
  -- Identical later checks do not manufacture a new revision.
  if old_id is null or current_value<>(r->>'value')::numeric or exists(select 1 from public.strip_observations where id=old_id and (released_on is distinct from (r->>'releasedOn')::date or maturity_on is distinct from (r->>'maturityOn')::date or next_release_on is distinct from (r->>'nextReleaseOn')::date)) then
   insert into public.strip_observations(source_id,series,value,observed_on,reference_month,released_on,maturity_on,next_release_on,source_url,body_sha256,parser_version,supersedes)
   values(p_source,r->>'series',(r->>'value')::numeric,(r->>'observedOn')::date,r->>'referenceMonth',(r->>'releasedOn')::date,(r->>'maturityOn')::date,(r->>'nextReleaseOn')::date,r->>'sourceUrl',p_sha,'official-strip-v1',old_id) on conflict(series,observed_on,body_sha256) do nothing;
  end if;
 end loop;
end $$;
revoke all on function public.strip_insert_observations(text,jsonb,text) from public,anon,authenticated,service_role;

create function public.strip_finish(p_source text,p_token uuid,p_records jsonb,p_sha text,p_cache jsonb,p_policy jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare c jsonb; j public.strip_jobs;
begin
 perform 1 from public.strip_sources where id=p_source and enabled and not stopped for update;
 if not found or p_source='ngx' then return false; end if;
 select * into j from public.strip_jobs where source_id=p_source and token=p_token and status='running' and expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 if p_policy is null or jsonb_typeof(p_policy)<>'object' or p_policy->>'status' not in('allowed','not_published') or jsonb_typeof(p_cache)<>'array' or jsonb_array_length(p_cache)>3 then raise exception 'Source policy missing'; end if;
 for c in select * from jsonb_array_elements(p_cache) loop
  if not(c->>'url'=any(j.admitted_urls)) or not public.strip_url_valid(p_source,c->>'url') or c->>'sha' !~ '^[0-9a-f]{64}$' or length(c->>'body')>24000000 or c->>'body' is null or pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(c->>'body','base64')),'hex')<>c->>'sha' then raise exception 'Cache provenance rejected'; end if;
  insert into public.strip_cache(source_id,source_url,body_base64,body_sha256,etag,last_modified)values(p_source,c->>'url',c->>'body',c->>'sha',c->>'etag',c->>'lastModified')
  on conflict(source_id,source_url)do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,fetched_at=clock_timestamp();
 end loop;
 -- Source hash must identify an exact admitted/cache-verified source body.
 if not exists(select 1 from public.strip_cache where source_id=p_source and body_sha256=p_sha and source_url=p_records->0->>'sourceUrl') then raise exception 'Source body missing'; end if;
 perform public.strip_insert_observations(p_source,p_records,p_sha);
 if j.expires_at<=clock_timestamp() then raise exception 'Expired strip lease'; end if;
 update public.strip_sources set last_success_at=clock_timestamp(),error_category=null,policy_checked_at=clock_timestamp(),policy_evidence=p_policy where id=p_source;
 update public.strip_jobs set status='success' where source_id=p_source and token=p_token;
 update public.app_operational_alerts set resolved_at=clock_timestamp() where strip_source_id=p_source and resolved_at is null;
 -- Keep at most current and previous downloaded CPI release plus fixed pages.
 delete from public.strip_cache where source_id=p_source and source_url in(select source_url from public.strip_cache where source_id=p_source and source_url like '%/download/%' order by fetched_at desc offset 2);
 return true;
end $$;
revoke all on function public.strip_finish(text,uuid,jsonb,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.strip_finish(text,uuid,jsonb,text,jsonb,jsonb) to service_role;

create function public.strip_fail(p_source text,p_token uuid,p_category text,p_backoff integer default 0) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_source='ngx' or p_category not in('fetch_failed','invalid_document','policy_unavailable','source_denied','throttled') or p_backoff not between 0 and 604800 then raise exception 'Invalid failure'; end if;
 perform 1 from public.strip_sources where id=p_source for update;
 update public.strip_jobs set status='failed' where source_id=p_source and token=p_token and status='running' and expires_at>clock_timestamp();
 if not found then return false; end if;
 update public.strip_sources set error_category=p_category,backoff_until=clock_timestamp()+make_interval(secs=>p_backoff),enabled=case when p_category='source_denied' then false else enabled end,stopped=stopped or p_category='source_denied' where id=p_source;
 insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','Official strip source check failed ('||p_source||', '||p_category||'). Last verified observations remain dated.',p_source);
 return true;
end $$;
revoke all on function public.strip_fail(text,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.strip_fail(text,uuid,text,integer) to service_role;

create table public.market_strip_bundles (
 trade_date date primary key,
 prices_complete boolean not null default false,
 indices_complete boolean not null default false,
 index_error text,
 index_sha256 text check(index_sha256 ~ '^[0-9a-f]{64}$')
);
alter table public.market_strip_bundles enable row level security;
revoke all on public.market_strip_bundles from public,anon,authenticated,service_role;
grant select on public.market_strip_bundles to service_role;
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_document_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_document_check check(document in('summary','shares','coverpage'));
alter table public.market_ngx_request_permits drop constraint market_ngx_request_permits_history_step_check;
alter table public.market_ngx_request_permits add constraint market_ngx_request_permits_history_step_check check(history_step in('summary','shares','coverpage'));

create function public.market_import_daily_bundle(p_trade_date date,p_slot text,p_token uuid,p_records jsonb,p_source_url text) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 n:=public.market_import_scheduled(p_trade_date,p_slot,p_token,p_records,p_source_url);
 insert into public.market_strip_bundles(trade_date,prices_complete)values(p_trade_date,true)on conflict(trade_date)do update set prices_complete=true;
 -- Price success and its manifest remain atomic. Only the enclosing bundle
 -- retains running state so the same fenced allowance can fetch its coverpage.
 if exists(select 1 from public.strip_sources where id='ngx' and enabled and not stopped) then
  update public.market_scheduler_claims set status='running' where market='NGX' and trade_date=p_trade_date and slot=p_slot and lease_token=p_token and status='success';
 end if;
 return n;
end $$;
revoke all on function public.market_import_daily_bundle(date,text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.market_import_daily_bundle(date,text,uuid,jsonb,text) to service_role;

create function public.strip_finish_ngx(p_date date,p_slot text,p_token uuid,p_records jsonb,p_sha text,p_error text default null) returns boolean
language plpgsql security definer set search_path='' as $$
declare expiry timestamptz; url text:='https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf';
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 perform 1 from public.strip_sources where id='ngx' and enabled and not stopped for update;
 if not found then return false; end if;
 select lease_expires_at into expiry from public.market_scheduler_claims where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token and status='running' for update;
 if expiry is null or expiry<=clock_timestamp() then return false; end if;
 if p_records is null and exists(select 1 from public.market_strip_bundles where trade_date=p_date and prices_complete and indices_complete) then
  update public.market_scheduler_claims set status='success' where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token;return true;
 end if;
 if p_error is not null then
  if p_error not in('fetch_failed','invalid_document') then raise exception 'Invalid index failure'; end if;
  insert into public.market_strip_bundles(trade_date,index_error)values(p_date,p_error)on conflict(trade_date)do update set index_error=excluded.index_error;
  update public.strip_sources set last_attempt_at=clock_timestamp(),error_category=p_error where id='ngx';
  insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','Official NGX indices check failed. Last verified index observations remain dated.','ngx');
  -- Index failures do not write or replace the normal price-import status.
  update public.market_scheduler_claims set status='failed' where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token;
  return true;
 end if;
 if p_date<>(clock_timestamp() at time zone 'Africa/Lagos')::date or not exists(select 1 from public.market_document_cache where source_url=url and body_sha256=p_sha and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=p_sha) or not exists(select 1 from public.market_ngx_request_history where trade_date=p_date and slot=p_slot and document='coverpage' and kind='daily') or exists(select 1 from jsonb_array_elements(p_records)x where x->>'sourceUrl'<>url or (x->>'observedOn')::date<>p_date) then raise exception 'Index source evidence missing'; end if;
 perform public.strip_insert_observations('ngx',p_records,p_sha);
 if expiry<=clock_timestamp() then raise exception 'Expired index lease'; end if;
 insert into public.market_strip_bundles(trade_date,indices_complete,index_sha256)values(p_date,true,p_sha)on conflict(trade_date)do update set indices_complete=true,index_sha256=p_sha,index_error=null;
 update public.strip_sources set last_attempt_at=clock_timestamp(),last_success_at=clock_timestamp(),error_category=null where id='ngx';
 update public.app_operational_alerts set resolved_at=clock_timestamp() where strip_source_id='ngx' and resolved_at is null;
 update public.market_scheduler_claims set status=case when exists(select 1 from public.market_strip_bundles where trade_date=p_date and prices_complete) then 'success' else 'failed' end where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token;
 return true;
end $$;
revoke all on function public.strip_finish_ngx(date,text,uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.strip_finish_ngx(date,text,uuid,jsonb,text,text) to service_role;

create or replace function public.market_admit_ngx_document(p_token uuid,p_url text) returns uuid
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits; doc text;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for update;
 if not found then return null; end if;
 select * into p from public.market_ngx_request_permits where id=p_token and requests_made=0 and not stopping and expires_at>clock_timestamp();
 if not found then return null; end if;
 if p_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then doc:='summary';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then doc:='shares';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then
  if p.slot='history' or p.trade_date<>(clock_timestamp() at time zone 'Africa/Lagos')::date or not exists(select 1 from public.strip_sources where id='ngx' and enabled and not stopped) then return null; end if;
  doc:='coverpage';
 else raise exception 'Source date mismatch'; end if;
 if p.slot='history' and p.history_step<>doc then raise exception 'Document step mismatch'; end if;
 if p.slot<>'history' and exists(select 1 from public.market_strip_bundles where trade_date=p.trade_date and ((doc in('summary','shares') and prices_complete) or (doc='coverpage' and indices_complete))) then return null; end if;
 update public.market_ngx_request_permits set history_step=doc where id=p_token;
 return public.market_admit_ngx_request(p_token);
end $$;

create function public.strip_latest() returns table(series text,value text,observed_on date,reference_month text,released_on date,maturity_on date,next_release_on date,source_url text,validated_at timestamptz)
language sql stable security definer set search_path='' as $$
 select distinct on(o.series)o.series,o.value::text,o.observed_on,o.reference_month,o.released_on,o.maturity_on,o.next_release_on,o.source_url,o.validated_at from public.strip_observations o order by o.series,o.observed_on desc,o.id desc
$$;
revoke all on function public.strip_latest() from public,anon,authenticated;
grant execute on function public.strip_latest() to service_role;

create function public.market_bundle_price_failed(p_date date,p_slot text,p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 perform 1 from public.market_scheduler_claims where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token and status='running' and lease_expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 insert into public.market_import_runs(market,status,source_url)values('NGX','failed','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf');
 insert into public.app_operational_alerts(kind,detail)values('price_import_failed','The latest NGX price import failed.');
 return true;
end $$;
revoke all on function public.market_bundle_price_failed(date,text,uuid) from public,anon,authenticated;
grant execute on function public.market_bundle_price_failed(date,text,uuid) to service_role;
