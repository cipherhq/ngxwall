-- Six bounded publication checks; three original PDF credits. No source I/O
-- or activation occurs in a migration. Old requests/failed receipts stay intact.
create function public.market_publication_index_url() returns text language sql immutable set search_path='' as $$select 'https://doclib.ngxgroup.com/_api/Web/Lists/GetByTitle(''DownloadsContent'')/items?$select=Title,EncodedAbsUrl,Expiry_Date&$filter=FolderName/Id%20eq%201%20&$orderby=Created%20desc'::text$$;
create table public.market_publication_settings(singleton boolean primary key default true check(singleton),enabled boolean not null default false,activated_by uuid references public.app_allowlist(user_id),activated_at timestamptz);
insert into public.market_publication_settings(singleton)values(true);
create index market_publication_settings_owner_idx on public.market_publication_settings(activated_by);
create table public.market_publication_discovery(kind text primary key check(kind in('summary','equities','gainers','coverpage')),trade_date date not null check(trade_date=date'2026-12-01'),body_sha256 text not null check(body_sha256~'^[a-f0-9]{64}$'),http_status integer not null check(http_status=200),request_started_at timestamptz check(request_started_at is null),response_observed_at timestamptz check(response_observed_at is null),recorded_at timestamptz not null default clock_timestamp());
create table public.market_publication_recovery(singleton boolean primary key default true check(singleton),trade_date date not null unique check(trade_date=date'2026-12-01'),authorized_by uuid not null references public.app_allowlist(user_id),decision_receipt text not null check(decision_receipt='call_c2e8bc6755b9457d94b2d70ae43f665c'),authorized_at timestamptz not null default clock_timestamp(),summary_used boolean not null default false);
create index market_publication_recovery_owner_idx on public.market_publication_recovery(authorized_by);
create table public.market_publication_checks(
 trade_date date not null,slot text not null check(slot in('16:30','17:00','18:00','19:00','20:00','21:00')),status text not null check(status in('running','awaiting_publication','published','failed','blocked_source')),token uuid not null,started_at timestamptz not null,expires_at timestamptz not null,index_deadline timestamptz not null,summary_deadline timestamptz not null,collection_revision bigint not null,requests_used integer not null default 0 check(requests_used between 0 and 1),request_id uuid unique references public.market_ngx_request_history(id),body_base64 text check(length(body_base64)<=700000),body_sha256 text check(body_sha256~'^[a-f0-9]{64}$'),observed_at timestamptz,http_status integer check(http_status between 100 and 599),revalidated boolean not null default false,error_category text check(error_category in('admission','transport','source_http','source_denied','throttled','invalid_listing','persistence')),summary_slot text,primary key(trade_date,slot));
create index market_publication_checks_request_idx on public.market_publication_checks(request_id);
create table public.market_publication_cache(singleton boolean primary key default true check(singleton),body_base64 text not null check(length(body_base64)<=700000),body_sha256 text not null check(body_sha256~'^[a-f0-9]{64}$'),etag text check(length(etag)<=512 and etag!~E'[\\r\\n]'),last_modified text check(length(last_modified)<=128 and last_modified!~E'[\\r\\n]'),observed_at timestamptz not null,request_id uuid not null references public.market_ngx_request_history(id));
create index market_publication_cache_request_idx on public.market_publication_cache(request_id);
create table public.market_publication_imports(id uuid primary key default gen_random_uuid(),trade_date date not null,slot text not null,check_slot text,collection_revision bigint not null,summary_deadline timestamptz not null,shares_deadline timestamptz not null,completion_deadline timestamptz not null,recovery boolean not null,active boolean not null default true,coverpage_only boolean not null default false,coverpage_slot text,check((coverpage_only and check_slot is null and coverpage_slot in('16:30','17:00','18:00','19:00','20:00','21:00'))or(not coverpage_only and check_slot is not null and coverpage_slot is null)),unique(trade_date,slot,check_slot),foreign key(trade_date,check_slot)references public.market_publication_checks(trade_date,slot));
create unique index market_publication_imports_active_idx on public.market_publication_imports(trade_date,slot)where active;
create unique index market_publication_covers_once_idx on public.market_publication_imports(trade_date,coverpage_slot)where coverpage_only;
create index market_publication_imports_check_idx on public.market_publication_imports(trade_date,check_slot);
alter table public.market_publication_settings enable row level security;
revoke all on public.market_publication_settings from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_publication_settings to service_role;
alter table public.market_publication_discovery enable row level security;
revoke all on public.market_publication_discovery from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_publication_discovery to service_role;
alter table public.market_publication_recovery enable row level security;
revoke all on public.market_publication_recovery from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_publication_recovery to service_role;
alter table public.market_publication_checks enable row level security;
revoke all on public.market_publication_checks from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_publication_checks to service_role;
alter table public.market_publication_cache enable row level security;
revoke all on public.market_publication_cache from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_publication_cache to service_role;
alter table public.market_publication_imports enable row level security;
revoke all on public.market_publication_imports from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.market_publication_imports to service_role;
alter table public.market_scheduler_claims drop constraint market_scheduler_claims_slot_check;
alter table public.market_scheduler_claims add constraint market_scheduler_claims_slot_check check(slot in('16:30','17:00','18:00','dec1-recovery'));
alter table public.market_ngx_request_permits drop constraint market_ngx_request_permits_history_step_check;
alter table public.market_ngx_request_permits add constraint market_ngx_request_permits_history_step_check check(history_step in('summary','shares','coverpage','robots','disclosure','publication_index'));
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_document_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_document_check check(document in('summary','shares','coverpage','robots','disclosure','publication_index'));
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_kind_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_kind_check check(kind in('daily','history','bootstrap','policy','recovery','primary','publication'));
create unique index market_publication_request_slot_idx on public.market_ngx_request_history(trade_date,slot)where kind='publication';

