-- Add finite service-only diagnostics without retaining rejected model content.
-- Billing, immutable attempt fences and independent semantic validation remain
-- the original implementation; one transaction also marks verified recovery.
create table public.forecast_attempt_diagnostics (
 reservation_id uuid primary key references public.llm_reservations(id),
 reason text not null check(reason in ('published','provider_refusal','provider_limit','provider_shape','json','schema','text','citation','ticker','action','dataset','sql_validation','publication_fence','unclassified')),
 alert_id uuid references public.app_operational_alerts(id),
 created_at timestamptz not null default clock_timestamp()
);
create index forecast_diagnostics_alert_idx on public.forecast_attempt_diagnostics(alert_id) where alert_id is not null;
alter table public.forecast_attempt_diagnostics enable row level security;
revoke all on public.forecast_attempt_diagnostics from public,anon,authenticated,service_role;
grant select on public.forecast_attempt_diagnostics to service_role;
create trigger forecast_diagnostics_immutable before update or delete on public.forecast_attempt_diagnostics
 for each row execute function public.llm_immutable();

create function public.forecast_settle_checked(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_content jsonb,p_rejection text) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; a public.forecast_attempts%rowtype; actual bigint; valid boolean; reason text; failure_alert uuid;
begin
 if p_rejection is not null and p_rejection not in ('provider_refusal','provider_limit','provider_shape','json','schema','text','citation','ticker','action','dataset','unclassified') then raise exception 'Invalid Forecast rejection code';end if;
 if p_content is not null and p_rejection is not null then raise exception 'Conflicting Forecast settlement';end if;
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation and purpose='report' for update;
 if not found then raise exception 'Unknown report reservation';end if;
 if r.state='settled' then return false;end if;
 actual:=public.forecast_cost_micro(r.provider,r.model,p_input,p_output,p_cached);
 if p_output>r.max_output_tokens or actual>r.maximum_micro or p_request is null or p_request !~ '^[A-Za-z0-9_.:-]{1,200}$' then raise exception 'Unmeasurable report usage';end if;
 select * into a from public.forecast_attempts where reservation_id=r.id;
 if not found then raise exception 'Missing attempt fence';end if;
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(r.id,p_input,p_output,p_cached,actual,p_request);
 update public.llm_days set reserved_micro=reserved_micro-r.maximum_micro,committed_micro=committed_micro+actual where wat_day=r.wat_day;
 update public.llm_reservations set state='settled' where id=r.id;
 valid:=r.state='reserved' and r.lease_expires_at>clock_timestamp() and public.forecast_validate(p_content,a.snapshot);
 if valid then
  insert into public.forecast_reports(attempt_id,reservation_id,trigger,snapshot,content,provider,model,policy_version) values(a.id,r.id,a.trigger_window,a.snapshot,p_content,r.provider,r.model,'cited-report-v1');
  perform public.forecast_record_status('A cited report was published from stored evidence.');
  reason:='published';
  -- Only failures older than this admitted attempt can be recovered. Keep all
  -- history and unrelated/newer job failures, including concurrent attempts.
  update public.app_operational_alerts alert set resolved_at=clock_timestamp()
  where alert.kind='job_failed' and alert.resolved_at is null and alert.created_at<a.created_at
   and (alert.detail='Forecast output failed validation or publication fencing. No model text was retained.'
     or exists(select 1 from public.forecast_attempt_diagnostics d where d.alert_id=alert.id and d.reason<>'published'));

 else
  reason:=case when r.state<>'reserved' or r.lease_expires_at<=clock_timestamp() then 'publication_fence'
    when p_content is not null then 'sql_validation' else coalesce(p_rejection,'unclassified') end;
  perform public.forecast_record_status('Forecast did not publish: '||reason||'. The attempt remains consumed.');
  begin
   insert into public.app_operational_alerts(kind,detail) values('job_failed','Forecast output rejected: '||reason||'. No model text was retained.') returning id into failure_alert;
  exception when others then raise warning 'Forecast validation alert unavailable';end;
 end if;
 insert into public.forecast_attempt_diagnostics(reservation_id,reason,alert_id) values(r.id,reason,failure_alert);
 return valid;
end $$;

-- Keep legacy reconciliation callers compatible; do not invent a historic
-- rejection reason when they have no output classification.
create or replace function public.forecast_settle(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_content jsonb) returns boolean
language sql security definer set search_path='' as $$
 select public.forecast_settle_checked(p_reservation,p_input,p_output,p_cached,p_request,p_content,case when p_content is null then 'unclassified'::text else null::text end);
$$;
revoke all on function public.forecast_settle_checked(uuid,integer,integer,integer,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.forecast_settle_checked(uuid,integer,integer,integer,text,jsonb,text) to service_role;
revoke all on function public.forecast_settle(uuid,integer,integer,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.forecast_settle(uuid,integer,integer,integer,text,jsonb) to service_role;
