-- Private append-only rule versions. Defaults are code constants, never read-side inserts.
create function public.strategy_rules_valid(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare k text; n numeric; fields text[]:=array['coreAllocation','satelliteAllocation','cashAllocation','maxCorePosition','maxSatellitePosition','maxSector','riskPerTrade','maxDailyValue','stopPct','target1Pct','target2Pct','trailingPct','timeStopWeeks','halfRiskDrawdown','haltDrawdown','maxApprovalProposals','maxAutoTrades','pauseNewTrades'];
begin
 if p is null or jsonb_typeof(p)<>'object' or (select count(*) from jsonb_object_keys(p))<>18 or not p?&fields then return false;end if;
 foreach k in array fields loop
  if k='pauseNewTrades' then if jsonb_typeof(p->k)<>'boolean' then return false;end if;
  else
   if jsonb_typeof(p->k)<>'number' then return false;end if;n:=(p->>k)::numeric;
   if n<0 or n>100 or n<>round(n,2) then return false;end if;
   if k in ('timeStopWeeks','maxApprovalProposals','maxAutoTrades') and n<>trunc(n) then return false;end if;
  end if;
 end loop;
 return (p->>'coreAllocation')::numeric+(p->>'satelliteAllocation')::numeric+(p->>'cashAllocation')::numeric=100
 and (p->>'coreAllocation')::numeric>0 and (p->>'satelliteAllocation')::numeric>0
 and (p->>'maxCorePosition')::numeric>0 and (p->>'maxSatellitePosition')::numeric>0
 and (p->>'maxCorePosition')::numeric>=(p->>'maxSatellitePosition')::numeric
 and (p->>'maxCorePosition')::numeric<=(p->>'coreAllocation')::numeric
 and (p->>'maxSatellitePosition')::numeric<=(p->>'satelliteAllocation')::numeric
 and (p->>'maxSector')::numeric>=(p->>'maxCorePosition')::numeric
 and (p->>'riskPerTrade')::numeric>0 and (p->>'riskPerTrade')::numeric<=10
 and (p->>'maxDailyValue')::numeric>0 and (p->>'stopPct')::numeric between 8 and 10
 and (p->>'target1Pct')::numeric>0 and (p->>'target2Pct')::numeric>(p->>'target1Pct')::numeric
 and (p->>'trailingPct')::numeric>0 and (p->>'timeStopWeeks')::integer between 1 and 52
 and (p->>'halfRiskDrawdown')::numeric>0 and (p->>'haltDrawdown')::numeric>(p->>'halfRiskDrawdown')::numeric and (p->>'haltDrawdown')::numeric<100
 and (p->>'maxApprovalProposals')::integer>=1 and (p->>'maxAutoTrades')::integer>=1;
 exception when others then return false;
end $$;
revoke all on function public.strategy_rules_valid(jsonb) from public,anon,authenticated;
grant execute on function public.strategy_rules_valid(jsonb) to service_role;
create table public.strategy_rule_versions (
 id uuid primary key default gen_random_uuid(),scope text not null check(scope in ('personal','house')),
 user_id uuid references public.app_allowlist(user_id),actor_id uuid not null references public.app_allowlist(user_id),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 revision integer not null check(revision>0),rules jsonb not null check(public.strategy_rules_valid(rules)),created_at timestamptz not null default clock_timestamp(),
 check((scope='personal' and user_id is not null and user_id=actor_id)or(scope='house' and user_id is null))
);
alter table public.strategy_rule_versions enable row level security;
create unique index strategy_rule_revision_idx on public.strategy_rule_versions(scope,coalesce(user_id,'00000000-0000-0000-0000-000000000000'::uuid),revision);
create index strategy_rule_actor_idx on public.strategy_rule_versions(actor_id);
create policy strategy_personal_read on public.strategy_rule_versions for select to authenticated using(scope='house' or user_id=(select auth.uid()));
create policy strategy_personal_insert on public.strategy_rule_versions for insert to authenticated with check(scope='personal' and user_id=(select auth.uid()) and actor_id=(select auth.uid()));
revoke all on public.strategy_rule_versions from public,anon,authenticated,service_role;
grant select on public.strategy_rule_versions to service_role;
create function public.strategy_reject_mutation() returns trigger language plpgsql set search_path='' as $$begin raise exception 'Strategy history is append only';end $$;
revoke all on function public.strategy_reject_mutation() from public,anon,authenticated;
create trigger strategy_rules_immutable before update or delete on public.strategy_rule_versions for each row execute function public.strategy_reject_mutation();
create function public.strategy_save_rules(p_actor uuid,p_scope text,p_expected integer,p_rules jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare role_name text; current_revision integer; uid uuid;
begin
 select role into role_name from public.app_allowlist where user_id=p_actor and status='active' for share;
 if not found or p_scope is null or p_scope not in ('personal','house') or p_expected is null or p_expected<0 or p_expected>=2147483647 or not public.strategy_rules_valid(p_rules) then raise exception 'Invalid rule save';end if;
 if p_scope='house' and role_name<>'owner' then raise exception 'Owner required';end if;
 uid:=case when p_scope='personal' then p_actor else null end;
 perform pg_advisory_xact_lock(hashtextextended('strategy:'||p_scope||':'||coalesce(uid::text,'house'),0));
 select coalesce(max(revision),0) into current_revision from public.strategy_rule_versions where scope=p_scope and user_id is not distinct from uid;
 if p_expected<>current_revision then raise exception 'Rule revision conflict';end if;
 insert into public.strategy_rule_versions(scope,user_id,actor_id,revision,rules) values(p_scope,uid,p_actor,current_revision+1,p_rules);
 return current_revision+1;
end $$;
revoke all on function public.strategy_save_rules(uuid,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.strategy_save_rules(uuid,text,integer,jsonb) to service_role;

create table public.market_fundamental_snapshots (
 id uuid primary key default gen_random_uuid(),market text not null check(market='NGX'),currency text not null check(currency='NGN'),symbol text not null,
 pe numeric(12,4) not null check(pe>0 and pe<=100000),dividend_yield numeric(12,4) not null check(dividend_yield>=0 and dividend_yield<=100000),
 as_of date not null,source_url text not null check(length(source_url)<=2048 and source_url~'^https://[^/@?#[:space:]<>"''\\]+\.[^/@?#[:space:]<>"''\\]+(/[^[:space:]<>"''\\]*)?$' and source_url!~'[[:cntrl:]#]'),
 actor_id uuid not null references public.app_allowlist(user_id),created_at timestamptz not null default clock_timestamp(),
 foreign key(market,symbol) references public.market_instruments(market,symbol)
);
alter table public.market_fundamental_snapshots enable row level security;
create index market_fundamental_latest_idx on public.market_fundamental_snapshots(market,symbol,as_of desc,created_at desc,id desc);
create index market_fundamental_actor_idx on public.market_fundamental_snapshots(actor_id);
revoke all on public.market_fundamental_snapshots from public,anon,authenticated,service_role;
grant select on public.market_fundamental_snapshots to service_role;
create trigger market_fundamentals_immutable before update or delete on public.market_fundamental_snapshots for each row execute function public.strategy_reject_mutation();
create function public.strategy_save_fundamental(p_actor uuid,p_symbol text,p_pe numeric,p_yield numeric,p_as_of date,p_source text) returns uuid language plpgsql security definer set search_path='' as $$
declare new_id uuid;
begin
 if not exists(select 1 from public.app_allowlist where user_id=p_actor and status='active' and role='owner' for share) then raise exception 'Owner required';end if;
 if p_as_of is null or p_as_of>(clock_timestamp() at time zone 'Africa/Lagos')::date or p_pe is null or p_yield is null or p_pe<>round(p_pe,4) or p_yield<>round(p_yield,4) then raise exception 'Invalid dated fundamentals';end if;
 insert into public.market_fundamental_snapshots(market,currency,symbol,pe,dividend_yield,as_of,source_url,actor_id) values('NGX','NGN',p_symbol,p_pe,p_yield,p_as_of,p_source,p_actor) returning id into new_id;
 return new_id;
end $$;
revoke all on function public.strategy_save_fundamental(uuid,text,numeric,numeric,date,text) from public,anon,authenticated;
grant execute on function public.strategy_save_fundamental(uuid,text,numeric,numeric,date,text) to service_role;