-- Independent SQL validation of the bounded exact-date listing, not a caller's
-- boolean. Expiry/Created fields never supply the report or observation date.
create function public.market_publication_listing(p_body text,p_date date)returns boolean language plpgsql immutable set search_path=''as $$
declare j jsonb;r jsonb;n integer:=0;title text:='DAILY SUMMARY FOR '||to_char(p_date,'DD-MM-YYYY');url text:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf';b bytea;
begin
 if p_body is null or length(p_body)>700000 or p_body!~'^[A-Za-z0-9+/]*={0,2}$'then raise exception'Invalid publication evidence';end if;
 b:=decode(p_body,'base64');if octet_length(b)not between 2 and 524288 then raise exception'Invalid publication evidence';end if;j:=convert_from(b,'UTF8')::jsonb;
 if jsonb_typeof(j)<>'object'or jsonb_typeof(j->'d')is distinct from'object'or jsonb_typeof(j->'d'->'results')is distinct from'array'or jsonb_array_length(j->'d'->'results')>100 then raise exception'Invalid publication evidence';end if;
 for r in select x from jsonb_array_elements(j->'d'->'results')x loop
  if jsonb_typeof(r)<>'object'or jsonb_typeof(r->'Title')is distinct from'string'or length(r->>'Title')not between 1 and 250 or jsonb_typeof(r->'EncodedAbsUrl')is distinct from'string'or length(r->>'EncodedAbsUrl')not between 1 and 2000 or not(r?'Expiry_Date')or jsonb_typeof(r->'Expiry_Date')not in('string','null')or length(r->>'Expiry_Date')>100 then raise exception'Invalid publication evidence';end if;
  if r->>'Title'=title or r->>'EncodedAbsUrl'=url then if r->>'Title'<>title or r->>'EncodedAbsUrl'<>url then raise exception'Conflicting publication evidence';end if;n:=n+1;end if;
 end loop;if n>1 then raise exception'Ambiguous publication evidence';end if;return n=1;
exception when data_exception then raise exception'Invalid publication evidence';end$$;

create function public.market_activate_publication(p_actor uuid,p_decision text,p_discovery jsonb default null)returns boolean language plpgsql security definer set search_path=''as $$
declare r jsonb;d date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active'for share;if not found or p_decision is distinct from'call_c2e8bc6755b9457d94b2d70ae43f665c'then raise exception'Owner authorization required';end if;
 perform 1 from public.market_publication_settings where singleton for update;
 if d=date'2026-12-01'then
  if jsonb_typeof(p_discovery)is distinct from'array'or jsonb_array_length(p_discovery)<>4 or(select count(distinct x->>'kind')from jsonb_array_elements(p_discovery)x)<>4 then raise exception'Actual discovery receipts required';end if;
  for r in select x from jsonb_array_elements(p_discovery)x loop
   if jsonb_typeof(r)<>'object'or(select count(*)from jsonb_object_keys(r))<>5 or r->>'kind'not in('summary','equities','gainers','coverpage')or r->>'body_sha256'!~'^[a-f0-9]{64}$'or r->>'http_status'<>'200'or r->'request_started_at'is distinct from'null'::jsonb or r->'response_observed_at'is distinct from'null'::jsonb then raise exception'Invalid discovery receipt';end if;
   insert into public.market_publication_discovery(kind,trade_date,body_sha256,http_status)values(r->>'kind',d,r->>'body_sha256',200)on conflict do nothing;
   if not exists(select 1 from public.market_publication_discovery where kind=r->>'kind'and body_sha256=r->>'body_sha256')then raise exception'Discovery receipt conflict';end if;
  end loop;
  if(select count(*)from public.market_ngx_request_history where trade_date=d and document='summary'and kind='daily')<>3 or(select count(*)from public.market_ngx_request_history where trade_date=d and document='coverpage'and kind='daily')<>3 then raise exception'Original spent attempts required';end if;
  insert into public.market_publication_recovery(trade_date,authorized_by,decision_receipt)values(d,p_actor,p_decision)on conflict do nothing;
  if not exists(select 1 from public.market_publication_recovery where authorized_by=p_actor and decision_receipt=p_decision)then raise exception'Recovery authorization conflict';end if;
 elsif p_discovery is not null then raise exception'Discovery date expired';end if;
 update public.market_publication_settings set enabled=true,activated_by=coalesce(activated_by,p_actor),activated_at=coalesce(activated_at,clock_timestamp())where singleton;return true;
end$$;

