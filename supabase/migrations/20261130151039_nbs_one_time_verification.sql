-- A prospective, separately owner-started lifetime verification allowance.
-- No existing job, initial credit, source setting or provider allowance is reset.
create table public.strip_nbs_verification(
 singleton boolean primary key default true check(singleton),
 id uuid not null unique default gen_random_uuid(),
 actor_id uuid not null references auth.users(id),
 authorized_at timestamptz not null default clock_timestamp(),
 verification_day date not null,
 source_revision bigint not null,
 failed_job_date date not null,
 failed_job_digest text not null,
 captured_alert_ids uuid[]not null default '{}',
 status text not null check(status in('running','success','failed','stopped','expired')),
 token uuid not null default gen_random_uuid(),
 deadline_at timestamptz not null,
 expires_at timestamptz not null,
 active_role text check(active_role in('robots','catalog','release')),
 release_url text check(release_url ~ '^https://microdata[.]nigerianstat[.]gov[.]ng/index[.]php/catalog/154/download/[0-9]{1,8}$')
);
alter table public.strip_nbs_verification enable row level security;
revoke all on public.strip_nbs_verification from public,anon,authenticated,service_role;
grant select on public.strip_nbs_verification to service_role;
create index strip_nbs_verification_actor_idx on public.strip_nbs_verification(actor_id);
create function public.strip_nbs_verification_immutable() returns trigger language plpgsql set search_path=''as $$
begin
 if tg_op='DELETE'then raise exception'Verification allowance is immutable';end if;
 if(new.id,new.actor_id,new.authorized_at,new.verification_day,new.source_revision,new.failed_job_date,new.failed_job_digest,new.captured_alert_ids,new.token,new.deadline_at,new.expires_at)is distinct from(old.id,old.actor_id,old.authorized_at,old.verification_day,old.source_revision,old.failed_job_date,old.failed_job_digest,old.captured_alert_ids,old.token,old.deadline_at,old.expires_at)or(old.release_url is not null and new.release_url is distinct from old.release_url)or(old.status<>'running'and new is distinct from old)then raise exception'Verification allowance is immutable';end if;
 return new;
end $$;
revoke all on function public.strip_nbs_verification_immutable() from public,anon,authenticated,service_role;
create trigger strip_nbs_verification_immutable before update or delete on public.strip_nbs_verification for each row execute function public.strip_nbs_verification_immutable();

create table public.strip_nbs_verification_requests(
 id uuid primary key default gen_random_uuid(),
 verification_id uuid not null references public.strip_nbs_verification(id),
 role text not null check(role in('robots','catalog','release')),
 source_url text not null,
 policy_sha256 text,
 catalog_sha256 text,
 admitted_at timestamptz not null default clock_timestamp(),
 unique(verification_id,role),
 check((role='robots'and source_url='https://microdata.nigerianstat.gov.ng/robots.txt')or(role='catalog'and source_url='https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials')or(role='release'and source_url ~ '^https://microdata[.]nigerianstat[.]gov[.]ng/index[.]php/catalog/154/download/[0-9]{1,8}$'))
);
alter table public.strip_nbs_verification_requests enable row level security;
revoke all on public.strip_nbs_verification_requests from public,anon,authenticated,service_role;
grant select on public.strip_nbs_verification_requests to service_role;
create trigger strip_nbs_requests_append_only before update or delete on public.strip_nbs_verification_requests for each row execute function public.strip_append_only();

create table public.strip_nbs_verification_documents(
 request_id uuid primary key references public.strip_nbs_verification_requests(id),
 body_base64 text not null check(length(body_base64)<=22000000),
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 http_status integer not null check(http_status between 100 and 599),
 content_type text check(length(content_type)<=256 and content_type !~ E'[\\r\\n]'),
 etag text check(length(etag)<=512 and etag !~ E'[\\r\\n]'),
 last_modified text check(length(last_modified)<=128 and last_modified !~ E'[\\r\\n]'),
 retry_after text check(length(retry_after)<=128 and retry_after !~ E'[\\r\\n]'),
 received_at timestamptz not null default clock_timestamp()
);
alter table public.strip_nbs_verification_documents enable row level security;
revoke all on public.strip_nbs_verification_documents from public,anon,authenticated,service_role;
grant select on public.strip_nbs_verification_documents to service_role;
create trigger strip_nbs_documents_append_only before update or delete on public.strip_nbs_verification_documents for each row execute function public.strip_append_only();

