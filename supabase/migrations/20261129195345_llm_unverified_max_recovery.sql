-- Owner-authorized conservative charging: unknown usage is never presented as measured.
alter table public.llm_usage_ledger
 add column settlement_basis text not null default 'verified_actual' check(settlement_basis in ('verified_actual','settled_unverified_max')),
 add column settlement_note text,
 add column failure_reason text,
 alter column input_tokens drop not null,
 alter column output_tokens drop not null,
 alter column cached_tokens drop not null,
 alter column provider_request_id drop not null;
alter table public.llm_usage_ledger add constraint llm_usage_basis_integrity check((
 (settlement_basis='verified_actual' and input_tokens is not null and output_tokens is not null and cached_tokens is not null and provider_request_id is not null and settlement_note is null and failure_reason is null)
 or (settlement_basis='settled_unverified_max' and input_tokens is null and output_tokens is null and cached_tokens is null and provider_request_id is null
  and settlement_note='Provider usage unavailable; the full frozen reservation maximum was charged conservatively.'
  and failure_reason in ('timeout','http_4xx','http_5xx','http_other','stream','response_shape','response_json','response_limit','usage_missing','billing_identity','unknown','expired'))
) is true);
alter table public.llm_days add column unverified_max_count integer not null default 0 check(unverified_max_count>=0);
alter table public.llm_owner_events drop constraint llm_owner_events_event_check;
alter table public.llm_owner_events add constraint llm_owner_events_event_check check(event in ('cap_change','reconcile','resume','recover_unverified_max'));

-- Internal helper is deliberately not executable by service/API roles. Only the
-- owner wrapper may convert pre-existing uncertain records; automatic workers
-- may charge their reserved request or an expired reserved lease.
create function public.llm_settle_unverified_max_internal(p_reservation uuid,p_reason text,p_allow_uncertain boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; events integer;
begin
 if p_reason is null or p_reason not in ('timeout','http_4xx','http_5xx','http_other','stream','response_shape','response_json','response_limit','usage_missing','billing_identity','unknown','expired') then raise exception 'Invalid LLM failure reason';end if;
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation for update;
 if not found then raise exception 'Unknown LLM reservation';end if;
 if r.state='settled' then return false;end if;
 if r.state='uncertain' and not p_allow_uncertain then raise exception 'Owner recovery required';end if;
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id,settlement_basis,settlement_note,failure_reason)
 values(r.id,null,null,null,r.maximum_micro,null,'settled_unverified_max','Provider usage unavailable; the full frozen reservation maximum was charged conservatively.',p_reason);
 update public.llm_days set reserved_micro=reserved_micro-r.maximum_micro,committed_micro=committed_micro+r.maximum_micro,unverified_max_count=unverified_max_count+1 where wat_day=r.wat_day returning unverified_max_count into events;
 if not found then raise exception 'Missing original LLM budget day';end if;
 update public.llm_reservations set state='settled' where id=r.id;
 update public.news_tag_jobs set next_attempt_at=clock_timestamp()+interval '30 minutes' where reservation_id=r.id;
 -- Unlike the superseded uncertain policy, no independent global pause is
 -- cleared. The daily counter is checked under this same lock by admissions.
 if r.purpose='report' then perform public.forecast_record_status('Forecast not published: usage unavailable; the full reserved maximum was charged conservatively.');end if;
 begin
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM usage was unavailable ('||p_reason||'). The full reserved maximum was charged conservatively; no measured tokens were recorded.');
  if events=3 then insert into public.app_operational_alerts(kind,detail) values('llm_cap','Three unverified maximum charges occurred in the same WAT budget day. New LLM requests for that day are paused.');end if;
 exception when others then raise warning 'LLM conservative charge alert unavailable';end;
 return true;
end $$;
revoke all on function public.llm_settle_unverified_max_internal(uuid,text,boolean) from public,anon,authenticated,service_role;

create function public.llm_settle_unverified_max(p_reservation uuid,p_reason text) returns boolean
language sql security definer set search_path='' as $$
 select public.llm_settle_unverified_max_internal(p_reservation,p_reason,false);
$$;
revoke all on function public.llm_settle_unverified_max(uuid,text) from public,anon,authenticated;
grant execute on function public.llm_settle_unverified_max(uuid,text) to service_role;

create or replace function public.llm_expire_uncertain() returns boolean
language plpgsql security definer set search_path='' as $$
declare reservation uuid; blocked boolean;
begin
 perform 1 from public.llm_settings where id for update;
 for reservation in select id from public.llm_reservations where state='reserved' and lease_expires_at<=clock_timestamp() order by id loop
  perform public.llm_settle_unverified_max_internal(reservation,'expired',false);
 end loop;
 select safety_paused or exists(select 1 from public.llm_reservations where state='uncertain') or coalesce((select unverified_max_count>=3 from public.llm_days where wat_day=(clock_timestamp() at time zone 'Africa/Lagos')::date),false) into blocked from public.llm_settings where id;
 return coalesce(blocked,true);