-- Successful retained bytes can continue after the first-request deadline;
-- an unstarted/failed request without such bytes cannot monopolize later slots.
create function public.market_publication_retained_summary(p_date date)returns boolean language sql security definer set search_path=''as $$
 select exists(select 1 from public.market_daily_documents d join public.market_document_cache c on c.source_url=d.source_url and c.body_sha256=d.body_sha256 where d.trade_date=p_date and d.document='summary'and d.status in('downloaded','validated')and c.source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf'and length(c.body_base64)<=20000000 and encode(sha256(decode(c.body_base64,'base64')),'hex')=c.body_sha256)
$$;
revoke all on function public.market_publication_retained_summary(date) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_publication_positive_pending(p_date date,p_revision bigint)returns boolean language sql security definer set search_path=''as $$
 select exists(select 1 from public.market_publication_checks q where q.trade_date=p_date and q.status='published'and q.collection_revision=p_revision and((q.summary_slot is null and q.summary_deadline>clock_timestamp())or exists(select 1 from public.market_publication_imports i join public.market_scheduler_claims c using(trade_date,slot)where i.trade_date=q.trade_date and i.check_slot=q.slot and i.active and not i.coverpage_only and c.market='NGX'and c.status='running'and i.completion_deadline>clock_timestamp()and(i.summary_deadline>clock_timestamp()or public.market_publication_retained_summary(p_date)))))
$$;
revoke all on function public.market_publication_positive_pending(date,bigint) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create function public.market_claim_publication_check()returns setof public.market_publication_checks language plpgsql security definer set search_path=''as $$
declare now_at timestamptz:=clock_timestamp();d date:=(now_at at time zone'Africa/Lagos')::date;tm time:=(now_at at time zone'Africa/Lagos')::time;s text;at_time timestamptz;c public.market_publication_checks;rev bigint;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found or not exists(select 1 from public.market_publication_settings where singleton and enabled)then return;end if;
 if not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=d and is_trading_day)or exists(select 1 from public.market_verified_sessions v where v.trade_date=d and v.row_count=(select count(*)from public.market_eod_prices e where e.market='NGX'and e.trade_date=d))then return;end if;
 s:=case when tm>=time'21:00'and tm<time'21:01'then'21:00'when tm>=time'20:00'and tm<time'21:00'then'20:00'when tm>=time'19:00'and tm<time'20:00'then'19:00'when tm>=time'18:00'and tm<time'19:00'then'18:00'when tm>=time'17:00'and tm<time'18:00'then'17:00'when tm>=time'16:30'and tm<time'17:00'then'16:30'else null end;if s is null or public.market_publication_positive_pending(d,rev)then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-publication:'||d::text,0));
 select *into c from public.market_publication_checks where trade_date=d and slot=s for update;
 if found then
  if c.requests_used=1 or c.status<>'running'or c.expires_at>now_at then return;end if;
  update public.market_publication_checks set token=gen_random_uuid(),started_at=now_at,expires_at=now_at+interval'90 seconds',collection_revision=rev where trade_date=d and slot=s returning *into c;
 else
  if(select coalesce(sum(requests_used),0)from public.market_publication_checks where trade_date=d)+(select count(*)from public.market_publication_discovery where trade_date=d and kind='summary')>=6 then return;end if;
  at_time:=(d::text||' '||s||' Africa/Lagos')::timestamptz;
  insert into public.market_publication_checks(trade_date,slot,status,token,started_at,expires_at,index_deadline,summary_deadline,collection_revision)values(d,s,'running',gen_random_uuid(),now_at,now_at+interval'90 seconds',case when s='21:00'then at_time+interval'1 minute'when s='16:30'then at_time+interval'30 minutes'else at_time+interval'1 hour'end,least(at_time+interval'31 minutes',(d::text||' 21:16 Africa/Lagos')::timestamptz),rev)returning *into c;
 end if;return next c;
end$$;

create function public.market_begin_publication_check(p_date date,p_slot text,p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare c public.market_publication_checks;p uuid;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then return null;end if;
 select *into c from public.market_publication_checks where trade_date=p_date and slot=p_slot and token=p_token and status='running'and requests_used=0 and expires_at>clock_timestamp()and index_deadline>clock_timestamp()for share;if not found then return null;end if;
 insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step)values(p_date,'publication',p_token,least(c.expires_at,c.started_at+interval'90 seconds'),'publication_index')returning id into p;return p;
end$$;

-- Metadata responses share the same durable Retry-After gate as every NGX job.
alter function public.market_ngx_throttle(uuid,integer)rename to market_ngx_throttle_before_publication;
revoke all on function public.market_ngx_throttle_before_publication(uuid,integer) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_ngx_throttle(p_token uuid,p_seconds integer)returns boolean language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;c public.market_publication_checks;rev bigint;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return false;end if;
 if p.slot<>'publication'then return public.market_ngx_throttle_before_publication(p_token,p_seconds);end if;
 if p_seconds is null or p_seconds not between 1 and 604800 then raise exception'Invalid throttle interval';end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then return false;end if;
 perform 1 from public.market_ngx_request_clock where singleton for update;
 select *into c from public.market_publication_checks where trade_date=p.trade_date and token=p.lease_token and(status='running'or(status='blocked_source'and error_category='throttled'and http_status=429))and collection_revision=rev and requests_used=1 and request_id=p_token and expires_at>clock_timestamp()for share;if not found then return false;end if;
 perform 1 from public.market_ngx_request_permits where id=p_token and slot='publication'and requests_made=1 and request_started_at is not null and not stopping and expires_at>clock_timestamp()for share;
 if not found or not exists(select 1 from public.market_ngx_request_history where id=p_token and trade_date=c.trade_date and kind='publication'and document='publication_index'and slot=c.slot)then return false;end if;
 update public.market_ngx_request_clock set cooldown_until=greatest(coalesce(cooldown_until,clock_timestamp()),clock_timestamp()+make_interval(secs=>p_seconds))where singleton;
 if least(p.expires_at,c.expires_at)<=clock_timestamp()then raise exception'Publication throttle fence expired';end if;return true;