create table public.strip_nbs_verification_audits(
 verification_id uuid primary key references public.strip_nbs_verification(id),
 outcome text not null check(outcome in('success','failed','stopped','expired')),
 error_category text check(error_category in('fetch_failed','invalid_document','source_denied','throttled')),
 observation_ids bigint[]not null default '{}',
 resolved_alert_ids uuid[]not null default '{}',
 completed_at timestamptz not null default clock_timestamp(),
 check((outcome='success'and cardinality(observation_ids)=1 and error_category is null)or(outcome<>'success'and cardinality(observation_ids)=0))
);
alter table public.strip_nbs_verification_audits enable row level security;
revoke all on public.strip_nbs_verification_audits from public,anon,authenticated,service_role;
grant select on public.strip_nbs_verification_audits to service_role;
create trigger strip_nbs_audit_append_only before update or delete on public.strip_nbs_verification_audits for each row execute function public.strip_append_only();

create function public.strip_claim_nbs_verification(p_actor uuid,p_deadline timestamptz)returns table(verification_id uuid,token uuid,deadline_at timestamptz)
language plpgsql security definer set search_path=''as $$
declare s public.strip_sources; j public.strip_jobs; v public.strip_nbs_verification;
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active' for share;
 if not found then raise exception'Owner required';end if;
 select *into s from public.strip_sources where id='nbs'and stopped and not enabled and not initial_claim_available and coalesce(backoff_until,'-infinity')<=clock_timestamp()for update;
 if not found or p_deadline<=clock_timestamp()or p_deadline>clock_timestamp()+interval'55 seconds'then return;end if;
 if exists(select 1 from public.strip_nbs_verification)then return;end if;
 select *into j from public.strip_jobs where source_id='nbs'and status='failed'order by job_date desc limit 1 for share;
 if not found then return;end if;
 insert into public.strip_nbs_verification(actor_id,verification_day,source_revision,failed_job_date,failed_job_digest,captured_alert_ids,status,deadline_at,expires_at)
 values(p_actor,(clock_timestamp()at time zone'Africa/Lagos')::date,s.revision,j.job_date,md5(to_jsonb(j)::text),coalesce((select array_agg(id)from public.app_operational_alerts where strip_source_id='nbs'and kind='job_failed'and resolved_at is null and created_at>=j.started_at and detail like'Official strip source check failed (nbs, %'),'{}'::uuid[]),'running',p_deadline,clock_timestamp()+interval'90 seconds')returning *into v;
 return query select v.id,v.token,v.deadline_at;
