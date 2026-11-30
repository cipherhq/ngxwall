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
 check(public.strip_url_valid(source_id,source_url) and source_url not like '%/robots.txt' and (source_id<>'nbs' or source_url ~ '^https://microdata[.]nigerianstat[.]gov[.]ng/index[.]php/catalog/154/download/[0-9]{1,8}$')),
 check((source_id='ngx' and series in('ngx_asi_price','ngx_30_price')) or (source_id='nfem' and series='cbn_nfem_weighted_ngn_per_usd') or (source_id='ntb' and series='cbn_ntb_364_issue_pct') or (source_id='nbs' and series='nbs_headline_yoy_base2024') or (source_id='eia' and series='eia_brent_spot_fob_usd_bbl')),
 check((source_id='nbs' and value>=-100) or (source_id in('ntb','eia') and value>=0) or (source_id in('ngx','nfem') and value>0))
);
alter table public.strip_observations enable row level security;
revoke all on public.strip_observations from public,anon,authenticated,service_role;
grant select on public.strip_observations to service_role;
-- Revisions form a linear chain. A publisher may restore previously seen
-- bytes after a correction; only a duplicate of the current state is skipped.
create unique index strip_observations_first_revision_idx on public.strip_observations(series,observed_on)where supersedes is null;
create unique index strip_observations_successor_once_idx on public.strip_observations(supersedes);
create index strip_observations_latest_idx on public.strip_observations(series,observed_on desc,id desc);
create index strip_observations_source_idx on public.strip_observations(source_id);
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
 if p_records is null or jsonb_typeof(p_records)<>'array' or jsonb_array_length(p_records)<>(case when p_source='ngx' then 2 else 1 end) or p_sha !~ '^[0-9a-f]{64}$' then raise exception 'Invalid strip records'; end if;
 if p_source='ngx' and ((select count(distinct x->>'series') from jsonb_array_elements(p_records)x)<>2 or (select count(distinct x->>'observedOn') from jsonb_array_elements(p_records)x)<>1) then raise exception 'Invalid index pair'; end if;
 for r in select * from jsonb_array_elements(p_records) loop
  if not r?&array['series','value','observedOn','sourceUrl'] or exists(select 1 from jsonb_object_keys(r)k where k not in('series','value','observedOn','sourceUrl','referenceMonth','releasedOn','maturityOn','nextReleaseOn')) or coalesce(r->>'observedOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (r->>'releasedOn' is not null and r->>'releasedOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') or (r->>'maturityOn' is not null and r->>'maturityOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') or (r->>'nextReleaseOn' is not null and r->>'nextReleaseOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') or r->>'value' !~ '^-?[0-9]+([.][0-9]{1,20})?$' or (r->>'observedOn')::date>today or (r->>'observedOn')::date<date '1990-01-01' or (r->>'releasedOn')::date>today or (r->>'maturityOn')::date<=(r->>'observedOn')::date or (r->>'nextReleaseOn')::date<(r->>'releasedOn')::date then raise exception 'Invalid strip observation'; end if;
  if p_source='nbs' and (r->>'referenceMonth' is null or r->>'referenceMonth'<>to_char((r->>'observedOn')::date,'YYYY-MM') or r->>'releasedOn' is null) then raise exception 'Inflation period missing'; end if;
  if p_source='ntb' and (r->>'maturityOn' is null or (r->>'value')::numeric>100) then raise exception 'Bill convention missing'; end if;
  select id,value into old_id,current_value from public.strip_observations where series=r->>'series' and observed_on=(r->>'observedOn')::date order by id desc limit 1;
  -- Identical later checks do not manufacture a new revision.
  if old_id is null or current_value<>(r->>'value')::numeric or exists(select 1 from public.strip_observations where id=old_id and (released_on is distinct from (r->>'releasedOn')::date or maturity_on is distinct from (r->>'maturityOn')::date or next_release_on is distinct from (r->>'nextReleaseOn')::date)) then
   insert into public.strip_observations(source_id,series,value,observed_on,reference_month,released_on,maturity_on,next_release_on,source_url,body_sha256,parser_version,supersedes)
   values(p_source,r->>'series',(r->>'value')::numeric,(r->>'observedOn')::date,r->>'referenceMonth',(r->>'releasedOn')::date,(r->>'maturityOn')::date,(r->>'nextReleaseOn')::date,r->>'sourceUrl',p_sha,'official-strip-v1',old_id);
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
 if p_policy is null or jsonb_typeof(p_policy)<>'object' or coalesce(p_policy->>'status','') not in('allowed','not_published') or jsonb_typeof(p_cache)<>'array' or jsonb_array_length(p_cache)>3 then raise exception 'Source policy missing'; end if;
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
alter table public.market_ngx_request_history add constraint market_ngx_request_history_document_check check(document in('summary','shares','coverpage','robots'));
alter table public.market_ngx_request_permits drop constraint market_ngx_request_permits_history_step_check;
alter table public.market_ngx_request_permits add constraint market_ngx_request_permits_history_step_check check(history_step in('summary','shares','coverpage','robots'));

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
 if p_date<>(clock_timestamp() at time zone 'Africa/Lagos')::date or not exists(select 1 from public.market_document_cache where source_url=url and body_sha256=p_sha and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=p_sha) or not exists(select 1 from public.market_daily_documents d join public.market_ngx_request_history h on h.id=d.request_id where d.trade_date=p_date and d.document='coverpage' and d.status='validated' and d.body_sha256=p_sha and h.kind in('daily','bootstrap')) or exists(select 1 from jsonb_array_elements(p_records)x where x->>'sourceUrl'<>url or (x->>'observedOn')::date<>p_date) then raise exception 'Index source evidence missing'; end if;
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
 if p.policy_url is distinct from p_url then return null;end if;
 if p_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then doc:='summary';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then doc:='shares';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf' then
  if p.slot='history' or(p.slot<>'bootstrap'and p.trade_date<>(clock_timestamp() at time zone 'Africa/Lagos')::date)then return null;end if;
  if p.slot='bootstrap'and not exists(select 1 from public.strip_ngx_bootstrap where singleton and trade_date=p.trade_date and token=p.lease_token and status='running'and expires_at>clock_timestamp())then return null;end if;
  -- Source-only stop shares this row lock through the final admission CAS.
  perform 1 from public.strip_sources where id='ngx' and enabled and not stopped for share;
  if not found then return null; end if;
  doc:='coverpage';
 else raise exception 'Source date mismatch'; end if;
 if p.slot='history' and p.history_step<>doc then raise exception 'Document step mismatch'; end if;
 if p.slot<>'history' and exists(select 1 from public.market_daily_documents where trade_date=p.trade_date and document=doc and status in('downloaded','validated')) then return null; end if;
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

-- Download completion is durable independently of price/index publication.
create table public.market_daily_documents (
 trade_date date not null,
 document text not null check(document in('summary','shares','coverpage')),
 request_id uuid not null references public.market_ngx_request_history(id),
 source_url text not null,
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 status text not null check(status in('downloaded','validated','failed','awaiting_session')),
 fetched_at timestamptz not null default clock_timestamp(),
 primary key(trade_date,document),
 check(source_url='https://doclib.ngxgroup.com/DownloadsContent/'||(case document when 'summary' then 'DAILY%20SUMMARY%20FOR%20' when 'shares' then 'SHARES%20OUTSTANDING%20FOR%20' else 'COVERPAGE%20FOR%20' end)||to_char(trade_date,'DD-MM-YYYY')||'.pdf')
);
alter table public.market_daily_documents enable row level security;
revoke all on public.market_daily_documents from public,anon,authenticated,service_role;
grant select on public.market_daily_documents to service_role;
create index market_daily_documents_request_idx on public.market_daily_documents(request_id);

create function public.market_mark_daily_document(p_date date,p_slot text,p_token uuid,p_document text,p_status text) returns boolean
language plpgsql security definer set search_path='' as $$
declare expiry timestamptz;
begin
 if p_document not in('summary','shares','coverpage') or p_status not in('validated','failed','awaiting_session') then raise exception 'Invalid document status'; end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 if p_document='coverpage' then
  perform 1 from public.strip_sources where id='ngx' and enabled and not stopped for share;
  if not found then return false; end if;
 end if;
 select lease_expires_at into expiry from public.market_scheduler_claims where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token and status='running' and lease_expires_at>clock_timestamp() for share;
 if not found then return false; end if;
 if p_document='summary' and p_status='validated' then
  insert into public.market_daily_documents(trade_date,document,request_id,source_url,body_sha256,status)
  select p_date,'summary',h.id,c.source_url,c.body_sha256,'validated'
  from public.market_daily_continuations q join public.market_document_cache c on c.body_sha256=q.summary_sha256 and c.source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf'
  join lateral(select id from public.market_ngx_request_history where trade_date=p_date and document='summary' and kind='daily' order by started_at desc limit 1)h on true
  where q.trade_date=p_date and q.slot=p_slot
  on conflict(trade_date,document)do nothing;
 end if;
 update public.market_daily_documents d set status=p_status where d.trade_date=p_date and d.document=p_document and exists(select 1 from public.market_document_cache c where c.source_url=d.source_url and c.body_sha256=d.body_sha256);
 if expiry<=clock_timestamp() then raise exception 'Expired daily document lease'; end if;
 -- Older reviewed cache entries may predate the download ledger; they remain
 -- independently hash checked/reparsed by the existing bounded cache reader.
 return true;
end $$;
revoke all on function public.market_mark_daily_document(date,text,uuid,text,text) from public,anon,authenticated;
grant execute on function public.market_mark_daily_document(date,text,uuid,text,text) to service_role;

-- Preserve every existing global/request/lease fence and add source-only stop.
create or replace function public.market_put_ngx_document(p_token uuid,p_url text,p_body text,p_sha256 text,p_etag text,p_last_modified text) returns void
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then raise exception 'NGX collection disabled'; end if;
 select * into p from public.market_ngx_request_permits where id=p_token and expires_at>clock_timestamp() and requests_made=1 and not stopping;
 if not found then raise exception 'Request fence expired'; end if;
 if p.history_step='coverpage' then
  perform 1 from public.strip_sources where id='ngx' and enabled and not stopped for share;
  if not found then raise exception 'Index collection stopped'; end if;
 end if;
 if p.slot='history' then
  perform 1 from public.market_history_targets where trade_date=p.trade_date and lease_token=p.lease_token and status='running' and expires_at>clock_timestamp() for share;
 elsif p.slot='bootstrap'then
  perform 1 from public.strip_ngx_bootstrap where singleton and trade_date=p.trade_date and token=p.lease_token and status='running'and expires_at>clock_timestamp()for share;
 else
  perform 1 from public.market_scheduler_claims where market='NGX' and trade_date=p.trade_date and slot=p.slot and lease_token=p.lease_token and status='running' and lease_expires_at>clock_timestamp() for share;
 end if;
 if not found then raise exception 'Lease fence expired'; end if;
 perform 1 from public.market_ngx_request_permits where id=p_token and expires_at>clock_timestamp() and requests_made=1 and not stopping for share;
 if not found then raise exception 'Request fence expired'; end if;
 if p_url is distinct from p.policy_url then raise exception 'Source policy URL mismatch';end if;
 insert into public.market_document_cache(source_url,body_base64,body_sha256,etag,last_modified,fetched_at)
 values(p_url,p_body,p_sha256,p_etag,p_last_modified,clock_timestamp())
 on conflict(source_url) do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,fetched_at=excluded.fetched_at;
 if p.slot<>'history' then
  if p_sha256 is null or pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(p_body,'base64')),'hex')<>p_sha256 then raise exception 'Invalid source body hash'; end if;
  insert into public.market_daily_documents(trade_date,document,request_id,source_url,body_sha256,status)
  values(p.trade_date,p.history_step,p.id,p_url,p_sha256,'downloaded')
  on conflict(trade_date,document)do update set request_id=excluded.request_id,source_url=excluded.source_url,body_sha256=excluded.body_sha256,status='downloaded',fetched_at=clock_timestamp();
 end if;
 if p.expires_at<=clock_timestamp() then raise exception 'Request fence expired'; end if;