end$$;
revoke all on function public.market_ngx_throttle(uuid,integer) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_ngx_throttle(uuid,integer) to service_role;

-- Hash-checked current policy is independently parsed in SQL at binding/CAS.
create function public.market_publication_policy(p_sha text)returns boolean language plpgsql security definer set search_path=''as $$
declare c public.market_ngx_policy_cache;j public.market_ngx_policy_jobs;b bytea;
begin
 select *into j from public.market_ngx_policy_jobs where policy_date=(clock_timestamp()at time zone'Africa/Lagos')::date and status='ready'and body_sha256=p_sha for share;if not found then return null;end if;
 select *into c from public.market_ngx_policy_cache where singleton and body_sha256=p_sha and not_published=j.not_published for share;if not found then return null;end if;
 b:=decode(c.body_base64,'base64');if octet_length(b)>300000 or encode(sha256(b),'hex')<>p_sha then return null;end if;return public.primary_robots_allows(convert_from(b,'UTF8'),c.not_published,public.market_publication_index_url());
exception when data_exception then return null;end$$;
alter function public.market_bind_ngx_policy(uuid,text,text,boolean)rename to market_bind_ngx_policy_before_publication;
revoke all on function public.market_bind_ngx_policy_before_publication(uuid,text,text,boolean) from public,anon,authenticated,service_role;
create function public.market_bind_ngx_policy(p_token uuid,p_url text,p_sha256 text,p_allowed boolean)returns boolean language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;allowed boolean;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return false;end if;if p.slot<>'publication'then return public.market_bind_ngx_policy_before_publication(p_token,p_url,p_sha256,p_allowed);end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;if not found or p_url is distinct from public.market_publication_index_url()or p_allowed is null then return false;end if;
 allowed:=public.market_publication_policy(p_sha256);if allowed is null then return false;end if;if not allowed or not p_allowed then if not allowed then perform public.market_set_ngx_collection(false);end if;return false;end if;
 update public.market_ngx_request_permits set policy_date=(clock_timestamp()at time zone'Africa/Lagos')::date,policy_url=p_url,policy_sha256=p_sha256 where id=p_token and requests_made=0 and not stopping and expires_at>clock_timestamp();return found;
end$$;

-- Every new branch shares the ORIGINAL flag and clock locks. The legacy helper
-- remains private and retains primary/history/policy and all final CAS fences.
alter function public.market_admit_ngx_request(uuid)rename to market_admit_ngx_request_before_publication;
revoke all on function public.market_admit_ngx_request_before_publication(uuid) from public,anon,authenticated,service_role;
create function public.market_admit_ngx_request(p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;c public.market_publication_checks;i public.market_publication_imports;now_at timestamptz;last_at timestamptz;rev bigint;used integer;result uuid;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return null;end if;
 if p.slot in('primary','policy','history','bootstrap','recovery')then return public.market_admit_ngx_request_before_publication(p_token);end if;
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;if not found then return null;end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;now_at:=clock_timestamp();
 if p.stopping or p.requests_made<>0 or p.expires_at<=now_at or last_at>now_at-interval'10 seconds'or exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>now_at)or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>now_at)then return null;end if;
 if p.slot='publication'then
  select *into c from public.market_publication_checks where trade_date=p.trade_date and token=p.lease_token and status='running'and requests_used=0 and expires_at>now_at and index_deadline>now_at and collection_revision=rev for update;
  if not found or public.market_publication_positive_pending(p.trade_date,rev)or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=p.trade_date and is_trading_day)or p.trade_date<>(now_at at time zone'Africa/Lagos')::date or p.history_step<>'publication_index'or p.policy_url is distinct from public.market_publication_index_url()or p.policy_date is distinct from(now_at at time zone'Africa/Lagos')::date or public.market_publication_policy(p.policy_sha256)is distinct from true or exists(select 1 from public.market_verified_sessions v where v.trade_date=p.trade_date and v.row_count=(select count(*)from public.market_eod_prices e where e.market='NGX'and e.trade_date=p.trade_date))then return null;end if;
  if(select coalesce(sum(requests_used),0)from public.market_publication_checks where trade_date=p.trade_date)+(select count(*)from public.market_publication_discovery where trade_date=p.trade_date and kind='summary')>=6 then return null;end if;
  now_at:=clock_timestamp();update public.market_ngx_request_permits set request_started_at=now_at,requests_made=1 where id=p_token and not stopping and requests_made=0 and expires_at>now_at;
  if not found or c.expires_at<=now_at or c.index_deadline<=now_at then raise exception'Publication admission fence changed';end if;
  insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)values(p_token,now_at,p.trade_date,'publication_index','publication',c.slot);
  update public.market_publication_checks set requests_used=1,request_id=p_token where trade_date=c.trade_date and slot=c.slot;
  update public.market_ngx_request_clock set last_started_at=now_at where singleton;return p_token;
 end if;
 select *into i from public.market_publication_imports where trade_date=p.trade_date and slot=p.slot and active for share;
 if not found or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=p.trade_date and is_trading_day)or i.collection_revision<>rev or i.completion_deadline<=now_at or p.trade_date<>(now_at at time zone'Africa/Lagos')::date then return null;end if;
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