end $$;
revoke all on function public.strip_claim_nbs_verification(uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.strip_claim_nbs_verification(uuid,timestamptz) to service_role;

create function public.strip_admit_nbs_verification(p_actor uuid,p_token uuid,p_role text,p_url text,p_policy_sha text default null,p_catalog_sha text default null,p_allowed boolean default false)returns uuid
language plpgsql security definer set search_path=''as $$
declare v public.strip_nbs_verification; request uuid;
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active' for share;
 if not found then raise exception'Owner required';end if;
 perform 1 from public.strip_sources s join public.strip_nbs_verification q on q.source_revision=s.revision where s.id='nbs'and s.stopped and not s.enabled and q.actor_id=p_actor and q.token=p_token for update of s;
 if not found then return null;end if;
 select *into v from public.strip_nbs_verification where actor_id=p_actor and token=p_token and status='running'and active_role is null and expires_at>clock_timestamp()and deadline_at>clock_timestamp()for update;
 if not found or clock_timestamp()>=least(v.deadline_at,v.expires_at)or exists(select 1 from public.strip_nbs_verification_requests where verification_id=v.id and role=p_role)then return null;end if;
 if p_role='robots'then
  if p_url<>'https://microdata.nigerianstat.gov.ng/robots.txt'or exists(select 1 from public.strip_nbs_verification_requests where verification_id=v.id)then return null;end if;
 elsif p_role in('catalog','release')then
  if not p_allowed or not exists(select 1 from public.strip_nbs_verification_requests r join public.strip_nbs_verification_documents d on d.request_id=r.id where r.verification_id=v.id and r.role='robots'and d.body_sha256=p_policy_sha and d.http_status in(200,404))then return null;end if;
  if p_role='catalog'then
   if p_url<>'https://microdata.nigerianstat.gov.ng/index.php/catalog/154/related-materials'or(select count(*)from public.strip_nbs_verification_requests where verification_id=v.id)<>1 then return null;end if;
  else
   if p_url is null or p_url !~ '^https://microdata[.]nigerianstat[.]gov[.]ng/index[.]php/catalog/154/download/[0-9]{1,8}$'or(select count(*)from public.strip_nbs_verification_requests where verification_id=v.id)<>2 or not exists(select 1 from public.strip_nbs_verification_requests r join public.strip_nbs_verification_documents d on d.request_id=r.id where r.verification_id=v.id and r.role='catalog'and d.http_status=200 and d.body_sha256=p_catalog_sha)then return null;end if;
   update public.strip_nbs_verification set release_url=p_url where singleton;
  end if;
 else return null;end if;
 insert into public.strip_nbs_verification_requests(verification_id,role,source_url,policy_sha256,catalog_sha256)values(v.id,p_role,p_url,p_policy_sha,p_catalog_sha)returning id into request;
 update public.strip_nbs_verification set active_role=p_role where singleton;
 if p_role='robots'then update public.strip_sources set last_attempt_at=clock_timestamp()where id='nbs';end if;
 if clock_timestamp()>=least(v.deadline_at,v.expires_at)then raise exception'Expired verification admission fence';end if;
 return request;
end $$;
revoke all on function public.strip_admit_nbs_verification(uuid,uuid,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.strip_admit_nbs_verification(uuid,uuid,text,text,text,text,boolean) to service_role;

create function public.strip_store_nbs_verification(p_actor uuid,p_token uuid,p_request uuid,p_body text,p_sha text,p_status integer,p_content_type text,p_etag text,p_last_modified text,p_retry_after text)returns boolean
language plpgsql security definer set search_path=''as $$
declare v public.strip_nbs_verification; r public.strip_nbs_verification_requests; maximum integer;
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active' for share;
 if not found then raise exception'Owner required';end if;
 perform 1 from public.strip_sources s join public.strip_nbs_verification q on q.source_revision=s.revision where s.id='nbs'and s.stopped and not s.enabled and q.actor_id=p_actor and q.token=p_token for update of s;
 if not found then return false;end if;
 select *into v from public.strip_nbs_verification where actor_id=p_actor and token=p_token and status='running'and expires_at>clock_timestamp()and deadline_at>clock_timestamp()for update;
 if not found then return false;end if;
 if clock_timestamp()>=least(v.deadline_at,v.expires_at)then return false;end if;
 select *into r from public.strip_nbs_verification_requests where id=p_request and verification_id=v.id and role=v.active_role;
 if not found then return false;end if;
 maximum:=case r.role when'robots'then 300000 when'catalog'then 2000000 else 16000000 end;
 if p_body is null or length(p_body)>22000000 or p_body !~ '^[A-Za-z0-9+/]*={0,2}$'or octet_length(pg_catalog.decode(p_body,'base64'))>maximum or p_sha is null or p_sha<>pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(p_body,'base64')),'hex')then raise exception'Invalid verification response proof';end if;
 insert into public.strip_nbs_verification_documents(request_id,body_base64,body_sha256,http_status,content_type,etag,last_modified,retry_after)values(p_request,p_body,p_sha,p_status,p_content_type,p_etag,p_last_modified,p_retry_after);
 update public.strip_nbs_verification set active_role=null where singleton;
 if clock_timestamp()>=least(v.deadline_at,v.expires_at)then raise exception'Expired verification evidence fence';end if;
 return true;
end $$;
revoke all on function public.strip_store_nbs_verification(uuid,uuid,uuid,text,text,integer,text,text,text,text) from public,anon,authenticated;
grant execute on function public.strip_store_nbs_verification(uuid,uuid,uuid,text,text,integer,text,text,text,text) to service_role;

