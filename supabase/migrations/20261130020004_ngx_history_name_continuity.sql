-- Reviewed primary-source name continuity; never inferred from ticker equality.
create table public.market_reviewed_name_continuity (
 market text not null check(market='NGX'),
 symbol text not null check(symbol ~ '^[A-Z][A-Z0-9.-]{0,19}$'),
 historical_name text not null check(length(historical_name) between 1 and 300),
 canonical_name text not null check(length(canonical_name) between 1 and 300 and canonical_name<>historical_name),
 valid_from date not null,
 valid_through date not null check(valid_through>=valid_from),
 bulletin_date date not null check(bulletin_date>valid_through),
 source_url text not null check(source_url like 'https://doclib.ngxgroup.com/%'),
 reference text not null check(length(reference) between 1 and 120),
 note text not null check(length(note) between 1 and 500),
 primary key(market,symbol,historical_name,canonical_name,valid_from)
);
alter table public.market_reviewed_name_continuity enable row level security;
revoke all on public.market_reviewed_name_continuity from public,anon,authenticated,service_role;
grant select on public.market_reviewed_name_continuity to service_role;
insert into public.market_reviewed_name_continuity values(
 'NGX','CORNERST','CORNERSTONE INSURANCE PLC','CORNERSTONE PLC','2026-09-04','2026-11-25','2026-11-26',
 'https://doclib.ngxgroup.com/Listings-site/corporate-disclosure-site/Documents/Market%20Bulletin%20on%20the%20Change%20of%20Name%20of%20Cornerstone%20Insurance%20Plc.pdf',
 'NGXREG/IRD/MB123/26/11/26',
 'NGX confirms the implemented name change and unchanged CORNERST symbol. This reviewed interval is limited to the authorized history window; dated shares and complete source manifests remain required.'
);

create table public.market_history_identity_recoveries (
 trade_date date primary key references public.market_history_targets(trade_date),
 run_id uuid not null references public.market_history_run(id),
 recovered_by uuid not null references auth.users(id),
 recovered_at timestamptz not null default clock_timestamp(),
 previous_reason text not null check(previous_reason='historical_conflict'),
 summary_sha256 text not null check(summary_sha256 ~ '^[0-9a-f]{64}$'),
 shares_sha256 text not null check(shares_sha256 ~ '^[0-9a-f]{64}$'),
 summary_attempts integer not null check(summary_attempts between 0 and 3),
 shares_attempts integer not null check(shares_attempts between 0 and 3),
 evidence jsonb not null check(jsonb_typeof(evidence)='array' and jsonb_array_length(evidence) between 1 and 2000)
);
alter table public.market_history_identity_recoveries enable row level security;
revoke all on public.market_history_identity_recoveries from public,anon,authenticated,service_role;
grant select on public.market_history_identity_recoveries to service_role;
create index market_history_identity_recoveries_run_idx on public.market_history_identity_recoveries(run_id);
create index market_history_identity_recoveries_actor_idx on public.market_history_identity_recoveries(recovered_by);

-- These records are immutable even for an accidentally widened future grant.
create function public.market_preserve_history_evidence() returns trigger
language plpgsql set search_path='' as $$
begin raise exception 'History continuity evidence is append-only'; end $$;
revoke all on function public.market_preserve_history_evidence() from public,anon,authenticated,service_role;
create trigger preserve_reviewed_name_continuity before update or delete on public.market_reviewed_name_continuity for each row execute function public.market_preserve_history_evidence();
create trigger preserve_history_identity_recovery before update or delete on public.market_history_identity_recoveries for each row execute function public.market_preserve_history_evidence();