create function public.market_finish_publication_check(p_date date,p_slot text,p_token uuid,p_body text,p_sha text,p_etag text,p_modified text,p_error text default null,p_http_status integer default null,p_revalidated boolean default false)returns boolean language plpgsql security definer set search_path=''as $$
declare c public.market_publication_checks;rev bigint;published boolean;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then return false;end if;
 select *into c from public.market_publication_checks where trade_date=p_date and slot=p_slot and token=p_token and status='running'and expires_at>clock_timestamp()and collection_revision=rev for update;if not found then return false;end if;
 if p_error is not null then
  if p_error not in('admission','transport','source_http','source_denied','throttled','invalid_listing','persistence')then raise exception'Invalid publication failure';end if;
  -- Unadmitted work can only defer under this SAME still-live identity.
  if c.requests_used=0 then return false;end if;
  update public.market_publication_checks set status=case when p_error in('source_denied','throttled')then'blocked_source'else'failed'end,error_category=p_error,http_status=p_http_status,revalidated=false where trade_date=p_date and slot=p_slot;return true;
 end if;
 if c.requests_used<>1 or not exists(select 1 from public.market_ngx_request_permits where id=c.request_id and lease_token=p_token and requests_made=1 and not stopping and expires_at>clock_timestamp())or p_sha is null or encode(sha256(decode(p_body,'base64')),'hex')<>p_sha then raise exception'Publication request evidence required';end if;
 if p_http_status not in(200,304)or p_http_status is null or p_revalidated is null or(p_http_status=304)is distinct from p_revalidated then raise exception'Invalid publication response identity';end if;
 if p_revalidated and not exists(select 1 from public.market_publication_cache where singleton and body_sha256=p_sha and body_base64=p_body and(etag is not null or last_modified is not null))then raise exception'Conditional publication evidence required';end if;
 published:=public.market_publication_listing(p_body,p_date);
 update public.market_publication_checks set status=case when published then'published'else'awaiting_publication'end,body_base64=p_body,body_sha256=p_sha,observed_at=clock_timestamp(),summary_deadline=case when published then least(clock_timestamp()+interval'31 minutes',(p_date::text||' 21:16 Africa/Lagos')::timestamptz)else summary_deadline end,http_status=p_http_status,revalidated=p_revalidated where trade_date=p_date and slot=p_slot;
 insert into public.market_publication_cache(singleton,body_base64,body_sha256,etag,last_modified,observed_at,request_id)values(true,p_body,p_sha,p_etag,p_modified,clock_timestamp(),c.request_id)on conflict(singleton)do update set body_base64=excluded.body_base64,body_sha256=excluded.body_sha256,etag=excluded.etag,last_modified=excluded.last_modified,observed_at=excluded.observed_at,request_id=excluded.request_id;
 if c.expires_at<=clock_timestamp()then raise exception'Publication lease expired';end if;return true;
end$$;

create function public.market_claim_published_import()returns table(trade_date date,slot text,token uuid,recovery boolean,coverpage_only boolean)language plpgsql security definer set search_path=''as $$
declare c public.market_publication_checks;old_binding public.market_publication_imports;now_at timestamptz:=clock_timestamp();d date:=(now_at at time zone'Africa/Lagos')::date;tm time:=(now_at at time zone'Africa/Lagos')::time;rev bigint;chosen text;is_recovery boolean:=false;cover_only boolean:=false;cover_slot text;t uuid:=gen_random_uuid();used integer;finish_at timestamptz:=(d::text||' 21:35 Africa/Lagos')::timestamptz;summary_at timestamptz;
begin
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
 insert into public.market_publication_imports(trade_date,slot,check_slot,collection_revision,summary_deadline,shares_deadline,completion_deadline,recovery,coverpage_only,coverpage_slot)values(d,chosen,c.slot,rev,summary_at,(d::text||' 21:31 Africa/Lagos')::timestamptz,finish_at,is_recovery,cover_only,cover_slot);
 if not cover_only then update public.market_publication_checks q set summary_slot=chosen where q.trade_date=d and q.slot=c.slot;end if;
 insert into public.market_daily_continuations(trade_date,slot,due_at,authorization_deadline)values(d,chosen,now_at,finish_at)on conflict on constraint market_daily_continuations_pkey do update set summary_sha256=null,due_at=now_at,authorization_deadline=finish_at;
 return query select d,chosen,t,is_recovery,cover_only;
end$$;

