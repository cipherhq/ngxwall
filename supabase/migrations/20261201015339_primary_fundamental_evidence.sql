-- C v3. Earlier C proposals were never installed/activated/admitted. The
-- original twelve logical slots are immutable; only these seven are active.
create table public.primary_operation(
 singleton boolean primary key default true check(singleton),id uuid not null unique default gen_random_uuid(),manifest_version text not null default 'data-primary-fundamentals-v3'check(manifest_version='data-primary-fundamentals-v3'),
 activated_at timestamptz,authorized_by uuid references auth.users(id),enabled boolean not null default false,revision bigint not null default 0,
 check((activated_at is null)=(authorized_by is null)),check(not enabled or activated_at is not null)
);
insert into public.primary_operation(singleton)values(true);
create table public.primary_targets(
 id text primary key,slot integer not null unique check(slot between 1 and 12),symbol text check(symbol in('GTCO','ZENITHBANK')),purpose text not null,source_url text unique,active boolean not null,
 status text not null check(status in('disabled','pending','running','received','failed')),attempts integer not null default 0 check(attempts between 0 and 1),offline_checks integer not null default 0 check(offline_checks between 0 and 2),cache_only boolean not null default false,
 lease_token uuid,started_at timestamptz,expires_at timestamptz,run_revision bigint,source_revision bigint,due_at timestamptz not null default clock_timestamp(),reason text,
 check(active=(source_url is not null)),check(active=(symbol is not null)),check(active or(status='disabled'and attempts=0 and offline_checks=0)),check(status<>'running'or(lease_token is not null and expires_at is not null))
);
create index primary_target_due on public.primary_targets(slot)where active and status in('pending','running');
create table public.primary_manifest_history(version text primary key,manifest jsonb not null,sha256 text not null check(sha256~'^[0-9a-f]{64}$'),installed_at timestamptz not null default clock_timestamp(),deployment_state text not null check(deployment_state in('historical_spec_only','current_disabled_install')));
create table public.primary_policy_bindings(request_id uuid primary key,target_id text not null references public.primary_targets(id),run_revision bigint not null,source_revision bigint not null,source_url text not null,policy_date date not null,policy_sha256 text not null check(policy_sha256~'^[0-9a-f]{64}$'),allowed boolean not null,checked_at timestamptz not null default clock_timestamp());
create table public.primary_source_attempts(request_id uuid primary key,target_id text not null unique references public.primary_targets(id),started_at timestamptz not null,run_revision bigint not null,source_revision bigint not null,policy_date date not null,policy_sha256 text not null,policy_body_base64 text not null,policy_not_published boolean not null);
-- Expected hashes below are transfer-integrity markers after complete HTTP,
-- not retained-source receipt hashes. Only seal verifies retained bytes.
create table public.primary_capture_intents(target_id text primary key references public.primary_targets(id),request_id uuid not null unique references public.primary_source_attempts(request_id),expected_sha256 text not null check(expected_sha256~'^[0-9a-f]{64}$'),expected_bytes integer not null check(expected_bytes between 5 and 41943040),http_status integer not null check(http_status=200),media_type text not null check(media_type='application/pdf'),http_started_at timestamptz not null,http_completed_at timestamptz not null,recorded_at timestamptz not null default clock_timestamp(),check(http_completed_at>=http_started_at));
create table public.primary_capture_chunks(target_id text not null references public.primary_capture_intents(target_id),sequence integer not null check(sequence between 1 and 40),body_base64 text not null check(length(body_base64)<=1398104 and body_base64~'^[A-Za-z0-9+/]+={0,2}$'),bytes integer not null check(bytes between 1 and 1048576),sha256 text not null check(sha256~'^[0-9a-f]{64}$'),recorded_at timestamptz not null default clock_timestamp(),primary key(target_id,sequence));
create table public.primary_source_receipts(target_id text primary key references public.primary_capture_intents(target_id),request_id uuid not null unique references public.primary_source_attempts(request_id),source_url text not null,body_sha256 text not null check(body_sha256~'^[0-9a-f]{64}$'),bytes integer not null check(bytes between 5 and 41943040),media_type text not null check(media_type='application/pdf'),http_status integer not null check(http_status=200),http_started_at timestamptz not null,http_completed_at timestamptz not null,retained_at timestamptz not null default clock_timestamp());
create table public.primary_source_validations(target_id text primary key references public.primary_source_receipts(target_id),body_sha256 text not null check(body_sha256~'^[0-9a-f]{64}$'),valid boolean not null,pages integer check(pages between 1 and 400),reason text,validated_at timestamptz not null default clock_timestamp(),check(not valid or(pages is not null and reason is null)));
create table public.primary_events(id uuid primary key default gen_random_uuid(),target_id text references public.primary_targets(id),actor uuid references auth.users(id),kind text not null,reason text,http_status integer check(http_status between 100 and 599),recorded_at timestamptz not null default clock_timestamp());
-- The legacy policy URL table/predicate remain DownloadsContent-only.
alter table public.market_ngx_request_permits add column primary_target text references public.primary_targets(id);
alter table public.market_ngx_request_permits add column primary_revision bigint;
alter table public.market_ngx_request_permits drop constraint market_ngx_request_permits_history_step_check;
alter table public.market_ngx_request_permits add constraint market_ngx_request_permits_history_step_check check(history_step in('summary','shares','coverpage','robots','disclosure'));
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_document_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_document_check check(document in('summary','shares','coverpage','robots','disclosure'));
alter table public.market_ngx_request_history drop constraint market_ngx_request_history_kind_check;
alter table public.market_ngx_request_history add constraint market_ngx_request_history_kind_check check(kind in('daily','history','bootstrap','policy','recovery','primary'));

create function public.primary_immutable()returns trigger language plpgsql set search_path=''as $$begin raise exception'Primary evidence is append only';end$$;
create function public.primary_manifest_guard()returns trigger language plpgsql set search_path=''as $$
begin
 if TG_OP<>'UPDATE'then raise exception'Frozen primary manifest';end if;
 if TG_TABLE_NAME='primary_operation'then
  if(new.singleton,new.id,new.manifest_version)is distinct from(old.singleton,old.id,old.manifest_version)or(old.activated_at is not null and(new.activated_at,new.authorized_by)is distinct from(old.activated_at,old.authorized_by))or new.revision<old.revision then raise exception'Frozen primary operation';end if;
 else
  if(new.id,new.slot,new.symbol,new.purpose,new.source_url,new.active)is distinct from(old.id,old.slot,old.symbol,old.purpose,old.source_url,old.active)or new.attempts<old.attempts or new.offline_checks<old.offline_checks then raise exception'Frozen primary target';end if;
  if old.status='running'and new.status='running'and new.lease_token=old.lease_token and(new.cache_only,new.source_revision,new.run_revision)is distinct from(old.cache_only,old.source_revision,old.run_revision)then raise exception'Frozen primary capability';end if;
 end if;return new;
end$$;
create trigger primary_operation_frozen before update or delete on public.primary_operation for each row execute function public.primary_manifest_guard();
create trigger primary_targets_frozen before update or delete on public.primary_targets for each row execute function public.primary_manifest_guard();
create trigger primary_operation_no_truncate before truncate on public.primary_operation for each statement execute function public.primary_immutable();
create trigger primary_targets_no_truncate before truncate on public.primary_targets for each statement execute function public.primary_immutable();
create function public.primary_set_operation(p_owner uuid,p_enabled boolean)returns uuid language plpgsql security definer set search_path=''as $$
declare r public.primary_operation;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'for share;
 perform 1 from public.app_allowlist where user_id=p_owner and role='owner'and status='active'for share;if not found or p_enabled is null then raise exception'Owner required';end if;
 select *into r from public.primary_operation where singleton for update;
 if r.authorized_by is not null and r.authorized_by<>p_owner then raise exception'Authorizing owner required';end if;
 if r.enabled=p_enabled and(r.activated_at is not null or not p_enabled)then return r.id;end if;
 update public.primary_operation set activated_at=coalesce(activated_at,clock_timestamp()),authorized_by=coalesce(authorized_by,p_owner),enabled=p_enabled,revision=revision+1 where singleton;
 insert into public.primary_events(actor,kind)values(p_owner,case when p_enabled then case when r.activated_at is null then'started'else'resumed'end else'stopped'end);
 return r.id;
end$$;
create function public.primary_live(p_target text,p_token uuid)returns public.primary_targets language plpgsql security definer set search_path=''as $$
declare t public.primary_targets; rev bigint; run_rev bigint;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then raise exception'Primary source stopped';end if;
 select r.revision into run_rev from public.primary_operation r join public.app_allowlist a on a.user_id=r.authorized_by and a.role='owner'and a.status='active'where r.singleton and r.enabled and r.activated_at is not null for share of r,a;if not found then raise exception'Primary operation unavailable';end if;
 select *into t from public.primary_targets where id=p_target and active and status='running'and lease_token=p_token and expires_at>clock_timestamp()and source_revision=rev and run_revision=run_rev for update;if not found then raise exception'Primary claim expired';end if;return t;
end$$;
create function public.primary_claim()returns setof public.primary_targets language plpgsql security definer set search_path=''as $$
declare t public.primary_targets; rev bigint; run_rev bigint; offline boolean:=false;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found then return;end if;
 select r.revision into run_rev from public.primary_operation r join public.app_allowlist a on a.user_id=r.authorized_by and a.role='owner'and a.status='active'where r.singleton and r.enabled and r.activated_at is not null for share of r,a;if not found then return;end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('primary-acquisition-order',0));
 select *into t from public.primary_targets where active and status in('pending','running')order by slot limit 1 for update;
 if not found or t.due_at>clock_timestamp()or(t.status='running'and t.expires_at>clock_timestamp())then return;end if;
 if t.attempts=0 and(exists(select 1 from public.market_ngx_request_clock where singleton and(cooldown_until>clock_timestamp()or last_started_at>clock_timestamp()-interval'10 seconds'))or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>clock_timestamp()))then return;end if;
 if t.attempts=1 then
  if not exists(select 1 from public.primary_capture_intents where target_id=t.id)or t.offline_checks>=2 then
   update public.primary_targets set status='failed',reason=case when t.offline_checks>=2 then'offline_validation_exhausted'else coalesce((select reason from public.primary_events where target_id=t.id and kind='source_response'order by recorded_at desc,id desc limit 1),'request_unconfirmed')end,lease_token=null where id=t.id;
   insert into public.primary_events(target_id,kind,reason)values(t.id,'failed',case when t.offline_checks>=2 then'offline_validation_exhausted'else coalesce((select reason from public.primary_events where target_id=t.id and kind='source_response'order by recorded_at desc,id desc limit 1),'request_unconfirmed')end);return;
  end if;
  update public.primary_targets set offline_checks=offline_checks+1 where id=t.id;offline:=true;
 end if;
 update public.primary_targets set status='running',lease_token=gen_random_uuid(),started_at=clock_timestamp(),expires_at=clock_timestamp()+interval'90 seconds',source_revision=rev,run_revision=run_rev,cache_only=offline,reason=null where id=t.id returning *into t;return next t;
