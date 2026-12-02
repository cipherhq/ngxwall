-- Fixed December1 authorization. No source request, activation, budget reset or
-- prior migration edit occurs here. All cutoffs are exclusive WAT instants.
create table public.market_dec1_evening_recovery(
 singleton boolean primary key default true check(singleton),trade_date date not null default date'2026-12-01'check(trade_date=date'2026-12-01'),
 authorized_by uuid not null references public.app_allowlist(user_id),decision_receipt text not null check(decision_receipt='call_66a0a3424782422da91140311d168583'),
 collection_revision bigint not null,baseline_sha256 text not null check(baseline_sha256~'^[a-f0-9]{64}$'),
 source_url text not null check(source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2001-12-2026.pdf'),
 authorized_at timestamptz not null default clock_timestamp());
create index market_dec1_evening_owner_idx on public.market_dec1_evening_recovery(authorized_by);
alter table public.market_dec1_evening_recovery enable row level security;
revoke all on public.market_dec1_evening_recovery from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_dec1_evening_recovery to service_role;
alter table public.market_publication_checks drop constraint market_publication_checks_slot_check;
alter table public.market_publication_checks add constraint market_publication_checks_slot_check check(slot in('16:30','17:00','18:00','19:00','20:00','21:00')or(trade_date=date'2026-12-01'and slot='dec1-evening'));

create function public.market_dec1_evening_live()returns boolean language sql security definer set search_path=''as $$
 select(clock_timestamp()at time zone'Africa/Lagos')::date=date'2026-12-01'
 and clock_timestamp()>=timestamptz'2026-12-01 23:25 Africa/Lagos'and clock_timestamp()<timestamptz'2026-12-01 23:59:30 Africa/Lagos'
 and exists(select 1 from public.market_dec1_evening_recovery e join public.market_feature_flags f on f.name='ngx_collection_enabled'and f.enabled and f.revision=e.collection_revision)
 and exists(select 1 from public.market_publication_settings where singleton and enabled)
 and exists(select 1 from public.market_calendar where market='NGX'and calendar_date=date'2026-12-01'and is_trading_day)
 and not exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-01')
 and exists(select 1 from public.market_ngx_policy_jobs j where j.policy_date=date'2026-12-01'and j.status='ready'and public.market_publication_policy(j.body_sha256)is true)
$$;
revoke all on function public.market_dec1_evening_live() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_dec1_evening_live() to service_role;

create function public.market_activate_dec1_evening(p_actor uuid,p_decision text)returns boolean language plpgsql security definer set search_path=''as $$
declare rev bigint;old public.market_dec1_evening_recovery;fingerprint text;
begin
 if(clock_timestamp()at time zone'Africa/Lagos')::date<>date'2026-12-01'or clock_timestamp()>=timestamptz'2026-12-01 23:56 Africa/Lagos'or p_decision is distinct from'call_66a0a3424782422da91140311d168583'then raise exception'Fixed evening authorization unavailable';end if;
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active'for share;if not found then raise exception'Owner authorization required';end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then raise exception'Source disabled';end if;
 perform 1 from public.market_calendar where market='NGX'and calendar_date=date'2026-12-01'and is_trading_day for share;if not found then raise exception'Verified trading calendar required';end if;
 if not exists(select 1 from public.market_ngx_policy_jobs j where j.policy_date=date'2026-12-01'and j.status='ready'and public.market_publication_policy(j.body_sha256)is true)then raise exception'Existing source policy required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-dec1-evening',0));
 if clock_timestamp()>=timestamptz'2026-12-01 23:56 Africa/Lagos'then raise exception'Evening activation expired';end if;
 select *into old from public.market_dec1_evening_recovery where singleton for update;
 if found then if old.authorized_by<>p_actor or old.decision_receipt<>p_decision or old.collection_revision<>rev then raise exception'Conflicting evening authorization';end if;return true;end if;
 perform 1 from public.market_publication_recovery where trade_date=date'2026-12-01'and authorized_by=p_actor and not summary_used for update;
 if not found or not exists(select 1 from public.market_publication_settings where singleton and enabled)or exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-01')or exists(select 1 from public.market_publication_checks where trade_date=date'2026-12-01')or(select count(*)from public.market_publication_discovery where trade_date=date'2026-12-01')<>4 or(select count(*)from public.market_ngx_request_history where trade_date=date'2026-12-01'and kind='daily'and document='summary')<>3 or(select count(*)from public.market_ngx_request_history where trade_date=date'2026-12-01'and kind='daily'and document='coverpage')<>3 then raise exception'Original recovery baseline required';end if;
 select encode(sha256(convert_to(jsonb_build_object('requests',(select jsonb_agg(to_jsonb(h)order by id)from public.market_ngx_request_history h where h.trade_date=date'2026-12-01'),'discovery',(select jsonb_agg(to_jsonb(d)order by kind)from public.market_publication_discovery d))::text,'UTF8')),'hex')into fingerprint;
 insert into public.market_dec1_evening_recovery(authorized_by,decision_receipt,collection_revision,baseline_sha256,source_url)values(p_actor,p_decision,rev,fingerprint,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2001-12-2026.pdf');
 if clock_timestamp()>=timestamptz'2026-12-01 23:56 Africa/Lagos'then raise exception'Evening activation expired';end if;return true;
end$$;
revoke all on function public.market_activate_dec1_evening(uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_activate_dec1_evening(uuid,text) to service_role;

alter function public.market_claim_publication_check()rename to market_claim_publication_check_before_evening;
revoke all on function public.market_claim_publication_check_before_evening() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_claim_publication_check()returns setof public.market_publication_checks language plpgsql security definer set search_path=''as $$
declare c public.market_publication_checks;rev bigint;n timestamptz:=clock_timestamp();
begin
 if not public.market_dec1_evening_live()then return query select *from public.market_claim_publication_check_before_evening();return;end if;
 if n>=timestamptz'2026-12-01 23:56 Africa/Lagos'or exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-01')then return;end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then return;end if;
 perform 1 from public.market_calendar where market='NGX'and calendar_date=date'2026-12-01'and is_trading_day for share;if not found then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-publication:2026-12-01',0));
 if not public.market_dec1_evening_live()or clock_timestamp()>=timestamptz'2026-12-01 23:56 Africa/Lagos'then return;end if;
 if public.market_publication_positive_pending(date'2026-12-01',rev)then return;end if;
 select *into c from public.market_publication_checks where trade_date=date'2026-12-01'and slot='dec1-evening'for update;
 if found then
  if c.requests_used=1 or c.status<>'running'or c.expires_at>n then return;end if;
  update public.market_publication_checks set token=gen_random_uuid(),started_at=n,expires_at=least(n+interval'90 seconds',timestamptz'2026-12-01 23:56 Africa/Lagos')where trade_date=c.trade_date and slot=c.slot returning *into c;
 else
  if(select count(*)from public.market_publication_discovery where trade_date=date'2026-12-01'and kind='summary')+(select coalesce(sum(requests_used),0)from public.market_publication_checks where trade_date=date'2026-12-01')>=6 then return;end if;
  insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision)values(date'2026-12-01','dec1-evening','running',gen_random_uuid(),n,least(n+interval'90 seconds',timestamptz'2026-12-01 23:56 Africa/Lagos'),timestamptz'2026-12-01 23:56 Africa/Lagos',timestamptz'2026-12-01 23:58 Africa/Lagos',rev)returning *into c;
 end if;if clock_timestamp()>=least(c.expires_at,c.index_deadline)then raise exception'Evening check fence expired';end if;return next c;
end$$;
revoke all on function public.market_claim_publication_check() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_publication_check() to service_role;

alter function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean)rename to market_finish_publication_check_before_evening;
revoke all on function public.market_finish_publication_check_before_evening(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_finish_publication_check(p_date date,p_slot text,p_token uuid,p_body text,p_sha text,p_etag text,p_modified text,p_error text default null,p_http_status integer default null,p_revalidated boolean default false)returns boolean language plpgsql security definer set search_path=''as $$
declare ok boolean;
begin
 if p_slot='dec1-evening'and(p_date<>date'2026-12-01'or not public.market_dec1_evening_live()or clock_timestamp()>=timestamptz'2026-12-01 23:59:30 Africa/Lagos')then return false;end if;
 ok:=public.market_finish_publication_check_before_evening(p_date,p_slot,p_token,p_body,p_sha,p_etag,p_modified,p_error,p_http_status,p_revalidated);
 if ok and p_slot='dec1-evening'and p_error is null then update public.market_publication_checks set summary_deadline=timestamptz'2026-12-01 23:58 Africa/Lagos'where trade_date=p_date and slot=p_slot and token=p_token and status='published';end if;
 if p_slot='dec1-evening'and clock_timestamp()>=timestamptz'2026-12-01 23:59:30 Africa/Lagos'then raise exception'Evening persistence expired';end if;return ok;
end$$;
revoke all on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) to service_role;

