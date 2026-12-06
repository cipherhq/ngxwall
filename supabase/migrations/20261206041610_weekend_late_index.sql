-- One owner-approved index check on a confirmed closed day. No source I/O here.
alter table public.market_publication_checks add column late_target date;
alter table public.market_publication_checks drop constraint market_publication_checks_status_check;
alter table public.market_publication_checks add constraint market_publication_checks_status_check
 check(status in ('running','awaiting_publication','published','failed','blocked_source','late_published'));

create function public.market_weekend_missing_target(p_day date) returns date
language plpgsql security definer set search_path='' as $$
declare prior_day date;
begin
 if p_day is distinct from (clock_timestamp() at time zone 'Africa/Lagos')::date
    or not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=p_day and not is_trading_day)
 then return null; end if;
 select max(calendar_date) into prior_day from public.market_calendar
  where market='NGX' and is_trading_day and calendar_date<p_day;
 if prior_day is null or (select count(*) from public.market_calendar where market='NGX' and calendar_date between prior_day and p_day)<>p_day-prior_day+1
    or exists(select 1 from public.market_verified_sessions where trade_date=prior_day)
    or exists(select 1 from public.market_history_targets where trade_date=prior_day)
    or not exists(select 1 from public.market_publication_checks c join public.market_ngx_request_history h on h.id=c.request_id
       and h.kind='publication' and h.document='publication_index' and h.trade_date=c.trade_date and h.slot=c.slot
       where c.trade_date=prior_day and c.requests_used=1 and c.status in ('awaiting_publication','failed','blocked_source'))
 then return null; end if;
 return prior_day;
end $$;
revoke all on function public.market_weekend_missing_target(date) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

alter function public.market_claim_publication_check() rename to market_claim_publication_check_before_weekend;
revoke all on function public.market_claim_publication_check_before_weekend() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_claim_publication_check() returns setof public.market_publication_checks
language plpgsql security definer set search_path='' as $$
declare n timestamptz:=clock_timestamp(); d date:=(n at time zone 'Africa/Lagos')::date;
 tm time:=(n at time zone 'Africa/Lagos')::time; target date; c public.market_publication_checks; rev bigint; closed boolean;
begin
 select not is_trading_day into closed from public.market_calendar where market='NGX' and calendar_date=d;
 if not found then return; end if;
 if not closed then return query select * from public.market_claim_publication_check_before_weekend(); return; end if;
 if tm<time '16:30' or tm>=time '21:30' then return; end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found or not exists(select 1 from public.market_publication_settings where singleton and enabled) then return; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-publication:'||d::text,0));
 target:=public.market_weekend_missing_target(d); if target is null then return; end if;
 if exists(select 1 from public.market_ngx_request_history where kind='publication' and (started_at at time zone 'Africa/Lagos')::date=d) then return; end if;
 select * into c from public.market_publication_checks where trade_date=d and slot='16:30' for update;
 if found then
  if c.late_target is distinct from target or c.requests_used<>0 or c.status<>'running' or c.expires_at>n then return; end if;
  update public.market_publication_checks set token=gen_random_uuid(),started_at=n,expires_at=least(n+interval '90 seconds',(d::text||' 21:30 Africa/Lagos')::timestamptz),collection_revision=rev
   where trade_date=d and slot='16:30' returning * into c;
 else
  insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision,late_target)
   values(d,'16:30','running',gen_random_uuid(),n,least(n+interval '90 seconds',(d::text||' 21:30 Africa/Lagos')::timestamptz),(d::text||' 21:30 Africa/Lagos')::timestamptz,(d::text||' 21:30 Africa/Lagos')::timestamptz,rev,target) returning * into c;
 end if;
 if clock_timestamp()>=least(c.expires_at,c.index_deadline) then raise exception 'Weekend publication claim expired'; end if;
 return next c;
end $$;
revoke all on function public.market_claim_publication_check() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_publication_check() to service_role;

