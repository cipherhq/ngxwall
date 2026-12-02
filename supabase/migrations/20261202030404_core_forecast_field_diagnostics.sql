-- Retain the existing settlement and its linked alert as a single transaction.
-- Only fixed validator paths enter diagnostics; rejected model text is never stored.
create function public.forecast_settle_checked_field(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_content jsonb,p_rejection text,p_field text) returns boolean
language plpgsql security definer set search_path='' as $$
declare result boolean; diagnostic public.forecast_attempt_diagnostics%rowtype; already_settled boolean;
begin
 if p_field is not null and (p_rejection is distinct from 'text' or p_field !~ '^(headline[.]text|(whatChanged|buyNow|trim|sellWatch|hold|bull|base|bear|risks|calendar|scorecard)\[[0-7]\][.]text)$') then raise exception 'Invalid forecast field diagnostic';end if;
 perform 1 from public.llm_settings where id for update;
 select state='settled' into already_settled from public.llm_reservations where id=p_reservation and purpose='report' for update;
 result:=public.forecast_settle_checked(p_reservation,p_input,p_output,p_cached,p_request,p_content,p_rejection);
 if not coalesce(already_settled,false) and not result then
  select * into diagnostic from public.forecast_attempt_diagnostics where reservation_id=p_reservation;
  if diagnostic.alert_id is null then raise exception 'Forecast diagnostic alert unavailable';end if;
  update public.app_operational_alerts set detail='Forecast output rejected: '||diagnostic.reason||'; stage='||case when diagnostic.reason like 'provider_%' then 'provider' when diagnostic.reason='json' then 'parse' when diagnostic.reason in ('publication_fence','sql_validation') then 'publication' else 'validation' end||'; field='||coalesce(p_field,'unavailable')||'; reservation='||p_reservation::text||'. No model text was retained.' where id=diagnostic.alert_id;
  if not found then raise exception 'Forecast diagnostic alert unavailable';end if;
 end if;
 return result;
end $$;
revoke all on function public.forecast_settle_checked_field(uuid,integer,integer,integer,text,jsonb,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.forecast_settle_checked_field(uuid,integer,integer,integer,text,jsonb,text,text) to service_role;
notify pgrst,'reload schema';
