-- One frozen disabled-at-install authorization. No source request or owner grant.
create table public.market_recovery_run(
 singleton boolean primary key default true check(singleton), id uuid not null unique default gen_random_uuid(),
 version text not null check(version='data-readiness-three-gaps-v1'),
 authorized_by uuid references auth.users(id), activated_at timestamptz, original_run_id uuid references public.market_history_run(id), calendar_snapshot jsonb,
 check((authorized_by is null)=(activated_at is null))
);
create table public.market_recovery_dates(
 trade_date date primary key check(trade_date in(date '2026-10-30',date '2026-11-05',date '2026-11-09')),
 original_snapshot jsonb, status text not null default 'pending' check(status in('pending','running','verified','missing','conflict')),
 step text not null default 'summary' check(step in('summary','shares','import')),
 due_at timestamptz not null default clock_timestamp(), lease_token uuid, started_at timestamptz, expires_at timestamptz, source_revision bigint,
 summary_sha256 text, shares_sha256 text, identities jsonb, reason text, cache_only boolean not null default false, cache_claim_url text, cache_claim_sha256 text,
 check(not cache_only or(cache_claim_url is not null and cache_claim_sha256 ~ '^[0-9a-f]{64}$')is true),
 check(summary_sha256 is null or summary_sha256 ~ '^[0-9a-f]{64}$'),check(shares_sha256 is null or shares_sha256 ~ '^[0-9a-f]{64}$'),
 check(reason is null or reason in('request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict','cached_summary_invalid','cached_document_invalid','attempts_exhausted','cache_validation_exhausted','policy_unavailable','deferred'))
);
create table public.market_recovery_documents(
 trade_date date not null references public.market_recovery_dates(trade_date), document text not null check(document in('summary','shares')),
 source_url text not null unique, attempts integer not null default 0 check(attempts between 0 and 3),
 cache_checks integer not null default 0 check(cache_checks between 0 and 2),
 primary key(trade_date,document),
 check((trade_date=date '2026-10-30' and document='shares')or(trade_date in(date '2026-11-05',date '2026-11-09'))),
 check(source_url='https://doclib.ngxgroup.com/DownloadsContent/'||case document when 'summary' then 'DAILY%20SUMMARY%20FOR%20' else 'SHARES%20OUTSTANDING%20FOR%20' end||to_char(trade_date,'DD-MM-YYYY')||'.pdf')
);
create table public.market_recovery_attempts(
 request_id uuid primary key, trade_date date not null, document text not null, source_url text not null, started_at timestamptz not null,
 attempt integer not null check(attempt between 1 and 3), unique(trade_date,document,attempt),
 foreign key(trade_date,document)references public.market_recovery_documents(trade_date,document)
);
create table public.market_recovery_results(
 trade_date date primary key references public.market_recovery_dates(trade_date), authorization_id uuid not null references public.market_recovery_run(id),
 status text not null check(status in('verified','missing','conflict')), reason text, summary_sha256 text, shares_sha256 text,
 row_count integer, row_set_sha256 text, identities jsonb, checked_at timestamptz not null default clock_timestamp()
);
alter table public.market_recovery_run enable row level security;
revoke all on public.market_recovery_run from public,anon,authenticated,service_role;
grant select on public.market_recovery_run to service_role;
alter table public.market_recovery_dates enable row level security;
revoke all on public.market_recovery_dates from public,anon,authenticated,service_role;
grant select on public.market_recovery_dates to service_role;
alter table public.market_recovery_documents enable row level security;
revoke all on public.market_recovery_documents from public,anon,authenticated,service_role;
grant select on public.market_recovery_documents to service_role;
alter table public.market_recovery_attempts enable row level security;
revoke all on public.market_recovery_attempts from public,anon,authenticated,service_role;
grant select on public.market_recovery_attempts to service_role;
alter table public.market_recovery_results enable row level security;
revoke all on public.market_recovery_results from public,anon,authenticated,service_role;
grant select on public.market_recovery_results to service_role;
insert into public.market_recovery_run(version) values('data-readiness-three-gaps-v1');
insert into public.market_recovery_dates(trade_date)values('2026-10-30'),('2026-11-05'),('2026-11-09');
insert into public.market_recovery_documents(trade_date,document,source_url)
select trade_date,kind,'https://doclib.ngxgroup.com/DownloadsContent/'||case kind when 'summary'then'DAILY%20SUMMARY%20FOR%20'else'SHARES%20OUTSTANDING%20FOR%20'end||to_char(trade_date,'DD-MM-YYYY')||'.pdf'
from public.market_recovery_dates cross join unnest(array['summary','shares'])kind where trade_date<>'2026-10-30'or kind='shares';
create index market_recovery_due_idx on public.market_recovery_dates(trade_date,due_at)where status in('pending','running');
create trigger market_recovery_attempts_immutable before update or delete on public.market_recovery_attempts for each row execute function public.strategy_reject_mutation();
create trigger market_recovery_results_immutable before update or delete on public.market_recovery_results for each row execute function public.strategy_reject_mutation();
create function public.market_recovery_preserve_manifest()returns trigger language plpgsql set search_path=''as $$
begin
 if TG_OP='DELETE'or TG_OP='TRUNCATE'then raise exception'Frozen recovery manifest';end if;
 if TG_TABLE_NAME='market_recovery_run'then
  if old.activated_at is not null or(new.id,new.version,new.singleton)is distinct from(old.id,old.version,old.singleton)then raise exception'Frozen recovery authorization';end if;
 elsif TG_TABLE_NAME='market_recovery_documents'then
  if(new.trade_date,new.document,new.source_url)is distinct from(old.trade_date,old.document,old.source_url)or new.attempts<old.attempts or new.cache_checks<old.cache_checks then raise exception'Frozen recovery document';end if;
 else
  if new.trade_date<>old.trade_date or(old.original_snapshot is not null and new.original_snapshot is distinct from old.original_snapshot)then raise exception'Frozen recovery target';end if;
  if old.status='running'and new.status='running'and new.lease_token=old.lease_token and(new.cache_only,new.cache_claim_url,new.cache_claim_sha256)is distinct from(old.cache_only,old.cache_claim_url,old.cache_claim_sha256)then raise exception'Frozen recovery claim capability';end if;
 end if;
 return new;
