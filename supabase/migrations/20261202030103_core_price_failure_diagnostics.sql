-- Diagnostics remain private under the existing table RLS and grants.
alter table public.market_import_runs add column failure_stage text, add column failure_reason text, add column input_id text;
create function public.market_import_failure_context() returns trigger language plpgsql set search_path='' as $$
begin
 if new.status='failed' then
  new.failure_stage:=coalesce(new.failure_stage,nullif(current_setting('ngxwall.failure_stage',true),''),'unknown');
  new.failure_reason:=coalesce(new.failure_reason,nullif(current_setting('ngxwall.failure_reason',true),''),'Reason was not recorded by the originating job');
  new.input_id:=coalesce(new.input_id,nullif(current_setting('ngxwall.failure_input',true),''),new.source_url);
 end if;
 return new;
end $$;
revoke all on function public.market_import_failure_context() from public,anon,authenticated,service_role;
create trigger market_import_failure_context before insert on public.market_import_runs for each row execute function public.market_import_failure_context();
create function public.market_finish_scheduler_slot_diagnosed(p_trade_date date,p_slot text,p_token uuid,p_source_url text,p_stage text,p_reason text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_stage !~ '^[a-z_]{1,64}$' or p_reason !~ '^[a-z_0-9 :.-]{1,128}$' then raise exception 'Invalid failure diagnostic'; end if;
 perform set_config('ngxwall.failure_stage',p_stage,true);
 perform set_config('ngxwall.failure_reason',p_reason,true);
 perform set_config('ngxwall.failure_input',p_trade_date::text||':'||p_slot,true);
 return public.market_finish_scheduler_slot(p_trade_date,p_slot,p_token,'failed',p_source_url);
end $$;
revoke all on function public.market_finish_scheduler_slot_diagnosed(date,text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.market_finish_scheduler_slot_diagnosed(date,text,uuid,text,text,text) to service_role;

create function public.market_bundle_price_failed_diagnosed(p_date date,p_slot text,p_token uuid,p_stage text,p_reason text) returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_stage is null or p_stage !~ '^[a-z_]{1,64}$' or p_reason is null or p_reason !~ '^[a-z_0-9 :.-]{1,128}$' then raise exception 'Invalid failure diagnostic'; end if;
 perform set_config('ngxwall.failure_stage',p_stage,true);
 perform set_config('ngxwall.failure_reason',p_reason,true);
 perform set_config('ngxwall.failure_input',p_date::text||':'||p_slot,true);
 return public.market_bundle_price_failed(p_date,p_slot,p_token);
end $$;
revoke all on function public.market_bundle_price_failed_diagnosed(date,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.market_bundle_price_failed_diagnosed(date,text,uuid,text,text) to service_role;