end $$;


create function public.market_finish_price_only_bundle(p_date date,p_slot text,p_token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
declare expiry timestamptz; collection_enabled boolean;
begin
 select enabled into collection_enabled from public.market_feature_flags where name='ngx_collection_enabled' for share;
 if not found then return false; end if;
 -- The source setting is locked through completion; no source stop/resume can
 -- race this decision. No request or strip observation is created here.
 perform 1 from public.strip_sources where id='ngx' and (not collection_enabled or not enabled or stopped) for share;
 if not found then return false; end if;
 select lease_expires_at into expiry from public.market_scheduler_claims where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token and status in('running','success') and lease_expires_at>clock_timestamp() for update;
 if not found or not exists(select 1 from public.market_strip_bundles where trade_date=p_date and prices_complete) then return false; end if;
 update public.market_scheduler_claims set status='success' where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token;
 if expiry<=clock_timestamp() then raise exception 'Expired price bundle lease'; end if;
 return true;
end $$;
revoke all on function public.market_finish_price_only_bundle(date,text,uuid) from public,anon,authenticated;
grant execute on function public.market_finish_price_only_bundle(date,text,uuid) to service_role;


-- Beginning a later document never clears successful summary evidence.
create or replace function public.market_checkpoint_daily(p_date date,p_slot text,p_token uuid,p_sha text) returns boolean
language plpgsql security definer set search_path='' as $$
declare deadline timestamptz; original_start timestamptz;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 select started_at into original_start from public.market_scheduler_claims where market='NGX' and trade_date=p_date and slot=p_slot and lease_token=p_token and status='running' and lease_expires_at>clock_timestamp() for update;
 if not found then return false; end if;
 if p_sha is not null and not exists(select 1 from public.market_document_cache where source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf' and body_sha256=p_sha) then raise exception 'Summary evidence missing'; end if;
 if p_date=date '2026-11-27' and (original_start at time zone 'Africa/Lagos')::date=date '2026-11-29' then deadline:=public.market_manual_eod_deadline(original_start); end if;
 insert into public.market_daily_continuations(trade_date,slot,summary_sha256,due_at,authorization_deadline)
 values(p_date,p_slot,p_sha,(select greatest(clock_timestamp(),coalesce(last_started_at+interval '10 seconds',clock_timestamp()),coalesce(cooldown_until,clock_timestamp())) from public.market_ngx_request_clock where singleton),deadline)
 on conflict(trade_date,slot) do update set summary_sha256=coalesce(excluded.summary_sha256,public.market_daily_continuations.summary_sha256),due_at=excluded.due_at;
 return true;
end $$;

-- One owner-authorized initial index document, never an index history budget.
create table public.strip_ngx_bootstrap (
 singleton boolean primary key default true check(singleton),
 authorized_by uuid not null references auth.users(id),
 trade_date date not null,
 calendar_snapshot jsonb not null check(jsonb_typeof(calendar_snapshot)='array'),
 created_at timestamptz not null default clock_timestamp(),
 status text not null check(status in('pending','running','success','failed')),
 requests_used integer not null default 0 check(requests_used between 0 and 1),
 token uuid not null default gen_random_uuid(),
 started_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 due_at timestamptz not null default clock_timestamp(),
 error_category text check(error_category in('fetch_failed','invalid_document'))
);
alter table public.strip_ngx_bootstrap enable row level security;
revoke all on public.strip_ngx_bootstrap from public,anon,authenticated,service_role;
grant select on public.strip_ngx_bootstrap to service_role;
create index strip_ngx_bootstrap_owner_idx on public.strip_ngx_bootstrap(authorized_by);
create function public.strip_bootstrap_immutable() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='DELETE' then raise exception 'Bootstrap allowance is immutable'; end if;
 if new.trade_date<>old.trade_date or new.authorized_by<>old.authorized_by or new.calendar_snapshot<>old.calendar_snapshot or new.created_at<>old.created_at or new.requests_used<old.requests_used then raise exception 'Bootstrap allowance is immutable'; end if;
 return new;
end $$;
revoke all on function public.strip_bootstrap_immutable() from public,anon,authenticated,service_role;
create trigger strip_ngx_bootstrap_immutable before update or delete on public.strip_ngx_bootstrap for each row execute function public.strip_bootstrap_immutable();
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_kind_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_kind_check check(kind in('daily','history','bootstrap','policy'));
create unique index market_ngx_policy_day_request_idx on public.market_ngx_request_history(trade_date)where kind='policy';
create unique index market_ngx_bootstrap_one_request_idx on public.market_ngx_request_history(kind) where kind='bootstrap';

create function public.strip_claim_ngx_bootstrap(p_actor uuid) returns table(trade_date date,token uuid)
language plpgsql security definer set search_path='' as $$
declare b public.strip_ngx_bootstrap; cutoff date:=(clock_timestamp() at time zone 'Africa/Lagos')::date; target date; snap jsonb; t uuid:=gen_random_uuid();
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner' and status='active' for share;
 if not found then raise exception 'Owner required'; end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return; end if;
 perform 1 from public.strip_sources where id='ngx' and enabled and not stopped for share;
 if not found then return; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-strip-bootstrap',0));
 select * into b from public.strip_ngx_bootstrap for update;
 if not found then
  if (clock_timestamp() at time zone 'Africa/Lagos')::time<time '16:00' then cutoff:=cutoff-1; end if;
  perform 1 from public.market_calendar where market='NGX' and calendar_date between cutoff-14 and cutoff order by calendar_date for share;
  if (select count(*) from public.market_calendar where market='NGX'and calendar_date between cutoff-14 and cutoff)<>15 then raise exception 'Bootstrap calendar coverage unavailable'; end if;
  select max(calendar_date)into target from public.market_calendar where market='NGX'and is_trading_day and calendar_date between cutoff-14 and cutoff;
  if target is null then raise exception 'Latest completed session unavailable'; end if;
  select jsonb_agg(jsonb_build_object('date',calendar_date,'trading',is_trading_day) order by calendar_date)into snap from public.market_calendar where market='NGX'and calendar_date between cutoff-14 and cutoff;
  insert into public.strip_ngx_bootstrap(authorized_by,trade_date,calendar_snapshot,status,token,expires_at)values(p_actor,target,snap,'running',t,clock_timestamp()+interval '90 seconds')returning * into b;
 else
  if b.status in('success','failed')or(b.status='running'and b.expires_at>clock_timestamp())or b.due_at>clock_timestamp()then return;end if;
  if b.requests_used=1 and not exists(select 1 from public.market_daily_documents d join public.market_document_cache c on c.source_url=d.source_url and c.body_sha256=d.body_sha256 where d.trade_date=b.trade_date and d.document='coverpage'and d.status in('downloaded','validated')and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(c.body_base64,'base64')),'hex')=d.body_sha256)then
   update public.strip_ngx_bootstrap set status='failed',error_category='fetch_failed'where singleton;
   insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','The one-time NGX index request ended without verified cached bytes. No bootstrap retry is authorized.','ngx');return;
  end if;
  update public.strip_ngx_bootstrap set status='running',token=t,started_at=clock_timestamp(),expires_at=clock_timestamp()+interval '90 seconds'where singleton returning *into b;
 end if;
 return query select b.trade_date,b.token;