-- Preserve legacy continuation claims while exposing only a derived managed
-- grant flag to the trusted runner; callers cannot select the strictness.
alter function public.market_claim_daily_continuation()rename to market_claim_daily_continuation_before_publication;
revoke all on function public.market_claim_daily_continuation_before_publication() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_claim_daily_continuation()returns table(trade_date date,slot text,token uuid,publication_required boolean)language plpgsql security definer set search_path=''as $$
declare r record;i public.market_publication_imports;rev bigint;
begin
 loop
  select c.*into r from public.market_claim_daily_continuation_before_publication()c;
  if not found then return;end if;
  select *into i from public.market_publication_imports x where x.trade_date=r.trade_date and x.slot=r.slot and x.active;
  if not found then
   -- Legacy work has no publication authority. Retire its exact rotated token
   -- without changing retained documents, source counters or verified prices.
   update public.market_scheduler_claims q set status='expired'where q.market='NGX'and q.trade_date=r.trade_date and q.slot=r.slot and q.lease_token=r.token and q.status='running';continue;
  else
   select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
   if not found or rev<>i.collection_revision or i.completion_deadline<=clock_timestamp()or(not i.coverpage_only and i.summary_deadline<=clock_timestamp()and not public.market_publication_retained_summary(i.trade_date))then
    -- Retire obsolete work; never renew a stopped worker's data authority.
    update public.market_scheduler_claims q set status='expired'where q.market='NGX'and q.trade_date=r.trade_date and q.slot=r.slot and q.lease_token=r.token and q.status='running';continue;
   end if;
  end if;
  return query select r.trade_date,r.slot,r.token,true;return;
 end loop;
end$$;
revoke all on function public.market_claim_daily_continuation() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_daily_continuation() to service_role;

-- Legacy checkpoints retain their exact successful-document semantics; clip
-- publication continuations/writes to their independently authorized deadline.
alter function public.market_checkpoint_daily(date,text,uuid,text)rename to market_checkpoint_daily_before_publication;
revoke all on function public.market_checkpoint_daily_before_publication(date,text,uuid,text) from public,anon,authenticated,service_role;
create function public.market_checkpoint_daily(p_date date,p_slot text,p_token uuid,p_sha text)returns boolean language plpgsql security definer set search_path=''as $$
declare i public.market_publication_imports;result boolean;
begin
 select *into i from public.market_publication_imports where trade_date=p_date and slot=p_slot and active;
 if found then
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled and revision=i.collection_revision for share;if not found or i.completion_deadline<=clock_timestamp()then return false;end if;
 end if;
 result:=public.market_checkpoint_daily_before_publication(p_date,p_slot,p_token,p_sha);
 if result and i.trade_date is not null then update public.market_daily_continuations set authorization_deadline=i.completion_deadline where trade_date=p_date and slot=p_slot;end if;return result;
end$$;

-- A reusable fence protects every existing cache/price/status/validation writer.
create function public.market_publication_write_fence(p_date date,p_slot text,p_token uuid)returns boolean language plpgsql security definer set search_path=''as $$
declare i public.market_publication_imports;
begin
 select *into i from public.market_publication_imports where trade_date=p_date and slot=p_slot and active;if not found then return true;end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled and revision=i.collection_revision for share;if not found or i.completion_deadline<=clock_timestamp()then return false;end if;
 perform 1 from public.market_scheduler_claims where market='NGX'and trade_date=p_date and slot=p_slot and lease_token=p_token and lease_expires_at>clock_timestamp()for update;return found;
end$$;


-- Retiring an ALREADY committed verified price bundle after a Stop is the
-- existing administrative status path, never permission for another data write.
create function public.market_publication_retirement_fence(p_date date,p_slot text,p_token uuid)returns boolean language plpgsql security definer set search_path=''as $$
declare i public.market_publication_imports;enabled_now boolean;rev bigint;
begin
 select *into i from public.market_publication_imports where trade_date=p_date and slot=p_slot and active;if not found then return true;end if;
 select enabled,revision into enabled_now,rev from public.market_feature_flags where name='ngx_collection_enabled'for share;
 if not found or(enabled_now and rev<>i.collection_revision)or(not enabled_now and rev<>i.collection_revision+1)or i.completion_deadline<=clock_timestamp()then return false;end if;
 perform 1 from public.market_scheduler_claims where market='NGX'and trade_date=p_date and slot=p_slot and lease_token=p_token and lease_expires_at>clock_timestamp()for update;if not found then return false;end if;
 -- Match writer ordering (flag -> claim -> prices) and prevent inserted-row
 -- phantoms as well as replacement/deletion through administrative retirement.
 lock table public.market_eod_prices in share mode;
 perform 1 from public.market_strip_bundles where trade_date=p_date and prices_complete for share;if not found then return false;end if;
 perform 1 from public.market_verified_sessions v where v.trade_date=p_date and v.row_count=(select count(*)from public.market_eod_prices e where e.market='NGX'and e.trade_date=p_date)for share;if not found then return false;end if;
 return true;
