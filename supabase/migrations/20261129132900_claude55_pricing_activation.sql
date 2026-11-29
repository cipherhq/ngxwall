-- Official Claude 5.5 rates verified 2026-11-29. Legacy model rates remain
-- unchanged for historical settlement. No reservations, ledgers or caps reset.
-- https://platform.claude.com/docs/en/models/haiku-5-5/overview
-- https://platform.claude.com/docs/en/models/sonnet-5-5/overview
-- https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing
-- p_input is total input, including cached reads; unexpected writes are rejected
-- by the adapter. Max reservation always uses full context and highest tier.
create or replace function public.llm_cost_micro(p_provider text,p_model text,p_input integer,p_output integer,p_cached integer) returns bigint
language plpgsql immutable set search_path='' as $$
declare i bigint; o bigint; c bigint; maximum_input integer;
begin
 if p_input is null or p_output is null or p_cached is null or p_input<0 or p_output<0 or p_output>1600 or p_cached<0 or p_cached>p_input then raise exception 'Unmeasurable usage'; end if;
 if p_provider='openai' and p_model='gpt-4.1-mini-2025-04-14' then i:=400000;o:=1600000;c:=100000;maximum_input:=1047576;
 elsif p_provider='anthropic' and p_model='claude-haiku-4-5-20251001' then i:=1000000;o:=5000000;c:=100000;maximum_input:=200000;
 elsif p_provider='anthropic' and p_model='claude-haiku-5-5' then
  maximum_input:=1000000;
  if p_input<=100000 then i:=100000;o:=500000;c:=10000; else i:=500000;o:=2500000;c:=50000;end if;
 elsif p_provider='anthropic' and p_model='claude-sonnet-5-5' then i:=2000000;o:=10000000;c:=100000;maximum_input:=1000000;
 else raise exception 'Unverified pricing'; end if;
 if p_input>maximum_input then raise exception 'Unmeasurable usage';end if;
 return ceil(((p_input-p_cached)::numeric*i+p_cached::numeric*c+p_output::numeric*o)/1000000)::bigint;
end $$;

create or replace function public.llm_reserve(p_article uuid,p_provider text,p_model text,p_version text) returns uuid
language plpgsql security definer set search_path='' as $$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; expired boolean;
begin
 select * into settings from public.llm_settings where id for update;
 if not found or settings.safety_paused then return null; end if;
 -- One global settings lock serializes reserve/settle/cap/reconciliation.
 select exists(select 1 from public.llm_reservations where state='uncertain' or (state='reserved' and lease_expires_at<=clock_timestamp())) into expired;
 if expired then
  update public.llm_reservations set state='uncertain' where state='reserved' and lease_expires_at<=clock_timestamp();
  update public.llm_settings set safety_paused=true where id;
  -- An alert outage must never undo the durable financial safety fence.
  begin
   insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM usage is uncertain. Tagging is paused until owner reconciliation.');
  exception when others then
   raise warning 'LLM uncertainty alert persistence failed';
  end;
  return null;
 end if;
 if clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-standard','2026-11-29-claude55') then return null; end if;
 if p_model in ('claude-haiku-5-5','claude-sonnet-5-5') and p_version<>'2026-11-29-claude55' then return null;end if;
 maximum:=public.llm_cost_micro(p_provider,p_model,case when p_provider='openai' then 1047576 when p_model in ('claude-haiku-5-5','claude-sonnet-5-5') then 1000000 else 200000 end,1600,0);
 if not exists(select 1 from public.news_articles where id=p_article) or exists(select 1 from public.news_tags where article_id=p_article) then return null; end if;
 if exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=p_article and (r.state<>'settled' or j.next_attempt_at>clock_timestamp())) then return null; end if;
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused then return null; end if;
 if day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then
  update public.llm_days set paused=true where wat_day=current_day;
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','The daily LLM budget cannot admit another maximum-cost request. Tagging is paused.');
  return null;
 end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state) values(p_article,current_day,p_provider,p_model,p_version,maximum,'reserved') returning id into token;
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

create or replace function public.news_pending_tag_articles() returns table(id uuid,headline text)
language sql stable security definer set search_path='' as $$
 select a.id,a.headline from public.news_articles a
 where not exists(select 1 from public.news_tags t where t.article_id=a.id)
 and not exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=a.id and (r.state<>'settled' or j.next_attempt_at>now()))
 order by a.first_seen_at,a.id limit 1
$$;
revoke all on function public.llm_cost_micro(text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.llm_cost_micro(text,text,integer,integer,integer) to service_role;
revoke all on function public.llm_reserve(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.llm_reserve(uuid,text,text,text) to service_role;
revoke all on function public.news_pending_tag_articles() from public,anon,authenticated;
grant execute on function public.news_pending_tag_articles() to service_role;
