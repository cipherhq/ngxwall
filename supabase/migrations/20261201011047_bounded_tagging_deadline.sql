-- The reviewed reference/financial core is preserved, private to this guard.
revoke all on function public.llm_reserve(uuid,text,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.llm_reserve_quality(uuid,text,text,text,text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
-- A terminal exception rolls back the entire admission RPC, including any
-- inserts/accounting performed while its existing locks were being acquired.
revoke all on function public.llm_reserve_quality(uuid,text,text,text,text,uuid,jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create function public.llm_reserve_quality_deadline(p_article uuid,p_provider text,p_model text,p_version text,p_policy_version text,p_context_id uuid,p_reference jsonb,p_deadline timestamptz)returns uuid
language plpgsql security definer set search_path=''as $$
declare token uuid;
begin
 if p_deadline is null or not isfinite(p_deadline) or p_deadline>clock_timestamp()+interval'55 seconds' or p_deadline<clock_timestamp()+interval'38 seconds'then
  raise exception using errcode='PXD01',message='Tagging admission deadline';
 end if;
 token:=public.llm_reserve_quality(p_article,p_provider,p_model,p_version,p_policy_version,p_context_id,p_reference);
 -- Deliberately outside any exception handler: a blocked metadata/settings/day
 -- or insertion lock may have consumed time. Never commit its late admission.
 if p_deadline<clock_timestamp()+interval'38 seconds'then
  raise exception using errcode='PXD01',message='Tagging admission deadline';
 end if;
 return token;
end $$;
revoke all on function public.llm_reserve_quality_deadline(uuid,text,text,text,text,uuid,jsonb,timestamptz) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.llm_reserve_quality_deadline(uuid,text,text,text,text,uuid,jsonb,timestamptz) to service_role;