end$$;
revoke all on function public.market_publication_retirement_fence(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

alter function public.market_mark_daily_document(date,text,uuid,text,text)rename to market_mark_daily_document_before_publication;
revoke all on function public.market_mark_daily_document_before_publication(date,text,uuid,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_mark_daily_document(p_date date,p_slot text,p_token uuid,p_document text,p_status text)returns boolean language plpgsql security definer set search_path=''as $$
declare result boolean;
begin
 if not public.market_publication_write_fence(p_date,p_slot,p_token)then return false;end if;
 result:=public.market_mark_daily_document_before_publication(p_date,p_slot,p_token,p_document,p_status);
 if not public.market_publication_write_fence(p_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.market_mark_daily_document(date,text,uuid,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_mark_daily_document(date,text,uuid,text,text) to service_role;
alter function public.market_import_scheduled(date,text,uuid,jsonb,text)rename to market_import_scheduled_before_publication;
revoke all on function public.market_import_scheduled_before_publication(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_import_scheduled(p_trade_date date,p_slot text,p_token uuid,p_records jsonb,p_source_url text)returns integer language plpgsql security definer set search_path=''as $$
declare result integer;
begin
 if not public.market_publication_write_fence(p_trade_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;
 result:=public.market_import_scheduled_before_publication(p_trade_date,p_slot,p_token,p_records,p_source_url);
 if not public.market_publication_write_fence(p_trade_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.market_import_scheduled(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_import_scheduled(date,text,uuid,jsonb,text) to service_role;
alter function public.market_import_daily_bundle(date,text,uuid,jsonb,text)rename to market_import_daily_bundle_before_publication;
revoke all on function public.market_import_daily_bundle_before_publication(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_import_daily_bundle(p_trade_date date,p_slot text,p_token uuid,p_records jsonb,p_source_url text)returns integer language plpgsql security definer set search_path=''as $$
declare result integer;
begin
 if not public.market_publication_write_fence(p_trade_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;
 result:=public.market_import_daily_bundle_before_publication(p_trade_date,p_slot,p_token,p_records,p_source_url);
 if not public.market_publication_write_fence(p_trade_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.market_import_daily_bundle(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_import_daily_bundle(date,text,uuid,jsonb,text) to service_role;
alter function public.market_bundle_price_failed(date,text,uuid)rename to market_bundle_price_failed_before_publication;
revoke all on function public.market_bundle_price_failed_before_publication(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_bundle_price_failed(p_date date,p_slot text,p_token uuid)returns boolean language plpgsql security definer set search_path=''as $$
declare result boolean;
begin
 if not public.market_publication_write_fence(p_date,p_slot,p_token)then return false;end if;
 result:=public.market_bundle_price_failed_before_publication(p_date,p_slot,p_token);
 if not public.market_publication_write_fence(p_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.market_bundle_price_failed(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_bundle_price_failed(date,text,uuid) to service_role;
alter function public.market_finish_scheduler_slot(date,text,uuid,text,text)rename to market_finish_scheduler_slot_before_publication;
revoke all on function public.market_finish_scheduler_slot_before_publication(date,text,uuid,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_finish_scheduler_slot(p_trade_date date,p_slot text,p_token uuid,p_status text,p_source_url text)returns boolean language plpgsql security definer set search_path=''as $$
declare result boolean;
begin
 if not public.market_publication_write_fence(p_trade_date,p_slot,p_token)then return false;end if;
 result:=public.market_finish_scheduler_slot_before_publication(p_trade_date,p_slot,p_token,p_status,p_source_url);
 if not public.market_publication_write_fence(p_trade_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.market_finish_scheduler_slot(date,text,uuid,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_scheduler_slot(date,text,uuid,text,text) to service_role;
alter function public.market_finish_price_only_bundle(date,text,uuid)rename to market_finish_price_only_bundle_before_publication;
revoke all on function public.market_finish_price_only_bundle_before_publication(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_finish_price_only_bundle(p_date date,p_slot text,p_token uuid)returns boolean language plpgsql security definer set search_path=''as $$
declare result boolean;
begin
 if not public.market_publication_retirement_fence(p_date,p_slot,p_token)then return false;end if;
 result:=public.market_finish_price_only_bundle_before_publication(p_date,p_slot,p_token);
 if not public.market_publication_retirement_fence(p_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.market_finish_price_only_bundle(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_price_only_bundle(date,text,uuid) to service_role;
alter function public.strip_finish_ngx(date,text,uuid,jsonb,text,text)rename to strip_finish_ngx_before_publication;
revoke all on function public.strip_finish_ngx_before_publication(date,text,uuid,jsonb,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.strip_finish_ngx(p_date date,p_slot text,p_token uuid,p_records jsonb,p_sha text,p_error text default null)returns boolean language plpgsql security definer set search_path=''as $$
declare result boolean;
begin
 if not public.market_publication_write_fence(p_date,p_slot,p_token)then return false;end if;
 result:=public.strip_finish_ngx_before_publication(p_date,p_slot,p_token,p_records,p_sha,p_error);
 if not public.market_publication_write_fence(p_date,p_slot,p_token)then raise exception'Publication write fence expired';end if;return result;
end$$;
revoke all on function public.strip_finish_ngx(date,text,uuid,jsonb,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.strip_finish_ngx(date,text,uuid,jsonb,text,text) to service_role;
alter function public.market_put_ngx_document(uuid,text,text,text,text,text)rename to market_put_ngx_document_before_publication;
revoke all on function public.market_put_ngx_document_before_publication(uuid,text,text,text,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_put_ngx_document(p_token uuid,p_url text,p_body text,p_sha256 text,p_etag text,p_last_modified text)returns void language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;
 if not found or not public.market_publication_write_fence(p.trade_date,p.slot,p.lease_token)then raise exception'Publication write fence expired';end if;
 perform public.market_put_ngx_document_before_publication(p_token,p_url,p_body,p_sha256,p_etag,p_last_modified);
 if not public.market_publication_write_fence(p.trade_date,p.slot,p.lease_token)then raise exception'Publication write fence expired';end if;
end$$;
revoke all on function public.market_put_ngx_document(uuid,text,text,text,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_put_ngx_document(uuid,text,text,text,text,text) to service_role;

-- Explicit closed grants: no PUBLIC default execute and no legacy-helper bypass.
revoke all on function public.market_publication_index_url() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.market_publication_listing(text,date) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.market_activate_publication(uuid,text,jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_activate_publication(uuid,text,jsonb) to service_role;
revoke all on function public.market_claim_publication_check() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_publication_check() to service_role;
revoke all on function public.market_begin_publication_check(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_begin_publication_check(date,text,uuid) to service_role;
revoke all on function public.market_publication_policy(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.market_bind_ngx_policy(uuid,text,text,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_bind_ngx_policy(uuid,text,text,boolean) to service_role;
revoke all on function public.market_admit_ngx_request(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_admit_ngx_request(uuid) to service_role;
revoke all on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_publication_check(date,text,uuid,text,text,text,text,text,integer,boolean) to service_role;
revoke all on function public.market_claim_published_import() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_claim_published_import() to service_role;
revoke all on function public.market_checkpoint_daily(date,text,uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_checkpoint_daily(date,text,uuid,text) to service_role;
revoke all on function public.market_publication_write_fence(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.market_mark_daily_document(date,text,uuid,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_mark_daily_document(date,text,uuid,text,text) to service_role;
revoke all on function public.market_import_scheduled(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_import_scheduled(date,text,uuid,jsonb,text) to service_role;
revoke all on function public.market_import_daily_bundle(date,text,uuid,jsonb,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_import_daily_bundle(date,text,uuid,jsonb,text) to service_role;
revoke all on function public.market_bundle_price_failed(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_bundle_price_failed(date,text,uuid) to service_role;
revoke all on function public.market_finish_scheduler_slot(date,text,uuid,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_scheduler_slot(date,text,uuid,text,text) to service_role;
revoke all on function public.market_finish_price_only_bundle(date,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_finish_price_only_bundle(date,text,uuid) to service_role;
revoke all on function public.strip_finish_ngx(date,text,uuid,jsonb,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.strip_finish_ngx(date,text,uuid,jsonb,text,text) to service_role;
revoke all on function public.market_put_ngx_document(uuid,text,text,text,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_put_ngx_document(uuid,text,text,text,text,text) to service_role;

-- Standard API schema refresh; no operator-only post-deploy RPC fixup.
-- Preserve the fixed missed-execution monitor: actual completed lookup proof
-- counts only for its exact old monitored date/slot, never as verified prices.
grant select(trade_date,slot,requests_used,request_id,status,observed_at,http_status,body_sha256,error_category) on public.market_publication_checks to ngx_missed_monitor;
grant select(id,trade_date,slot,kind,document,started_at) on public.market_ngx_request_history to ngx_missed_monitor;
create policy monitor_publication_execution on public.market_publication_checks for select to ngx_missed_monitor using(requests_used=1 and status in('awaiting_publication','published','failed','blocked_source'));
create policy monitor_publication_source_start on public.market_ngx_request_history for select to ngx_missed_monitor using(kind='publication'and document='publication_index');
create or replace function public.market_detect_missed_runs(p_now timestamptz default clock_timestamp()) returns integer
language plpgsql security invoker set search_path='' as $$
declare start_time timestamptz; dayrow record; notice_date date; inserted integer:=0;
begin
 select enabled_changed_at into start_time from public.market_feature_flags
  where name='ngx_collection_enabled' and enabled;
 if start_time is null then return 0; end if;
 for dayrow in
  select c.calendar_date
  from public.market_calendar c
  where c.market='NGX' and c.is_trading_day
    and c.calendar_date >= (start_time at time zone 'Africa/Lagos')::date
    and c.calendar_date <= (p_now at time zone 'Africa/Lagos')::date
    and (c.calendar_date < (p_now at time zone 'Africa/Lagos')::date or (p_now at time zone 'Africa/Lagos')::time >= time '19:10')
    and exists (
      select 1 from (values ('16:30',time '16:30'),('17:00',time '17:00'),('18:00',time '18:00')) as target(slot,slot_time)
      where ((c.calendar_date + target.slot_time) at time zone 'Africa/Lagos') >= start_time
        and not exists(select 1 from public.market_scheduler_claims k
          where k.market='NGX' and k.trade_date=c.calendar_date and k.slot=target.slot
            and (k.status in ('success','failed','no_session') or (k.status='running' and k.lease_expires_at>p_now)))
        and not exists(select 1 from public.market_publication_checks q join public.market_ngx_request_history h on h.id=q.request_id
          where q.trade_date=c.calendar_date and q.slot=target.slot and q.requests_used=1
            and h.trade_date=q.trade_date and h.slot=q.slot and h.kind='publication'and h.document='publication_index'
            and ((q.status in('awaiting_publication','published')and q.observed_at>=h.started_at and q.http_status in(200,304)and q.body_sha256 is not null)
              or(q.status in('failed','blocked_source')and q.error_category is not null)))
        and not exists(select 1 from public.market_scheduler_claims k where k.market='NGX' and k.trade_date=c.calendar_date and k.status='success' and k.slot<target.slot)
    )
 loop
  notice_date:=null;
  insert into public.market_missed_run_notices(trade_date) values(dayrow.calendar_date) on conflict do nothing returning trade_date into notice_date;
  if notice_date is not null then
   insert into public.app_operational_alerts(kind,detail) values('job_failed','A scheduled NGX price job did not run. Check scheduler logs.');
   inserted:=inserted+1;
  end if;
 end loop;
 return inserted;
end $$;

notify pgrst,'reload schema';