end $$;
revoke all on function public.market_recovery_preserve_manifest() from public,anon,authenticated,service_role;
create trigger recovery_run_frozen before update or delete on public.market_recovery_run for each row execute function public.market_recovery_preserve_manifest();
create trigger recovery_dates_frozen before update or delete on public.market_recovery_dates for each row execute function public.market_recovery_preserve_manifest();
create trigger recovery_docs_frozen before update or delete on public.market_recovery_documents for each row execute function public.market_recovery_preserve_manifest();
alter table public.market_feature_flags add column revision bigint not null default 0;
alter function public.market_set_ngx_collection(boolean)rename to market_set_ngx_collection_before_recovery;
revoke all on function public.market_set_ngx_collection_before_recovery(boolean) from public,anon,authenticated,service_role;
create function public.market_set_ngx_collection(p_enabled boolean)returns text language plpgsql security definer set search_path=''as $$
declare result text;
begin
 result:=public.market_set_ngx_collection_before_recovery(p_enabled);
 update public.market_feature_flags set revision=revision+1 where name='ngx_collection_enabled';
 return result;
end $$;
revoke all on function public.market_set_ngx_collection(boolean) from public,anon,authenticated;
grant execute on function public.market_set_ngx_collection(boolean) to service_role;

create function public.market_recovery_start(p_owner uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare r public.market_recovery_run; snapshot jsonb; original uuid;
begin
 perform 1 from public.app_allowlist where user_id=p_owner and role='owner'and status='active'for share;
 if not found then raise exception'Owner authorization required';end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then raise exception'Collection stopped';end if;
 select *into strict r from public.market_recovery_run for update;
 if r.activated_at is not null then return r.id;end if;
 select id into original from public.market_history_run;
 if original is null or(select count(*) from public.market_history_targets where trade_date in('2026-10-30','2026-11-05','2026-11-09')and run_id=original and status='missing'and reason='request_failed'and((trade_date='2026-10-30'and step='shares'and summary_attempts=1 and shares_attempts=3 and summary_sha256='1014221e9edd35527d1cdf804aaa081b14adad2b1e0d5b595a457f50c8ed680c')or(trade_date in('2026-11-05','2026-11-09')and step='summary'and summary_attempts=3 and shares_attempts=0)))<>3 then raise exception'Original exhausted evidence changed';end if;
 perform 1 from public.market_calendar where market='NGX'and calendar_date in('2026-10-30','2026-11-05','2026-11-09')order by calendar_date for share;
 if(select count(*) from public.market_calendar where market='NGX'and is_trading_day and calendar_date in('2026-10-30','2026-11-05','2026-11-09'))<>3 then raise exception'Calendar conflict';end if;
 select jsonb_agg(to_jsonb(c)order by calendar_date)into snapshot from public.market_calendar c where market='NGX'and calendar_date in('2026-10-30','2026-11-05','2026-11-09');
 update public.market_recovery_run set authorized_by=p_owner,activated_at=clock_timestamp(),original_run_id=original,calendar_snapshot=snapshot where singleton;
 update public.market_recovery_dates d set original_snapshot=to_jsonb(t) from public.market_history_targets t where t.trade_date=d.trade_date;
 return r.id;
end $$;
revoke all on function public.market_recovery_start(uuid) from public,anon,authenticated;
grant execute on function public.market_recovery_start(uuid) to service_role;

-- Internal shared fence. Every writer holds flag -> authorization -> date locks.
create function public.market_recovery_live(p_date date,p_token uuid)returns public.market_recovery_dates language plpgsql security definer set search_path=''as $$
declare t public.market_recovery_dates; rev bigint;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then raise exception'Collection stopped';end if;
 perform 1 from public.market_recovery_run r join public.app_allowlist a on a.user_id=r.authorized_by and a.role='owner'and a.status='active' where r.activated_at is not null for share of r,a;
 if not found then raise exception'Recovery disabled';end if;
 select *into t from public.market_recovery_dates where trade_date=p_date and lease_token=p_token and status='running'and expires_at>clock_timestamp()and source_revision=rev for update;
 if not found then raise exception'Recovery lease expired';end if;
 return t;
end $$;
revoke all on function public.market_recovery_live(date,uuid) from public,anon,authenticated,service_role;
create function public.market_recovery_claim()returns setof public.market_recovery_dates language plpgsql security definer set search_path=''as $$
declare t public.market_recovery_dates; rev bigint; attempts integer; checks integer; cached_url text; cached_sha text; cache_mode boolean:=false; exhaustion text;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return;end if;
 perform 1 from public.market_recovery_run r join public.app_allowlist a on a.user_id=r.authorized_by and a.role='owner'and a.status='active' where r.activated_at is not null for share of r,a;
 if not found then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-recovery-order',0));
 select *into t from public.market_recovery_dates where status in('pending','running')order by trade_date limit 1 for update;
 if not found or t.due_at>clock_timestamp()or(t.status='running'and t.expires_at>clock_timestamp())then return;end if;
 if not exists(select 1 from public.market_calendar c cross join public.market_recovery_run r where c.market='NGX'and c.calendar_date=t.trade_date and c.is_trading_day and r.calendar_snapshot @>jsonb_build_array(to_jsonb(c)))then
  update public.market_recovery_dates set status='missing',reason='calendar_conflict',lease_token=null where trade_date=t.trade_date;
  insert into public.market_recovery_results(trade_date,authorization_id,status,reason)select t.trade_date,id,'missing','calendar_conflict'from public.market_recovery_run on conflict do nothing;
  return;
 end if;
 if t.step in('summary','shares')then
  select d.attempts,d.cache_checks,d.source_url into attempts,checks,cached_url from public.market_recovery_documents d where d.trade_date=t.trade_date and document=t.step for update;
  if attempts>=3 then
   -- A final successful download can outlive a lost release/checkpoint reply.
   -- Reuse only its fixed-URL stored body, with two lifetime cache-only claims;
   -- these never replenish or grant a fourth outbound request.
   exhaustion:=case when checks>=2 then 'cache_validation_exhausted'else 'attempts_exhausted'end;
   select body_sha256 into cached_sha from public.market_document_cache where source_url=cached_url for share;
   if checks>=2 or not found then
    update public.market_recovery_dates set status='missing',reason=exhaustion,lease_token=null where trade_date=t.trade_date;
    insert into public.market_recovery_results(trade_date,authorization_id,status,reason)select t.trade_date,id,'missing',exhaustion from public.market_recovery_run on conflict do nothing;
    return;
   end if;
   update public.market_recovery_documents set cache_checks=cache_checks+1 where trade_date=t.trade_date and document=t.step;
   cache_mode:=true;
  end if;
 end if;
 update public.market_recovery_dates set status='running',lease_token=gen_random_uuid(),started_at=clock_timestamp(),expires_at=clock_timestamp()+interval'90 seconds',source_revision=rev,cache_only=cache_mode,cache_claim_url=case when cache_mode then cached_url else null end,cache_claim_sha256=case when cache_mode then cached_sha else null end where trade_date=t.trade_date returning *into t;
 return next t;
end $$;
revoke all on function public.market_recovery_claim() from public,anon,authenticated;
grant execute on function public.market_recovery_claim() to service_role;
create function public.market_recovery_begin_request(p_date date,p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare t public.market_recovery_dates; permit uuid;
begin
 t:=public.market_recovery_live(p_date,p_token);
 if t.cache_only or t.step not in('summary','shares')or not exists(select 1 from public.market_recovery_documents where trade_date=p_date and document=t.step and attempts<3)then return null;end if;
 insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step)values(p_date,'recovery',p_token,least(t.expires_at,t.started_at+interval'90 seconds'),t.step)returning id into permit;
 return permit;
end $$;
revoke all on function public.market_recovery_begin_request(date,uuid) from public,anon,authenticated;
grant execute on function public.market_recovery_begin_request(date,uuid) to service_role;
-- Existing call paths keep their reviewed implementation and privileges.
alter function public.market_admit_ngx_request(uuid)rename to market_admit_ngx_request_before_recovery;
revoke all on function public.market_admit_ngx_request_before_recovery(uuid) from public,anon,authenticated,service_role;
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_kind_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_kind_check check(kind in('daily','history','bootstrap','policy','recovery'));
create function public.market_admit_ngx_request(p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits; t public.market_recovery_dates; now_at timestamptz; last_at timestamptz; n integer;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;
 if not found then return null;end if;
 if p.slot<>'recovery'then return public.market_admit_ngx_request_before_recovery(p_token);end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;
 if not found then return null;end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;
 now_at:=clock_timestamp();
 if last_at>now_at-interval'10 seconds'or exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>now_at)or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>now_at)then return null;end if;
 if exists(select 1 from public.market_daily_continuations c join public.market_scheduler_claims s using(market,trade_date,slot)where s.status='running'and c.due_at<=now_at and c.authorization_deadline>now_at)then return null;end if;
 select *into p from public.market_ngx_request_permits where id=p_token and not stopping and requests_made=0 and expires_at>now_at;
 if not found then return null;end if;
 begin t:=public.market_recovery_live(p.trade_date,p.lease_token);exception when raise_exception then return null;end;
 if t.cache_only or p.history_step is distinct from t.step then return null;end if;
 if p.policy_date is distinct from(now_at at time zone'Africa/Lagos')::date or not exists(select 1 from public.market_recovery_documents where trade_date=p.trade_date and document=t.step and source_url=p.policy_url and attempts<3)then return null;end if;
 perform 1 from public.market_ngx_policy_jobs j join public.market_ngx_policy_urls u on u.policy_date=j.policy_date and u.body_sha256=j.body_sha256 where j.policy_date=p.policy_date and j.status='ready'and j.body_sha256=p.policy_sha256 and u.source_url=p.policy_url and u.allowed for share of j,u;
 if not found or(select count(*) from public.market_recovery_attempts)>=15 then return null;end if;
 update public.market_recovery_documents set attempts=attempts+1 where trade_date=p.trade_date and document=t.step and attempts<3 returning attempts into n;
 if not found then return null;end if;
 now_at:=clock_timestamp();
 update public.market_ngx_request_permits set request_started_at=now_at,requests_made=1 where id=p_token and requests_made=0 and not stopping and expires_at>now_at;
 if not found or t.expires_at<=now_at then raise exception'Recovery admission fence changed';end if;
 update public.market_ngx_request_clock set last_started_at=now_at where singleton;
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)values(p_token,now_at,p.trade_date,t.step,'recovery','recovery');
 insert into public.market_recovery_attempts values(p_token,p.trade_date,t.step,p.policy_url,now_at,n);
 return p_token;