create function public.strip_finish_nbs_verification(p_actor uuid,p_token uuid,p_records jsonb default null,p_error text default null,p_backoff integer default 0)returns boolean
language plpgsql security definer set search_path=''as $$
declare v public.strip_nbs_verification; a public.strip_nbs_verification_audits; document_proof public.strip_nbs_verification_documents; ids bigint[]; outcome text;
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active' for share;
 if not found then raise exception'Owner required';end if;
 perform 1 from public.strip_sources s join public.strip_nbs_verification q on q.source_revision=s.revision where s.id='nbs'and s.stopped and not s.enabled and q.actor_id=p_actor and q.token=p_token for update of s;
 if not found then return false;end if;
 select *into v from public.strip_nbs_verification where actor_id=p_actor and token=p_token for update;
 if not found then return false;end if;
 if p_error is null and(p_records is null or jsonb_typeof(p_records)<>'array'or jsonb_array_length(p_records)<>1 or exists(select 1 from jsonb_array_elements(p_records)x where jsonb_typeof(x)<>'object'or not(x?&array['series','value','observedOn','referenceMonth','releasedOn','sourceUrl'])or exists(select 1 from jsonb_object_keys(x)k where k not in('series','value','observedOn','referenceMonth','releasedOn','sourceUrl'))))then raise exception'Invalid NBS verification record shape';end if;
 if p_error is not null and p_records is not null then raise exception'Failure cannot publish records';end if;
 if not exists(select 1 from public.strip_jobs j where j.source_id='nbs'and j.job_date=v.failed_job_date and md5(to_jsonb(j)::text)=v.failed_job_digest)or exists(select 1 from public.strip_sources where id='nbs'and initial_claim_available)then return false;end if;
 select *into a from public.strip_nbs_verification_audits where verification_id=v.id;
 if found then
  if a.outcome in('failed','expired')and p_records is null and p_error=a.error_category then return true;end if;
  if a.outcome='success'and p_error is null and p_records is not null and jsonb_array_length(p_records)=1 and exists(select 1 from public.strip_observations o where o.id=any(a.observation_ids)and o.series=p_records->0->>'series'and o.value=(p_records->0->>'value')::numeric and o.observed_on=(p_records->0->>'observedOn')::date and o.source_url=p_records->0->>'sourceUrl'and o.reference_month=p_records->0->>'referenceMonth'and o.released_on=(p_records->0->>'releasedOn')::date)then return true;end if;
  return false;
 end if;
 if v.status<>'running'then return false;end if;
 if p_error is not null then
  if p_error not in('fetch_failed','invalid_document','source_denied','throttled')or p_backoff is null or p_backoff not between 0 and 604800 then raise exception'Invalid verification failure';end if;
  outcome:=case when v.deadline_at<=clock_timestamp()or v.expires_at<=clock_timestamp()then'expired'else'failed'end;
  update public.strip_nbs_verification set status=outcome where singleton;
  insert into public.strip_nbs_verification_audits(verification_id,outcome,error_category)values(v.id,outcome,p_error);
  update public.strip_sources set error_category=p_error,backoff_until=greatest(coalesce(backoff_until,clock_timestamp()),clock_timestamp()+make_interval(secs=>p_backoff))where id='nbs';
  insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','The one-time NBS verification ended without a verified observation. No verification retry is authorized.','nbs');
  return true;
 end if;
 if v.deadline_at<=clock_timestamp()or v.expires_at<=clock_timestamp()or v.active_role is not null then return false;end if;
 if(select count(*)from public.strip_nbs_verification_requests where verification_id=v.id)<>3 or(select count(*)from public.strip_nbs_verification_documents d join public.strip_nbs_verification_requests r on r.id=d.request_id where r.verification_id=v.id)<>3 then return false;end if;
 select d.*into document_proof from public.strip_nbs_verification_documents d join public.strip_nbs_verification_requests r on r.id=d.request_id where r.verification_id=v.id and r.role='release'and r.source_url=v.release_url and d.http_status=200 and d.body_sha256=pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(d.body_base64,'base64')),'hex');
 if not found then return false;end if;
 if p_records is null or jsonb_typeof(p_records)<>'array'or jsonb_array_length(p_records)<>1 or p_records->0->>'series'<>'nbs_headline_yoy_base2024'or p_records->0->>'sourceUrl'<>v.release_url then raise exception'Invalid NBS verification records';end if;
 perform public.strip_insert_observations('nbs',p_records,document_proof.body_sha256);
 select array_agg(id)into ids from(select id from public.strip_observations where series='nbs_headline_yoy_base2024'and observed_on=(p_records->0->>'observedOn')::date and source_url=v.release_url and body_sha256=document_proof.body_sha256 order by id desc limit 1)o;
 if cardinality(ids)<>1 then raise exception'Verification observation proof unavailable';end if;
 update public.strip_nbs_verification set status='success'where singleton;
 insert into public.strip_nbs_verification_audits(verification_id,outcome,observation_ids,resolved_alert_ids)values(v.id,'success',ids,v.captured_alert_ids);
 update public.strip_sources set last_success_at=clock_timestamp(),error_category=null,backoff_until=null,policy_checked_at=clock_timestamp()where id='nbs';
 update public.app_operational_alerts set resolved_at=clock_timestamp()where id=any(v.captured_alert_ids)and strip_source_id='nbs'and resolved_at is null;
 if clock_timestamp()>=least(v.deadline_at,v.expires_at)then raise exception'Expired verification publication fence';end if;
 return true;
