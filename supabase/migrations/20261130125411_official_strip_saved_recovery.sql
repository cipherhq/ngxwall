-- Selective rollback of failed rollout; no data, allowance or history reset.
update public.strip_sources set enabled=false,stopped=true,revision=revision+1 where id in('ngx','nbs')and(enabled or not stopped);
update public.strip_jobs set status='failed',expires_at=clock_timestamp() where source_id in('ngx','nbs')and status='running';

create table public.strip_ngx_recovery_audits(
 id bigint generated always as identity primary key,
 trade_date date not null unique,
 request_id uuid not null unique references public.market_ngx_request_history(id),
 source_url text not null check(source_url ~ '^https://doclib[.]ngxgroup[.]com/DownloadsContent/COVERPAGE%20FOR%20[0-9]{2}-[0-9]{2}-[0-9]{4}[.]pdf$'),
 body_sha256 text not null check(body_sha256 ~ '^[0-9a-f]{64}$'),
 actor_id uuid not null references auth.users(id),
 source_revision bigint not null,
 parser_version text not null check(parser_version='ngx-coverpage-v2'),
 observation_ids bigint[]not null check(cardinality(observation_ids)=2),
 recovered_at timestamptz not null default clock_timestamp()
);
alter table public.strip_ngx_recovery_audits enable row level security;
revoke all on public.strip_ngx_recovery_audits from public,anon,authenticated,service_role;
grant select on public.strip_ngx_recovery_audits to service_role;
create index strip_ngx_recovery_actor_idx on public.strip_ngx_recovery_audits(actor_id);
create trigger strip_ngx_recovery_append_only before update or delete on public.strip_ngx_recovery_audits for each row execute function public.strip_append_only();

create or replace function public.strip_insert_observations(p_source text,p_records jsonb,p_sha text) returns void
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
   values(p_source,r->>'series',(r->>'value')::numeric,(r->>'observedOn')::date,r->>'referenceMonth',(r->>'releasedOn')::date,(r->>'maturityOn')::date,(r->>'nextReleaseOn')::date,r->>'sourceUrl',p_sha,case when p_source='ngx'then'ngx-coverpage-v2'else'official-strip-v1'end,old_id);
  end if;
 end loop;
end $$;
revoke all on function public.strip_insert_observations(text,jsonb,text) from public,anon,authenticated,service_role;


alter table public.strip_observations drop constraint strip_observations_parser_version_check;
alter table public.strip_observations add constraint strip_observations_parser_version_check check(parser_version='official-strip-v1'or(source_id='ngx'and parser_version='ngx-coverpage-v2'));

-- Pure metadata snapshot: this never claims, fetches or changes source state.
create function public.strip_ngx_recovery_snapshot(p_actor uuid)
returns table(trade_date date,request_id uuid,source_url text,body_sha256 text,source_revision bigint)
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active';
 if not found then raise exception'Owner required';end if;
 if not exists(select 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled)then return;end if;
 return query select b.trade_date,h.id,d.source_url,d.body_sha256,s.revision
 from public.strip_ngx_bootstrap b
 join public.strip_sources s on s.id='ngx'and s.stopped and not s.enabled
 join public.market_daily_documents d on d.trade_date=b.trade_date and d.document='coverpage'and d.status in('downloaded','validated')
 join public.market_ngx_request_history h on h.id=d.request_id and h.kind='bootstrap'and h.document='coverpage'and h.slot='bootstrap'and h.trade_date=b.trade_date
 join public.market_document_cache c on c.source_url=d.source_url and c.body_sha256=d.body_sha256
 where b.singleton and b.status='failed'and b.requests_used=1
 and d.source_url='https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20'||to_char(b.trade_date,'DD-MM-YYYY')||'.pdf'
 and octet_length(pg_catalog.decode(c.body_base64,'base64'))between 5 and 15000000
 and substring(pg_catalog.decode(c.body_base64,'base64') from 1 for 5)=pg_catalog.decode('JVBERi0=','base64')
 and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(c.body_base64,'base64')),'hex')=d.body_sha256;
end $$;
revoke all on function public.strip_ngx_recovery_snapshot(uuid) from public,anon,authenticated;
grant execute on function public.strip_ngx_recovery_snapshot(uuid) to service_role;