end $$;
revoke all on function public.market_admit_ngx_request(uuid) from public,anon,authenticated;
grant execute on function public.market_admit_ngx_request(uuid) to service_role;
alter function public.market_admit_ngx_document(uuid,text)rename to market_admit_ngx_document_before_recovery;
revoke all on function public.market_admit_ngx_document_before_recovery(uuid,text) from public,anon,authenticated,service_role;
create function public.market_admit_ngx_document(p_token uuid,p_url text)returns uuid language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;
 if not found then return null;end if;
 if p.slot<>'recovery'then return public.market_admit_ngx_document_before_recovery(p_token,p_url);end if;
 if p.policy_url is distinct from p_url or not exists(select 1 from public.market_recovery_documents where trade_date=p.trade_date and document=p.history_step and source_url=p_url)then return null;end if;
 return public.market_admit_ngx_request(p_token);
end $$;
revoke all on function public.market_admit_ngx_document(uuid,text) from public,anon,authenticated;
grant execute on function public.market_admit_ngx_document(uuid,text) to service_role;
alter function public.market_put_ngx_document(uuid,text,text,text,text,text)rename to market_put_ngx_document_before_recovery;
revoke all on function public.market_put_ngx_document_before_recovery(uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
create function public.market_put_ngx_document(p_token uuid,p_url text,p_body text,p_sha256 text,p_etag text,p_last_modified text)returns void language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits; t public.market_recovery_dates;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;
 if not found then raise exception'Request fence expired';end if;
 if p.slot<>'recovery'then perform public.market_put_ngx_document_before_recovery(p_token,p_url,p_body,p_sha256,p_etag,p_last_modified);return;end if;
 t:=public.market_recovery_live(p.trade_date,p.lease_token);
 perform 1 from public.market_ngx_request_permits where id=p_token and requests_made=1 and not stopping and expires_at>clock_timestamp()for share;
 if not found or p_url is distinct from p.policy_url or not exists(select 1 from public.market_recovery_documents where trade_date=p.trade_date and document=t.step and source_url=p_url)then raise exception'Recovery cache fence rejected';end if;
 if p_body is null or length(p_body)>20000000 or p_sha256 is null or pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(p_body,'base64')),'hex')<>p_sha256 then raise exception'Invalid recovery body hash';end if;
 insert into public.market_document_cache(source_url,body_base64,body_sha256,etag,last_modified,fetched_at)values(p_url,p_body,p_sha256,p_etag,p_last_modified,clock_timestamp())on conflict(source_url)do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,fetched_at=excluded.fetched_at;
 if least(t.expires_at,p.expires_at)<=clock_timestamp()then raise exception'Recovery cache expired';end if;
