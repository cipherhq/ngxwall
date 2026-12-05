-- Keep the original frozen history cohort distinct from late daily sessions.
alter table public.market_history_targets alter column run_id drop not null;
alter table public.market_history_targets
  add column late_check_date date,
  add column late_check_slot text,
  add constraint market_history_target_origin check (
    (run_id is not null and late_check_date is null and late_check_slot is null)
    or (run_id is null and late_check_date is not null and late_check_slot is not null)
  ),
  add constraint market_history_late_check_fk foreign key (late_check_date, late_check_slot)
    references public.market_publication_checks (trade_date, slot);

-- The owner authorized late published files on 2026-12-05. Register one
-- missing session at a time from recently recorded official index bodies. The
-- original, recorded official index response proves the exact dated URL.
create function public.market_register_late_history() returns boolean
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
    select x.trade_date,x.slot,x.body_base64,x.observed_at
    from public.market_publication_checks x
    join public.market_ngx_request_history h on h.id=x.request_id
      and h.kind='publication' and h.document='publication_index'
      and h.trade_date=x.trade_date and h.slot=x.slot
    where x.status in ('published','awaiting_publication')
      and x.requests_used=1 and x.http_status in (200,304)
      and (x.http_status=304)=x.revalidated and x.observed_at>=h.started_at
      and x.body_base64 is not null and x.body_sha256 is not null
      and encode(sha256(decode(x.body_base64,'base64')),'hex')=x.body_sha256
    order by x.observed_at desc limit 100
  ), listed as (
    select c.trade_date,c.slot,c.body_base64,c.observed_at,row.value as item
    from checks c cross join lateral jsonb_array_elements(
      convert_from(decode(c.body_base64,'base64'),'UTF8')::jsonb->'d'->'results'
    ) row
  )
  select d.calendar_date,c.trade_date as check_date,c.slot as check_slot into candidate
  from listed c join public.market_calendar d on d.market='NGX' and d.is_trading_day
    and d.calendar_date<today and c.trade_date>d.calendar_date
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

-- Hold the same ordering lock through the existing claim, so a concurrently
-- requeued frozen-history target can never be consumed by a late-only tick.
create function public.market_history_claim_late() returns setof public.market_history_targets
language plpgsql security definer set search_path = '' as $$
declare first_run uuid;
begin
  perform 1 from public.market_feature_flags
    where name='ngx_collection_enabled' and enabled for share;
  if not found then return; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-history-order',0));
  select run_id into first_run from public.market_history_targets
    where status in ('pending','running') order by trade_date limit 1 for update;
  if not found or first_run is not null then return; end if;
  return query select * from public.market_history_claim();
end $$;
revoke all on function public.market_history_claim_late() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.market_history_claim_late() to service_role;