end $$;
revoke all on function public.strip_finish_nbs_verification(uuid,uuid,jsonb,text,integer) from public,anon,authenticated;
grant execute on function public.strip_finish_nbs_verification(uuid,uuid,jsonb,text,integer) to service_role;

create or replace function public.strip_claim(p_source text,p_actor uuid default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare d date:=(clock_timestamp() at time zone 'Africa/Lagos')::date; j public.strip_jobs; t uuid:=gen_random_uuid();
begin
 if p_source='ngx' then return null; end if;
 if p_source='nbs'and exists(select 1 from public.strip_nbs_verification where verification_day>=d)then return null;end if;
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


create or replace function public.strip_admit(p_source text,p_token uuid,p_url text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if p_source='ngx' or not public.strip_url_valid(p_source,p_url) then return false; end if;
 if p_source='nbs'and exists(select 1 from public.strip_nbs_verification where verification_day>=(clock_timestamp()at time zone'Africa/Lagos')::date)then return false;end if;
 perform 1 from public.strip_sources where id=p_source and enabled and not stopped for share;
 if not found then return false; end if;
 update public.strip_jobs set admitted_urls=array_append(admitted_urls,p_url) where source_id=p_source and token=p_token and status='running' and expires_at>clock_timestamp() and not(p_url=any(admitted_urls));
 return found;
end $$;
revoke all on function public.strip_admit(text,uuid,text) from public,anon,authenticated;
grant execute on function public.strip_admit(text,uuid,text) to service_role;


create or replace function public.strip_set_source(p_actor uuid,p_source text,p_enabled boolean)returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active'for share;
 if not found then raise exception'Owner required';end if;
 -- Serialize eligibility with claims before reading their uncommitted permit.
 -- Owner-first/source-second matches claim, Stop, admission and finalization.
 perform 1 from public.strip_sources where id=p_source for update;
 if not found then raise exception'Unknown source';end if;
 if p_enabled and p_source='ngx'and exists(select 1 from public.strip_ngx_bootstrap where singleton and status='failed'and requests_used=1)and not exists(select 1 from public.strip_ngx_recovery_audits)then raise exception'Verified saved index recovery required';end if;
 if p_enabled and p_source='nbs'then
  if exists(select 1 from public.strip_nbs_verification where status='running')then raise exception'Stop active verification before resuming';end if;
  if exists(select 1 from public.strip_nbs_verification v where v.verification_day>=(clock_timestamp()at time zone'Africa/Lagos')::date and not exists(select 1 from public.strip_nbs_verification_audits a where a.verification_id=v.id and a.outcome='success'))then raise exception'Verification failure cannot grant a same-day retry';end if;
  if exists(select 1 from public.strip_jobs where source_id='nbs'and status='failed'and job_date>=(clock_timestamp()at time zone'Africa/Lagos')::date)and not exists(select 1 from public.strip_nbs_verification v join public.strip_nbs_verification_audits a on a.verification_id=v.id where a.outcome='success'and v.verification_day=(clock_timestamp()at time zone'Africa/Lagos')::date)then raise exception'Failed source waits for a later daily allowance';end if;
 end if;
 update public.strip_sources set enabled=p_enabled,stopped=not p_enabled,revision=revision+1 where id=p_source;
 if not found then raise exception'Unknown source';end if;
 if not p_enabled then update public.strip_jobs set status='failed',expires_at=clock_timestamp()where source_id=p_source and status='running';end if;
 if not p_enabled and p_source='nbs'then
  with cancelled as(update public.strip_nbs_verification set status='stopped'where status='running'returning id)
  insert into public.strip_nbs_verification_audits(verification_id,outcome)select id,'stopped'from cancelled;
 end if;
 insert into public.strip_control_events(actor,source_id,enabled)values(p_actor,p_source,p_enabled);
 return true;
end $$;
