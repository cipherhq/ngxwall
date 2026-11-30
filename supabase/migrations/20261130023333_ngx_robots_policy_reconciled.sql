-- One bounded metadata request per WAT day; no data-source allowance is added.
create table public.market_ngx_policy_jobs (
 policy_date date primary key,
 status text not null check(status in('running','ready','failed')),
 token uuid not null default gen_random_uuid(),
 started_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 requests_used integer not null default 0 check(requests_used between 0 and 1),
 body_sha256 text check(body_sha256 ~ '^[0-9a-f]{64}$'),
 not_published boolean,
 error_category text check(error_category in('fetch_failed','invalid_document','source_denied','throttled')),
 check(status<>'ready' or(body_sha256 is not null and not_published is not null))
);
alter table public.market_ngx_policy_jobs enable row level security;
revoke all on public.market_ngx_policy_jobs from public,anon,authenticated,service_role;
grant select on public.market_ngx_policy_jobs to service_role;

create table public.market_ngx_policy_cache (
 singleton boolean primary key default true check(singleton),
 body_base64 text not null check(length(body_base64)<=400000),
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 etag text check(length(etag)<=512 and etag !~ E'[\\r\\n]'),
 last_modified text check(length(last_modified)<=128 and last_modified !~ E'[\\r\\n]'),
 not_published boolean not null,
 fetched_at timestamptz not null default clock_timestamp()
);
alter table public.market_ngx_policy_cache enable row level security;
revoke all on public.market_ngx_policy_cache from public,anon,authenticated,service_role;
grant select on public.market_ngx_policy_cache to service_role;

create table public.market_ngx_policy_urls (
 policy_date date not null references public.market_ngx_policy_jobs(policy_date),
 source_url text not null check(source_url ~ '^https://doclib[.]ngxgroup[.]com/DownloadsContent/(DAILY%20SUMMARY%20FOR|SHARES%20OUTSTANDING%20FOR|COVERPAGE%20FOR)%20[0-9]{2}-[0-9]{2}-[0-9]{4}[.]pdf$'),
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 allowed boolean not null,
 checked_at timestamptz not null default clock_timestamp(),
 primary key(policy_date,source_url)
);
alter table public.market_ngx_policy_urls enable row level security;
revoke all on public.market_ngx_policy_urls from public,anon,authenticated,service_role;
grant select on public.market_ngx_policy_urls to service_role;
alter table public.market_ngx_request_permits add column policy_date date;
alter table public.market_ngx_request_permits add column policy_url text;
alter table public.market_ngx_request_permits add column policy_sha256 text check(policy_sha256 ~ '^[0-9a-f]{64}$');

create function public.market_claim_ngx_policy()returns table(policy_date date,token uuid)
language plpgsql security definer set search_path='' as $$
declare d date:=(clock_timestamp()at time zone'Africa/Lagos')::date; j public.market_ngx_policy_jobs; t uuid:=gen_random_uuid();
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-policy:'||d::text,0));
 select *into j from public.market_ngx_policy_jobs q where q.policy_date=d for update;
 if found then
  if j.status<>'running' or j.expires_at>clock_timestamp()then return;end if;
  if j.requests_used=1 then
   update public.market_ngx_policy_jobs q set status='failed',error_category='fetch_failed'where q.policy_date=d;
   update public.strip_sources set error_category='policy_unavailable',last_attempt_at=clock_timestamp()where id='ngx'and enabled;
   insert into public.app_operational_alerts(kind,detail)values('job_failed','The daily NGX robots metadata request expired without validated policy. No metadata retry is authorized today.');return;
  end if;
  update public.market_ngx_policy_jobs q set token=t,started_at=clock_timestamp(),expires_at=clock_timestamp()+interval'90 seconds'where q.policy_date=d returning *into j;
 else
  insert into public.market_ngx_policy_jobs(policy_date,status,token,expires_at)values(d,'running',t,clock_timestamp()+interval'90 seconds')returning *into j;
 end if;
 return query select j.policy_date,j.token;
