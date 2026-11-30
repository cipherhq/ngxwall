-- Existing in-app alert channel; classification notices have a private source key.
alter table public.app_operational_alerts add column dedupe_key text unique;
alter table public.app_operational_alerts add constraint app_sector_alert_key_check check (
 dedupe_key is null or (kind='job_failed'
 and dedupe_key ~ '^sector-classification:[0-9]{4}-[0-9]{2}-[0-9]{2}:[0-9a-f]{64}:ngx-official-sections-v1$'
 and (split_part(dedupe_key,':',2)::date)::text=split_part(dedupe_key,':',2))
);

-- Committed evidence can remain valid even when a worker lost its response or
-- the download cache subsequently became unavailable. No cache read or write.
create function public.market_current_sector_projection_date() returns date
language sql stable security invoker set search_path='' as $$
 with latest as(select *from public.market_verified_sessions order by trade_date desc limit 1)
 select v.trade_date from latest v
 where v.trade_date=(select max(trade_date)from public.market_eod_prices where market='NGX'and currency='NGN')
 and v.row_count=(select count(*)from public.market_eod_prices where market='NGX'and currency='NGN'and trade_date=v.trade_date)
 and v.row_count=(select count(*)from public.market_sector_evidence where trade_date=v.trade_date)
 and v.identities=(select jsonb_agg(jsonb_build_object('symbol',e.symbol,'name',e.name)order by e.symbol)from public.market_sector_evidence e where e.trade_date=v.trade_date)
 and not exists(select 1 from public.market_sector_evidence e left join public.market_instruments i on i.market='NGX'and i.symbol=e.symbol
 where e.trade_date=v.trade_date and(e.source_url<>v.source_url or e.body_sha256<>v.body_sha256 or e.mapping_version<>'ngx-official-sections-v1'
 or i.symbol is null or i.currency<>'NGN'or i.name<>e.name or i.sector is distinct from e.sector
 or i.sector_report_date is distinct from e.trade_date or i.sector_source_url is distinct from e.source_url
 or i.sector_source_sha256 is distinct from e.body_sha256 or i.sector_mapping_version is distinct from e.mapping_version));
$$;
revoke all on function public.market_current_sector_projection_date() from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create function public.market_resolve_sector_alerts(p_date date) returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 -- A validated full latest projection supersedes earlier notices for this
 -- classification policy. Retain history; unrelated operational alerts survive.
 update public.app_operational_alerts set resolved_at=clock_timestamp()
 where kind='job_failed'and dedupe_key like 'sector-classification:%:ngx-official-sections-v1'
 and split_part(dedupe_key,':',2)::date<=p_date and resolved_at is null;
 get diagnostics n=row_count;return n;
end $$;
revoke all on function public.market_resolve_sector_alerts(date) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

alter function public.market_apply_sector_evidence(date,text,jsonb) rename to market_apply_sector_evidence_rows;
revoke all on function public.market_apply_sector_evidence_rows(date,text,jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.market_apply_sector_evidence(p_date date,p_sha text,p_records jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 -- Shared with the failure recorder: either failure is recorded then resolved,
 -- or committed success is observed before a late/response-lost failure notice.
 perform pg_advisory_xact_lock(hashtextextended('market-sector-alerts-v1',0));
 n:=public.market_apply_sector_evidence_rows(p_date,p_sha,p_records);
 perform public.market_resolve_sector_alerts(p_date);
 return n;
end $$;
revoke all on function public.market_apply_sector_evidence(date,text,jsonb) from public,anon,authenticated;
grant execute on function public.market_apply_sector_evidence(date,text,jsonb) to service_role;

create function public.market_record_sector_failure(p_date date,p_sha text) returns boolean
language plpgsql security definer set search_path='' as $$
declare applied date; key text;
begin
 perform pg_advisory_xact_lock(hashtextextended('market-sector-alerts-v1',0));
 if not exists(select 1 from public.market_verified_sessions where trade_date=p_date and body_sha256=p_sha)
 then raise exception 'Verified sector report required';end if;
 applied:=public.market_current_sector_projection_date();
 if applied is not null and applied>=p_date then
  perform public.market_resolve_sector_alerts(applied);return true;
 end if;
 key:='sector-classification:'||p_date::text||':'||p_sha||':ngx-official-sections-v1';
 insert into public.app_operational_alerts(kind,detail,dedupe_key)
 values('job_failed','Closing prices were saved, but the sector update could not be confirmed. Retry recorded sectors from the existing cache.',key)
 on conflict(dedupe_key)do update set resolved_at=null,acknowledged_at=null
 where app_operational_alerts.resolved_at is not null;
 return true;
end $$;
revoke all on function public.market_record_sector_failure(date,text) from public,anon,authenticated;
grant execute on function public.market_record_sector_failure(date,text) to service_role;