end $$;
revoke all on function public.strip_claim_ngx_bootstrap(uuid) from public,anon,authenticated;
grant execute on function public.strip_claim_ngx_bootstrap(uuid) to service_role;

create function public.strip_begin_ngx_bootstrap(p_date date,p_token uuid)returns uuid
language plpgsql security definer set search_path='' as $$
declare b public.strip_ngx_bootstrap; permit uuid;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return null;end if;
 perform 1 from public.strip_sources where id='ngx'and enabled and not stopped for share;
 if not found then return null;end if;
 select *into b from public.strip_ngx_bootstrap where singleton and trade_date=p_date and token=p_token and status='running'and expires_at>clock_timestamp()and requests_used=0 for share;
 if not found then return null;end if;
 insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step)values(p_date,'bootstrap',p_token,least(b.expires_at,b.started_at+interval '90 seconds'),'coverpage')returning id into permit;
 return permit;
end $$;
revoke all on function public.strip_begin_ngx_bootstrap(date,uuid) from public,anon,authenticated;
grant execute on function public.strip_begin_ngx_bootstrap(date,uuid) to service_role;

create function public.strip_finish_ngx_bootstrap(p_date date,p_token uuid,p_records jsonb,p_sha text,p_error text default null)returns boolean
language plpgsql security definer set search_path='' as $$
declare b public.strip_ngx_bootstrap; due timestamptz;
begin
 if p_error is null then
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
  if not found then return false;end if;
 end if;
 perform 1 from public.strip_sources where id='ngx'and(p_error is not null or(enabled and not stopped))for update;
 if not found then return false;end if;
 select *into b from public.strip_ngx_bootstrap where singleton and trade_date=p_date and token=p_token and status='running'and expires_at>clock_timestamp()for update;
 if not found then return false;end if;
 if p_error='deferred'then
  if b.requests_used<>0 then return false;end if;
  select greatest(clock_timestamp(),coalesce(last_started_at+interval '10 seconds',clock_timestamp()),coalesce(cooldown_until,clock_timestamp()))into due from public.market_ngx_request_clock where singleton;
  update public.strip_ngx_bootstrap set status='pending',expires_at=clock_timestamp(),due_at=due where singleton;return true;
 elsif p_error is not null then
  if p_error not in('fetch_failed','invalid_document')then raise exception 'Invalid bootstrap failure';end if;
  update public.strip_ngx_bootstrap set status='failed',error_category=p_error where singleton;
  update public.strip_sources set error_category=p_error,last_attempt_at=clock_timestamp()where id='ngx';
  insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','The one-time official NGX index check failed. No bootstrap retry is authorized.','ngx');
 else
  if p_sha is null or not exists(select 1 from public.market_daily_documents d join public.market_document_cache c on c.source_url=d.source_url and c.body_sha256=d.body_sha256 where d.trade_date=p_date and d.document='coverpage'and d.status in('downloaded','validated')and d.body_sha256=p_sha and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(c.body_base64,'base64')),'hex')=p_sha)or exists(select 1 from jsonb_array_elements(p_records)x where(x->>'observedOn')::date<>p_date)then raise exception 'Bootstrap source evidence missing';end if;
  perform public.strip_insert_observations('ngx',p_records,p_sha);
  update public.market_daily_documents set status='validated'where trade_date=p_date and document='coverpage'and body_sha256=p_sha;
  update public.strip_ngx_bootstrap set status='success',error_category=null where singleton;
  update public.strip_sources set last_attempt_at=clock_timestamp(),last_success_at=clock_timestamp(),error_category=null where id='ngx';
  update public.app_operational_alerts set resolved_at=clock_timestamp()where strip_source_id='ngx'and resolved_at is null;
 end if;
 if b.expires_at<=clock_timestamp()then raise exception 'Expired bootstrap lease';end if;
 return true;