alter function public.market_claim_published_import()rename to market_claim_published_import_before_evening;
revoke all on function public.market_claim_published_import_before_evening() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_claim_published_import()returns table(trade_date date,slot text,token uuid,recovery boolean,coverpage_only boolean)language plpgsql security definer set search_path=''as $$
declare r record;
begin
 for r in select *from public.market_claim_published_import_before_evening()loop
  if exists(select 1 from public.market_publication_imports i where i.trade_date=r.trade_date and i.slot=r.slot and i.active and i.check_slot='dec1-evening')then
   if not public.market_dec1_evening_live()or clock_timestamp()>=timestamptz'2026-12-01 23:58 Africa/Lagos'or r.trade_date<>date'2026-12-01'or r.slot<>'dec1-recovery'or not r.recovery or r.coverpage_only then raise exception'Evening recovery claim unavailable';end if;
   update public.market_publication_imports i set summary_deadline=timestamptz'2026-12-01 23:58 Africa/Lagos',shares_deadline=timestamptz'2026-12-01 23:59 Africa/Lagos',completion_deadline=timestamptz'2026-12-01 23:59:30 Africa/Lagos'where i.trade_date=r.trade_date and i.slot=r.slot and i.active and i.check_slot='dec1-evening';
   update public.market_scheduler_claims c set lease_expires_at=least(c.started_at+interval'90 seconds',timestamptz'2026-12-01 23:59:30 Africa/Lagos')where c.market='NGX'and c.trade_date=r.trade_date and c.slot=r.slot and c.lease_token=r.token;
   update public.market_daily_continuations c set authorization_deadline=timestamptz'2026-12-01 23:59:30 Africa/Lagos'where c.trade_date=r.trade_date and c.slot=r.slot;
   if clock_timestamp()>=timestamptz'2026-12-01 23:58 Africa/Lagos'or not exists(select 1 from public.market_scheduler_claims c where c.market='NGX'and c.trade_date=r.trade_date and c.slot=r.slot and c.lease_token=r.token and c.lease_expires_at>clock_timestamp())then raise exception'Evening claim fence expired';end if;
  end if;return query select r.trade_date,r.slot,r.token,r.recovery,r.coverpage_only;
 end loop;
end$$;
revoke all on function public.market_claim_published_import() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_published_import() to service_role;
notify pgrst,'reload schema';
