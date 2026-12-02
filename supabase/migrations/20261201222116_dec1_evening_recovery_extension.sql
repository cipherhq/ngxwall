alter table public.market_publication_recovery add column crossday_authorized_at timestamptz, add column crossday_revision bigint;
alter table public.market_publication_checks drop constraint market_publication_checks_slot_check;
alter table public.market_publication_checks add constraint market_publication_checks_slot_check check(slot in('16:30','17:00','18:00','19:00','20:00','21:00')or(trade_date=date'2026-12-01'and slot='dec1-evening'));

create function public.market_dec1_evening_live()returns boolean language sql security definer set search_path=''as $$
 select(clock_timestamp()at time zone'Africa/Lagos')::date=date'2026-12-02'
 and clock_timestamp()>=timestamptz'2026-12-02 07:00 Africa/Lagos'and clock_timestamp()<timestamptz'2026-12-02 16:25 Africa/Lagos'
 and exists(select 1 from public.market_publication_recovery e join public.market_feature_flags f on f.name='ngx_collection_enabled'and f.enabled and f.revision=e.crossday_revision and e.crossday_authorized_at is not null)
 and exists(select 1 from public.market_publication_settings where singleton and enabled)
 and exists(select 1 from public.market_calendar where market='NGX'and calendar_date=date'2026-12-01'and is_trading_day)
 and not exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-01')
 and exists(select 1 from public.market_ngx_policy_jobs j where j.policy_date=date'2026-12-02'and j.status='ready'and public.market_publication_policy(j.body_sha256)is true)
$$;
revoke all on function public.market_dec1_evening_live() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_dec1_evening_live() to service_role;

create function public.market_activate_dec1_evening(p_actor uuid,p_decision text)returns boolean language plpgsql security definer set search_path=''as $$
declare rev bigint;old public.market_publication_recovery;
begin
 if(clock_timestamp()at time zone'Africa/Lagos')::date<>date'2026-12-02'or clock_timestamp()>=timestamptz'2026-12-02 16:00 Africa/Lagos'or p_decision is distinct from'call_66a0a3424782422da91140311d168583'then raise exception'Fixed evening authorization unavailable';end if;
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active'for share;if not found then raise exception'Owner authorization required';end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then raise exception'Source disabled';end if;
 perform 1 from public.market_calendar where market='NGX'and calendar_date=date'2026-12-01'and is_trading_day for share;if not found then raise exception'Verified trading calendar required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-dec1-evening',0));
 if clock_timestamp()>=timestamptz'2026-12-02 16:00 Africa/Lagos'then raise exception'Evening activation expired';end if;
 select *into old from public.market_publication_recovery where singleton and crossday_authorized_at is not null for update;
 if found then if old.authorized_by<>p_actor or old.crossday_revision<>rev then raise exception'Conflicting evening authorization';end if;return true;end if;
 perform 1 from public.market_publication_recovery where trade_date=date'2026-12-01'and authorized_by=p_actor and not summary_used for update;
 if not found or not exists(select 1 from public.market_publication_settings where singleton and enabled)or exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-01')or exists(select 1 from public.market_publication_checks where trade_date=date'2026-12-01')or(select count(*)from public.market_publication_discovery where trade_date=date'2026-12-01')<>4 or(select count(*)from public.market_ngx_request_history where trade_date=date'2026-12-01'and kind='daily'and document='summary')<>3 or(select count(*)from public.market_ngx_request_history where trade_date=date'2026-12-01'and kind='daily'and document='coverpage')<>3 then raise exception'Original recovery baseline required';end if;
 update public.market_publication_recovery set crossday_authorized_at=clock_timestamp(),crossday_revision=rev where singleton and authorized_by=p_actor and not summary_used;
 if not found then raise exception'Recovery authorization unavailable';end if;
 if clock_timestamp()>=timestamptz'2026-12-02 16:00 Africa/Lagos'then raise exception'Evening activation expired';end if;return true;