create or replace function public.market_history_claim() returns setof public.market_history_targets
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; now_at timestamptz:=clock_timestamp();
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return; end if;
 -- Recovery and selection share one transaction lock. Re-read target state
 -- only after it is held so an older requeue cannot race a later claim.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-history-order',0));
 now_at:=clock_timestamp();
 if exists(select 1 from public.market_history_targets where status='running' and expires_at>now_at) then return; end if;
 -- One earliest unfinished row overall: SKIP LOCKED would permit overtaking.
 select * into t from public.market_history_targets where status in ('pending','running') order by trade_date limit 1 for update;
 if not found then return; end if;
 if (t.status='running' and t.expires_at>now_at) or t.due_at>now_at then return; end if;
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=t.trade_date and is_trading_day) then
  update public.market_history_targets set status='missing',reason='calendar_conflict',lease_token=null where trade_date=t.trade_date; insert into public.app_operational_alerts(kind,detail,market_history_run_id) values('job_failed','Historical NGX imports need owner review. Check history operations and the missing-date CSV fallback.',t.run_id) on conflict(market_history_run_id) do nothing; return;
 end if;
 -- Complete proof was created atomically with exact price set; never count rows
 -- or rely on a prior success banner/cache entry to infer completeness.
 if exists(select 1 from public.market_verified_sessions v where v.trade_date=t.trade_date and v.row_count=(select count(*) from public.market_eod_prices p where p.market='NGX' and p.trade_date=t.trade_date)) then
  update public.market_history_targets set status='skipped',row_count=(select row_count from public.market_verified_sessions where trade_date=t.trade_date),lease_token=null where trade_date=t.trade_date;
  if not exists(select 1 from public.market_history_targets where run_id=t.run_id and status not in ('loaded','skipped')) then
   update public.app_operational_alerts set resolved_at=coalesce(resolved_at,clock_timestamp()) where market_history_run_id=t.run_id;
  end if;
  return;
 end if;
 if (t.step='summary' and t.summary_attempts>=3) or (t.step='shares' and t.shares_attempts>=3) then
  update public.market_history_targets set status='missing',reason='attempts_exhausted',lease_token=null where trade_date=t.trade_date; insert into public.app_operational_alerts(kind,detail,market_history_run_id) values('job_failed','Historical NGX imports need owner review. Check history operations and the missing-date CSV fallback.',t.run_id) on conflict(market_history_run_id) do nothing; return;
 end if;
 update public.market_history_targets set status='running',lease_token=gen_random_uuid(),started_at=now_at,expires_at=now_at+interval '90 seconds',reason=null where trade_date=t.trade_date returning * into t;
 return next t;
end $$;
revoke all on function public.market_history_claim() from public,anon,authenticated;
grant execute on function public.market_history_claim() to service_role;