end $$;
revoke all on function public.market_put_ngx_document(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.market_put_ngx_document(uuid,text,text,text,text,text) to service_role;

create function public.market_recovery_checkpoint(p_date date,p_token uuid,p_sha text default null,p_identities jsonb default null,p_error text default null)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.market_recovery_dates; url text; n integer; due timestamptz; terminal boolean; cached_row public.market_document_cache; calendar_row public.market_calendar;
begin
 t:=public.market_recovery_live(p_date,p_token);
 if t.cache_only then
  select *into calendar_row from public.market_calendar where market='NGX'and calendar_date=p_date for share;
  if not found or not calendar_row.is_trading_day or not exists(select 1 from public.market_recovery_run where calendar_snapshot @>jsonb_build_array(to_jsonb(calendar_row)))then
   p_error:='calendar_conflict';
  elsif p_error is null then
   -- SHA-256 is the cached byte-version identity; retain the selected row lock
   -- through checkpoint so a replacement cannot race verified progression.
   select *into cached_row from public.market_document_cache where source_url=t.cache_claim_url for share;
   if not found or cached_row.body_sha256 is distinct from t.cache_claim_sha256 or p_sha is distinct from t.cache_claim_sha256 or not exists(select 1 from public.market_recovery_documents where trade_date=p_date and document=t.step and source_url=t.cache_claim_url)then
    p_error:='cached_document_invalid';
   else
    begin
     if pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(cached_row.body_base64,'base64')),'hex')is distinct from t.cache_claim_sha256 then p_error:='cached_document_invalid';end if;
    exception when data_exception then p_error:='cached_document_invalid';end;
   end if;
  end if;
 end if;
 select greatest(clock_timestamp(),coalesce(last_started_at+interval'10 seconds',clock_timestamp()),coalesce(cooldown_until,clock_timestamp()))into due from public.market_ngx_request_clock where singleton;
 if p_error is not null then
  if p_error not in('deferred','policy_unavailable','request_failed','invalid_document','identity_unresolved','historical_conflict','calendar_conflict','cached_summary_invalid','cached_document_invalid','attempts_exhausted')then raise exception'Invalid recovery reason';end if;
  select attempts into n from public.market_recovery_documents where trade_date=p_date and document=t.step;
  terminal:=p_error in('invalid_document','identity_unresolved','historical_conflict','calendar_conflict','cached_summary_invalid','cached_document_invalid','attempts_exhausted')or(p_error='request_failed'and n>=3);
  update public.market_recovery_dates set status=case when terminal then case when p_error='historical_conflict'then'conflict'else'missing'end else'pending'end,reason=p_error,lease_token=null,due_at=greatest(due,clock_timestamp()+make_interval(secs=>case when p_error='request_failed'then power(2,coalesce(n,0))::integer*10 when p_error='policy_unavailable'then 300 else 0 end))where trade_date=p_date;
  if terminal then
   insert into public.market_recovery_results(trade_date,authorization_id,status,reason,summary_sha256,shares_sha256)select p_date,id,case when p_error='historical_conflict'then'conflict'else'missing'end,p_error,t.summary_sha256,t.shares_sha256 from public.market_recovery_run;
   insert into public.app_operational_alerts(kind,detail)values('job_failed','Bounded historical recovery needs owner review. See its dated CSV fallback; original attempts remain unchanged.');
  end if;
 else
  url:='https://doclib.ngxgroup.com/DownloadsContent/'||case t.step when'summary'then'DAILY%20SUMMARY%20FOR%20'when'shares'then'SHARES%20OUTSTANDING%20FOR%20'else''end||to_char(p_date,'DD-MM-YYYY')||'.pdf';
  if t.step not in('summary','shares')or p_sha is null or not exists(select 1 from public.market_document_cache where source_url=url and body_sha256=p_sha and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=p_sha)then raise exception'Recovery evidence missing';end if;
  if p_date='2026-10-30'and t.step='summary'and(p_sha<>'1014221e9edd35527d1cdf804aaa081b14adad2b1e0d5b595a457f50c8ed680c'or not exists(select 1 from public.market_document_cache where source_url=url and octet_length(pg_catalog.decode(body_base64,'base64'))=77209))then raise exception'Cached summary invalid';end if;
  if t.step='shares'and(jsonb_typeof(p_identities)is distinct from'array'or jsonb_array_length(p_identities)not between 1 and 2000 or jsonb_array_length(p_identities)<>(select count(distinct x->>'symbol') from jsonb_array_elements(p_identities)x)or jsonb_array_length(p_identities)<>(select count(distinct x->>'name') from jsonb_array_elements(p_identities)x))then raise exception'Identity proof invalid';end if;
  update public.market_recovery_dates set summary_sha256=case when step='summary'then p_sha else summary_sha256 end,shares_sha256=case when step='shares'then p_sha else shares_sha256 end,identities=case when step='shares'then p_identities else identities end,step=case when step='summary'then'shares'else'import'end,status='pending',due_at=due,lease_token=null,reason=null,cache_only=false,cache_claim_url=null,cache_claim_sha256=null where trade_date=p_date;
 end if;
 if t.expires_at<=clock_timestamp()then raise exception'Recovery checkpoint expired';end if;
 return true;
