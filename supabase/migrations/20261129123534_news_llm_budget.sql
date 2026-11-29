-- Exact micro-USD accounting. Readers and Data API roles have no access.
create table public.llm_settings (
 id boolean primary key default true check(id),
 daily_cap_micro bigint not null default 3000000 check(daily_cap_micro between 0 and 1000000000),
 safety_paused boolean not null default false,
 updated_at timestamptz not null default now()
);
alter table public.llm_settings enable row level security;
insert into public.llm_settings(id) values(true);
create table public.llm_days (
 wat_day date primary key,
 committed_micro bigint not null default 0 check(committed_micro>=0),
 reserved_micro bigint not null default 0 check(reserved_micro>=0),
 alerted_80 boolean not null default false,
 paused boolean not null default false
);
alter table public.llm_days enable row level security;
create table public.llm_reservations (
 id uuid primary key default gen_random_uuid(),
 article_id uuid not null references public.news_articles(id),
 wat_day date not null references public.llm_days(wat_day),
 provider text not null check(provider in ('openai','anthropic')),
 model text not null,
 pricing_version text not null,
 maximum_micro bigint not null check(maximum_micro>0),
 state text not null check(state in ('reserved','uncertain','settled')),
 started_at timestamptz not null default clock_timestamp(),
 lease_expires_at timestamptz not null default clock_timestamp()+interval '90 seconds'
);
alter table public.llm_reservations enable row level security;
create index llm_reservations_day_idx on public.llm_reservations(wat_day);
create index llm_reservations_article_idx on public.llm_reservations(article_id);
create index llm_reservations_expiry_idx on public.llm_reservations(lease_expires_at) where state='reserved';
create table public.news_tag_jobs (
 article_id uuid primary key references public.news_articles(id),
 reservation_id uuid not null references public.llm_reservations(id),
 next_attempt_at timestamptz not null default clock_timestamp()
);
alter table public.news_tag_jobs enable row level security;
create index news_tag_jobs_reservation_idx on public.news_tag_jobs(reservation_id);
create table public.llm_usage_ledger (
 reservation_id uuid primary key references public.llm_reservations(id),
 input_tokens integer not null check(input_tokens>=0),
 output_tokens integer not null check(output_tokens>=0),
 cached_tokens integer not null check(cached_tokens between 0 and input_tokens),
 cost_micro bigint not null check(cost_micro>=0),
 provider_request_id text not null check(length(provider_request_id) between 1 and 200),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.llm_usage_ledger enable row level security;
create table public.news_tags (
 id uuid primary key default gen_random_uuid(),
 article_id uuid not null references public.news_articles(id),
 reservation_id uuid not null unique references public.llm_usage_ledger(reservation_id),
 market text not null default 'NGX' check(market='NGX'),
 currency text not null default 'NGN' check(currency='NGN'),
 summary text not null check(length(summary) between 1 and 600),
 why text not null check(length(why) between 1 and 600),
 tickers jsonb not null check(jsonb_typeof(tickers)='array' and jsonb_array_length(tickers)<=12),
 sectors jsonb not null check(jsonb_typeof(sectors)='array' and jsonb_array_length(sectors)<=12),
 event_type text not null check(event_type in ('earnings','dividend','capital','management','regulatory','macro','commodity','other')),
 sentiment numeric not null check(sentiment between -1 and 1),
 impact integer not null check(impact between 1 and 5),
 horizon integer not null check(horizon between 0 and 365),
 confidence numeric not null check(confidence between 0 and 1),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.news_tags enable row level security;
create index news_tags_article_idx on public.news_tags(article_id,created_at desc);
create index news_tags_tickers_idx on public.news_tags using gin(tickers);
create table public.llm_owner_events (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null references public.app_allowlist(user_id),
 event text not null check(event in ('cap_change','reconcile','resume')),
 reservation_id uuid references public.llm_reservations(id),
 amount_micro bigint not null check(amount_micro>=0),
 created_at timestamptz not null default clock_timestamp()
);
alter table public.llm_owner_events enable row level security;
create index llm_owner_events_owner_idx on public.llm_owner_events(owner_id);
create index llm_owner_events_reservation_idx on public.llm_owner_events(reservation_id);
revoke all on public.llm_settings,public.llm_days,public.llm_reservations,public.news_tag_jobs,public.llm_usage_ledger,public.news_tags,public.llm_owner_events from public,anon,authenticated,service_role;
grant select on public.llm_settings,public.llm_days,public.llm_reservations,public.news_tag_jobs,public.llm_usage_ledger,public.news_tags,public.llm_owner_events to service_role;

create function public.llm_immutable() returns trigger language plpgsql set search_path='' as $$ begin raise exception 'Append-only record'; end $$;
create trigger llm_usage_immutable before update or delete on public.llm_usage_ledger for each row execute function public.llm_immutable();
create trigger news_tags_immutable before update or delete on public.news_tags for each row execute function public.llm_immutable();
create trigger llm_owner_events_immutable before update or delete on public.llm_owner_events for each row execute function public.llm_immutable();
revoke all on function public.llm_immutable() from public,anon,authenticated,service_role;

-- Standard global pricing verified 2026-11-29. Unknown/expired pricing is denied.
-- Rates are micro-USD per million tokens; exact numeric then round UP to micro.
create function public.llm_cost_micro(p_provider text,p_model text,p_input integer,p_output integer,p_cached integer) returns bigint
language plpgsql immutable set search_path='' as $$
declare i bigint; o bigint; c bigint; maximum_input integer;
begin
 if p_input is null or p_output is null or p_cached is null or p_input<0 or p_output<0 or p_output>1600 or p_cached<0 or p_cached>p_input then raise exception 'Unmeasurable usage'; end if;
 if p_provider='openai' and p_model='gpt-4.1-mini-2025-04-14' then i:=400000;o:=1600000;c:=100000;maximum_input:=1047576;
 elsif p_provider='anthropic' and p_model='claude-haiku-4-5-20251001' then i:=1000000;o:=5000000;c:=100000;maximum_input:=200000;
 else raise exception 'Unverified pricing'; end if;
 if p_input>maximum_input then raise exception 'Unmeasurable usage';end if;
 return ceil(((p_input-p_cached)::numeric*i+p_cached::numeric*c+p_output::numeric*o)/1000000)::bigint;
end $$;
revoke all on function public.llm_cost_micro(text,text,integer,integer,integer) from public,anon,authenticated;
grant execute on function public.llm_cost_micro(text,text,integer,integer,integer) to service_role;

create function public.llm_reserve(p_article uuid,p_provider text,p_model text,p_version text) returns uuid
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
 if clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz or p_version<>'2026-11-29-standard' then return null; end if;
 maximum:=public.llm_cost_micro(p_provider,p_model,case when p_provider='openai' then 1047576 else 200000 end,1600,0);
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
revoke all on function public.llm_reserve(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.llm_reserve(uuid,text,text,text) to service_role;

create function public.llm_mark_uncertain(p_reservation uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.llm_settings where id for update;
 update public.llm_reservations set state='uncertain' where id=p_reservation and state='reserved';
 if found then
  update public.llm_settings set safety_paused=true where id;
  -- An alert outage must never undo the durable financial safety fence.
  begin
   insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM usage is uncertain. Tagging is paused until owner reconciliation.');
  exception when others then
   raise warning 'LLM uncertainty alert persistence failed';
  end;
 end if;
end $$;
revoke all on function public.llm_mark_uncertain(uuid) from public,anon,authenticated;
grant execute on function public.llm_mark_uncertain(uuid) to service_role;

-- Record billing even when a response crosses WAT midnight or the compute
-- lease expires. Expired/replaced jobs can settle money, never publish tags.
create function public.llm_settle(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_tag jsonb) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; actual bigint; valid boolean:=false; t jsonb; s jsonb;
begin
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation for update;
 if not found then raise exception 'Unknown reservation'; end if;
 if r.state='settled' then return false; end if;
 actual:=public.llm_cost_micro(r.provider,r.model,p_input,p_output,p_cached);
 if actual>r.maximum_micro or length(p_request) not between 1 and 200 then raise exception 'Unmeasurable usage'; end if;
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(r.id,p_input,p_output,p_cached,actual,p_request);
 update public.llm_days set reserved_micro=reserved_micro-r.maximum_micro,committed_micro=committed_micro+actual where wat_day=r.wat_day;
 update public.llm_reservations set state='settled' where id=r.id;
 update public.news_tag_jobs set next_attempt_at=clock_timestamp()+interval '30 minutes' where article_id=r.article_id and reservation_id=r.id;
 if p_tag is not null and r.lease_expires_at>clock_timestamp() and exists(select 1 from public.news_tag_jobs where article_id=r.article_id and reservation_id=r.id) then
  -- Defensive schema/universe validation, in addition to application validation.
  valid:=jsonb_typeof(p_tag)='object' and (select count(*) from jsonb_object_keys(p_tag))=10 and p_tag->>'article_id'=r.article_id::text
    and (p_tag-'article_id'-'summary'-'why'-'tickers'-'sectors'-'event_type'-'sentiment'-'impact'-'horizon'-'confidence')='{}'::jsonb;
  if not valid then raise exception 'Invalid tag'; end if;
  if jsonb_typeof(p_tag->'tickers')<>'array' or jsonb_typeof(p_tag->'sectors')<>'array' then raise exception 'Invalid tag'; end if;
  for t in select value from jsonb_array_elements(p_tag->'tickers') loop
   if jsonb_typeof(t)<>'object' or (select count(*) from jsonb_object_keys(t))<>2 or t->>'direction' not in ('up','down','neutral') or not exists(select 1 from public.market_instruments where market='NGX' and symbol=t->>'symbol') then raise exception 'Unknown ticker'; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_tag->'tickers'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_tag->'tickers')) then raise exception 'Duplicate ticker'; end if;
  for s in select value from jsonb_array_elements(p_tag->'sectors') loop
   if jsonb_typeof(s)<>'string' or not exists(select 1 from public.market_instruments where sector=s#>>'{}') then raise exception 'Unknown sector'; end if;
  end loop;
  insert into public.news_tags(article_id,reservation_id,summary,why,tickers,sectors,event_type,sentiment,impact,horizon,confidence)
  values(r.article_id,r.id,p_tag->>'summary',p_tag->>'why',p_tag->'tickers',p_tag->'sectors',p_tag->>'event_type',(p_tag->>'sentiment')::numeric,(p_tag->>'impact')::integer,(p_tag->>'horizon')::integer,(p_tag->>'confidence')::numeric);
  return true;
 end if;
 return false;
end $$;
revoke all on function public.llm_settle(uuid,integer,integer,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.llm_settle(uuid,integer,integer,integer,text,jsonb) to service_role;

create function public.llm_owner_set_cap(p_owner uuid,p_cap_micro bigint) returns void
language plpgsql security definer set search_path='' as $$
declare previous bigint;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active') then raise exception 'Owner required'; end if;
 if p_cap_micro is null or p_cap_micro<0 or p_cap_micro>1000000000 then raise exception 'Invalid cap'; end if;
 select daily_cap_micro into previous from public.llm_settings where id for update;
 update public.llm_settings set daily_cap_micro=p_cap_micro,updated_at=clock_timestamp() where id;
 if p_cap_micro>previous then
  update public.llm_days set paused=false where wat_day=(clock_timestamp() at time zone 'Africa/Lagos')::date and committed_micro+reserved_micro<p_cap_micro;
 end if;
 insert into public.llm_owner_events(owner_id,event,amount_micro) values(p_owner,'cap_change',p_cap_micro);
end $$;
revoke all on function public.llm_owner_set_cap(uuid,bigint) from public,anon,authenticated;
grant execute on function public.llm_owner_set_cap(uuid,bigint) to service_role;

-- Reconciliation requires verified provider usage, not a guessed dollar total.
create function public.llm_owner_reconcile(p_owner uuid,p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text) returns void
language plpgsql security definer set search_path='' as $$
declare actual bigint;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active') then raise exception 'Owner required'; end if;
 perform 1 from public.llm_settings where id for update;
 if not exists(select 1 from public.llm_reservations where id=p_reservation and state='uncertain') then raise exception 'Uncertain reservation required'; end if;
 perform public.llm_settle(p_reservation,p_input,p_output,p_cached,p_request,null);
 select cost_micro into actual from public.llm_usage_ledger where reservation_id=p_reservation;
 insert into public.llm_owner_events(owner_id,event,reservation_id,amount_micro) values(p_owner,'reconcile',p_reservation,actual);
 if not exists(select 1 from public.llm_reservations where state='uncertain' or (state='reserved' and lease_expires_at<=clock_timestamp())) then update public.llm_settings set safety_paused=false where id; end if;
end $$;
revoke all on function public.llm_owner_reconcile(uuid,uuid,integer,integer,integer,text) from public,anon,authenticated;
grant execute on function public.llm_owner_reconcile(uuid,uuid,integer,integer,integer,text) to service_role;

create function public.news_pending_tag_articles() returns table(id uuid,headline text)
language sql stable security definer set search_path='' as $$
 select a.id,a.headline from public.news_articles a
 where not exists(select 1 from public.news_tags t where t.article_id=a.id)
 and not exists(select 1 from public.news_tag_jobs j join public.llm_reservations r on r.id=j.reservation_id where j.article_id=a.id and (r.state<>'settled' or j.next_attempt_at>now()))
 order by a.published_at desc,a.id limit 1
$$;
revoke all on function public.news_pending_tag_articles() from public,anon,authenticated;
grant execute on function public.news_pending_tag_articles() to service_role;

create view public.news_latest_tags with (security_invoker=true) as
 select distinct on (article_id) id,article_id,summary,impact,why,sentiment,tickers,sectors,event_type,horizon,confidence,created_at
 from public.news_tags order by article_id,created_at desc,id desc;
revoke all on public.news_latest_tags from public,anon,authenticated;
grant select on public.news_latest_tags to service_role;

create function public.llm_expire_uncertain() returns boolean
language plpgsql security definer set search_path='' as $$
declare changed integer; paused boolean;
begin
 perform 1 from public.llm_settings where id for update;
 update public.llm_reservations set state='uncertain' where state='reserved' and lease_expires_at<=clock_timestamp();
 get diagnostics changed=row_count;
 if changed>0 then
  update public.llm_settings set safety_paused=true where id;
  -- An alert outage must never undo the durable financial safety fence.
  begin
   insert into public.app_operational_alerts(kind,detail) values('llm_cap','LLM usage is uncertain. Tagging is paused until owner reconciliation.');
  exception when others then
   raise warning 'LLM uncertainty alert persistence failed';
  end;
 end if;
 select safety_paused into paused from public.llm_settings where id;
 return coalesce(paused,true);
end $$;
revoke all on function public.llm_expire_uncertain() from public,anon,authenticated;
grant execute on function public.llm_expire_uncertain() to service_role;

create function public.llm_owner_resume(p_owner uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_owner and role='owner' and status='active') then raise exception 'Owner required'; end if;
 perform 1 from public.llm_settings where id for update;
 if clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz or exists(select 1 from public.llm_reservations where state='uncertain' or (state='reserved' and lease_expires_at<=clock_timestamp())) then raise exception 'Unresolved usage or pricing'; end if;
 update public.llm_settings set safety_paused=false where id;
 insert into public.llm_owner_events(owner_id,event,amount_micro) values(p_owner,'resume',0);
end $$;
revoke all on function public.llm_owner_resume(uuid) from public,anon,authenticated;
grant execute on function public.llm_owner_resume(uuid) to service_role;