end $$;

create or replace function public.llm_reserve_quality(p_article uuid,p_provider text,p_model text,p_version text,p_policy_version text,p_context_id uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; expired boolean; latest_context uuid;
begin
 select * into settings from public.llm_settings where id for update;
 if not found or settings.safety_paused or p_policy_version is distinct from 'rss-context-v2' or not exists(select 1 from public.news_tag_quality_campaigns where policy_version='rss-context-v2') then return null; end if;
 -- Account expired reserved leases first. Independent historical uncertainty
 -- and the third-event daily fence still block admission.
 if public.llm_expire_uncertain() then return null;end if;
 if clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-standard','2026-11-29-claude55') then return null; end if;
 if p_model in ('claude-haiku-5-5','claude-sonnet-5-5') and p_version<>'2026-11-29-claude55' then return null;end if;
 maximum:=public.llm_cost_micro(p_provider,p_model,case when p_provider='openai' then 1047576 when p_model in ('claude-haiku-5-5','claude-sonnet-5-5') then 1000000 else 200000 end,1600,0);
 if not exists(select 1 from public.news_articles where id=p_article and market='NGX' and currency='NGN' and published_at<=clock_timestamp()) or exists(select 1 from public.news_tag_policy_attempts where article_id=p_article and policy_version=p_policy_version) then return null; end if;
 select id into latest_context from public.news_article_contexts where article_id=p_article order by created_at desc,id desc limit 1;
 if latest_context is distinct from p_context_id then return null;end if;
 if exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=p_article and r.state<>'settled') then return null; end if;
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused then return null; end if;
 if day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then
  if day.committed_micro+day.reserved_micro>=settings.daily_cap_micro then update public.llm_days set paused=true where wat_day=current_day;end if;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The remaining daily LLM budget cannot admit this maximum-cost request.');
  return null;
 end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,policy_version,context_id) values(p_article,current_day,p_provider,p_model,p_version,maximum,'reserved',p_policy_version,p_context_id) returning id into token;
 insert into public.news_tag_policy_attempts(article_id,policy_version,reservation_id) values(p_article,p_policy_version,token);
 insert into public.news_tag_jobs(article_id,reservation_id) values(p_article,token) on conflict(article_id) do update set reservation_id=excluded.reservation_id,next_attempt_at=clock_timestamp();
 update public.llm_days set reserved_micro=reserved_micro+maximum where wat_day=current_day;
 if (day.committed_micro+day.reserved_micro+maximum)*5>=settings.daily_cap_micro*4 and not day.alerted_80 then
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM exposure has reached 80% of the daily budget.');
  update public.llm_days set alerted_80=true where wat_day=current_day;
 end if;
 if day.committed_micro+day.reserved_micro+maximum>=settings.daily_cap_micro then
  update public.llm_days set paused=true where wat_day=current_day;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The daily LLM budget is fully reserved or spent. Tagging is paused.');
 end if;
 return token;
end $$;

-- Explicit owner recovery may use the existing owner-resume capability only
-- after the named historical uncertainty is consumed and other safety checks pass.
create function public.llm_owner_recover_unverified_max(p_owner uuid,p_reservation uuid,p_reason text) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; charged boolean;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active') then raise exception 'Owner required';end if;
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation for update;
 if not found then raise exception 'Unknown LLM reservation';end if;
 if r.state='settled' then return false;end if;
 if r.state<>'uncertain' and not(r.state='reserved' and r.lease_expires_at<=clock_timestamp()) then raise exception 'Historical recovery required';end if;
 charged:=public.llm_settle_unverified_max_internal(p_reservation,p_reason,true);
 if charged then
  insert into public.llm_owner_events(owner_id,event,reservation_id,amount_micro) values(p_owner,'recover_unverified_max',r.id,r.maximum_micro);
  if r.state='uncertain' and clock_timestamp()<'2026-12-06T00:00:00Z'::timestamptz
   and not exists(select 1 from public.llm_reservations where state='uncertain' or(state='reserved' and lease_expires_at<=clock_timestamp()))
   and not coalesce((select unverified_max_count>=3 from public.llm_days where wat_day=(clock_timestamp() at time zone 'Africa/Lagos')::date),false)
  then
   perform public.llm_owner_resume(p_owner);
   update public.app_operational_alerts set resolved_at=clock_timestamp() where kind='llm_cap' and resolved_at is null and detail='LLM usage is uncertain. Tagging is paused until owner reconciliation.';
  end if;
 end if;
 return charged;
end $$;
revoke all on function public.llm_owner_recover_unverified_max(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.llm_owner_recover_unverified_max(uuid,uuid,text) to service_role;