end $$;
revoke all on function public.strip_finish_ngx_bootstrap(date,uuid,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.strip_finish_ngx_bootstrap(date,uuid,jsonb,text,text) to service_role;

-- The bootstrap uses the very same final CAS, clock, one-flight and stop row.
create or replace function public.market_admit_ngx_request(p_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare policy record; b public.strip_ngx_bootstrap; p public.market_ngx_request_permits; t public.market_history_targets; expiry timestamptz; last_at timestamptz; now_at timestamptz;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for update;
 if not found then return null; end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;
 now_at:=clock_timestamp();
 if exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>now_at) or last_at>now_at-interval '10 seconds' or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>now_at) then return null; end if;
 select * into p from public.market_ngx_request_permits where id=p_token;
 if not found or p.stopping or p.requests_made<>0 or p.expires_at<=now_at then return null; end if;
 if p.slot='policy'then
  select *into policy from public.market_ngx_policy_jobs where policy_date=p.trade_date and token=p.lease_token and status='running'and expires_at>now_at for update;
  if not found or p.trade_date<>(clock_timestamp()at time zone'Africa/Lagos')::date or policy.requests_used<>0 or p.history_step<>'robots'then return null;end if;
 else
  -- Every data permit is bound to a validated current-day policy decision for
  -- this exact fixed URL. A prior day or another document cannot authorize it.
  if p.policy_date is distinct from(clock_timestamp()at time zone'Africa/Lagos')::date or p.policy_url is null or p.policy_sha256 is null or p.policy_url<>('https://doclib.ngxgroup.com/DownloadsContent/'||(case p.history_step when 'summary'then'DAILY%20SUMMARY%20FOR%20'when'shares'then'SHARES%20OUTSTANDING%20FOR%20'when'coverpage'then'COVERPAGE%20FOR%20'else''end)||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf')then return null;end if;
  perform 1 from public.market_ngx_policy_jobs j join public.market_ngx_policy_urls u on u.policy_date=j.policy_date and u.body_sha256=j.body_sha256 where j.policy_date=p.policy_date and j.status='ready'and j.body_sha256=p.policy_sha256 and u.source_url=p.policy_url and u.allowed for share of j,u;
  if not found then return null;end if;
 end if;
 if p.history_step='coverpage'then
  perform 1 from public.strip_sources where id='ngx'and enabled and not stopped for share;
  if not found then return null;end if;
  now_at:=clock_timestamp();if p.expires_at<=now_at then return null;end if;
 end if;
 if p.slot not in('history','policy')and exists(select 1 from public.market_daily_documents where trade_date=p.trade_date and document=coalesce(p.history_step,'summary')and status in('downloaded','validated'))then return null;end if;
 if p.slot='policy'then
  null;
 elsif p.slot='history' then
  select * into t from public.market_history_targets where trade_date=p.trade_date and lease_token=p.lease_token and status='running' and expires_at>now_at for update;
  if not found or t.step<>p.history_step or (t.step='summary' and t.summary_attempts>=3) or (t.step='shares' and t.shares_attempts>=3) then return null; end if;
  update public.market_history_targets set summary_attempts=summary_attempts+case when step='summary' then 1 else 0 end,
   shares_attempts=shares_attempts+case when step='shares' then 1 else 0 end where trade_date=t.trade_date;
 elsif p.slot='bootstrap'then
  select *into b from public.strip_ngx_bootstrap where singleton and trade_date=p.trade_date and token=p.lease_token and status='running'and expires_at>now_at for update;
  if not found or b.requests_used<>0 or p.history_step<>'coverpage'then return null;end if;
  null;
 else
  select lease_expires_at into expiry from public.market_scheduler_claims where market='NGX' and trade_date=p.trade_date and slot=p.slot and lease_token=p.lease_token and status='running' for share;
  if expiry is null or expiry<=now_at then return null; end if;
  if exists(select 1 from public.market_ngx_request_history where kind='daily' and trade_date=p.trade_date and slot=p.slot and document=coalesce(p.history_step,'summary')) then return null; end if;
 end if;
 now_at:=clock_timestamp();if p.expires_at<=now_at then return null;end if;
 update public.market_ngx_request_permits set request_started_at=now_at,requests_made=1 where id=p_token and not stopping and expires_at>now_at and requests_made=0;
 if not found then raise exception 'Request permit fence changed';end if;
 if p.slot='policy'then
  update public.market_ngx_policy_jobs set requests_used=1 where policy_date=p.trade_date and token=p.lease_token and requests_used=0;
  if not found then raise exception 'Metadata allowance fence changed';end if;
 elsif p.slot='bootstrap'then
  update public.strip_ngx_bootstrap set requests_used=1 where singleton and token=p.lease_token and requests_used=0;
  if not found then raise exception 'Bootstrap allowance fence changed';end if;
 end if;
 update public.market_ngx_request_clock set last_started_at=now_at where singleton;
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot) values(p_token,now_at,p.trade_date,coalesce(p.history_step,'summary'),case when p.slot='history'then'history'when p.slot='bootstrap'then'bootstrap'when p.slot='policy'then'policy'else'daily'end,p.slot);
 return p_token;
end $$;