end$$;
revoke all on function public.market_activate_dec1_evening(uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_activate_dec1_evening(uuid,text) to service_role;

alter function public.market_claim_publication_check()rename to market_claim_publication_check_before_evening;
revoke all on function public.market_claim_publication_check_before_evening() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_claim_publication_check()returns setof public.market_publication_checks language plpgsql security definer set search_path=''as $$
declare c public.market_publication_checks;rev bigint;n timestamptz:=clock_timestamp();
begin
 if not public.market_dec1_evening_live()then return query select *from public.market_claim_publication_check_before_evening();return;end if;
 if n>=timestamptz'2026-12-02 16:00 Africa/Lagos'or exists(select 1 from public.market_verified_sessions where trade_date=date'2026-12-01')then return;end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then return;end if;
 perform 1 from public.market_calendar where market='NGX'and calendar_date=date'2026-12-01'and is_trading_day for share;if not found then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-publication:2026-12-01',0));
 if not public.market_dec1_evening_live()or clock_timestamp()>=timestamptz'2026-12-02 16:00 Africa/Lagos'then return;end if;
 if public.market_publication_positive_pending(date'2026-12-01',rev)then return;end if;
 select *into c from public.market_publication_checks where trade_date=date'2026-12-01'and slot='dec1-evening'for update;
 if found then
  if c.requests_used=1 or c.status<>'running'or c.expires_at>n then return;end if;
  update public.market_publication_checks set token=gen_random_uuid(),started_at=n,expires_at=least(n+interval'90 seconds',timestamptz'2026-12-02 16:00 Africa/Lagos')where trade_date=c.trade_date and slot=c.slot returning *into c;
 else
  if(select count(*)from public.market_publication_discovery where trade_date=date'2026-12-01'and kind='summary')+(select coalesce(sum(requests_used),0)from public.market_publication_checks where trade_date=date'2026-12-01')>=6 then return;end if;
  insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision)values(date'2026-12-01','dec1-evening','running',gen_random_uuid(),n,least(n+interval'90 seconds',timestamptz'2026-12-02 16:00 Africa/Lagos'),timestamptz'2026-12-02 16:00 Africa/Lagos',timestamptz'2026-12-02 16:10 Africa/Lagos',rev)returning *into c;
 end if;if clock_timestamp()>=least(c.expires_at,c.index_deadline)then raise exception'Evening check fence expired';end if;return next c;
end$$;
revoke all on function public.market_claim_publication_check() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_publication_check() to service_role;

alter function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean)rename to market_finish_publication_check_before_evening;
revoke all on function public.market_finish_publication_check_before_evening(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_finish_publication_check(p_date date,p_slot text,p_token uuid,p_body text,p_sha text,p_etag text,p_modified text,p_error text default null,p_http_status integer default null,p_revalidated boolean default false)returns boolean language plpgsql security definer set search_path=''as $$
declare ok boolean;
begin
 if p_slot='dec1-evening'and(p_date<>date'2026-12-01'or not public.market_dec1_evening_live()or clock_timestamp()>=timestamptz'2026-12-02 16:25 Africa/Lagos')then return false;end if;
 ok:=public.market_finish_publication_check_before_evening(p_date,p_slot,p_token,p_body,p_sha,p_etag,p_modified,p_error,p_http_status,p_revalidated);
 if ok and p_slot='dec1-evening'and p_error is null then update public.market_publication_checks set summary_deadline=timestamptz'2026-12-02 16:10 Africa/Lagos'where trade_date=p_date and slot=p_slot and token=p_token and status='published';end if;
 if p_slot='dec1-evening'and clock_timestamp()>=timestamptz'2026-12-02 16:25 Africa/Lagos'then raise exception'Evening persistence expired';end if;return ok;
end$$;
revoke all on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) to service_role;

alter function public.market_claim_published_import()rename to market_claim_published_import_before_evening;
revoke all on function public.market_claim_published_import_before_evening() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_claim_published_import()returns table(trade_date date,slot text,token uuid,recovery boolean,coverpage_only boolean)language plpgsql security definer set search_path=''as $$
declare r record;
begin
 if not public.market_dec1_evening_live() then return query select * from public.market_claim_published_import_before_evening();return;end if;
 for r in select * from public.market_claim_dec1_crossday_import() loop
  if exists(select 1 from public.market_publication_imports i where i.trade_date=r.trade_date and i.slot=r.slot and i.active and i.check_slot='dec1-evening')then
   if not public.market_dec1_evening_live()or clock_timestamp()>=timestamptz'2026-12-02 16:10 Africa/Lagos'or r.trade_date<>date'2026-12-01'or r.slot<>'dec1-recovery'or not r.recovery or r.coverpage_only then raise exception'Evening recovery claim unavailable';end if;
   update public.market_publication_imports i set summary_deadline=timestamptz'2026-12-02 16:10 Africa/Lagos',shares_deadline=timestamptz'2026-12-02 16:20 Africa/Lagos',completion_deadline=timestamptz'2026-12-02 16:25 Africa/Lagos'where i.trade_date=r.trade_date and i.slot=r.slot and i.active and i.check_slot='dec1-evening';
   update public.market_scheduler_claims c set lease_expires_at=least(c.started_at+interval'90 seconds',timestamptz'2026-12-02 16:25 Africa/Lagos')where c.market='NGX'and c.trade_date=r.trade_date and c.slot=r.slot and c.lease_token=r.token;
   update public.market_daily_continuations c set authorization_deadline=timestamptz'2026-12-02 16:25 Africa/Lagos'where c.trade_date=r.trade_date and c.slot=r.slot;
   if clock_timestamp()>=timestamptz'2026-12-02 16:10 Africa/Lagos'or not exists(select 1 from public.market_scheduler_claims c where c.market='NGX'and c.trade_date=r.trade_date and c.slot=r.slot and c.lease_token=r.token and c.lease_expires_at>clock_timestamp())then raise exception'Evening claim fence expired';end if;
  end if;return query select r.trade_date,r.slot,r.token,r.recovery,r.coverpage_only;
 end loop;
