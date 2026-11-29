-- One owner-authorized verification: Friday close, invoked on Nov 29 WAT.
-- The private helper makes exact timezone boundary behavior testable; clients
-- cannot supply a clock or invoke it through the Data API.
create function public.market_manual_eod_deadline(p_now timestamptz) returns timestamptz
language sql immutable security invoker set search_path='' as $$
 select case when (p_now at time zone 'Africa/Lagos')::date=date '2026-11-29'
 then timestamp '2026-11-30 00:00:00' at time zone 'Africa/Lagos' else null end
$$;
revoke all on function public.market_manual_eod_deadline(timestamptz) from public,anon,authenticated,service_role;

create function public.market_claim_manual_eod() returns table(slot text,token uuid)
language plpgsql security definer set search_path='' as $$
declare deadline timestamptz; chosen text; claimed uuid;
begin
 deadline:=public.market_manual_eod_deadline(clock_timestamp());
 if deadline is null then return; end if;
 perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
 if not found then return; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ngx-eod:2026-11-27',0));
 -- Calendar and ledger reads cannot race owner changes within this claim.
 perform 1 from public.market_calendar where market='NGX' and calendar_date between date '2026-11-27' and date '2026-11-29' for share;
 if (select count(*) from public.market_calendar where market='NGX' and calendar_date between date '2026-11-27' and date '2026-11-29')<>3
 or not exists(select 1 from public.market_calendar where market='NGX' and calendar_date=date '2026-11-27' and is_trading_day)
 or exists(select 1 from public.market_calendar where market='NGX' and calendar_date>date '2026-11-27' and calendar_date<=date '2026-11-29' and is_trading_day) then
  raise exception 'Authorized latest trade date unavailable';
 end if;
 select candidate into chosen from (values ('16:30'),('17:00'),('18:00')) as s(candidate)
 where not exists(select 1 from public.market_scheduler_claims c where c.market='NGX' and c.trade_date=date '2026-11-27' and c.slot=s.candidate)
 order by candidate limit 1;
 if chosen is null then return; end if;
 claimed:=public.market_claim_scheduler_slot(date '2026-11-27',chosen);
 if claimed is null then return; end if;
 if clock_timestamp()>=deadline then raise exception 'Manual import authorization expired'; end if;
 update public.market_scheduler_claims c set lease_expires_at=least(c.lease_expires_at,deadline)
 where c.market='NGX' and c.trade_date=date '2026-11-27' and c.slot=chosen and c.lease_token=claimed and c.status='running';
 return query select chosen,claimed;
end $$;
revoke all on function public.market_claim_manual_eod() from public,anon,authenticated;
grant execute on function public.market_claim_manual_eod() to service_role;

-- A manual authorization may end sooner than the invocation bound. Clip the
-- request permit too, so cache writes inherit that same deadline.
create or replace function public.market_begin_ngx_request(p_trade_date date,p_slot text,p_lease_token uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare token uuid; expiry timestamptz; lease_start timestamptz; permit_deadline timestamptz;
begin
  -- Take locks in the same flag-then-lease order as scheduled imports.
  perform 1 from public.market_feature_flags where name='ngx_collection_enabled' and enabled for share;
  if not found then return null; end if;
  select lease_expires_at,started_at into expiry,lease_start from public.market_scheduler_claims
    where market='NGX' and trade_date=p_trade_date and slot=p_slot
      and status='running' and lease_token=p_lease_token for share;
  permit_deadline := least(lease_start + interval '90 seconds',expiry);
  if expiry is null or expiry <= clock_timestamp() or permit_deadline <= clock_timestamp() then return null; end if;
  insert into public.market_ngx_request_permits(expires_at,trade_date,slot,lease_token) values(permit_deadline,p_trade_date,p_slot,p_lease_token) returning id into token;
  return token;
end $$;
revoke all on function public.market_begin_ngx_request(date,text,uuid) from public, anon, authenticated;
grant execute on function public.market_begin_ngx_request(date,text,uuid) to service_role;