end$$;
create function public.primary_defer(p_target text,p_token uuid,p_reason text)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;due timestamptz;
begin
 t:=public.primary_live(p_target,p_token);if p_reason not in('policy_unavailable','deferred','pacing')or t.cache_only then raise exception'Invalid primary defer';end if;
 select greatest(clock_timestamp()+make_interval(secs=>case when p_reason='policy_unavailable'then 300 else 10 end),coalesce(last_started_at+interval'10 seconds',clock_timestamp()),coalesce(cooldown_until,clock_timestamp()))into due from public.market_ngx_request_clock where singleton;
 update public.primary_targets set status='pending',lease_token=null,reason=p_reason,due_at=due where id=p_target;return true;
end$$;
create function public.primary_begin_request(p_target text,p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;p uuid;
begin
 t:=public.primary_live(p_target,p_token);if t.cache_only or t.attempts<>0 then return null;end if;
 insert into public.market_ngx_request_permits(trade_date,slot,lease_token,expires_at,history_step,primary_target,primary_revision)values((clock_timestamp()at time zone'Africa/Lagos')::date,'primary',p_token,t.expires_at,'disclosure',p_target,t.run_revision)returning id into p;return p;
end$$;

insert into public.primary_targets(id,slot,symbol,purpose,source_url,active,status)values
('C-G1',1,'GTCO','GTCO Q3 2026 full financial statements, replacing the former Q3 CDN URL','https://doclib.ngxgroup.com/Financial_NewsDocs/48178_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf',true,'pending'),
('C-G2',2,'GTCO','GTCO FY2025 full financial statements, replacing the former FY2025 CDN URL','https://doclib.ngxgroup.com/Financial_NewsDocs/46482_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_5_-_FINANCIAL_STATEMENT_FOR_2025_FINANCIAL_STATEMENTS_MARCH_2026.pdf',true,'pending'),
('C-G3',6,'GTCO','GTCO fifth AGM resolutions','https://doclib.ngxgroup.com/Financial_NewsDocs/46908_GUARANTY_TRUST_HOLDING_COMPANY_PLC-RESOLUTIONS_FROM_THE_FIFTH_ANNUAL_GENERAL_MEETING_CORPORATE_ACTIONS_MAY_2026.pdf',true,'pending'),
('C-G4',7,'GTCO','GTCO interim-dividend corporate announcement','https://doclib.ngxgroup.com/Financial_NewsDocs/47959_GUARANTY_TRUST_HOLDING_COMPANY_PLC-2026_INTERIM_DIVIDEND_-_CORPORATE_ANNOUNCEMENT__CORPORATE_ACTIONS_SEPTEMBER_2026.pdf',true,'pending'),
('C-Z1',3,'ZENITHBANK','Zenith Q3 2026 financial statements','https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf',true,'pending'),
('C-Z2',4,'ZENITHBANK','Zenith Q2 2026 financial statements','https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf',true,'pending'),
('C-Z3',5,'ZENITHBANK','Zenith corporate-action announcement','https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf',true,'pending'),
('C-U1',8,null,'Disabled unused lifetime slot',null,false,'disabled'),
('C-U2',9,null,'Disabled unused lifetime slot',null,false,'disabled'),
('C-U3',10,null,'Disabled unused lifetime slot',null,false,'disabled'),
('C-U4',11,null,'Disabled unused lifetime slot',null,false,'disabled'),
('C-U5',12,null,'Disabled unused lifetime slot',null,false,'disabled');
alter table public.market_ngx_request_permits add constraint primary_permit_kind check((slot='primary'and primary_target is not null and primary_revision is not null and history_step='disclosure')or(slot<>'primary'and primary_target is null and primary_revision is null));
create function public.primary_uri_octets(p_value text)returns text language plpgsql immutable set search_path=''as $$
declare result text:='';i integer:=1;c text;n integer;
begin
 while i<=length(p_value)loop c:=substr(p_value,i,1);if c='%'then if substr(p_value,i+1,2)!~'^[0-9a-fA-F]{2}$'then return null;end if;n:=get_byte(decode(substr(p_value,i+1,2),'hex'),0);if n between 32 and 126 and chr(greatest(1,n))~'^[A-Za-z0-9._~-]$'then result:=result||chr(n);else result:=result||upper(substr(p_value,i,3));end if;i:=i+3;else result:=result||c;i:=i+1;end if;end loop;return result;
exception when data_exception then return null;end$$;
-- Same identified-agent groups, longest octet rule/allow tie and <=10s delay
-- semantics as robotsAllows; NULL means malformed/unknown, not source denial.
create function public.primary_robots_allows(p_body text,p_not_published boolean,p_url text)returns boolean language plpgsql immutable set search_path=''as $$
declare groups jsonb:='[]';agents jsonb:='[]';rules jsonb:='[]';delays jsonb:='[]';seen boolean:=false;raw text;line text;m text[];key text;value text;g jsonb;a jsonb;r jsonb;delay jsonb;score integer;best_score integer:=-1;best integer:=-1;allowed boolean:=true;path text;target text;pattern text;c text;i integer;
begin
 if p_not_published is null then return null;end if;
 if p_not_published then if p_body=''then return true;else return null;end if;end if;
 if p_body is null or length(p_body)=0 or length(p_body)>300000 or p_body~'^\s*<'then return null;end if;
 foreach raw in array regexp_split_to_array(p_body,E'\r?\n')loop
  line:=btrim(split_part(raw,'#',1));if line=''then continue;end if;m:=regexp_match(line,'^([a-z-]+)\s*:\s*(.*?)\s*$','i');if m is null then return null;end if;key:=lower(m[1]);value:=m[2];
  if key='user-agent'then
   if value!~'^(\*|[A-Za-z0-9_-]+)$'then return null;end if;
   if seen then groups:=groups||jsonb_build_array(jsonb_build_object('agents',agents,'rules',rules,'delays',delays));agents:='[]';rules:='[]';delays:='[]';seen:=false;end if;agents:=agents||to_jsonb(lower(value));
  elsif key in('allow','disallow')then
   if jsonb_array_length(agents)=0 then return null;end if;seen:=true;
   if value<>''then if left(value,1)<>'/'or length(value)>4096 or value~'[[:space:][:cntrl:]]'or value~'%(?![0-9a-fA-F]{2})'then return null;end if;rules:=rules||jsonb_build_array(jsonb_build_object('path',value,'allow',key='allow'));end if;
  elsif key='crawl-delay'then
   if jsonb_array_length(agents)=0 or value!~'^[0-9]+([.][0-9]+)?$'then return null;end if;seen:=true;delays:=delays||to_jsonb(value);
  end if;
 end loop;
 if jsonb_array_length(groups)>500 then return null;end if;
 if jsonb_array_length(agents)>0 then groups:=groups||jsonb_build_array(jsonb_build_object('agents',agents,'rules',rules,'delays',delays));end if;if jsonb_array_length(groups)=0 then return null;end if;
 for g in select x from jsonb_array_elements(groups)x loop
  score:=-1;for a in select x from jsonb_array_elements(g->'agents')x loop if a#>>'{}'<>'*'and strpos('ngxwall-research',a#>>'{}')>0 then score:=greatest(score,length(a#>>'{}'));end if;end loop;best_score:=greatest(best_score,score);
 end loop;
 target:=public.primary_uri_octets(substr(p_url,length('https://doclib.ngxgroup.com')+1));if target is null then return null;end if;
 for g in select x from jsonb_array_elements(groups)x loop
  score:=-1;for a in select x from jsonb_array_elements(g->'agents')x loop if a#>>'{}'<>'*'and strpos('ngxwall-research',a#>>'{}')>0 then score:=greatest(score,length(a#>>'{}'));end if;end loop;
  if(best_score>=0 and score<>best_score)or(best_score<0 and not(g->'agents'@>'["*"]'::jsonb))then continue;end if;
  for delay in select x from jsonb_array_elements(g->'delays')x loop if(delay#>>'{}')::numeric>10 then return null;end if;end loop;
  for r in select x from jsonb_array_elements(g->'rules')x loop
   path:=public.primary_uri_octets(r->>'path');if path is null then return null;end if;pattern:='^';
   for i in 1..length(path)loop c:=substr(path,i,1);if c='*'then pattern:=pattern||'.*';elsif c='$'and i=length(path)then pattern:=pattern||'$';elsif strpos(E'.+?^${}()|[]\\',c)>0 then pattern:=pattern||E'\\'||c;else pattern:=pattern||c;end if;end loop;
   if target~pattern and(length(path)>best or(length(path)=best and(r->>'allow')::boolean))then best:=length(path);allowed:=(r->>'allow')::boolean;end if;
  end loop;
 end loop;return allowed;
exception when data_exception then return null;end$$;
create function public.primary_current_policy(p_url text,p_sha text)returns boolean language plpgsql security definer set search_path=''as $$
declare j public.market_ngx_policy_jobs;c public.market_ngx_policy_cache;body bytea;
begin
 if not exists(select 1 from public.primary_targets where active and source_url=p_url)then return null;end if;
 select *into j from public.market_ngx_policy_jobs where policy_date=(clock_timestamp()at time zone'Africa/Lagos')::date and status='ready'and body_sha256=p_sha for share;if not found then return null;end if;
 select *into c from public.market_ngx_policy_cache where singleton and body_sha256=p_sha and not_published=j.not_published for share;if not found then return null;end if;
 body:=decode(c.body_base64,'base64');if octet_length(body)>300000 or encode(sha256(body),'hex')<>p_sha then return null;end if;
 return public.primary_robots_allows(convert_from(body,'UTF8'),c.not_published,p_url);
exception when data_exception then return null;end$$;
alter function public.market_bind_ngx_policy(uuid,text,text,boolean)rename to market_bind_ngx_policy_before_primary;
revoke all on function public.market_bind_ngx_policy_before_primary(uuid,text,text,boolean)from public,anon,authenticated,service_role;
create function public.market_bind_ngx_policy(p_token uuid,p_url text,p_sha256 text,p_allowed boolean)returns boolean language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;t public.primary_targets;decision boolean;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return false;end if;
 if p.slot<>'primary'then return public.market_bind_ngx_policy_before_primary(p_token,p_url,p_sha256,p_allowed);end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;if not found then return false;end if;
 t:=public.primary_live(p.primary_target,p.lease_token);
 if t.cache_only or t.attempts<>0 or p.requests_made<>0 or p.stopping or p.expires_at<=clock_timestamp()or p.primary_revision<>t.run_revision or p_url is distinct from t.source_url or p_allowed is null then return false;end if;
 decision:=public.primary_current_policy(p_url,p_sha256);if decision is null then return false;end if;
 insert into public.primary_policy_bindings(request_id,target_id,run_revision,source_revision,source_url,policy_date,policy_sha256,allowed)values(p_token,t.id,t.run_revision,t.source_revision,p_url,(clock_timestamp()at time zone'Africa/Lagos')::date,p_sha256,decision and p_allowed)on conflict do nothing;
 if not decision or not p_allowed then
  if not decision then perform public.market_set_ngx_collection(false);insert into public.primary_events(target_id,kind,reason)values(t.id,'policy_denied','robots_disallowed');end if;return false;
 end if;
 if not exists(select 1 from public.primary_policy_bindings where request_id=p_token and target_id=t.id and source_url=p_url and policy_sha256=p_sha256 and run_revision=t.run_revision and source_revision=t.source_revision and allowed)then return false;end if;
 update public.market_ngx_request_permits set policy_date=(clock_timestamp()at time zone'Africa/Lagos')::date,policy_url=p_url,policy_sha256=p_sha256 where id=p_token and requests_made=0 and not stopping and expires_at>clock_timestamp();return found;
end$$;
alter function public.market_admit_ngx_request(uuid)rename to market_admit_ngx_request_before_primary;
revoke all on function public.market_admit_ngx_request_before_primary(uuid)from public,anon,authenticated,service_role;
create function public.market_admit_ngx_request(p_token uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;t public.primary_targets;policy_cache public.market_ngx_policy_cache;now_at timestamptz;last_at timestamptz;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return null;end if;
 if p.slot<>'primary'then return public.market_admit_ngx_request_before_primary(p_token);end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for update;if not found then return null;end if;
 select last_started_at into last_at from public.market_ngx_request_clock where singleton for update;now_at:=clock_timestamp();
 if last_at>now_at-interval'10 seconds'or exists(select 1 from public.market_ngx_request_clock where singleton and cooldown_until>now_at)or exists(select 1 from public.market_ngx_request_permits where requests_made=1 and expires_at>now_at)then return null;end if;
 if exists(select 1 from public.market_daily_continuations c join public.market_scheduler_claims s using(market,trade_date,slot)where s.status='running'and c.due_at<=now_at and c.authorization_deadline>now_at)then return null;end if;
 select *into p from public.market_ngx_request_permits where id=p_token and slot='primary'and not stopping and requests_made=0 and expires_at>now_at;if not found then return null;end if;
 begin t:=public.primary_live(p.primary_target,p.lease_token);exception when raise_exception then return null;end;
 if t.cache_only or t.attempts<>0 or p.primary_revision<>t.run_revision or p.history_step<>'disclosure'or p.policy_url is distinct from t.source_url or p.policy_date is distinct from(now_at at time zone'Africa/Lagos')::date then return null;end if;
 if not exists(select 1 from public.primary_policy_bindings where request_id=p_token and target_id=t.id and source_url=t.source_url and run_revision=t.run_revision and source_revision=t.source_revision and policy_sha256=p.policy_sha256 and policy_date=p.policy_date and allowed)or public.primary_current_policy(t.source_url,p.policy_sha256)is distinct from true or(select count(*)from public.primary_source_attempts)>=12 then return null;end if;
 select *into policy_cache from public.market_ngx_policy_cache where singleton for share;
 update public.primary_targets set attempts=attempts+1 where id=t.id and attempts=0;if not found then return null;end if;
 now_at:=clock_timestamp();update public.market_ngx_request_permits set request_started_at=now_at,requests_made=1 where id=p_token and requests_made=0 and not stopping and expires_at>now_at;
 if not found or t.expires_at<=now_at then raise exception'Primary admission fence changed';end if;
 update public.market_ngx_request_clock set last_started_at=now_at where singleton;
 insert into public.market_ngx_request_history(id,started_at,trade_date,document,kind,slot)values(p_token,now_at,p.trade_date,'disclosure','primary','primary');
 insert into public.primary_source_attempts values(p_token,t.id,now_at,t.run_revision,t.source_revision,p.policy_date,p.policy_sha256,policy_cache.body_base64,policy_cache.not_published);return p_token;
end$$;
alter function public.market_admit_ngx_document(uuid,text)rename to market_admit_ngx_document_before_primary;
revoke all on function public.market_admit_ngx_document_before_primary(uuid,text)from public,anon,authenticated,service_role;
create function public.market_admit_ngx_document(p_token uuid,p_url text)returns uuid language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return null;end if;
 if p.slot<>'primary'then return public.market_admit_ngx_document_before_primary(p_token,p_url);end if;
 if p.policy_url is distinct from p_url or not exists(select 1 from public.primary_targets where id=p.primary_target and active and source_url=p_url)then return null;end if;return public.market_admit_ngx_request(p_token);
end$$;
alter function public.market_put_ngx_document(uuid,text,text,text,text,text)rename to market_put_ngx_document_before_primary;
revoke all on function public.market_put_ngx_document_before_primary(uuid,text,text,text,text,text)from public,anon,authenticated,service_role;
create function public.market_put_ngx_document(p_token uuid,p_url text,p_body text,p_sha256 text,p_etag text,p_last_modified text)returns void language plpgsql security definer set search_path=''as $$
begin
 if exists(select 1 from public.market_ngx_request_permits where id=p_token and slot='primary')then raise exception'Use fenced primary chunk capture';end if;
 perform public.market_put_ngx_document_before_primary(p_token,p_url,p_body,p_sha256,p_etag,p_last_modified);
end$$;
alter function public.market_ngx_throttle(uuid,integer)rename to market_ngx_throttle_before_primary;
revoke all on function public.market_ngx_throttle_before_primary(uuid,integer)from public,anon,authenticated,service_role;
create function public.market_ngx_throttle(p_token uuid,p_seconds integer)returns boolean language plpgsql security definer set search_path=''as $$
declare p public.market_ngx_request_permits;t public.primary_targets;
begin
 select *into p from public.market_ngx_request_permits where id=p_token;if not found then return false;end if;
 if p.slot<>'primary'then return public.market_ngx_throttle_before_primary(p_token,p_seconds);end if;
 if p_seconds is null or p_seconds not between 1 and 604800 then raise exception'Invalid throttle interval';end if;
 begin t:=public.primary_live(p.primary_target,p.lease_token);exception when raise_exception then return false;end;
 perform 1 from public.market_ngx_request_permits where id=p_token and slot='primary'and requests_made=1 and not stopping and expires_at>clock_timestamp()for share;if not found or p.primary_revision<>t.run_revision or not exists(select 1 from public.primary_source_attempts where request_id=p_token and target_id=t.id)then return false;end if;
 update public.market_ngx_request_clock set cooldown_until=greatest(coalesce(cooldown_until,clock_timestamp()),clock_timestamp()+make_interval(secs=>p_seconds))where singleton;
 if t.expires_at<=clock_timestamp()then raise exception'Primary claim expired';end if;return true;
end$$;
-- market_end_ngx_request already deletes only its exact UUID for every slot;
-- shared Stop marks every slot stopping and its reviewed source revision fence
-- invalidates C claims. Neither helper needs a new bypass or duplicated clock.
create function public.primary_capture_open(p_target text,p_token uuid,p_request uuid,p_sha text,p_bytes integer,p_status integer,p_media text,p_started timestamptz,p_completed timestamptz)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;i public.primary_capture_intents;
begin
 t:=public.primary_live(p_target,p_token);
 if t.cache_only or t.attempts<>1 or p_sha is null or p_sha!~'^[0-9a-f]{64}$'or p_bytes is null or p_bytes not between 5 and 41943040 or p_status is distinct from 200 or p_media is distinct from'application/pdf'or p_started is null or p_completed is null or p_started>p_completed or p_completed>clock_timestamp()then raise exception'Invalid capture marker';end if;
 perform 1 from public.market_ngx_request_permits p join public.primary_source_attempts a on a.request_id=p.id and a.target_id=t.id where p.id=p_request and p.slot='primary'and p.primary_target=t.id and p.lease_token=p_token and p.primary_revision=t.run_revision and p.requests_made=1 and not p.stopping and p.expires_at>clock_timestamp()for share of p;if not found then raise exception'Primary capture permit expired';end if;
 select *into i from public.primary_capture_intents where target_id=t.id;
 if found then if(i.request_id,i.expected_sha256,i.expected_bytes,i.http_status,i.media_type,i.http_started_at,i.http_completed_at)is distinct from(p_request,p_sha,p_bytes,p_status,p_media,p_started,p_completed)then raise exception'Capture marker conflict';end if;return true;end if;
 insert into public.primary_capture_intents(target_id,request_id,expected_sha256,expected_bytes,http_status,media_type,http_started_at,http_completed_at)values(t.id,p_request,p_sha,p_bytes,p_status,p_media,p_started,p_completed);
 if t.expires_at<=clock_timestamp()then raise exception'Primary claim expired';end if;return true;
end$$;
create function public.primary_capture_chunk(p_target text,p_token uuid,p_request uuid,p_sequence integer,p_body text,p_sha text)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;i public.primary_capture_intents;c public.primary_capture_chunks;b bytea;
begin
 t:=public.primary_live(p_target,p_token);
 if t.cache_only or p_sequence is null or p_sequence not between 1 and 40 or p_body is null or length(p_body)>1398104 or p_body!~'^[A-Za-z0-9+/]+={0,2}$'then raise exception'Invalid capture chunk';end if;
 select *into i from public.primary_capture_intents where target_id=t.id and request_id=p_request;if not found then raise exception'Capture marker missing';end if;
 perform 1 from public.market_ngx_request_permits where id=p_request and slot='primary'and primary_target=t.id and lease_token=p_token and primary_revision=t.run_revision and requests_made=1 and not stopping and expires_at>clock_timestamp()for share;if not found then raise exception'Primary capture permit expired';end if;
 b:=decode(p_body,'base64');if octet_length(b)not between 1 and 1048576 or p_sha is null or encode(sha256(b),'hex')<>p_sha then raise exception'Invalid capture chunk hash';end if;
 select *into c from public.primary_capture_chunks where target_id=t.id and sequence=p_sequence;
 if found then if c.body_base64<>p_body or c.sha256<>p_sha then raise exception'Capture chunk conflict';end if;return true;end if;
 if coalesce((select sum(bytes)from public.primary_capture_chunks where target_id=t.id),0)+octet_length(b)>i.expected_bytes or p_sequence>ceil(i.expected_bytes::numeric/1048576)then raise exception'Capture size exceeded';end if;
 insert into public.primary_capture_chunks(target_id,sequence,body_base64,bytes,sha256)values(t.id,p_sequence,p_body,octet_length(b),p_sha);
 if t.expires_at<=clock_timestamp()then raise exception'Primary claim expired';end if;return true;
end$$;
create function public.primary_capture_seal(p_target text,p_token uuid)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;i public.primary_capture_intents;r public.primary_source_receipts;b bytea;n integer;max_sequence integer;total integer;actual_sha text;
begin
 t:=public.primary_live(p_target,p_token);
 select *into i from public.primary_capture_intents where target_id=t.id;if not found or t.attempts<>1 or not exists(select 1 from public.primary_source_attempts where request_id=i.request_id and target_id=t.id)then raise exception'Capture evidence missing';end if;
 select *into r from public.primary_source_receipts where target_id=t.id;if found then if(r.request_id,r.body_sha256,r.bytes)is distinct from(i.request_id,i.expected_sha256,i.expected_bytes)then raise exception'Retained receipt conflict';end if;return true;end if;
 select count(*),max(sequence),sum(bytes)into n,max_sequence,total from public.primary_capture_chunks where target_id=t.id;
 if n<>ceil(i.expected_bytes::numeric/1048576)or max_sequence<>n or total is distinct from i.expected_bytes or exists(select 1 from public.primary_capture_chunks where target_id=t.id and(bytes<>octet_length(decode(body_base64,'base64'))or sha256<>encode(sha256(decode(body_base64,'base64')),'hex')or(sequence<n and bytes<>1048576)))then
  update public.primary_targets set status='failed',lease_token=null,reason='incomplete_bytes'where id=t.id;insert into public.primary_events(target_id,kind,reason)values(t.id,'failed','incomplete_bytes');return false;
 end if;
 select string_agg(decode(body_base64,'base64'),''::bytea order by sequence)into b from public.primary_capture_chunks where target_id=t.id;
 actual_sha:=encode(sha256(b),'hex');if actual_sha<>i.expected_sha256 or octet_length(b)<>i.expected_bytes or substr(b,1,5)<>convert_to('%PDF-','UTF8')then
  update public.primary_targets set status='failed',lease_token=null,reason='retained_hash_mismatch'where id=t.id;insert into public.primary_events(target_id,kind,reason)values(t.id,'failed','retained_hash_mismatch');return false;
 end if;
 insert into public.primary_source_receipts(target_id,request_id,source_url,body_sha256,bytes,media_type,http_status,http_started_at,http_completed_at)values(t.id,i.request_id,t.source_url,actual_sha,i.expected_bytes,i.media_type,i.http_status,i.http_started_at,i.http_completed_at);
 if t.expires_at<=clock_timestamp()then raise exception'Primary claim expired';end if;return true;
end$$;
create function public.primary_validate_source(p_target text,p_token uuid,p_sha text,p_pages integer,p_reason text default null)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;r public.primary_source_receipts;v public.primary_source_validations;
begin
 t:=public.primary_live(p_target,p_token);select *into r from public.primary_source_receipts where target_id=t.id and body_sha256=p_sha;if not found then raise exception'Retained receipt missing';end if;
 if p_reason is not null and p_reason not in('pdf_invalid','page_limit','text_extraction_limit')then raise exception'Invalid source validation reason';end if;
 if p_reason is null and(p_pages is null or p_pages not between 1 and 400)then raise exception'Invalid PDF page count';end if;
 select *into v from public.primary_source_validations where target_id=t.id;
 if found then if(v.body_sha256,v.valid,v.pages,v.reason)is distinct from(p_sha,p_reason is null,p_pages,p_reason)then raise exception'Validation conflict';end if;return true;end if;
 insert into public.primary_source_validations(target_id,body_sha256,valid,pages,reason)values(t.id,p_sha,p_reason is null,p_pages,p_reason);
 update public.primary_targets set status=case when p_reason is null then'received'else'failed'end,reason=p_reason,lease_token=null where id=t.id;
 insert into public.primary_events(target_id,kind,reason)values(t.id,case when p_reason is null then'received'else'failed'end,p_reason);
 if t.expires_at<=clock_timestamp()then raise exception'Primary claim expired';end if;return true;
end$$;
create function public.primary_source_error(p_target text,p_token uuid,p_reason text,p_status integer default null)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;
begin
 t:=public.primary_live(p_target,p_token);if p_reason is null or p_reason not in('http_failed','source_denied','throttled','timeout','transport_failed','destination_unsafe','media_invalid','body_limit','encoding_invalid','pdf_invalid')or(p_status is not null and p_status not between 100 and 599)then raise exception'Invalid source error';end if;
 insert into public.primary_events(target_id,kind,reason,http_status)values(t.id,'source_response',p_reason,p_status);return true;
end$$;
create function public.primary_fail(p_target text,p_token uuid,p_reason text)returns boolean language plpgsql security definer set search_path=''as $$
declare t public.primary_targets;
begin
 t:=public.primary_live(p_target,p_token);if p_reason is null or p_reason not in('http_failed','source_denied','throttled','timeout','transport_failed','destination_unsafe','media_invalid','body_limit','encoding_invalid','pdf_invalid')or not exists(select 1 from public.primary_events where target_id=t.id and kind='source_response'and reason=p_reason)then raise exception'Actual source response evidence required';end if;
 update public.primary_targets set status='failed',reason=p_reason,lease_token=null where id=t.id;return true;
end$$;
-- Versioned exact financial JSON and arithmetic. Numeric inputs are strings;
-- only bounded integer page numbers are JSON numbers. No float intermediates.
create function public.primary_canonical(p jsonb)returns text language plpgsql immutable set search_path=''as $$
declare kind text:=jsonb_typeof(p);result text;n numeric;
begin
 if kind='object'then select '{'||coalesce(string_agg(to_jsonb(key)::text||':'||public.primary_canonical(value),','order by key collate"C"),'')||'}'into result from jsonb_each(p);
 elsif kind='array'then select '['||coalesce(string_agg(public.primary_canonical(value),','order by ord),'')||']'into result from jsonb_array_elements(p)with ordinality x(value,ord);
 elsif kind='number'then n:=(p#>>'{}')::numeric;if trunc(n)<>n or abs(n)>9007199254740991 then raise exception'Invalid primary JSON number';end if;result:=trunc(n)::text;
 elsif kind in('string','boolean','null')then result:=p::text;else raise exception'Invalid primary JSON';end if;
 if octet_length(result)>4194304 then raise exception'Primary packet exceeds bound';end if;return result;
end$$;
create function public.primary_digest(p jsonb)returns text language sql immutable set search_path=''as $$select encode(sha256(convert_to(public.primary_canonical(p),'UTF8')),'hex')$$;
create function public.primary_keys(p jsonb,p_keys text[])returns void language plpgsql immutable set search_path=''as $$
begin
 if jsonb_typeof(p)is distinct from'object'or(select array_agg(key order by key collate"C")from jsonb_object_keys(p)key)is distinct from(select array_agg(k order by k collate"C")from unnest(p_keys)k)then raise exception'Invalid primary packet fields';end if;
end$$;
create function public.primary_day(p text)returns date language plpgsql immutable set search_path=''as $$
declare d date;
begin if p is null or p!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'or left(p,5)='0000-'then raise exception'Invalid primary date';end if;d:=p::date;if to_char(d,'YYYY-MM-DD')<>p then raise exception'Invalid primary date';end if;return d;end$$;
create function public.primary_instant(p text)returns timestamptz language plpgsql immutable set search_path=''as $$
declare d timestamptz;
begin if p is null or p!~'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'then raise exception'Invalid primary instant';end if;d:=p::timestamptz;if to_char(d at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')<>p then raise exception'Invalid primary instant';end if;return d;end$$;
create function public.primary_scaled(p text)returns numeric language plpgsql immutable set search_path=''as $$
declare n numeric;
begin if p is null or p!~'^-?(0|[1-9][0-9]{0,23})([.][0-9]{1,12})?$'then raise exception'Invalid primary decimal';end if;n:=p::numeric*1000000000000;if abs(n)>=1e36::numeric then raise exception'Primary operand overflow';end if;return trunc(n);end$$;
create function public.primary_decimal(p numeric)returns text language plpgsql immutable set search_path=''as $$
declare n numeric:=abs(trunc(p));f text;
begin if trunc(p)<>p then raise exception'Invalid scaled integer';end if;f:=rtrim(lpad(mod(n,1000000000000)::text,12,'0'),'0');return case when p<0 then'-'else''end||div(n,1000000000000)::text||case when f=''then''else'.'||f end;end$$;
create function public.primary_round_ratio(p_n numeric,p_d numeric)returns text language plpgsql immutable set search_path=''as $$
declare n numeric:=abs(trunc(p_n))*100000000;q numeric;
begin if p_d<=0 or trunc(p_n)<>p_n or trunc(p_d)<>p_d then raise exception'Invalid primary rational';end if;q:=div(n,p_d);if mod(n,p_d)*2>=p_d then q:=q+1;end if;if q>=1e32::numeric then raise exception'Primary ratio overflow';end if;return case when p_n<0 and q<>0 then'-'else''end||div(q,100000000)::text||'.'||lpad(mod(q,100000000)::text,8,'0');end$$;
create function public.primary_amount(p jsonb)returns numeric language plpgsql immutable set search_path=''as $$
declare scale numeric;value numeric;ngn numeric;
begin
 perform public.primary_keys(p,array['raw','unit','ngn']);scale:=case p->>'unit'when'NGN'then 1000000000000 when'NGN_thousands'then 1000000000000000 when'NGN_millions'then 1000000000000000000 when'kobo'then 10000000000 end;
 if scale is null then raise exception'Unsupported primary unit';end if;if jsonb_typeof(p->'raw')is distinct from'string'or jsonb_typeof(p->'ngn')is distinct from'string'then raise exception'Primary money must use decimal strings';end if;value:=public.primary_scaled(p->>'raw')*scale;ngn:=public.primary_scaled(p->>'ngn');if mod(value,1000000000000)<>0 or div(value,1000000000000)<>ngn then raise exception'Primary unit mismatch';end if;return ngn;
end$$;
create function public.primary_citations(p jsonb,p_symbol text,p_cutoff timestamptz)returns void language plpgsql stable set search_path=''as $$
declare c jsonb;
begin
 if jsonb_typeof(p)is distinct from'array'or jsonb_array_length(p)not between 1 and 40 then raise exception'Primary citations required';end if;
 for c in select value from jsonb_array_elements(p)loop
  perform public.primary_keys(c,array['target','sha256','page','table','column','publishedAt']);
  if not exists(select 1 from public.primary_targets where id=c->>'target'and symbol=p_symbol and active)or c->>'sha256'is null or(c->>'sha256')!~'^[0-9a-f]{64}$'or jsonb_typeof(c->'page')is distinct from'number'or(c->>'page')!~'^[0-9]+$'or(c->>'page')::integer not between 1 and 400 or jsonb_typeof(c->'table')is distinct from'string'or jsonb_typeof(c->'column')is distinct from'string'or length(coalesce(c->>'table',''))not between 1 and 300 or length(coalesce(c->>'column',''))not between 1 and 300 or public.primary_instant(c->>'publishedAt')>p_cutoff then raise exception'Invalid primary citation';end if;
 end loop;
end$$;
create function public.primary_profit(p jsonb,p_symbol text,p_cutoff timestamptz)returns numeric language plpgsql stable set search_path=''as $$
begin perform public.primary_keys(p,array['start','end','amount','citations']);if public.primary_day(p->>'start')>public.primary_day(p->>'end')then raise exception'Invalid financial interval';end if;perform public.primary_citations(p->'citations',p_symbol,p_cutoff);return public.primary_amount(p->'amount');end$$;
create function public.primary_evaluate_packet(p jsonb,p_now timestamptz)returns jsonb language plpgsql stable set search_path=''as $$
declare q jsonb;e jsonb;c jsonb;d jsonb;m jsonb;event jsonb;normalization jsonb;identity jsonb;symbol text;method text;cutoff timestamptz;quote_date date;ttm_start date;ttm_end date;close_n numeric;earnings numeric;numerator numeric;capital_digest text;packet_digest text;pe text;pe_reason text;yield_value text;yield_reason text;cash numeric:=0;v numeric;den numeric;pe_ok boolean;yield_ok boolean;pe_actionable boolean;yield_actionable boolean;fresh boolean;event_ids text[]:=array[]::text[];economic_ids text[]:=array[]::text[];economic_id text;
begin
 perform public.primary_keys(p,array['version','market','currency','symbol','entity','method','informationCutoff','reviewedAt','supersedes','quote','earnings','capital','dividends']);if octet_length(public.primary_canonical(p))>131072 then raise exception'Primary packet exceeds bound';end if;
 symbol:=p->>'symbol';method:=p->>'method';cutoff:=public.primary_instant(p->>'informationCutoff');
 if p->>'version'is distinct from'primary-fundamentals-packet-v1'or p->>'market'is distinct from'NGX'or p->>'currency'is distinct from'NGN'or symbol is null or symbol not in('GTCO','ZENITHBANK')or method is null or method not in('primary_marketcap_ttm_ordinary_v1','ttm_attributable_earnings_current_issued_shares_v1')or jsonb_typeof(p->'entity')is distinct from'string'or length(coalesce(p->>'entity',''))not between 1 and 300 or(p->'supersedes'<>'null'::jsonb and coalesce(p->>'supersedes','')!~'^[0-9a-f]{64}$')or public.primary_instant(p->>'reviewedAt')>cutoff or cutoff>p_now then raise exception'Invalid primary packet identity';end if;
 q:=p->'quote';perform public.primary_keys(q,array['date','close','sessionHash','rowSetHash','rowHash','sourceUrl','cap']);quote_date:=public.primary_day(q->>'date');close_n:=public.primary_scaled(q->>'close');
 if jsonb_typeof(q->'close')is distinct from'string'or close_n<=0 or quote_date>(cutoff at time zone'Africa/Lagos')::date or coalesce(q->>'sessionHash','')!~'^[0-9a-f]{64}$'or coalesce(q->>'rowSetHash','')!~'^[0-9a-f]{64}$'or coalesce(q->>'rowHash','')!~'^[0-9a-f]{64}$'or q->>'sourceUrl'is distinct from'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(quote_date,'DD-MM-YYYY')||'.pdf'then raise exception'Invalid primary quote';end if;
 e:=p->'earnings';perform public.primary_keys(e,array['entity','scope','accounting','restatement','compatible','current','priorFY','comparative']);
 if e->>'entity'is distinct from p->>'entity'or e->>'scope'is distinct from'group_ordinary_attributable'or e->>'accounting'is distinct from'IFRS'or e->'compatible'is distinct from'true'::jsonb or jsonb_typeof(e->'restatement')is distinct from'string'or length(coalesce(e->>'restatement',''))not between 1 and 300 then raise exception'Ordinary group earnings proof required';end if;
 earnings:=public.primary_profit(e->'current',symbol,cutoff)+public.primary_profit(e->'priorFY',symbol,cutoff)-public.primary_profit(e->'comparative',symbol,cutoff);
 if abs(earnings)>=1e36::numeric or public.primary_day(e->'priorFY'->>'end')<>public.primary_day(e->'current'->>'start')-1 or public.primary_day(e->'priorFY'->>'start')<>(public.primary_day(e->'current'->>'start')-interval'1 year')::date or public.primary_day(e->'comparative'->>'start')<>public.primary_day(e->'priorFY'->>'start')or public.primary_day(e->'comparative'->>'end')<>(public.primary_day(e->'current'->>'end')-interval'1 year')::date or public.primary_day(e->'current'->>'end')>quote_date then raise exception'Incompatible TTM periods';end if;
 ttm_start:=public.primary_day(e->'comparative'->>'end')+1;ttm_end:=public.primary_day(e->'current'->>'end');
 c:=p->'capital';perform public.primary_keys(c,array['from','through','entity','scope','singleOrdinaryClass','pariPassu','preferenceExcluded','floatSubsetExcluded','treasuryResolved','fungibilityResolved','issuedShares','sharesDate','continuityProven','citations']);
 if public.primary_day(c->>'from')>quote_date or public.primary_day(c->>'through')<quote_date or c->>'entity'is distinct from p->>'entity'or c->>'scope'is distinct from'whole_parent_ordinary'or c->'singleOrdinaryClass'is distinct from'true'::jsonb or c->'pariPassu'is distinct from'true'::jsonb or c->'preferenceExcluded'is distinct from'true'::jsonb or c->'floatSubsetExcluded'is distinct from'true'::jsonb or c->'treasuryResolved'is distinct from'true'::jsonb or c->'fungibilityResolved'is distinct from'true'::jsonb then raise exception'Whole ordinary capital basis required';end if;
 perform public.primary_citations(c->'citations',symbol,cutoff);capital_digest:=public.primary_digest(c);
 if method='primary_marketcap_ttm_ordinary_v1'then
  if c->'issuedShares'is distinct from'null'::jsonb or c->'sharesDate'is distinct from'null'::jsonb or c->'continuityProven'is distinct from'false'::jsonb then raise exception'No hybrid share method';end if;
  m:=q->'cap';perform public.primary_keys(m,array['amount','granularity','page','table','column','approximate']);numerator:=public.primary_amount(m->'amount');
  if jsonb_typeof(m->'granularity')is distinct from'string'or numerator<=0 or m->'amount'->>'unit'is distinct from'NGN_millions'or public.primary_scaled(m->>'granularity')<=0 or mod(public.primary_scaled(m->'amount'->>'raw'),public.primary_scaled(m->>'granularity'))<>0 or jsonb_typeof(m->'page')is distinct from'number'or coalesce(m->>'page','')!~'^[0-9]+$'or(m->>'page')::integer not between 1 and 60 or m->'approximate'is distinct from'true'::jsonb or jsonb_typeof(m->'table')is distinct from'string'or jsonb_typeof(m->'column')is distinct from'string'or length(coalesce(m->>'table',''))not between 1 and 300 or length(coalesce(m->>'column',''))not between 1 and 300 then raise exception'Invalid reported capitalization';end if;
 else
  if q->'cap'is distinct from'null'::jsonb or jsonb_typeof(c->'issuedShares')is distinct from'string'or coalesce(c->>'issuedShares','')!~'^[1-9][0-9]{0,23}$'or(c->>'issuedShares')::numeric>=1e24::numeric or public.primary_day(c->>'sharesDate')>quote_date or jsonb_typeof(c->'continuityProven')is distinct from'boolean'or(public.primary_day(c->>'sharesDate')<>quote_date and c->'continuityProven'is distinct from'true'::jsonb)then raise exception'Current issued share proof required';end if;numerator:=close_n*(c->>'issuedShares')::numeric;
 end if;
 if earnings<=0 then pe_reason:='nonpositive_earnings';else begin pe:=public.primary_round_ratio(numerator,earnings);exception when raise_exception then pe_reason:='ratio_out_of_range';end;end if;
 d:=p->'dividends';perform public.primary_keys(d,array['complete','reason','windowStart','windowEnd','noEligibleProof','inventory','events']);
 if jsonb_typeof(d->'complete')is distinct from'boolean'or jsonb_typeof(d->'noEligibleProof')is distinct from'boolean'or public.primary_day(d->>'windowStart')<>(quote_date-interval'1 year')::date or public.primary_day(d->>'windowEnd')<>quote_date or coalesce(d->>'reason','')not in('incomplete_inventory','missing_ex_date','unapproved_or_unpaid','basis_unresolved','complete')or jsonb_typeof(d->'events')is distinct from'array'or jsonb_array_length(d->'events')>100 or jsonb_typeof(d->'inventory')is distinct from'array'or jsonb_array_length(d->'inventory')>40 then raise exception'Invalid dividend inventory';end if;
 if(d->'complete'='true'::jsonb)is distinct from(d->>'reason'='complete')or(d->'complete'='false'::jsonb and d->'noEligibleProof'='true'::jsonb)then raise exception'Conflicting dividend completeness';end if;
 if d->'complete'='true'::jsonb then if d->>'reason'<>'complete'then raise exception'Invalid complete dividend reason';end if;perform public.primary_citations(d->'inventory',symbol,cutoff);else yield_reason:=d->>'reason';if jsonb_array_length(d->'inventory')>0 then perform public.primary_citations(d->'inventory',symbol,cutoff);end if;end if;
 for event in select value from jsonb_array_elements(d->'events')loop
  perform public.primary_keys(event,array['id','kind','status','exDate','approvedAt','paidAt','publishedAt','amount','normalization','capitalDigest','citations']);
  if jsonb_typeof(event->'id')is distinct from'string'or coalesce(event->>'id','')!~'^[A-Za-z0-9_.:/-]{1,100}$'or(event->>'id')=any(event_ids)then raise exception'Duplicate or invalid dividend identity';end if;event_ids:=array_append(event_ids,event->>'id');
  if coalesce(event->>'kind','')not in('ordinary_cash','scrip','capital_return','foreign_class')or coalesce(event->>'status','')not in('approved_paid','proposed','unknown')or public.primary_instant(event->>'publishedAt')>cutoff or(event->'approvedAt'<>'null'::jsonb and public.primary_instant(event->>'approvedAt')>cutoff)or(event->'paidAt'<>'null'::jsonb and public.primary_instant(event->>'paidAt')>cutoff)or(event->'capitalDigest'<>'null'::jsonb and coalesce(event->>'capitalDigest','')!~'^[0-9a-f]{64}$')then raise exception'Invalid dividend event';end if;
  if event->'exDate'<>'null'::jsonb then perform public.primary_day(event->>'exDate');end if;perform public.primary_citations(event->'citations',symbol,cutoff);v:=public.primary_amount(event->'amount');if v<0 then raise exception'Negative dividend';end if;
  normalization:=event->'normalization';perform public.primary_keys(normalization,array['numerator','denominator','citations']);if jsonb_typeof(normalization->'numerator')is distinct from'string'or jsonb_typeof(normalization->'denominator')is distinct from'string'or coalesce(normalization->>'numerator','')!~'^[1-9][0-9]{0,23}$'or coalesce(normalization->>'denominator','')!~'^[1-9][0-9]{0,23}$'then raise exception'Invalid dividend share normalization';end if;perform public.primary_citations(normalization->'citations',symbol,cutoff);
  if event->>'kind'<>'ordinary_cash'or event->>'status'='proposed'then continue;end if;
  if event->'exDate'='null'::jsonb then yield_reason:='missing_ex_date';continue;end if;
  if public.primary_day(event->>'exDate')<=public.primary_day(d->>'windowStart')or public.primary_day(event->>'exDate')>quote_date then continue;end if;
  if event->>'status'<>'approved_paid'or event->'approvedAt'='null'::jsonb or event->'paidAt'='null'::jsonb then yield_reason:='unapproved_or_unpaid';continue;end if;
  if event->>'capitalDigest'is distinct from capital_digest then yield_reason:='basis_unresolved';continue;end if;
  v:=v*(normalization->>'numerator')::numeric;den:=(normalization->>'denominator')::numeric;if mod(v,den)<>0 then yield_reason:='basis_unresolved';continue;end if;economic_id:=public.primary_digest(jsonb_build_array(event->>'kind',event->>'exDate',event->>'approvedAt',event->>'paidAt',event->>'capitalDigest',div(v,den)::text));if economic_id=any(economic_ids)then raise exception'Duplicate economic dividend';end if;economic_ids:=array_append(economic_ids,economic_id);cash:=cash+div(v,den);if cash>=1e36::numeric then raise exception'Dividend overflow';end if;
 end loop;
 if yield_reason is null and d->'complete'='true'::jsonb and cash=0 and d->'noEligibleProof'<>'true'::jsonb then yield_reason:='incomplete_inventory';end if;
 if d->'noEligibleProof'='true'::jsonb and cash<>0 then raise exception'Conflicting zero dividend proof';end if;
 if yield_reason is null then begin yield_value:=public.primary_round_ratio(cash*100,close_n);exception when raise_exception then yield_reason:='ratio_out_of_range';end;end if;
 fresh:=(p_now at time zone'Africa/Lagos')::date-ttm_end<=180;pe_actionable:=earnings>0 and numerator>0 and numerator<=earnings*1000000;yield_actionable:=yield_reason is null and cash*100<=close_n*1000;pe_ok:=pe_actionable and pe is not null and pe::numeric>0;yield_ok:=yield_actionable and yield_value is not null and yield_value::numeric>=0;
 packet_digest:=public.primary_digest(p);
 identity:=jsonb_build_object('market','NGX','currency','NGN','symbol',symbol,'price_trade_date',q->>'date','price_session_hash',q->>'sessionHash','price_row_set_hash',q->>'rowSetHash','price_row_hash',q->>'rowHash','financial_period_start',to_char(ttm_start,'YYYY-MM-DD'),'financial_period_end',to_char(ttm_end,'YYYY-MM-DD'),'capital_basis_digest',capital_digest,'capital_operand',case when method='primary_marketcap_ttm_ordinary_v1'then q->'cap'else c->'issuedShares'end,'accepted_packet_digest',packet_digest,'method_version',method,'information_cutoff',p->>'informationCutoff');
 return jsonb_build_object('packetDigest',packet_digest,'peActionable',pe_actionable,'yieldActionable',yield_actionable,'identity',identity,'identityDigest',public.primary_digest(identity),'capitalDigest',capital_digest,'ttmStart',to_char(ttm_start,'YYYY-MM-DD'),'ttmEnd',to_char(ttm_end,'YYYY-MM-DD'),'earnings',public.primary_decimal(earnings),'pe',pe,'peReason',pe_reason,'dividendYield',yield_value,'yieldReason',yield_reason,'peNumerator',numerator::text,'peDenominator',earnings::text,'yieldNumerator',(cash*100)::text,'yieldDenominator',close_n::text,'complete',pe_ok and yield_ok and fresh,'peNumber',case when pe_ok and fresh then pe::numeric end,'yieldNumber',case when yield_ok and fresh then yield_value::numeric end);
end$$;
create function public.primary_number_text(p numeric)returns text language sql immutable set search_path=''as $$select case when p is null then null else public.primary_decimal(p*1000000000000)end$$;
-- Dated complete quote proof is recomputed from actual stored official rows.
-- It includes the whole row set, never just one present instrument count.
create function public.primary_verified_quote(p_symbol text,p_date date)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare v public.market_verified_sessions;rows jsonb;row jsonb;source_body bytea;
begin
 if p_symbol is null or p_symbol not in('GTCO','ZENITHBANK')or p_date>(clock_timestamp()at time zone'Africa/Lagos')::date then return null;end if;
 select *into v from public.market_verified_sessions where trade_date=p_date;if not found or v.row_count not between 1 and 2000 or jsonb_typeof(v.identities)is distinct from'array'or jsonb_array_length(v.identities)<>v.row_count or v.source_url is distinct from'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf'or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=p_date and is_trading_day)then return null;end if;
 select decode(body_base64,'base64')into source_body from public.market_document_cache where source_url=v.source_url and body_sha256=v.body_sha256;if source_body is null or encode(sha256(source_body),'hex')<>v.body_sha256 then return null;end if;
 if(select count(*)from public.market_eod_prices where market='NGX'and currency='NGN'and trade_date=p_date)<>v.row_count or(select count(distinct x->>'symbol')from jsonb_array_elements(v.identities)x)<>v.row_count then return null;end if;
 if exists(select 1 from public.market_eod_prices p where p.market='NGX'and p.currency='NGN'and p.trade_date=p_date and(p.source_url<>v.source_url or not exists(select 1 from jsonb_array_elements(v.identities)x where x->>'symbol'=p.symbol and length(x->>'name')>0)))then return null;end if;
 select jsonb_agg(jsonb_build_object('market',p.market,'currency',p.currency,'symbol',p.symbol,'name',(select x->>'name'from jsonb_array_elements(v.identities)x where x->>'symbol'=p.symbol),'tradeDate',to_char(p.trade_date,'YYYY-MM-DD'),'close',public.primary_number_text(p.close),'open',public.primary_number_text(p.open),'high',public.primary_number_text(p.high),'low',public.primary_number_text(p.low),'volume',p.volume::text,'changePct',public.primary_number_text(p.change_pct),'marketCap',public.primary_number_text(p.market_cap),'sourceUrl',p.source_url)order by p.symbol collate"C")into rows from public.market_eod_prices p where p.market='NGX'and p.currency='NGN'and p.trade_date=p_date;
 select value into row from jsonb_array_elements(rows)where value->>'symbol'=p_symbol;if row is null or row->>'close'is null then return null;end if;if public.primary_scaled(row->>'close')<=0 then return null;end if;
 return jsonb_build_object('date',to_char(p_date,'YYYY-MM-DD'),'close',row->>'close','marketCap',row->>'marketCap','volume',row->>'volume','sourceUrl',v.source_url,'sessionHash',v.body_sha256,'rowHash',public.primary_digest(row),'rowSetHash',public.primary_digest(rows));
end$$;
create table public.primary_packet_reviews(
 packet_digest text primary key check(packet_digest~'^[0-9a-f]{64}$'),symbol text not null check(symbol in('GTCO','ZENITHBANK')),packet jsonb not null check(octet_length(packet::text)<=150000),approved boolean not null,
 reviewer text not null check(reviewer='/root/r2_data_spec'),review_reference text not null check(review_reference~'^r2:[0-9a-f]{64}$'),reason text not null check(reason in('approved','evidence_unavailable','restatement_unresolved','capital_basis_unresolved','dividend_unresolved','quote_unverified','packet_invalid')),
 reviewed_at timestamptz not null,registered_at timestamptz not null default clock_timestamp(),check(approved=(reason='approved'))
);
create index primary_packet_latest on public.primary_packet_reviews(symbol,registered_at desc,packet_digest);
create table public.primary_derived_snapshots(
 identity_digest text primary key check(identity_digest~'^[0-9a-f]{64}$'),packet_digest text not null unique references public.primary_packet_reviews(packet_digest),symbol text not null check(symbol in('GTCO','ZENITHBANK')),provenance text not null check(provenance='agent_primary_review'),
 payload jsonb not null,price_date date not null,period_end date not null,pe text check(pe~'^-?[0-9]{1,24}[.][0-9]{8}$'),dividend_yield text check(dividend_yield~'^-?[0-9]{1,24}[.][0-9]{8}$'),actor uuid not null references auth.users(id),accepted_at timestamptz not null default clock_timestamp(),acceptance_token uuid not null default gen_random_uuid()
);
create index primary_derived_symbol on public.primary_derived_snapshots(symbol,accepted_at desc);
create function public.primary_check_receipts(p jsonb,p_reviewed timestamptz)returns void language plpgsql stable set search_path=''as $$
declare item jsonb;r public.primary_source_receipts;v public.primary_source_validations;
begin
 if jsonb_typeof(p)='object'then
  if p?'target'and p?'sha256'and p?'page'then
   select *into r from public.primary_source_receipts where target_id=p->>'target'and body_sha256=p->>'sha256';if not found or r.retained_at>p_reviewed or r.http_completed_at>p_reviewed then raise exception'Actual retained primary receipt required';end if;
   select *into v from public.primary_source_validations where target_id=r.target_id and body_sha256=r.body_sha256 and valid and pages>=(p->>'page')::integer and validated_at<=p_reviewed;if not found then raise exception'Actual validated primary page required';end if;
  end if;
  for item in select value from jsonb_each(p)loop perform public.primary_check_receipts(item,p_reviewed);end loop;
 elsif jsonb_typeof(p)='array'then for item in select value from jsonb_array_elements(p)loop perform public.primary_check_receipts(item,p_reviewed);end loop;end if;
end$$;
-- MIGRATION OWNER ONLY. No browser/service execute, insert or review form.
-- Root records the actual independent R2 report hash after acquisition. Merely
-- naming R2 in an owner/service payload can never create an approval record.
create function public.primary_record_review(p_packet jsonb,p_digest text,p_approved boolean,p_reference text,p_reason text)returns text language plpgsql security definer set search_path=''as $$
declare previous public.primary_packet_reviews;r public.primary_packet_reviews;review_symbol text;reviewed timestamptz;result jsonb;
begin
 if p_digest is null or p_digest is distinct from public.primary_digest(p_packet)or p_approved is null or p_reference is null or p_reference!~'^r2:[0-9a-f]{64}$'or p_reason is null or p_reason not in('approved','evidence_unavailable','restatement_unresolved','capital_basis_unresolved','dividend_unresolved','quote_unverified','packet_invalid')or p_approved<>(p_reason='approved')or octet_length(public.primary_canonical(p_packet))>131072 then raise exception'Invalid independent review receipt';end if;
 review_symbol:=p_packet->>'symbol';reviewed:=public.primary_instant(p_packet->>'reviewedAt');if review_symbol is null or review_symbol not in('GTCO','ZENITHBANK')or p_packet->>'version'is distinct from'primary-fundamentals-packet-v1'or p_packet->>'market'is distinct from'NGX'or p_packet->>'currency'is distinct from'NGN'or reviewed>public.primary_instant(p_packet->>'informationCutoff')or public.primary_instant(p_packet->>'informationCutoff')>clock_timestamp()then raise exception'Invalid reviewed packet identity';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('primary-packet:'||review_symbol,0));
 select *into r from public.primary_packet_reviews where packet_digest=p_digest;if found then if(r.packet,r.approved,r.review_reference,r.reason)is distinct from(p_packet,p_approved,p_reference,p_reason)then raise exception'Independent review conflict';end if;return p_digest;end if;
 select *into previous from public.primary_packet_reviews where primary_packet_reviews.symbol=review_symbol order by registered_at desc,packet_digest desc limit 1;
 if p_packet->>'supersedes'is distinct from previous.packet_digest then raise exception'Explicit latest packet supersession required';end if;
 if p_approved then result:=public.primary_evaluate_packet(p_packet,clock_timestamp());perform public.primary_check_receipts(p_packet,reviewed);end if;
 insert into public.primary_packet_reviews(packet_digest,symbol,packet,approved,reviewer,review_reference,reason,reviewed_at)values(p_digest,review_symbol,p_packet,p_approved,'/root/r2_data_spec',p_reference,p_reason,reviewed);return p_digest;
end$$;
create function public.primary_accept(p_owner uuid,p_digest text,p_operation_revision bigint,p_source_revision bigint)returns text language plpgsql security definer set search_path=''as $$
declare r public.primary_packet_reviews;s public.primary_derived_snapshots;operation public.primary_operation;q jsonb;actual jsonb;result jsonb;payload jsonb;started timestamptz:=clock_timestamp();rev bigint;locked_rows integer;
begin
 select revision into rev from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;if not found or rev is distinct from p_source_revision then raise exception'Primary source revision changed';end if;
 select *into operation from public.primary_operation where singleton and enabled and activated_at is not null and revision=p_operation_revision and authorized_by=p_owner for share;if not found then raise exception'Primary operation revision changed';end if;
 perform 1 from public.app_allowlist where user_id=p_owner and role='owner'and status='active'for share;if not found then raise exception'Owner required';end if;
 select *into r from public.primary_packet_reviews where packet_digest=p_digest;if not found or not r.approved then raise exception'Independent R2 approval required';end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('primary-packet:'||r.symbol,0));
 if p_digest is distinct from(select packet_digest from public.primary_packet_reviews where symbol=r.symbol order by registered_at desc,packet_digest desc limit 1)then raise exception'Latest reviewed packet required';end if;
 -- Same metadata lock order as tagging/current official session writes. No HTTP
 -- crosses this transaction. Exact retained quote body is locked as well.
 lock table public.market_instruments in share mode;lock table public.market_eod_prices in share mode;lock table public.market_verified_sessions in share mode;
 q:=r.packet->'quote';perform 1 from public.market_calendar where market='NGX'and calendar_date=public.primary_day(q->>'date')and is_trading_day for share;if not found then raise exception'Verified quote calendar changed';end if;
 perform 1 from public.market_document_cache where source_url=q->>'sourceUrl'for share;get diagnostics locked_rows=row_count;if locked_rows<>1 then raise exception'Exact quote body missing';end if;
 actual:=public.primary_verified_quote(r.symbol,public.primary_day(q->>'date'));
 if actual is null or actual->>'sessionHash'is distinct from q->>'sessionHash'or actual->>'rowSetHash'is distinct from q->>'rowSetHash'or actual->>'rowHash'is distinct from q->>'rowHash'or actual->>'close'is null or public.primary_scaled(actual->>'close')<=0 or public.primary_scaled(actual->>'close')is distinct from public.primary_scaled(q->>'close')then raise exception'Exact verified quote changed';end if;
 if r.packet->>'method'='primary_marketcap_ttm_ordinary_v1'and(actual->>'marketCap'is null or public.primary_scaled(actual->>'marketCap')<=0 or public.primary_scaled(actual->>'marketCap')is distinct from public.primary_amount(q->'cap'->'amount'))then raise exception'Exact reported capitalization changed';end if;
 result:=public.primary_evaluate_packet(r.packet,clock_timestamp());perform public.primary_check_receipts(r.packet,r.reviewed_at);
 payload:=result-'peNumber'-'yieldNumber'-'complete';
 select *into s from public.primary_derived_snapshots where identity_digest=result->>'identityDigest';if found then if(s.packet_digest,s.payload)is distinct from(p_digest,payload)then raise exception'Immutable derived identity conflict';end if;return s.identity_digest;end if;
 if clock_timestamp()>=started+interval'90 seconds'then raise exception'Primary acceptance expired';end if;
 insert into public.primary_derived_snapshots(identity_digest,packet_digest,symbol,provenance,payload,price_date,period_end,pe,dividend_yield,actor)values(result->>'identityDigest',p_digest,r.symbol,'agent_primary_review',payload,public.primary_day(q->>'date'),public.primary_day(result->>'ttmEnd'),result->>'pe',result->>'dividendYield',p_owner);
 if clock_timestamp()>=started+interval'90 seconds'then raise exception'Primary acceptance expired';end if;return result->>'identityDigest';
end$$;
-- Stored-only shared projection. No query activates/claims/accepts/recomputes.
create function public.primary_fundamental_projection(p_now timestamptz)returns setof jsonb language plpgsql stable security definer set search_path=''as $$
declare r public.primary_packet_reviews;s public.primary_derived_snapshots;q jsonb;actual jsonb;latest_date date;current_quote boolean;fresh boolean;
begin
 if p_now is null or p_now>clock_timestamp()+interval'1 second'then return;end if;
 select max(trade_date)into latest_date from public.market_verified_sessions where trade_date<=(p_now at time zone'Africa/Lagos')::date;
 for r in select distinct on(symbol)*from public.primary_packet_reviews where registered_at<=p_now order by symbol,registered_at desc,packet_digest desc loop
  if not r.approved then return next jsonb_build_object('symbol',r.symbol,'status','review_unavailable','reason',r.reason,'packetDigest',r.packet_digest);continue;end if;
  select *into s from public.primary_derived_snapshots where packet_digest=r.packet_digest and accepted_at<=p_now;if not found then return next jsonb_build_object('symbol',r.symbol,'status','awaiting_acceptance','reason','independent_review_not_accepted','packetDigest',r.packet_digest);continue;end if;
  q:=r.packet->'quote';actual:=public.primary_verified_quote(r.symbol,s.price_date);if actual is null then current_quote:=false;else current_quote:=s.price_date=latest_date and actual->>'sessionHash'=q->>'sessionHash'and actual->>'rowSetHash'=q->>'rowSetHash'and actual->>'rowHash'=q->>'rowHash'and public.primary_scaled(actual->>'close')=public.primary_scaled(q->>'close');end if;
  fresh:=(p_now at time zone'Africa/Lagos')::date-s.period_end<=180;
  return next jsonb_build_object('symbol',r.symbol,'status','accepted','identityDigest',s.identity_digest,'packetDigest',r.packet_digest,'provenance',s.provenance,'priceDate',to_char(s.price_date,'YYYY-MM-DD'),'close',q->>'close','sessionHash',q->>'sessionHash','rowSetHash',q->>'rowSetHash','rowHash',q->>'rowHash','currentQuote',coalesce(current_quote,false),'freshEarnings',fresh,'pe',s.pe,'dividendYield',s.dividend_yield,'peActionable',s.payload->'peActionable','yieldActionable',s.payload->'yieldActionable','peReason',case when not current_quote then'quote_changed'when not fresh then'stale_earnings'else s.payload->>'peReason'end,'yieldReason',s.payload->>'yieldReason','method',r.packet->>'method','ttmStart',s.payload->>'ttmStart','ttmEnd',s.payload->>'ttmEnd','sourceCap',q->'cap','informationCutoff',r.packet->>'informationCutoff','reviewedAt',r.packet->>'reviewedAt','acceptedAt',s.accepted_at,'sourceUrl',q->>'sourceUrl');
 end loop;
end$$;

-- C manifest history receipts: actual metadata hashes, not document hashes.
insert into public.primary_manifest_history(version,manifest,sha256,deployment_state)values('data-primary-fundamentals-v1','{"version":"data-primary-fundamentals-v1","operation":"data-primary-fundamentals","lifetimeLimit":12,"targets":[{"id":"C-G1","slot":1,"url":"https://gtco-plc.files.svdcdn.com/production/financial-information/Guaranty-Trust-Holding-Company-Q3-2026-Financial-Statements.pdf?dm=1793176501"},{"id":"C-G2","slot":2,"url":"https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474"},{"id":"C-Z1","slot":3,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z2","slot":4,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z3","slot":5,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"}],"disabledSlots":[6,7,8,9,10,11,12]}'::jsonb,public.primary_digest('{"version":"data-primary-fundamentals-v1","operation":"data-primary-fundamentals","lifetimeLimit":12,"targets":[{"id":"C-G1","slot":1,"url":"https://gtco-plc.files.svdcdn.com/production/financial-information/Guaranty-Trust-Holding-Company-Q3-2026-Financial-Statements.pdf?dm=1793176501"},{"id":"C-G2","slot":2,"url":"https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474"},{"id":"C-Z1","slot":3,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z2","slot":4,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z3","slot":5,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"}],"disabledSlots":[6,7,8,9,10,11,12]}'::jsonb),'historical_spec_only');
insert into public.primary_manifest_history(version,manifest,sha256,deployment_state)values('data-primary-fundamentals-v2','{"version":"data-primary-fundamentals-v2","operation":"data-primary-fundamentals","lifetimeLimit":12,"targets":[{"id":"C-G1","slot":1,"url":"https://gtco-plc.files.svdcdn.com/production/financial-information/Guaranty-Trust-Holding-Company-Q3-2026-Financial-Statements.pdf?dm=1793176501"},{"id":"C-G2","slot":2,"url":"https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474"},{"id":"C-Z1","slot":3,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z2","slot":4,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z3","slot":5,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"},{"id":"C-G3","slot":6,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/46908_GUARANTY_TRUST_HOLDING_COMPANY_PLC-RESOLUTIONS_FROM_THE_FIFTH_ANNUAL_GENERAL_MEETING_CORPORATE_ACTIONS_MAY_2026.pdf"},{"id":"C-G4","slot":7,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/47959_GUARANTY_TRUST_HOLDING_COMPANY_PLC-2026_INTERIM_DIVIDEND_-_CORPORATE_ANNOUNCEMENT__CORPORATE_ACTIONS_SEPTEMBER_2026.pdf"}],"disabledSlots":[8,9,10,11,12]}'::jsonb,public.primary_digest('{"version":"data-primary-fundamentals-v2","operation":"data-primary-fundamentals","lifetimeLimit":12,"targets":[{"id":"C-G1","slot":1,"url":"https://gtco-plc.files.svdcdn.com/production/financial-information/Guaranty-Trust-Holding-Company-Q3-2026-Financial-Statements.pdf?dm=1793176501"},{"id":"C-G2","slot":2,"url":"https://gtco-plc.files.svdcdn.com/production/annual-reports/2025-annual-report/GTCO-2025-Annual-Report_2026-04-30-093114_eecj.pdf?dm=1777541474"},{"id":"C-Z1","slot":3,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z2","slot":4,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z3","slot":5,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"},{"id":"C-G3","slot":6,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/46908_GUARANTY_TRUST_HOLDING_COMPANY_PLC-RESOLUTIONS_FROM_THE_FIFTH_ANNUAL_GENERAL_MEETING_CORPORATE_ACTIONS_MAY_2026.pdf"},{"id":"C-G4","slot":7,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/47959_GUARANTY_TRUST_HOLDING_COMPANY_PLC-2026_INTERIM_DIVIDEND_-_CORPORATE_ANNOUNCEMENT__CORPORATE_ACTIONS_SEPTEMBER_2026.pdf"}],"disabledSlots":[8,9,10,11,12]}'::jsonb),'historical_spec_only');
insert into public.primary_manifest_history(version,manifest,sha256,deployment_state)values('data-primary-fundamentals-v3','{"version":"data-primary-fundamentals-v3","operation":"data-primary-fundamentals","lifetimeLimit":12,"targets":[{"id":"C-G1","slot":1,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48178_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-G2","slot":2,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/46482_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_5_-_FINANCIAL_STATEMENT_FOR_2025_FINANCIAL_STATEMENTS_MARCH_2026.pdf"},{"id":"C-Z1","slot":3,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z2","slot":4,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z3","slot":5,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"},{"id":"C-G3","slot":6,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/46908_GUARANTY_TRUST_HOLDING_COMPANY_PLC-RESOLUTIONS_FROM_THE_FIFTH_ANNUAL_GENERAL_MEETING_CORPORATE_ACTIONS_MAY_2026.pdf"},{"id":"C-G4","slot":7,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/47959_GUARANTY_TRUST_HOLDING_COMPANY_PLC-2026_INTERIM_DIVIDEND_-_CORPORATE_ANNOUNCEMENT__CORPORATE_ACTIONS_SEPTEMBER_2026.pdf"}],"disabledSlots":[8,9,10,11,12]}'::jsonb,public.primary_digest('{"version":"data-primary-fundamentals-v3","operation":"data-primary-fundamentals","lifetimeLimit":12,"targets":[{"id":"C-G1","slot":1,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48178_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-G2","slot":2,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/46482_GUARANTY_TRUST_HOLDING_COMPANY_PLC-_QUARTER_5_-_FINANCIAL_STATEMENT_FOR_2025_FINANCIAL_STATEMENTS_MARCH_2026.pdf"},{"id":"C-Z1","slot":3,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48295_ZENITH_BANK_PLC-_QUARTER_3_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z2","slot":4,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48062_ZENITH_BANK_PLC-_QUARTER_2_-_FINANCIAL_STATEMENT_FOR_2026_FINANCIAL_STATEMENTS_OCTOBER_2026.pdf"},{"id":"C-Z3","slot":5,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/48063_ZENITH_BANK_PLC-ZENITH_BANK_PLC_CORPORATE_ACTION_CORPORATE_ACTIONS_OCTOBER_2026.pdf"},{"id":"C-G3","slot":6,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/46908_GUARANTY_TRUST_HOLDING_COMPANY_PLC-RESOLUTIONS_FROM_THE_FIFTH_ANNUAL_GENERAL_MEETING_CORPORATE_ACTIONS_MAY_2026.pdf"},{"id":"C-G4","slot":7,"url":"https://doclib.ngxgroup.com/Financial_NewsDocs/47959_GUARANTY_TRUST_HOLDING_COMPANY_PLC-2026_INTERIM_DIVIDEND_-_CORPORATE_ANNOUNCEMENT__CORPORATE_ACTIONS_SEPTEMBER_2026.pdf"}],"disabledSlots":[8,9,10,11,12]}'::jsonb),'current_disabled_install');



create function public.primary_transport_status()returns jsonb language sql stable security definer set search_path=''as $$
 select jsonb_build_object('lastStartedAt',g.last_started_at,'cooldownUntil',g.cooldown_until,'oneFlightUntil',(select max(expires_at)from public.market_ngx_request_permits where requests_made=1 and expires_at>clock_timestamp()))from public.market_ngx_request_clock g where singleton
$$;






-- GENERATED C CLOSED GRANTS
alter table public.primary_operation enable row level security;
revoke all on public.primary_operation from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_operation to service_role;
alter table public.primary_targets enable row level security;
revoke all on public.primary_targets from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_targets to service_role;
alter table public.primary_manifest_history enable row level security;
revoke all on public.primary_manifest_history from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_manifest_history to service_role;
create trigger primary_manifest_history_immutable before update or delete on public.primary_manifest_history for each row execute function public.primary_immutable();
create trigger primary_manifest_history_no_truncate before truncate on public.primary_manifest_history for each statement execute function public.primary_immutable();
alter table public.primary_policy_bindings enable row level security;
revoke all on public.primary_policy_bindings from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_policy_bindings to service_role;
create trigger primary_policy_bindings_immutable before update or delete on public.primary_policy_bindings for each row execute function public.primary_immutable();
create trigger primary_policy_bindings_no_truncate before truncate on public.primary_policy_bindings for each statement execute function public.primary_immutable();
alter table public.primary_source_attempts enable row level security;
revoke all on public.primary_source_attempts from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_source_attempts to service_role;
create trigger primary_source_attempts_immutable before update or delete on public.primary_source_attempts for each row execute function public.primary_immutable();
create trigger primary_source_attempts_no_truncate before truncate on public.primary_source_attempts for each statement execute function public.primary_immutable();
alter table public.primary_capture_intents enable row level security;
revoke all on public.primary_capture_intents from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_capture_intents to service_role;
create trigger primary_capture_intents_immutable before update or delete on public.primary_capture_intents for each row execute function public.primary_immutable();
create trigger primary_capture_intents_no_truncate before truncate on public.primary_capture_intents for each statement execute function public.primary_immutable();
alter table public.primary_capture_chunks enable row level security;
revoke all on public.primary_capture_chunks from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_capture_chunks to service_role;
create trigger primary_capture_chunks_immutable before update or delete on public.primary_capture_chunks for each row execute function public.primary_immutable();
create trigger primary_capture_chunks_no_truncate before truncate on public.primary_capture_chunks for each statement execute function public.primary_immutable();
alter table public.primary_source_receipts enable row level security;
revoke all on public.primary_source_receipts from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_source_receipts to service_role;
create trigger primary_source_receipts_immutable before update or delete on public.primary_source_receipts for each row execute function public.primary_immutable();
create trigger primary_source_receipts_no_truncate before truncate on public.primary_source_receipts for each statement execute function public.primary_immutable();
alter table public.primary_source_validations enable row level security;
revoke all on public.primary_source_validations from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_source_validations to service_role;
create trigger primary_source_validations_immutable before update or delete on public.primary_source_validations for each row execute function public.primary_immutable();
create trigger primary_source_validations_no_truncate before truncate on public.primary_source_validations for each statement execute function public.primary_immutable();
alter table public.primary_events enable row level security;
revoke all on public.primary_events from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_events to service_role;
create trigger primary_events_immutable before update or delete on public.primary_events for each row execute function public.primary_immutable();
create trigger primary_events_no_truncate before truncate on public.primary_events for each statement execute function public.primary_immutable();
alter table public.primary_packet_reviews enable row level security;
revoke all on public.primary_packet_reviews from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_packet_reviews to service_role;
create trigger primary_packet_reviews_immutable before update or delete on public.primary_packet_reviews for each row execute function public.primary_immutable();
create trigger primary_packet_reviews_no_truncate before truncate on public.primary_packet_reviews for each statement execute function public.primary_immutable();
alter table public.primary_derived_snapshots enable row level security;
revoke all on public.primary_derived_snapshots from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.primary_derived_snapshots to service_role;
create trigger primary_derived_snapshots_immutable before update or delete on public.primary_derived_snapshots for each row execute function public.primary_immutable();
create trigger primary_derived_snapshots_no_truncate before truncate on public.primary_derived_snapshots for each statement execute function public.primary_immutable();
-- Close every C helper/overload explicitly before granting the narrow API.
revoke all on function public.primary_immutable() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_manifest_guard() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_set_operation(uuid,boolean) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_live(text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_claim() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_defer(text,uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_begin_request(text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_uri_octets(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_robots_allows(text,boolean,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_current_policy(text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_capture_open(text,uuid,uuid,text,integer,integer,text,timestamptz,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_capture_chunk(text,uuid,uuid,integer,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_capture_seal(text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_validate_source(text,uuid,text,integer,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_source_error(text,uuid,text,integer) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_fail(text,uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_canonical(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_digest(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_keys(jsonb,text[]) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_day(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_instant(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_scaled(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_decimal(numeric) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_round_ratio(numeric,numeric) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_amount(jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_citations(jsonb,text,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_profit(jsonb,text,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_evaluate_packet(jsonb,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_number_text(numeric) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_verified_quote(text,date) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_check_receipts(jsonb,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_record_review(jsonb,text,boolean,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_accept(uuid,text,bigint,bigint) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_fundamental_projection(timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.primary_transport_status() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.primary_transport_status() to service_role;
grant execute on function public.primary_set_operation(uuid,boolean) to service_role;
grant execute on function public.primary_claim() to service_role;
grant execute on function public.primary_defer(text,uuid,text) to service_role;
grant execute on function public.primary_begin_request(text,uuid) to service_role;
grant execute on function public.primary_capture_open(text,uuid,uuid,text,integer,integer,text,timestamptz,timestamptz) to service_role;
grant execute on function public.primary_capture_chunk(text,uuid,uuid,integer,text,text) to service_role;
grant execute on function public.primary_capture_seal(text,uuid) to service_role;
grant execute on function public.primary_validate_source(text,uuid,text,integer,text) to service_role;
grant execute on function public.primary_source_error(text,uuid,text,integer) to service_role;
grant execute on function public.primary_fail(text,uuid,text) to service_role;
grant execute on function public.primary_accept(uuid,text,bigint,bigint) to service_role;
grant execute on function public.primary_fundamental_projection(timestamptz) to service_role;
grant execute on function public.primary_verified_quote(text,date) to service_role;
revoke all on function public.market_bind_ngx_policy(uuid,text,text,boolean) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.market_bind_ngx_policy(uuid,text,text,boolean) to service_role;
revoke all on function public.market_admit_ngx_request(uuid) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.market_admit_ngx_request(uuid) to service_role;
revoke all on function public.market_admit_ngx_document(uuid,text) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.market_admit_ngx_document(uuid,text) to service_role;
revoke all on function public.market_put_ngx_document(uuid,text,text,text,text,text) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.market_put_ngx_document(uuid,text,text,text,text,text) to service_role;
revoke all on function public.market_ngx_throttle(uuid,integer) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.market_ngx_throttle(uuid,integer) to service_role;
