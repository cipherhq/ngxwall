-- Complete authoritative current-session identity snapshot, never registry pruning.
create function public.news_tag_current_reference()returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare v public.market_verified_sessions; ids jsonb; proof jsonb;
begin
 select *into v from public.market_verified_sessions order by trade_date desc limit 1;
 if v.trade_date is null or v.trade_date>(statement_timestamp()at time zone'Africa/Lagos')::date
 or v.row_count not between 1 and 2000 or jsonb_array_length(v.identities)<>v.row_count
 or v.source_url is distinct from 'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(v.trade_date,'DD-MM-YYYY')||'.pdf'
 or v.body_sha256!~'^[0-9a-f]{64}$'
 or v.row_count<>(select count(*) from public.market_eod_prices where market='NGX'and currency='NGN'and trade_date=v.trade_date)
 then return null;end if;
 select jsonb_agg(jsonb_build_object('symbol',p.symbol,'name',i.name)order by p.symbol)into ids
 from public.market_eod_prices p join public.market_instruments i on i.market=p.market and i.symbol=p.symbol and i.currency='NGN'
 where p.market='NGX'and p.currency='NGN'and p.trade_date=v.trade_date;
 if ids is distinct from v.identities or jsonb_array_length(ids)<>v.row_count
 or (select count(distinct x->>'symbol') from jsonb_array_elements(ids)x)<>v.row_count then return null;end if;
 proof:=jsonb_build_object('as_of',v.trade_date,'source_url',v.source_url,'body_sha256',v.body_sha256,'row_count',v.row_count,'instruments',ids);
 return proof||jsonb_build_object('fingerprint',encode(sha256(convert_to(proof::text,'UTF8')),'hex'));
end $$;
revoke all on function public.news_tag_current_reference() from public,anon,authenticated;
grant execute on function public.news_tag_current_reference() to service_role;

alter table public.llm_reservations add column tag_reference jsonb;
create function public.news_tag_reference_immutable()returns trigger language plpgsql set search_path='' as $$
begin
 if TG_OP='INSERT' then
  if nullif(current_setting('ngxwall.tag_reference',true),'')is not null then new.tag_reference:=current_setting('ngxwall.tag_reference',true)::jsonb;end if;
 elsif new.tag_reference is distinct from old.tag_reference then raise exception 'Admitted reference is immutable';end if;
 return new;
end $$;
revoke all on function public.news_tag_reference_immutable() from public,anon,authenticated,service_role;
create trigger llm_tag_reference_immutable before insert or update on public.llm_reservations for each row execute function public.news_tag_reference_immutable();

-- Old six-argument financial implementation remains unchanged, private to wrapper.
revoke all on function public.llm_reserve_quality(uuid,text,text,text,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.llm_reserve_quality(p_article uuid,p_provider text,p_model text,p_version text,p_policy_version text,p_context_id uuid,p_reference jsonb)returns uuid
language plpgsql security definer set search_path='' as $$
declare current_ref jsonb; token uuid; previous_ref text;
begin
 -- Same metadata lock order as market writes, held through financial admission.
 lock table public.market_instruments in share mode;
 lock table public.market_eod_prices in share mode;
 lock table public.market_verified_sessions in share mode;
 current_ref:=public.news_tag_current_reference();
 if current_ref is null or p_reference is distinct from current_ref or octet_length(p_reference::text)>65536
 then raise exception using errcode='PXR01',message='Tag reference changed';end if;
 previous_ref:=current_setting('ngxwall.tag_reference',true);
 perform set_config('ngxwall.tag_reference',current_ref::text,true);
 token:=public.llm_reserve_quality(p_article,p_provider,p_model,p_version,p_policy_version,p_context_id);
 perform set_config('ngxwall.tag_reference',coalesce(previous_ref,''),true);
 return token;
end $$;
revoke all on function public.llm_reserve_quality(uuid,text,text,text,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.llm_reserve_quality(uuid,text,text,text,text,uuid,jsonb) to service_role;

create table public.news_tag_reference_incidents(
 id uuid primary key default gen_random_uuid(),
 reason text not null check(reason in('reference_unavailable','reference_incomplete','reference_ambiguous','reference_oversized','reference_changed')),
 alert_id uuid not null references public.app_operational_alerts(id),
 opened_at timestamptz not null default clock_timestamp(),resolved_at timestamptz
);
alter table public.news_tag_reference_incidents enable row level security;
revoke all on public.news_tag_reference_incidents from public,anon,authenticated,service_role;
grant select on public.news_tag_reference_incidents to service_role;
create index news_tag_reference_incident_alert_idx on public.news_tag_reference_incidents(alert_id);
create unique index news_tag_reference_one_open on public.news_tag_reference_incidents((true))where resolved_at is null;
create function public.news_tag_reference_readiness(p_reason text,p_reference jsonb default null)returns boolean
language plpgsql security definer set search_path='' as $$
declare notice uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('news-tag-reference-readiness-v1',0));
 if p_reason is null then
  if p_reference is null or p_reference is distinct from public.news_tag_current_reference()or octet_length(p_reference::text)>65536 then return false;end if;
  update public.app_operational_alerts a set resolved_at=clock_timestamp() from public.news_tag_reference_incidents i where i.alert_id=a.id and i.resolved_at is null and a.kind='job_failed'and a.resolved_at is null;
  update public.news_tag_reference_incidents set resolved_at=clock_timestamp()where resolved_at is null;
  return true;
 end if;
 if p_reason not in('reference_unavailable','reference_incomplete','reference_ambiguous','reference_oversized','reference_changed')then raise exception 'Invalid reference diagnostic';end if;
 if exists(select 1 from public.news_tag_reference_incidents where resolved_at is null)then return true;end if;
 insert into public.app_operational_alerts(kind,detail)values('job_failed','News tagging reference could not be verified. Tagging has not been admitted; the owner can inspect reference readiness.')returning id into notice;
 insert into public.news_tag_reference_incidents(reason,alert_id)values(p_reason,notice);
 return true;
end $$;
revoke all on function public.news_tag_reference_readiness(text,jsonb) from public,anon,authenticated;
grant execute on function public.news_tag_reference_readiness(text,jsonb) to service_role;