end $$;
revoke all on function public.market_claim_ngx_policy() from public,anon,authenticated;
grant execute on function public.market_claim_ngx_policy() to service_role;

create function public.market_begin_ngx_policy(p_date date,p_token uuid)returns uuid
language plpgsql security definer set search_path='' as $$
declare j public.market_ngx_policy_jobs; permit uuid;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return null;end if;
 select *into j from public.market_ngx_policy_jobs where policy_date=p_date and token=p_token and status='running'and requests_used=0 and expires_at>clock_timestamp()and policy_date=(clock_timestamp()at time zone'Africa/Lagos')::date for share;
 if not found then return null;end if;
 insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step)values(p_date,'policy',p_token,least(j.expires_at,j.started_at+interval'90 seconds'),'robots')returning id into permit;
 return permit;
end $$;
revoke all on function public.market_begin_ngx_policy(date,uuid) from public,anon,authenticated;
grant execute on function public.market_begin_ngx_policy(date,uuid) to service_role;

create function public.market_admit_ngx_policy_document(p_token uuid)returns uuid
language plpgsql security definer set search_path='' as $$
begin
 -- The shared final CAS checks the live job and consumes its one allowance.
 perform 1 from public.market_ngx_request_permits where id=p_token and slot='policy'and history_step='robots'and requests_made=0 and not stopping and expires_at>clock_timestamp();
 if not found then return null;end if;
 return public.market_admit_ngx_request(p_token);
end $$;
revoke all on function public.market_admit_ngx_policy_document(uuid) from public,anon,authenticated;
grant execute on function public.market_admit_ngx_policy_document(uuid) to service_role;

create function public.market_finish_ngx_policy(p_date date,p_token uuid,p_body text,p_sha256 text,p_etag text,p_last_modified text,p_not_published boolean)returns boolean
language plpgsql security definer set search_path='' as $$
declare j public.market_ngx_policy_jobs;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return false;end if;
 select *into j from public.market_ngx_policy_jobs where policy_date=p_date and token=p_token and status='running'and requests_used=1 and expires_at>clock_timestamp()and policy_date=(clock_timestamp()at time zone'Africa/Lagos')::date for update;
 if not found then return false;end if;
 perform 1 from public.market_ngx_request_permits where slot='policy'and lease_token=p_token and trade_date=p_date and requests_made=1 and not stopping and expires_at>clock_timestamp()for share;
 if not found then return false;end if;
 if p_body is null or length(p_body)>400000 or p_sha256 is null or p_not_published is null or pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(p_body,'base64')),'hex')<>p_sha256 or octet_length(pg_catalog.decode(p_body,'base64'))>300000 or(p_not_published and p_body<>'')then raise exception'Invalid robots policy evidence';end if;
 insert into public.market_ngx_policy_cache(singleton,body_base64,body_sha256,etag,last_modified,not_published)values(true,p_body,p_sha256,p_etag,p_last_modified,p_not_published)
 on conflict(singleton)do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,not_published=excluded.not_published,fetched_at=clock_timestamp();
 update public.market_ngx_policy_jobs set status='ready',body_sha256=p_sha256,not_published=p_not_published,error_category=null where policy_date=p_date and token=p_token;
 if j.expires_at<=clock_timestamp()then raise exception'Expired policy lease';end if;
 return true;
end $$;
revoke all on function public.market_finish_ngx_policy(date,uuid,text,text,text,text,boolean) from public,anon,authenticated;
grant execute on function public.market_finish_ngx_policy(date,uuid,text,text,text,text,boolean) to service_role;