end$$;
revoke all on function public.market_claim_published_import() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_published_import() to service_role;
create or replace function public.market_admit_ngx_request(p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;c public.market_publication_checks;i public.market_publication_imports;now_at timestamptz;last_at timestamptz;rev bigint;used integer;result uuid;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return null;end if;
 if p.slot in('primary','policy','history','bootstrap','recovery')then return public.market_admit_ngx_request_before_publication(p_token);end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;if not found then return null;end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;now_at:=clock_timestamp();
 if p.stopping or p.requests_made<>0 or p.expires_at<=now_at or last_at>now_at-interval'10 seconds'or exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>now_at)or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>now_at)then return null;end if;
 if p.slot='publication'then
  select *into c from public.market_publication_checks where trade_date=p.trade_date and token=p.lease_token and status='running'and requests_used=0 and expires_at>now_at and index_deadline>now_at and collection_revision=rev for update;
  if not found or public.market_publication_positive_pending(p.trade_date,rev)or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=p.trade_date and is_trading_day)or (p.trade_date<>(now_at at time zone'Africa/Lagos')::date and not(p.trade_date=date'2026-12-01' and c.slot='dec1-evening' and public.market_dec1_evening_live())) or p.history_step<>'publication_index'or p.policy_url is distinct from public.market_publication_index_url()or p.policy_date is distinct from(now_at at time zone'Africa/Lagos')::date or public.market_publication_policy(p.policy_sha256)is distinct from true or exists(select 1 from public.market_verified_sessions v where v.trade_date=p.trade_date and v.row_count=(select count(*)from public.market_eod_prices e where e.market='NGX'and e.trade_date=p.trade_date))then return null;end if;
  if(select coalesce(sum(requests_used),0)from public.market_publication_checks where trade_date=p.trade_date)+(select count(*)from public.market_publication_discovery where trade_date=p.trade_date and kind='summary')+(select count(*) from public.market_ngx_request_history h where h.kind='publication' and h.trade_date<>p.trade_date and (h.started_at at time zone'Africa/Lagos')::date=(now_at at time zone'Africa/Lagos')::date)>=6 then return null;end if;
  now_at:=clock_timestamp();update public.market_ngx_request_permits set request_started_at=now_at,requests_made=1 where id=p_token and not stopping and requests_made=0 and expires_at>now_at;
  if not found or c.expires_at<=now_at or c.index_deadline<=now_at then raise exception'Publication admission fence changed';end if;
  insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)values(p_token,now_at,p.trade_date,'publication_index','publication',c.slot);
  update public.market_publication_checks set requests_used=1,request_id=p_token where trade_date=c.trade_date and slot=c.slot;
  update public.market_ngx_request_clock set last_started_at=now_at where singleton;return p_token;
 end if;
 select *into i from public.market_publication_imports where trade_date=p.trade_date and slot=p.slot and active for share;
 if not found or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=p.trade_date and is_trading_day)or i.collection_revision<>rev or i.completion_deadline<=now_at or (p.trade_date<>(now_at at time zone'Africa/Lagos')::date and not(p.trade_date=date'2026-12-01' and i.check_slot='dec1-evening' and i.recovery and not i.coverpage_only and public.market_dec1_evening_live())) then return null;end if;
 if i.coverpage_only then
  if p.history_step<>'coverpage'or not exists(select 1 from public.market_verified_sessions v where v.trade_date=p.trade_date and v.row_count=(select count(*)from public.market_eod_prices e where e.market='NGX'and e.trade_date=p.trade_date))or not exists(select 1 from public.market_strip_bundles where trade_date=p.trade_date and prices_complete and not indices_complete)then return null;end if;
 else
  select *into c from public.market_publication_checks where trade_date=i.trade_date and slot=i.check_slot and status='published'and requests_used=1 and summary_slot=i.slot and collection_revision=rev for share;
  if not found or c.observed_at is null or c.http_status not in(200,304)or c.http_status is null or(c.http_status=304)is distinct from c.revalidated or c.body_sha256 is null or encode(sha256(decode(c.body_base64,'base64')),'hex')is distinct from c.body_sha256 or not exists(select 1 from public.market_ngx_request_history h where h.id=c.request_id and h.trade_date=c.trade_date and h.kind='publication'and h.document='publication_index'and h.slot=c.slot and h.started_at<=c.observed_at)or not public.market_publication_listing(c.body_base64,c.trade_date)then return null;end if;
 end if;
 if p.history_step='summary'then
  if i.summary_deadline<=now_at then return null;end if;select count(*)into used from public.market_ngx_request_history where trade_date=p.trade_date and kind='daily'and document='summary';
  if i.recovery then
   perform 1 from public.market_publication_recovery where trade_date=p.trade_date and not summary_used for update;if not found or used<>3 then return null;end if;
  elsif used>=3 then return null;end if;
 elsif p.history_step='shares'then
  if i.shares_deadline<=now_at or(select count(*)from public.market_ngx_request_history where trade_date=p.trade_date and kind='daily'and document='shares')>=3 then return null;end if;
 elsif p.history_step='coverpage'then
  if i.recovery or(select count(*)from public.market_ngx_request_history where trade_date=p.trade_date and kind='daily'and document='coverpage')>=3 then return null;end if;
 else return null;end if;
 result:=public.market_admit_ngx_request_before_publication(p_token);
 if result is not null and not exists(select 1 from public.market_ngx_request_permits where id=result and request_started_at<least(i.completion_deadline,case p.history_step when'summary'then i.summary_deadline when'shares'then i.shares_deadline else i.completion_deadline end))then raise exception'Publication admission deadline exceeded';end if;
 if result is not null and i.recovery and p.history_step='summary'then update public.market_publication_recovery set summary_used=true where trade_date=p.trade_date and not summary_used;if not found then raise exception'Recovery allowance fence changed';end if;end if;return result;