create or replace function public.market_history_import(p_date date,p_token uuid,p_records jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; ids jsonb; item jsonb; n integer; preexisting integer; url text;
begin
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then raise exception 'Collection disabled'; end if;
 select * into t from public.market_history_targets where trade_date=p_date and lease_token=p_token and status='running' and expires_at>clock_timestamp() and step='import' for update;
 if not found then raise exception 'History lease expired'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||p_date::text,0));
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=p_date and is_trading_day) then raise exception 'Calendar conflict'; end if;
 select identities into ids from public.market_historical_identities where report_date=t.shares_date and report_date=p_date;
 if ids is null or jsonb_typeof(p_records)<>'array' then raise exception 'Identity evidence missing'; end if;
 n:=jsonb_array_length(p_records);
 if n not between 1 and 2000 or n<>jsonb_array_length(ids) or n<>(select count(distinct x->>'symbol') from jsonb_array_elements(p_records) x) then raise exception 'Incomplete universe'; end if;
 url:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf';
 if not exists(select 1 from public.market_document_cache where source_url=url and body_sha256=t.summary_sha256) then raise exception 'Source evidence missing'; end if;
 if exists(select 1 from public.market_eod_prices p where p.market='NGX' and p.trade_date=p_date and not exists(select 1 from jsonb_array_elements(p_records) x where x->>'symbol'=p.symbol)) then raise exception 'Conflicting historical universe'; end if;
 select count(*) into preexisting from public.market_eod_prices where market='NGX' and trade_date=p_date;
 for item in select value from jsonb_array_elements(p_records) loop
  if item->>'market' is distinct from 'NGX' or item->>'currency' is distinct from 'NGN' or (item->>'tradeDate')::date is distinct from p_date or item->>'open' is not null or item->>'high' is not null or item->>'low' is not null or
   not exists(select 1 from jsonb_array_elements(ids) x where x->>'symbol'=item->>'symbol' and x->>'name'=item->>'name') then raise exception 'Historical identity mismatch'; end if;
  if exists(select 1 from public.market_instruments i where i.market='NGX' and i.symbol=item->>'symbol' and i.name<>item->>'name' and not exists(
   select 1 from public.market_reviewed_name_continuity e where e.market=i.market and e.symbol=i.symbol and e.historical_name=item->>'name' and e.canonical_name=i.name and p_date between e.valid_from and e.valid_through
  )) then raise exception 'Unresolved historical issuer continuity'; end if;
  -- Only fill previously absent instruments; historical aliases never rewrite
  -- a modern canonical name/sector. Capitalization is source-observed per date.
  insert into public.market_instruments(market,symbol,currency,name,sector) values('NGX',item->>'symbol','NGN',item->>'name',item->>'sector') on conflict do nothing;
  insert into public.market_eod_prices(market,symbol,trade_date,currency,close,open,high,low,volume,change_pct,market_cap,source_url)
  values('NGX',item->>'symbol',p_date,'NGN',(item->>'close')::numeric,null,null,null,(item->>'volume')::bigint,(item->>'changePct')::numeric,(item->>'marketCap')::numeric,url) on conflict do nothing;
  if exists(select 1 from public.market_eod_prices p where p.market='NGX' and p.symbol=item->>'symbol' and p.trade_date=p_date and (p.close is distinct from (item->>'close')::numeric or p.open is not null or p.high is not null or p.low is not null or p.volume is distinct from (item->>'volume')::bigint or p.change_pct is distinct from (item->>'changePct')::numeric or p.market_cap is distinct from (item->>'marketCap')::numeric)) then raise exception 'Conflicting historical price'; end if;
 end loop;
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) values(p_date,url,t.summary_sha256,n,ids) on conflict do nothing;
 if exists(select 1 from public.market_verified_sessions where trade_date=p_date and (body_sha256<>t.summary_sha256 or row_count<>n or identities<>ids)) then raise exception 'Verified session conflict'; end if;
 update public.market_history_targets set status=case when preexisting=n then 'skipped' else 'loaded' end,row_count=n,lease_token=null where trade_date=p_date;
 -- Resolve only this run's notice after every frozen date has complete proof.
 -- The original alert and recovery audit remain retained in the owner list.
 if not exists(select 1 from public.market_history_targets where run_id=t.run_id and status not in ('loaded','skipped')) then
  update public.app_operational_alerts set resolved_at=coalesce(resolved_at,clock_timestamp()) where market_history_run_id=t.run_id;
 end if;
 -- Deliberately no market_import_runs / scheduler / reports / paper side effects.
 if t.expires_at<=clock_timestamp() then raise exception 'History lease expired'; end if;
 return n;