create function public.market_fail_ngx_policy(p_date date,p_token uuid,p_category text,p_backoff integer default 0)returns boolean
language plpgsql security definer set search_path='' as $$
declare j public.market_ngx_policy_jobs;
begin
 if p_category is null or p_category not in('fetch_failed','invalid_document','source_denied','throttled')or p_backoff is null or p_backoff not between 0 and 604800 then raise exception'Invalid policy failure';end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'for update;
 if not found then return false;end if;
 select *into j from public.market_ngx_policy_jobs where policy_date=p_date and token=p_token and status='running'and expires_at>clock_timestamp()for update;
 if not found then return false;end if;
 update public.market_ngx_policy_jobs set status='failed',error_category=p_category where policy_date=p_date and token=p_token;
 update public.strip_sources set error_category='policy_unavailable',last_attempt_at=clock_timestamp()where id='ngx'and enabled;
 if p_category='throttled'then update public.market_ngx_request_clock set cooldown_until=greatest(coalesce(cooldown_until,clock_timestamp()),clock_timestamp()+make_interval(secs=>p_backoff))where singleton;end if;
 if p_category='source_denied'then perform public.market_set_ngx_collection(false);end if;
 insert into public.app_operational_alerts(kind,detail)values('job_failed','The daily official NGX robots metadata check failed. New NGX source requests are blocked until current policy is verified.');
 if j.expires_at<=clock_timestamp()then raise exception'Expired policy lease';end if;
 return true;
end $$;
revoke all on function public.market_fail_ngx_policy(date,uuid,text,integer) from public,anon,authenticated;
grant execute on function public.market_fail_ngx_policy(date,uuid,text,integer) to service_role;

create function public.market_bind_ngx_policy(p_token uuid,p_url text,p_sha256 text,p_allowed boolean)returns boolean
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits; j public.market_ngx_policy_jobs; doc text; d date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 if p_allowed is null or p_sha256 is null then return false;end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;
 if not found then return false;end if;
 select *into p from public.market_ngx_request_permits where id=p_token and requests_made=0 and not stopping and expires_at>clock_timestamp()and slot<>'policy';
 if not found then return false;end if;
 if p_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf'then doc:='summary';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf'then doc:='shares';
 elsif p_url='https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20'||to_char(p.trade_date,'DD-MM-YYYY')||'.pdf'then doc:='coverpage';
 else return false;end if;
 if(p.slot='history'and p.history_step<>doc)or(p.slot='bootstrap'and doc<>'coverpage')then return false;end if;
 select *into j from public.market_ngx_policy_jobs where policy_date=d and status='ready'and body_sha256=p_sha256 for share;
 if not found or not exists(select 1 from public.market_ngx_policy_cache where body_sha256=p_sha256 and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=p_sha256)then return false;end if;
 -- A denied exact URL can never be promoted to allowed by a later caller.
 insert into public.market_ngx_policy_urls(policy_date,source_url,body_sha256,allowed)values(d,p_url,p_sha256,p_allowed)
 on conflict(policy_date,source_url)do update set allowed=public.market_ngx_policy_urls.allowed and excluded.allowed,checked_at=clock_timestamp();
 if not p_allowed then
  if doc='coverpage'then
   update public.strip_sources set enabled=false,stopped=true,revision=revision+1 where id='ngx';
   insert into public.app_operational_alerts(kind,detail,strip_source_id)values('job_failed','Official robots policy disallows the NGX index document. Index collection is stopped.','ngx');
  else
   perform public.market_set_ngx_collection(false);
   insert into public.app_operational_alerts(kind,detail)values('job_failed','Official robots policy disallows an NGX price or shares document. Automated NGX collection is stopped.');
  end if;
  return false;
 end if;
 if not exists(select 1 from public.market_ngx_policy_urls where policy_date=d and source_url=p_url and body_sha256=p_sha256 and allowed)then return false;end if;
 update public.market_ngx_request_permits set policy_date=d,policy_url=p_url,policy_sha256=p_sha256,history_step=doc where id=p_token and requests_made=0 and not stopping and expires_at>clock_timestamp();
 return found;
end $$;
revoke all on function public.market_bind_ngx_policy(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.market_bind_ngx_policy(uuid,text,text,boolean) to service_role;