alter function public.market_admit_ngx_request(uuid) rename to market_admit_ngx_request_before_weekend;
revoke all on function public.market_admit_ngx_request_before_weekend(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_admit_ngx_request(p_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare p public.market_ngx_request_permits; c public.market_publication_checks; n timestamptz; last_at timestamptz; rev bigint; d date; tm time;
begin
 select * into p from public.market_ngx_request_permits where id=p_token;
 if not found then return null; end if;
 if p.slot<>'publication' or not exists(select 1 from public.market_publication_checks q where q.trade_date=p.trade_date and q.token=p.lease_token and q.late_target is not null) then
  return public.market_admit_ngx_request_before_weekend(p_token);
 end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled' and enabled for update;
 if not found then return null; end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;
 n:=clock_timestamp(); d:=(n at time zone 'Africa/Lagos')::date; tm:=(n at time zone 'Africa/Lagos')::time;
 if p.trade_date<>d or tm<time '16:30' or tm>=time '21:30' or p.stopping or p.requests_made<>0 or p.expires_at<=n
   or last_at>n-interval '10 seconds' or exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>n)
   or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>n) then return null; end if;
 select * into c from public.market_publication_checks where trade_date=d and slot='16:30' and token=p.lease_token and status='running' and requests_used=0 and expires_at>n and index_deadline>n and collection_revision=rev for update;
 if not found or c.late_target is null then return null; end if;
 -- Coordinate with late-target registration and all price writers. Lock the
 -- complete calendar interval so its eligibility cannot change during CAS.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-history-order',0));
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||c.late_target::text,0));
 perform 1 from public.market_calendar where market='NGX' and calendar_date between c.late_target and d order by calendar_date for share;
 n:=clock_timestamp();
 if public.market_weekend_missing_target(d) is distinct from c.late_target
   or not exists(select 1 from public.market_publication_settings where singleton and enabled)
   or p.history_step<>'publication_index' or p.policy_url is distinct from public.market_publication_index_url()
   or p.policy_date is distinct from d or public.market_publication_policy(p.policy_sha256) is distinct from true
   or exists(select 1 from public.market_ngx_request_history where kind='publication' and (started_at at time zone 'Africa/Lagos')::date=d) then return null; end if;
 n:=clock_timestamp();
 if n>=least(c.expires_at,c.index_deadline,p.expires_at) or (n at time zone 'Africa/Lagos')::date<>d or (n at time zone 'Africa/Lagos')::time>=time '21:30' then raise exception 'Weekend publication admission expired'; end if;
 update public.market_ngx_request_permits set request_started_at=n,requests_made=1 where id=p_token and not stopping and requests_made=0 and expires_at>n;
 if not found then raise exception 'Weekend publication permit changed'; end if;
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot) values(p_token,n,d,'publication_index','publication',c.slot);
 update public.market_publication_checks set requests_used=1,request_id=p_token where trade_date=d and slot=c.slot;
 update public.market_ngx_request_clock set last_started_at=n where singleton;
 return p_token;
end $$;
revoke all on function public.market_admit_ngx_request(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_admit_ngx_request(uuid) to service_role;

-- Validate exceptional bodies against their immutable target before the
-- ordinary receipt function seals the actual check-day request evidence.
alter function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) rename to market_finish_publication_check_before_weekend;
revoke all on function public.market_finish_publication_check_before_weekend(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_finish_publication_check(p_date date,p_slot text,p_token uuid,p_body text,p_sha text,p_etag text,p_modified text,p_error text default null,p_http_status integer default null,p_revalidated boolean default false) returns boolean
language plpgsql security definer set search_path='' as $$
declare c public.market_publication_checks; rev bigint; found_listing boolean;
begin
 if not exists(select 1 from public.market_publication_checks where trade_date=p_date and slot=p_slot and token=p_token and late_target is not null) then
  return public.market_finish_publication_check_before_weekend(p_date,p_slot,p_token,p_body,p_sha,p_etag,p_modified,p_error,p_http_status,p_revalidated);
 end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return false; end if;
 select * into c from public.market_publication_checks where trade_date=p_date and slot=p_slot and token=p_token and status='running' and expires_at>clock_timestamp() and collection_revision=rev for update;
 if not found or c.late_target is null then return false; end if;
 if p_error is not null then
  if p_error not in ('admission','transport','source_http','source_denied','throttled','invalid_listing','persistence') then raise exception 'Invalid publication failure'; end if;
  if c.requests_used=0 then return false; end if;
  update public.market_publication_checks set status=case when p_error in ('source_denied','throttled') then 'blocked_source' else 'failed' end,error_category=p_error,http_status=p_http_status,revalidated=false where trade_date=p_date and slot=p_slot;
  return true;
 end if;
 if c.requests_used<>1 or not exists(select 1 from public.market_ngx_request_permits where id=c.request_id and lease_token=p_token and requests_made=1 and not stopping and expires_at>clock_timestamp())
   or p_sha is null or encode(sha256(decode(p_body,'base64')),'hex')<>p_sha then raise exception 'Publication request evidence required'; end if;
 if p_http_status not in (200,304) or p_http_status is null or p_revalidated is null or (p_http_status=304) is distinct from p_revalidated then raise exception 'Invalid publication response identity'; end if;
 if p_revalidated and not exists(select 1 from public.market_publication_cache where singleton and body_sha256=p_sha and body_base64=p_body and (etag is not null or last_modified is not null)) then raise exception 'Conditional publication evidence required'; end if;
 found_listing:=public.market_publication_listing(p_body,c.late_target);
 update public.market_publication_checks set status=case when found_listing then 'late_published' else 'awaiting_publication' end,body_base64=p_body,body_sha256=p_sha,observed_at=clock_timestamp(),http_status=p_http_status,revalidated=p_revalidated where trade_date=p_date and slot=p_slot;
 insert into public.market_publication_cache(singleton,body_base64,body_sha256,etag,last_modified,observed_at,request_id) values(true,p_body,p_sha,p_etag,p_modified,clock_timestamp(),c.request_id)
  on conflict(singleton) do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,observed_at=excluded.observed_at,request_id=excluded.request_id;
 if c.expires_at<=clock_timestamp() then raise exception 'Publication lease expired'; end if;
 return true;
end $$;
revoke all on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) to service_role;