end $$;
revoke all on function public.market_history_import(date,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.market_history_import(date,uuid,jsonb) to service_role;


-- Recovery can only requeue an uncommitted, exact cached import once. It never
-- reopens downloads, resets attempts, changes a run or clears alert history.
create function public.market_history_recover_identity(p_owner uuid,p_date date,p_records jsonb,p_summary_sha text,p_shares_sha text) returns boolean
language plpgsql security definer set search_path='' as $$
declare t public.market_history_targets; h public.market_historical_identities; matched_evidence jsonb; n integer;
begin
 perform 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active' for share;
 if not found then raise exception 'Owner authorization required'; end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then raise exception 'Collection stopped'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-history-order',0));
 -- Do not insert an older unfinished date ahead of an already admitted worker.
 if exists(select 1 from public.market_history_targets where status='running' and expires_at>clock_timestamp()) then return false; end if;
 select * into t from public.market_history_targets where trade_date=p_date for update;
 if not found then return false; end if;
 if exists(select 1 from public.market_history_identity_recoveries where trade_date=p_date) then return false; end if;
 if t.status<>'missing' or t.reason<>'historical_conflict' or t.step<>'import' or t.shares_date is distinct from p_date then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-price:'||p_date::text,0));
 if exists(select 1 from public.market_eod_prices where market='NGX' and trade_date=p_date) or exists(select 1 from public.market_verified_sessions where trade_date=p_date) then return false; end if;
 if not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=p_date and is_trading_day) then return false; end if;
 select * into h from public.market_historical_identities where report_date=p_date for share;
 if not found or h.body_sha256 is distinct from p_shares_sha or t.summary_sha256 is distinct from p_summary_sha then return false; end if;
 perform 1 from public.market_document_cache where source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf' and body_sha256=p_summary_sha for share;
 if not found then return false; end if;
 perform 1 from public.market_document_cache where source_url=h.source_url and source_url='https://doclib.ngxgroup.com/DownloadsContent/SHARES%20OUTSTANDING%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf' and body_sha256=p_shares_sha for share;
 if not found or jsonb_typeof(p_records) is distinct from 'array' then return false; end if;
 n:=jsonb_array_length(p_records);
 if n not between 1 and 2000 or n<>jsonb_array_length(h.identities) or n<>(select count(distinct x->>'symbol') from jsonb_array_elements(p_records)x) then return false; end if;
 if exists(select 1 from jsonb_array_elements(p_records)x where x->>'market' is distinct from 'NGX' or x->>'currency' is distinct from 'NGN' or (x->>'tradeDate')::date is distinct from p_date or x->>'open' is not null or x->>'high' is not null or x->>'low' is not null or not exists(select 1 from jsonb_array_elements(h.identities)i where i->>'symbol'=x->>'symbol' and i->>'name'=x->>'name')) then return false; end if;
 -- At least one actual mismatch must have exact reviewed evidence, and none
 -- may remain uncovered. Current names are locked through requeue admission.
 perform 1 from public.market_instruments i where i.market='NGX' and exists(select 1 from jsonb_array_elements(p_records)x where x->>'symbol'=i.symbol) order by i.symbol for share;
 if exists(select 1 from jsonb_array_elements(p_records)x join public.market_instruments i on i.market='NGX' and i.symbol=x->>'symbol' where i.name<>x->>'name' and not exists(select 1 from public.market_reviewed_name_continuity e where e.market=i.market and e.symbol=i.symbol and e.historical_name=x->>'name' and e.canonical_name=i.name and p_date between e.valid_from and e.valid_through)) then return false; end if;
 select jsonb_agg(to_jsonb(e) order by e.symbol,e.valid_from) into matched_evidence from public.market_reviewed_name_continuity e where p_date between e.valid_from and e.valid_through and exists(select 1 from jsonb_array_elements(p_records)x join public.market_instruments i on i.market=e.market and i.symbol=e.symbol where x->>'symbol'=e.symbol and x->>'name'=e.historical_name and i.name=e.canonical_name);
 if matched_evidence is null then return false; end if;
 insert into public.market_history_identity_recoveries(trade_date,run_id,recovered_by,previous_reason,summary_sha256,shares_sha256,summary_attempts,shares_attempts,evidence) values(p_date,t.run_id,p_owner,t.reason,p_summary_sha,p_shares_sha,t.summary_attempts,t.shares_attempts,matched_evidence);
 update public.market_history_targets set status='pending',reason=null,due_at=clock_timestamp(),lease_token=null where trade_date=p_date;
 return true;
end $$;
revoke all on function public.market_history_recover_identity(uuid,date,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.market_history_recover_identity(uuid,date,jsonb,text,text) to service_role;