end$$;

create function public.market_claim_dec1_crossday_import()returns table(trade_date date,slot text,token uuid,recovery boolean,coverpage_only boolean)language plpgsql security definer set search_path=''as $$
declare c public.market_publication_checks;old_binding public.market_publication_imports;now_at timestamptz:=clock_timestamp();d date:=date'2026-12-01';tm time:=(now_at at time zone'Africa/Lagos')::time;rev bigint;chosen text;is_recovery boolean:=false;cover_only boolean:=false;cover_slot text;t uuid:=gen_random_uuid();used integer;finish_at timestamptz:=timestamptz'2026-12-02 16:25 Africa/Lagos';summary_at timestamptz;
begin
 if not public.market_dec1_evening_live() or exists(select 1 from public.market_verified_sessions v where v.trade_date=d) then return;end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=d and is_trading_day)or not exists(select 1 from public.market_publication_settings where singleton and enabled)then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-eod:'||d::text,0));
 if exists(select 1 from public.market_scheduler_claims s where s.market='NGX'and s.trade_date=d and s.status='running'and s.lease_expires_at>now_at)then return;end if;
 if exists(select 1 from public.market_verified_sessions v where v.trade_date=d and v.row_count=(select count(*)from public.market_eod_prices e where e.market='NGX'and e.trade_date=d))then
  -- A completed price session cannot create another listing or price grant.
  -- Remaining original coverpage credits are independent, without a new price.
  if not exists(select 1 from public.market_strip_bundles where market_strip_bundles.trade_date=d and prices_complete and not indices_complete)or not exists(select 1 from public.strip_sources where id='ngx'and enabled and not stopped)or(select count(*)from public.market_ngx_request_history h where h.trade_date=d and h.kind='daily'and h.document='coverpage')>=3 then return;end if;
  cover_slot:=case when tm>=time'21:00'and tm<time'21:16'then'21:00'when tm>=time'20:00'and tm<time'21:00'then'20:00'when tm>=time'19:00'and tm<time'20:00'then'19:00'when tm>=time'18:00'and tm<time'19:00'then'18:00'when tm>=time'17:00'and tm<time'18:00'then'17:00'when tm>=time'16:30'and tm<time'17:00'then'16:30'else null end;
  if cover_slot is null or exists(select 1 from public.market_publication_imports i where i.trade_date=d and i.coverpage_only and i.coverpage_slot=cover_slot)then return;end if;
  select s into chosen from unnest(array['16:30','17:00','18:00'])s where not exists(select 1 from public.market_ngx_request_history h where h.trade_date=d and h.kind='daily'and h.document='coverpage'and h.slot=s)order by s limit 1;
  cover_only:=true;summary_at:=(d::text||' '||cover_slot||' Africa/Lagos')::timestamptz+interval'16 minutes';
 else
  select *into c from public.market_publication_checks q where q.trade_date=d and q.status='published'and q.summary_slot is null and q.requests_used=1 and q.collection_revision=rev and q.summary_deadline>now_at order by q.observed_at desc limit 1 for update;
  if not found or c.observed_at is null or c.http_status not in(200,304)or c.http_status is null or(c.http_status=304)is distinct from c.revalidated or encode(sha256(decode(c.body_base64,'base64')),'hex')is distinct from c.body_sha256 or not exists(select 1 from public.market_ngx_request_history h where h.id=c.request_id and h.trade_date=d and h.kind='publication'and h.document='publication_index'and h.slot=c.slot and h.started_at<=c.observed_at)or not public.market_publication_listing(c.body_base64,d)then return;end if;
  select count(*)into used from public.market_ngx_request_history h where h.trade_date=d and h.kind='daily'and h.document='summary';
  if used<3 then
   select s into chosen from unnest(array['16:30','17:00','18:00'])s where not exists(select 1 from public.market_ngx_request_history h where h.trade_date=d and h.kind='daily'and h.document='summary'and h.slot=s)order by s limit 1;
  else
   if d<>date'2026-12-01'or used<>3 or not exists(select 1 from public.market_publication_recovery r where r.trade_date=d and not r.summary_used)then return;end if;chosen:='dec1-recovery';is_recovery:=true;
  end if;summary_at:=c.summary_deadline;
 end if;
 if chosen is null then return;end if;
 select *into old_binding from public.market_publication_imports i where i.trade_date=d and i.slot=chosen and i.active for update;
 if found then
  if not cover_only and(old_binding.summary_deadline>now_at or exists(select 1 from public.market_ngx_request_history h where h.trade_date=d and h.slot=chosen and h.kind='daily'and h.document='summary'))then return;end if;
  update public.market_publication_imports i set active=false where i.trade_date=d and i.slot=chosen and i.active;
 end if;
 update public.market_scheduler_claims s set status='expired'where s.market='NGX'and s.trade_date=d and s.status='running'and s.lease_expires_at<=now_at;
 insert into public.market_scheduler_claims(market,trade_date,slot,status,lease_token,lease_expires_at,started_at)values('NGX',d,chosen,'running',t,least(now_at+interval'90 seconds',finish_at),now_at)on conflict on constraint market_scheduler_claims_pkey do update set status='running',lease_token=t,lease_expires_at=excluded.lease_expires_at,started_at=now_at,attempt_count=public.market_scheduler_claims.attempt_count;
 insert into public.market_publication_imports(trade_date,slot,check_slot,collection_revision,summary_deadline,shares_deadline,completion_deadline,recovery,coverpage_only,coverpage_slot)values(d,chosen,c.slot,rev,summary_at,timestamptz'2026-12-02 16:20 Africa/Lagos',finish_at,is_recovery,cover_only,cover_slot);
 if not cover_only then update public.market_publication_checks q set summary_slot=chosen where q.trade_date=d and q.slot=c.slot;end if;
 insert into public.market_daily_continuations(trade_date,slot,due_at,authorization_deadline)values(d,chosen,now_at,finish_at)on conflict on constraint market_daily_continuations_pkey do update set summary_sha256=null,due_at=now_at,authorization_deadline=finish_at;
 return query select d,chosen,t,is_recovery,cover_only;
end$$;
revoke all on function public.market_claim_dec1_crossday_import() from public,anon,authenticated,service_role,ai_proposer,auto_approver;

-- A blocked policy admission cannot start after the fixed index cutoff.
create function public.market_admit_dec1_crossday_policy_document(p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare result uuid;cutoff timestamptz:=timestamptz'2026-12-02 16:00 Africa/Lagos';
begin
 if clock_timestamp()>=cutoff or (clock_timestamp() at time zone'Africa/Lagos')::date<>date'2026-12-02' or not exists(select 1 from public.market_publication_recovery where singleton and crossday_authorized_at is not null)then return null;end if;
 result:=public.market_admit_ngx_policy_document(p_token);
 if result is not null and (clock_timestamp()>=cutoff or not exists(select 1 from public.market_ngx_request_permits where id=result and request_started_at<cutoff))then raise exception'Cross-day policy admission expired';end if;
 return result;
end$$;
revoke all on function public.market_admit_dec1_crossday_policy_document(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_admit_dec1_crossday_policy_document(uuid) to service_role;
notify pgrst,'reload schema';