end $$;
revoke all on function public.market_recovery_checkpoint(date,uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.market_recovery_checkpoint(date,uuid,text,jsonb,text) to service_role;

create function public.market_recovery_import(p_date date,p_token uuid,p_records jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare t public.market_recovery_dates; ids jsonb; item jsonb; n integer; preexisting integer; url text; calendar_row public.market_calendar; evidence_rows integer;
begin
 t:=public.market_recovery_live(p_date,p_token);
 if t.step<>'import'then raise exception'Invalid recovery step';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||p_date::text,0));
 -- Hold the exact calendar row through all price/proof writes. A concurrent
 -- owner holiday edit must serialize before validation or after publication.
 select * into calendar_row from public.market_calendar
 where market='NGX' and calendar_date=p_date for share;
 if not found then raise exception 'Calendar conflict'; end if;
 if not calendar_row.is_trading_day or not exists(
  select 1 from public.market_recovery_run where calendar_snapshot @>jsonb_build_array(to_jsonb(calendar_row))
 ) then raise exception 'Calendar conflict'; end if;
 -- Lock both exact source rows in URL order before rechecking either body.
 -- Hold the locks through publication: a replacement commits before validation
 -- or waits until the accepted price/session/proof transaction has committed.
 url:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf';
 perform 1 from public.market_document_cache where source_url in(
  url,'https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf'
 )order by source_url for share;
 get diagnostics evidence_rows=row_count;
 if evidence_rows<>2 then raise exception'Source evidence missing';end if;
 ids:=t.identities;
 if not exists(select 1 from public.market_document_cache where source_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf'and body_sha256=t.shares_sha256 and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=t.shares_sha256)then raise exception'Shares evidence changed';end if;
 if ids is null or jsonb_typeof(p_records)<>'array' then raise exception 'Identity evidence missing'; end if;
 n:=jsonb_array_length(p_records);
 if n not between 1 and 2000 or n<>jsonb_array_length(ids) or n<>(select count(distinct x->>'symbol') from jsonb_array_elements(p_records) x) then raise exception 'Incomplete universe'; end if;
 if not exists(select 1 from public.market_document_cache where source_url=url and body_sha256=t.summary_sha256 and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=t.summary_sha256) then raise exception 'Source evidence missing'; end if;
 if exists(select 1 from public.market_eod_prices p where p.market='NGX' and p.trade_date=p_date and not exists(select 1 from jsonb_array_elements(p_records) x where x->>'symbol'=p.symbol)) then raise exception 'Conflicting historical universe'; end if;
 select count(*) into preexisting from public.market_eod_prices where market='NGX' and trade_date=p_date;
 for item in select value from jsonb_array_elements(p_records) loop
  if item->>'market' is distinct from 'NGX' or item->>'currency' is distinct from 'NGN' or (item->>'tradeDate')::date is distinct from p_date or item->>'open' is not null or item->>'high' is not null or item->>'low' is not null or
   not exists(select 1 from jsonb_array_elements(ids) x where x->>'symbol'=item->>'symbol' and x->>'name'=item->>'name') then raise exception 'Historical identity mismatch'; end if;
  if exists(select 1 from public.market_instruments i where i.market='NGX' and i.symbol=item->>'symbol' and i.name<>item->>'name' and not exists(
   select 1 from public.market_reviewed_name_continuity e where e.market=i.market and e.symbol=i.symbol and e.historical_name=item->>'name' and e.canonical_name=i.name and p_date between e.valid_from and e.valid_through
  )) then raise exception 'Unresolved historical issuer continuity'; end if;
  -- Only fill previously absent instruments; historical aliases never rewrite
  -- a modern canonical name/sector. Capitalization is source-observed per date.
  insert into public.market_instruments(market,symbol,currency,name,sector) values('NGX',item->>'symbol','NGN',item->>'name',item->>'sector') on conflict do nothing;
  insert into public.market_eod_prices(market,symbol,trade_date,currency,close,open,high,low,volume,change_pct,market_cap,source_url)
  values('NGX',item->>'symbol',p_date,'NGN',(item->>'close')::numeric,null,null,null,(item->>'volume')::bigint,(item->>'changePct')::numeric,(item->>'marketCap')::numeric,url) on conflict do nothing;
  if exists(select 1 from public.market_eod_prices p where p.market='NGX' and p.symbol=item->>'symbol' and p.trade_date=p_date and (p.close is distinct from (item->>'close')::numeric or p.open is not null or p.high is not null or p.low is not null or p.volume is distinct from (item->>'volume')::bigint or p.change_pct is distinct from (item->>'changePct')::numeric or p.market_cap is distinct from (item->>'marketCap')::numeric)) then raise exception 'Conflicting historical price'; end if;
 end loop;
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) values(p_date,url,t.summary_sha256,n,ids) on conflict do nothing;
 if exists(select 1 from public.market_verified_sessions where trade_date=p_date and (body_sha256<>t.summary_sha256 or row_count<>n or identities<>ids)) then raise exception 'Verified session conflict'; end if;
 update public.market_recovery_dates set status='verified',lease_token=null,reason=null where trade_date=p_date;
 insert into public.market_recovery_results(trade_date,authorization_id,status,summary_sha256,shares_sha256,row_count,row_set_sha256,identities)
 select p_date,id,'verified',t.summary_sha256,t.shares_sha256,n,pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to((select jsonb_agg(x order by x->>'symbol')::text from jsonb_array_elements(p_records)x),'UTF8')),'hex'),ids from public.market_recovery_run;
 -- Deliberately no market_import_runs / scheduler / reports / paper side effects.
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 return n;
end $$;
revoke all on function public.market_recovery_import(date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.market_recovery_import(date,uuid,jsonb) to service_role;

-- Closed grants are the primary runtime boundary; these also reject privileged truncation.
create trigger market_recovery_run_no_truncate before truncate on public.market_recovery_run for each statement execute function public.strategy_reject_mutation();
create trigger market_recovery_dates_no_truncate before truncate on public.market_recovery_dates for each statement execute function public.strategy_reject_mutation();
create trigger market_recovery_documents_no_truncate before truncate on public.market_recovery_documents for each statement execute function public.strategy_reject_mutation();
create trigger market_recovery_attempts_no_truncate before truncate on public.market_recovery_attempts for each statement execute function public.strategy_reject_mutation();
create trigger market_recovery_results_no_truncate before truncate on public.market_recovery_results for each statement execute function public.strategy_reject_mutation();
alter table public.market_recovery_results add constraint recovery_verified_proof check(status<>'verified'or(row_count between 1 and 2000 and summary_sha256 ~ '^[0-9a-f]{64}$'and shares_sha256 ~ '^[0-9a-f]{64}$'and row_set_sha256 ~ '^[0-9a-f]{64}$'and jsonb_typeof(identities)='array')is true);

-- Source Retry-After is shared across every NGX workflow. Preserve all old
-- callback fences; recovery adds its own live authorization/claim/permit fence.
alter function public.market_ngx_throttle(uuid,integer)rename to market_ngx_throttle_before_recovery;
revoke all on function public.market_ngx_throttle_before_recovery(uuid,integer) from public,anon,authenticated,service_role;
create function public.market_ngx_throttle(p_token uuid,p_seconds integer)returns boolean
language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits; t public.market_recovery_dates;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;
 if not found then return false;end if;
 if p.slot<>'recovery'then return public.market_ngx_throttle_before_recovery(p_token,p_seconds);end if;
 if p_seconds is null or p_seconds not between 1 and 604800 then raise exception'Invalid throttle interval';end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return false;end if;
 begin t:=public.market_recovery_live(p.trade_date,p.lease_token);exception when raise_exception then return false;end;
 if p.history_step is distinct from t.step then return false;end if;
 perform 1 from public.market_ngx_request_permits where id=p_token and requests_made=1 and request_started_at is not null and not stopping and expires_at>clock_timestamp()for share;
 if not found or not exists(select 1 from public.market_recovery_attempts where request_id=p_token and trade_date=t.trade_date and document=t.step)then return false;end if;
 update public.market_ngx_request_clock set cooldown_until=greatest(coalesce(cooldown_until,clock_timestamp()),clock_timestamp()+make_interval(secs=>p_seconds))where singleton;
 if least(p.expires_at,t.expires_at)<=clock_timestamp()then raise exception'Recovery throttle fence expired';end if;
 return true;
end $$;
revoke all on function public.market_ngx_throttle(uuid,integer) from public,anon,authenticated;
grant execute on function public.market_ngx_throttle(uuid,integer) to service_role;
