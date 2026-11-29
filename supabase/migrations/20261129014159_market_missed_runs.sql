-- Track the last collection switch transition, so a newly enabled source is
-- never accused of missing slots while it was disabled.
alter table public.market_feature_flags add column enabled_changed_at timestamptz not null default now();
create function public.market_flag_track_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if new.enabled is distinct from old.enabled then new.enabled_changed_at:=clock_timestamp();
 else new.enabled_changed_at:=old.enabled_changed_at; end if;
 return new;
end $$;
create trigger market_flag_track_transition before update of enabled on public.market_feature_flags
for each row execute function public.market_flag_track_transition();
revoke all on function public.market_flag_track_transition() from public,anon,authenticated;

-- One durable notice per trade date; concurrent owner visits cannot duplicate.
create table public.market_missed_run_notices (
 trade_date date primary key,
 created_at timestamptz not null default now()
);
alter table public.market_missed_run_notices enable row level security;
revoke all on public.market_missed_run_notices from public,anon,authenticated;
grant select,insert on public.market_missed_run_notices to service_role;

-- Opportunistic, owner-triggered monitor; service only. It detects absent cron
-- slots after all WAT delivery windows have ended, not as an independent cron.
-- A successful earlier slot legitimately suppresses later scheduled attempts.
create function public.market_detect_missed_runs(p_now timestamptz default clock_timestamp()) returns integer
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
revoke all on function public.market_detect_missed_runs(timestamptz) from public,anon,authenticated;
grant execute on function public.market_detect_missed_runs(timestamptz) to service_role;