-- Atomic, offline publication under current owner/global/source/proof fences.
create function public.strip_recover_ngx_bootstrap(p_actor uuid,p_revision bigint,p_request uuid,p_sha text,p_records jsonb)returns boolean
language plpgsql security definer set search_path='' as $$
declare b public.strip_ngx_bootstrap; d public.market_daily_documents; existing public.strip_ngx_recovery_audits; url text; ids bigint[];
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active'for share;
 if not found then raise exception'Owner required';end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled'and enabled for share;
 if not found then return false;end if;
 perform 1 from public.strip_sources where id='ngx'and stopped and not enabled and revision=p_revision for update;
 if not found then return false;end if;
 select *into b from public.strip_ngx_bootstrap where singleton and status='failed'and requests_used=1 for share;
 if not found then return false;end if;
 url:='https://doclib.ngxgroup.com/DownloadsContent/COVERPAGE%20FOR%20'||to_char(b.trade_date,'DD-MM-YYYY')||'.pdf';
 select *into d from public.market_daily_documents where trade_date=b.trade_date and document='coverpage'and status in('downloaded','validated')and source_url=url and request_id=p_request and body_sha256=p_sha for share;
 if not found then return false;end if;
 perform 1 from public.market_ngx_request_history where id=p_request and kind='bootstrap'and document='coverpage'and slot='bootstrap'and trade_date=b.trade_date for share;
 if not found then return false;end if;
 perform 1 from public.market_document_cache where source_url=url and body_sha256=p_sha and octet_length(pg_catalog.decode(body_base64,'base64'))between 5 and 15000000 and substring(pg_catalog.decode(body_base64,'base64') from 1 for 5)=pg_catalog.decode('JVBERi0=','base64') and pg_catalog.encode(pg_catalog.sha256(pg_catalog.decode(body_base64,'base64')),'hex')=p_sha for share;
 if not found then return false;end if;
 if p_records is null or jsonb_typeof(p_records)<>'array'or jsonb_array_length(p_records)<>2 then raise exception'Invalid recovered index pair';end if;
 if (select count(distinct x->>'series') from jsonb_array_elements(p_records)x where x->>'series'in('ngx_asi_price','ngx_30_price'))<>2
 or exists(select 1 from jsonb_array_elements(p_records)x where jsonb_typeof(x)<>'object'or not(x?&array['series','value','observedOn','sourceUrl'])or exists(select 1 from jsonb_object_keys(x)k where k not in('series','value','observedOn','sourceUrl'))or x->>'observedOn'<>b.trade_date::text or x->>'sourceUrl'<>url)then raise exception'Invalid recovered index proof';end if;
 select *into existing from public.strip_ngx_recovery_audits where trade_date=b.trade_date;
 if found then
  if existing.request_id<>p_request or existing.body_sha256<>p_sha or existing.source_url<>url then raise exception'Conflicting recovery proof';end if;
  if exists(select 1 from jsonb_array_elements(p_records)x where not exists(select 1 from public.strip_observations o where o.id=any(existing.observation_ids)and o.series=x->>'series'and o.value=(x->>'value')::numeric and o.observed_on=b.trade_date and o.source_url=url and o.body_sha256=p_sha))then raise exception'Conflicting recovered values';end if;
  return true;
 end if;
 -- Existing observations for this initial date would require an explicitly
 -- reviewed correction, never silently attach different provenance to them.
 if exists(select 1 from public.strip_observations where series in('ngx_asi_price','ngx_30_price')and observed_on=b.trade_date)then raise exception'Recovery observations already exist';end if;
 perform public.strip_insert_observations('ngx',p_records,p_sha);
 select array_agg(id order by series)into ids from public.strip_observations where series in('ngx_asi_price','ngx_30_price')and observed_on=b.trade_date and source_url=url and body_sha256=p_sha;
 if cardinality(ids)<>2 then raise exception'Recovery publication incomplete';end if;
 insert into public.strip_ngx_recovery_audits(trade_date,request_id,source_url,body_sha256,actor_id,source_revision,parser_version,observation_ids)
 values(b.trade_date,p_request,url,p_sha,p_actor,p_revision,'ngx-coverpage-v2',ids);
 -- Collection stays stopped; original failed bootstrap, requests and cache
 -- are immutable evidence of the first failed attempt, not rewritten success.
 update public.strip_sources set error_category=null where id='ngx';
 update public.app_operational_alerts set resolved_at=clock_timestamp()where strip_source_id='ngx'and resolved_at is null and detail='The one-time official NGX index check failed. No bootstrap retry is authorized.';
 return true;
end $$;
revoke all on function public.strip_recover_ngx_bootstrap(uuid,bigint,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.strip_recover_ngx_bootstrap(uuid,bigint,uuid,text,jsonb) to service_role;

-- Resume never regenerates initial credit or the already-spent day's job.
create or replace function public.strip_set_source(p_actor uuid,p_source text,p_enabled boolean)returns boolean
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.app_allowlist where user_id=p_actor and role='owner'and status='active'for share;
 if not found then raise exception'Owner required';end if;
 if p_enabled and p_source='ngx'and exists(select 1 from public.strip_ngx_bootstrap where singleton and status='failed'and requests_used=1)and not exists(select 1 from public.strip_ngx_recovery_audits)then raise exception'Verified saved index recovery required';end if;
 if p_enabled and p_source='nbs'and exists(select 1 from public.strip_jobs where source_id='nbs'and status='failed'and job_date>=(clock_timestamp()at time zone'Africa/Lagos')::date)then raise exception'Failed source waits for a later daily allowance';end if;
 update public.strip_sources set enabled=p_enabled,stopped=not p_enabled,revision=revision+1 where id=p_source;
 if not found then raise exception'Unknown source';end if;
 if not p_enabled then update public.strip_jobs set status='failed',expires_at=clock_timestamp()where source_id=p_source and status='running';end if;
 insert into public.strip_control_events(actor,source_id,enabled)values(p_actor,p_source,p_enabled);
 return true;
end $$;