-- Exceptional receipts may register only their frozen target session.
create or replace function public.market_register_late_history() returns boolean
language plpgsql security definer set search_path = '' as $$
declare candidate record;
 today date := (clock_timestamp() at time zone 'Africa/Lagos')::date;
begin
  perform 1 from public.market_feature_flags
    where name='ngx_collection_enabled' and enabled for share;
  if not found then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-history-order',0));
  if exists(select 1 from public.market_history_targets where status='running' and expires_at>clock_timestamp()) then return false; end if;
  with checks as materialized (
    select x.trade_date,x.slot,x.body_base64,x.observed_at,x.late_target
    from public.market_publication_checks x
    join public.market_ngx_request_history h on h.id=x.request_id
      and h.kind='publication' and h.document='publication_index'
      and h.trade_date=x.trade_date and h.slot=x.slot
    where x.status in ('published','awaiting_publication','late_published')
      and x.requests_used=1 and x.http_status in (200,304)
      and (x.http_status=304)=x.revalidated and x.observed_at>=h.started_at
      and x.body_base64 is not null and x.body_sha256 is not null
      and encode(sha256(decode(x.body_base64,'base64')),'hex')=x.body_sha256
    order by x.observed_at desc limit 100
  ), listed as (
    select c.trade_date,c.slot,c.body_base64,c.observed_at,c.late_target,row.value as item
    from checks c cross join lateral jsonb_array_elements(
      convert_from(decode(c.body_base64,'base64'),'UTF8')::jsonb->'d'->'results'
    ) row
  )
  select d.calendar_date,c.trade_date as check_date,c.slot as check_slot into candidate
  from listed c join public.market_calendar d on d.market='NGX' and d.is_trading_day
    and d.calendar_date<today and c.trade_date>d.calendar_date
    and (c.late_target is null or c.late_target=d.calendar_date)
    and c.item->>'Title'='DAILY SUMMARY FOR '||to_char(d.calendar_date,'DD-MM-YYYY')
    and c.item->>'EncodedAbsUrl'='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(d.calendar_date,'DD-MM-YYYY')||'.pdf'
  where not exists(select 1 from public.market_history_targets t where t.trade_date=d.calendar_date)
    and not exists(select 1 from public.market_verified_sessions v where v.trade_date=d.calendar_date)
    and exists(select 1 from public.market_publication_checks original
      join public.market_ngx_request_history prior on prior.id=original.request_id
        and prior.kind='publication' and prior.document='publication_index'
        and prior.trade_date=original.trade_date and prior.slot=original.slot
      where original.trade_date=d.calendar_date and original.requests_used=1
      and original.status in ('awaiting_publication','failed','blocked_source'))
    and (select count(*) from public.market_calendar days where days.market='NGX'
      and days.calendar_date between d.calendar_date and c.trade_date)=c.trade_date-d.calendar_date+1
    -- The response was validated for its own date. A different, older date
    -- may nevertheless have duplicate or conflicting entries in that body.
    -- Skip that date/body pair rather than aborting the whole recovery scan.
    and case when (select count(*) from jsonb_array_elements(
      convert_from(decode(c.body_base64,'base64'),'UTF8')::jsonb->'d'->'results'
    ) e where e->>'Title'='DAILY SUMMARY FOR '||to_char(d.calendar_date,'DD-MM-YYYY')
      or e->>'EncodedAbsUrl'='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(d.calendar_date,'DD-MM-YYYY')||'.pdf')=1
      then public.market_publication_listing(c.body_base64,d.calendar_date)
      else false end
  order by d.calendar_date,c.observed_at desc limit 1;
  if not found then return false; end if;
  insert into public.market_history_targets(trade_date,run_id,late_check_date,late_check_slot)
    values(candidate.calendar_date,null,candidate.check_date,candidate.check_slot)
    on conflict(trade_date) do nothing;
  return found;
end $$;
revoke all on function public.market_register_late_history() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_register_late_history() to service_role;

