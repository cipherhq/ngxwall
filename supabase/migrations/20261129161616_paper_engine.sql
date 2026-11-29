-- Immutable paper books. All money is NGN minor units; prices are four decimals.
create table public.paper_accounts(id uuid primary key default gen_random_uuid(),scope text not null check(scope in('shared','mine')),user_id uuid references public.app_allowlist(user_id),market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),opened_at timestamptz not null default clock_timestamp(),check((scope='shared' and user_id is null)or(scope='mine' and user_id is not null)));
create unique index paper_account_scope_idx on public.paper_accounts(scope,coalesce(user_id,'00000000-0000-0000-0000-000000000000'));
create table public.paper_execution_policies(id uuid primary key default gen_random_uuid(),actor_id uuid not null references public.app_allowlist(user_id),market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),effective_date date not null,policy jsonb not null,created_at timestamptz not null default clock_timestamp());
create table public.paper_controls(id uuid primary key default gen_random_uuid(),actor_id uuid not null references public.app_allowlist(user_id),paused boolean not null,market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),created_at timestamptz not null default clock_timestamp());
create table public.paper_opportunities(id uuid primary key default gen_random_uuid(),fingerprint text not null unique check(length(fingerprint)=64),market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),symbol text not null,side text not null check(side in('buy','sell')),bucket text not null check(bucket in('core','satellite')),sector text not null,observed_date date not null,limit_price numeric(20,4) not null check(limit_price>0),stop numeric(20,4) not null check(stop>0),target1 numeric(20,4) not null,target2 numeric(20,4) not null,signal jsonb not null,house_rules jsonb not null check(public.strategy_rules_valid(house_rules)),house_revision integer not null check(house_revision>=0),policy_id uuid not null references public.paper_execution_policies(id),created_at timestamptz not null default clock_timestamp(),foreign key(market,symbol) references public.market_instruments(market,symbol));
create table public.paper_proposals(id uuid primary key default gen_random_uuid(),account_id uuid not null references public.paper_accounts(id),opportunity_id uuid not null references public.paper_opportunities(id),market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),quantity bigint not null check(quantity between 1 and 1000000000000),rules jsonb not null check(public.strategy_rules_valid(rules)),rule_revision integer not null check(rule_revision>=0),snapshot jsonb not null,lot_id uuid references public.paper_proposals(id),allocations jsonb not null default '{}',expires_at timestamptz not null,created_at timestamptz not null default clock_timestamp(),unique(account_id,opportunity_id),unique(id,account_id),check(expires_at>created_at));
create table public.paper_decisions(id uuid primary key default gen_random_uuid(),proposal_id uuid not null unique,account_id uuid not null,actor_id uuid references public.app_allowlist(user_id),action text not null check(action in('approve','reject','expire','cancel')),quantity bigint not null check(quantity>=0),market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),foreign key(proposal_id,account_id) references public.paper_proposals(id,account_id),unique(id,account_id));
-- Terminal execution events are separate from the single user decision.
create table public.paper_order_events(id uuid primary key default gen_random_uuid(),proposal_id uuid not null references public.paper_proposals(id),account_id uuid not null references public.paper_accounts(id),kind text not null check(kind in('filled','expired','canceled','blocked','lot_finalized')),reason text not null check(length(reason)<=300),trade_date date,details jsonb not null default '{}',market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),unique(proposal_id,kind,trade_date),foreign key(proposal_id,account_id)references public.paper_proposals(id,account_id));
create unique index paper_terminal_idx on public.paper_order_events(proposal_id) where kind in('filled','expired','canceled');
create table public.paper_fills(id uuid primary key default gen_random_uuid(),proposal_id uuid not null,account_id uuid not null,decision_id uuid not null,market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),symbol text not null,trade_date date not null,observed_at timestamptz not null,quantity bigint not null check(quantity>0),price numeric(20,4) not null check(price>0),gross_minor bigint not null check(gross_minor>0),fee_minor bigint not null check(fee_minor>=0),basis_minor bigint not null check(basis_minor>=0),created_at timestamptz not null default clock_timestamp(),unique(proposal_id,trade_date),foreign key(proposal_id,account_id)references public.paper_proposals(id,account_id),foreign key(decision_id,account_id)references public.paper_decisions(id,account_id),foreign key(market,symbol)references public.market_instruments(market,symbol));
create table public.paper_ledger(id uuid primary key default gen_random_uuid(),account_id uuid not null references public.paper_accounts(id),event_key text not null unique check(length(event_key)<=180),kind text not null check(kind in('opening','fill','dividend','correction')),fill_id uuid unique references public.paper_fills(id),symbol text,cash_minor bigint not null,quantity bigint not null default 0,basis_minor bigint not null default 0,market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),check((kind='fill' and fill_id is not null and symbol is not null)or(kind<>'fill' and fill_id is null and quantity=0 and basis_minor=0)));
create unique index paper_opening_idx on public.paper_ledger(account_id)where kind='opening';
create table public.paper_shadow(id uuid primary key default gen_random_uuid(),account_id uuid not null references public.paper_accounts(id),proposal_id uuid not null references public.paper_proposals(id),decision_id uuid not null references public.paper_decisions(id),trade_date date,observation jsonb not null,market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),unique(proposal_id,trade_date));
create table public.paper_corporate_cash(id uuid primary key default gen_random_uuid(),actor_id uuid not null references public.app_allowlist(user_id),symbol text not null,cutoff_at timestamptz not null,payment_date date not null,net_minor_per_share numeric(20,6),gross_minor_per_share numeric(20,6),withholding_pct numeric(8,4),convention text not null check(convention in('ex_date','record_date','unsupported')),source_url text not null,correction_of uuid unique references public.paper_corporate_cash(id),unsupported boolean not null default false,market text not null default 'NGX'check(market='NGX'),currency text not null default 'NGN'check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),foreign key(market,symbol)references public.market_instruments(market,symbol),check(unsupported or(net_minor_per_share>=0 and gross_minor_per_share>=0 and withholding_pct between 0 and 100 and net_minor_per_share=round(gross_minor_per_share*(1-withholding_pct/100),6))),check(payment_date>=(cutoff_at at time zone 'Africa/Lagos')::date));
create table public.paper_valuations(id uuid primary key default gen_random_uuid(),account_id uuid not null references public.paper_accounts(id),equity_minor bigint not null check(equity_minor>=0),trade_date date not null,market text not null default 'NGX'check(market='NGX'),currency text not null default 'NGN'check(currency='NGN'),created_at timestamptz not null default clock_timestamp(),unique(account_id,trade_date));
create table public.paper_job_claims(job_key text primary key,token uuid not null,lease_until timestamptz not null,status text not null check(status in('running','done')),created_at timestamptz not null default clock_timestamp());
create index paper_proposal_account_idx on public.paper_proposals(account_id,created_at);
create index paper_proposal_expiry_idx on public.paper_proposals(expires_at);
create index paper_opportunity_symbol_idx on public.paper_opportunities(symbol,observed_date);
create index paper_decision_fifo_idx on public.paper_decisions(created_at,id)where action='approve';
create index paper_fill_volume_idx on public.paper_fills(symbol,trade_date);
create index paper_ledger_account_idx on public.paper_ledger(account_id,created_at);
create index paper_fill_account_idx on public.paper_fills(account_id);
create index paper_event_account_idx on public.paper_order_events(account_id);
create index paper_shadow_account_idx on public.paper_shadow(account_id);
create index paper_cash_symbol_idx on public.paper_corporate_cash(symbol);
create index paper_valuation_account_idx on public.paper_valuations(account_id);

alter table public.paper_accounts enable row level security;
alter table public.paper_execution_policies enable row level security;
alter table public.paper_controls enable row level security;
alter table public.paper_opportunities enable row level security;
alter table public.paper_proposals enable row level security;
alter table public.paper_decisions enable row level security;
alter table public.paper_order_events enable row level security;
alter table public.paper_fills enable row level security;
alter table public.paper_ledger enable row level security;
alter table public.paper_shadow enable row level security;
alter table public.paper_corporate_cash enable row level security;
alter table public.paper_valuations enable row level security;
alter table public.paper_job_claims enable row level security;
revoke all on public.paper_accounts,public.paper_execution_policies,public.paper_controls,public.paper_opportunities,public.paper_proposals,public.paper_decisions,public.paper_order_events,public.paper_fills,public.paper_ledger,public.paper_shadow,public.paper_corporate_cash,public.paper_valuations,public.paper_job_claims from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.paper_accounts,public.paper_execution_policies,public.paper_controls,public.paper_opportunities,public.paper_proposals,public.paper_decisions,public.paper_order_events,public.paper_fills,public.paper_ledger,public.paper_shadow,public.paper_corporate_cash,public.paper_valuations,public.paper_job_claims to service_role;
create policy paper_private_account on public.paper_accounts for select to authenticated using(scope='shared' or user_id=(select auth.uid()));
create policy paper_private_proposal on public.paper_proposals for select to authenticated using(account_id in(select id from public.paper_accounts where user_id=(select auth.uid())or scope='shared'));
create policy paper_private_proposal_insert on public.paper_proposals for insert to authenticated with check(account_id in(select id from public.paper_accounts where user_id=(select auth.uid())));
create policy paper_private_decision on public.paper_decisions for select to authenticated using(account_id in(select id from public.paper_accounts where user_id=(select auth.uid())or scope='shared'));
create policy paper_private_decision_insert on public.paper_decisions for insert to authenticated with check(actor_id=(select auth.uid()) and account_id in(select id from public.paper_accounts where user_id=(select auth.uid())));
create policy paper_ai_insert on public.paper_proposals for insert to ai_proposer with check(true);
create policy paper_auto_insert on public.paper_decisions for insert to auto_approver with check(true);
grant insert on public.paper_proposals to ai_proposer;
grant insert on public.paper_decisions to auto_approver;
create trigger paper_accounts_immutable before update or delete on public.paper_accounts for each row execute function public.strategy_reject_mutation();
create trigger paper_policy_immutable before update or delete on public.paper_execution_policies for each row execute function public.strategy_reject_mutation();
create trigger paper_controls_immutable before update or delete on public.paper_controls for each row execute function public.strategy_reject_mutation();
create trigger paper_opportunity_immutable before update or delete on public.paper_opportunities for each row execute function public.strategy_reject_mutation();
create trigger paper_proposal_immutable before update or delete on public.paper_proposals for each row execute function public.strategy_reject_mutation();
create trigger paper_decision_immutable before update or delete on public.paper_decisions for each row execute function public.strategy_reject_mutation();
create trigger paper_event_immutable before update or delete on public.paper_order_events for each row execute function public.strategy_reject_mutation();
create trigger paper_fill_immutable before update or delete on public.paper_fills for each row execute function public.strategy_reject_mutation();
create trigger paper_ledger_immutable before update or delete on public.paper_ledger for each row execute function public.strategy_reject_mutation();
create trigger paper_shadow_immutable before update or delete on public.paper_shadow for each row execute function public.strategy_reject_mutation();
create trigger paper_cash_immutable before update or delete on public.paper_corporate_cash for each row execute function public.strategy_reject_mutation();
create trigger paper_valuation_immutable before update or delete on public.paper_valuations for each row execute function public.strategy_reject_mutation();

create function public.paper_policy_valid(p jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare s text; f jsonb;
begin
 if p is null or jsonb_typeof(p)<>'object' or not p?&array['slippageBps','buy','sell','sourceUrl','limitSourceUrl','limitEffectiveDate','lowerLimitPct','upperLimitPct','exceptions'] or(select count(*)from jsonb_object_keys(p))<>9 then return false;end if;
 if jsonb_typeof(p->'exceptions')<>'array' or jsonb_array_length(p->'exceptions')<>0 then return false;end if;
 if exists(select 1 from unnest(array['slippageBps','lowerLimitPct','upperLimitPct'])k where jsonb_typeof(p->k)is distinct from'number'or(p->>k)::numeric<>round((p->>k)::numeric,4))then return false;end if;
 if (p->>'slippageBps')::numeric not between 0 and 10000 or(p->>'lowerLimitPct')::numeric not between 0 and 100 or(p->>'upperLimitPct')::numeric not between 0 and 100 then return false;end if;
 if not(p->>'sourceUrl' ~ '^https://[^/@?#[:space:]<>"''\\]+\.[^/@?#[:space:]<>"''\\]+(/[^#[:space:]<>"''\\]*)?$')or not(p->>'limitSourceUrl' ~ '^https://[^/@?#[:space:]<>"''\\]+\.[^/@?#[:space:]<>"''\\]+(/[^#[:space:]<>"''\\]*)?$')then return false;end if;
 if(p->>'limitEffectiveDate')::date is null or p->>'sourceUrl'is null or p->>'limitSourceUrl'is null then return false;end if;
 foreach s in array array['buy','sell']loop
  f:=p->s;
  if jsonb_typeof(f)is distinct from'object' or jsonb_typeof(f->'rounding')is distinct from'string'or jsonb_typeof(f->'fixedMinor')is distinct from'number'or jsonb_typeof(f->'minimumMinor')is distinct from'number'or not f?&array['components','fixedMinor','minimumMinor','rounding']or(select count(*)from jsonb_object_keys(f))<>4 or f->>'rounding'<>'ceil' or(f->>'fixedMinor')::numeric not between 0 and 1000000000000 or(f->>'minimumMinor')::numeric not between 0 and 1000000000000 or(f->>'fixedMinor')::numeric<>trunc((f->>'fixedMinor')::numeric)or(f->>'minimumMinor')::numeric<>trunc((f->>'minimumMinor')::numeric)or jsonb_typeof(f->'components')<>'array' or jsonb_array_length(f->'components')not between 1 and 20 then return false;end if;
  if exists(select 1 from jsonb_array_elements(f->'components')v where jsonb_typeof(v)is distinct from'object' or jsonb_typeof(v->'bps')is distinct from'number'or jsonb_typeof(v->'name')is distinct from'string'or not v?&array['name','bps']or(select count(*)from jsonb_object_keys(v))<>2 or length(v->>'name')not between 1 and 80 or(v->>'bps')::numeric not between 0 and 10000)then return false;end if;
 end loop;return true;
 exception when others then return false;
end $$;
create function public.paper_fee(p jsonb,p_side text,p_gross bigint) returns bigint language sql immutable set search_path='' as $$select greatest((p->p_side->>'minimumMinor')::bigint,(p->p_side->>'fixedMinor')::bigint+coalesce((select sum(ceil(p_gross*(v->>'bps')::numeric/10000))from jsonb_array_elements(p->p_side->'components')v),0))::bigint$$;
create function public.paper_defaults()returns jsonb language sql immutable set search_path='' as $$select '{"coreAllocation":60,"satelliteAllocation":30,"cashAllocation":10,"maxCorePosition":15,"maxSatellitePosition":6,"maxSector":30,"riskPerTrade":1,"maxDailyValue":10,"stopPct":10,"target1Pct":15,"target2Pct":30,"trailingPct":10,"timeStopWeeks":8,"halfRiskDrawdown":10,"haltDrawdown":15,"maxApprovalProposals":5,"maxAutoTrades":3,"pauseNewTrades":false}'::jsonb$$;
create function public.paper_active(p_actor uuid,p_owner boolean default false)returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.app_allowlist where user_id=p_actor and status='active'and(not p_owner or role='owner'))$$;
create function public.paper_current_rules(p_account uuid)returns jsonb language sql stable security definer set search_path='' as $$select coalesce((select r.rules from public.strategy_rule_versions r where r.scope=case when a.scope='shared'then'house'else'personal'end and r.user_id is not distinct from a.user_id order by revision desc limit 1),public.paper_defaults())from public.paper_accounts a where a.id=p_account$$;
create function public.paper_terminal(p_proposal uuid)returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from public.paper_order_events where proposal_id=p_proposal and kind in('filled','expired','canceled'))or exists(select 1 from public.paper_decisions where proposal_id=p_proposal and action<>'approve')$$;
create function public.paper_remaining(p_proposal uuid)returns bigint language sql stable security definer set search_path='' as $$select case when public.paper_terminal(p.id)or(d.id is null and clock_timestamp()>=p.expires_at)or(d.action='approve'and clock_timestamp()>=p.expires_at+interval'2 hours 2 minutes')then 0 else coalesce(d.quantity,p.quantity)-coalesce((select sum(quantity)from public.paper_fills where proposal_id=p.id),0)end from public.paper_proposals p left join public.paper_decisions d on d.proposal_id=p.id where p.id=p_proposal$$;
-- Calendar must cover every intervening date. No projected weekends substitute for stored dates.
create function public.paper_expiry(p_created timestamptz)returns timestamptz language plpgsql stable security definer set search_path='' as $$
declare d date:=(p_created at time zone 'Africa/Lagos')::date;n date;
begin
 select min(calendar_date)into n from public.market_calendar where market='NGX'and calendar_date>d and is_trading_day;
 if n is null or n>d+14 or(select count(*)from public.market_calendar where market='NGX'and calendar_date between d and n)<>n-d+1 then raise exception 'Calendar coverage unavailable';end if;
 return(n::text||'T16:00:00+01:00')::timestamptz;
end$$;
create function public.paper_account_snapshot(p_account uuid,p_exclude uuid default null)returns jsonb language plpgsql stable security definer set search_path='' as $$
declare cash bigint;reserved bigint;equity numeric;held numeric:=0;high numeric;dd numeric;v record;latest date;asof date;today date:=(clock_timestamp()at time zone 'Africa/Lagos')::date;complete boolean:=true;
begin
 select coalesce(sum(cash_minor),0)into cash from public.paper_ledger where account_id=p_account;
 select coalesce(sum(ceil(public.paper_remaining(p.id)*o.limit_price*100)+public.paper_fee(ep.policy,'buy',ceil(public.paper_remaining(p.id)*o.limit_price*100)::bigint)),0)into reserved from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id join public.paper_execution_policies ep on ep.id=o.policy_id where p.account_id=p_account and o.side='buy'and p.id is distinct from p_exclude and public.paper_remaining(p.id)>0;
 select max(calendar_date)into latest from public.market_calendar where market='NGX'and is_trading_day and(calendar_date<today or(calendar_date=today and clock_timestamp()>=(today::text||'T16:00:00+01:00')::timestamptz));
 if latest is null or(select count(*)from public.market_calendar where market='NGX'and calendar_date between latest and today)<>today-latest+1 then complete:=false;end if;
 for v in select symbol,sum(quantity)q from public.paper_ledger where account_id=p_account and symbol is not null group by symbol having sum(quantity)>0 loop
  if exists(select 1 from public.paper_corporate_cash where symbol=v.symbol and unsupported)then complete:=false;end if;
  select trade_date into asof from public.market_eod_prices where market='NGX'and symbol=v.symbol and trade_date<=today order by trade_date desc limit 1;
  if asof is distinct from latest then complete:=false;else select held+v.q*close*100 into held from public.market_eod_prices where market='NGX'and symbol=v.symbol and trade_date=asof;end if;
 end loop;
 equity:=case when complete then floor(cash+held)else null end;
 select greatest(100000000,coalesce(max(equity_minor),0),coalesce(equity,0))into high from public.paper_valuations where account_id=p_account;
 dd:=case when equity is not null then greatest(0,(high-equity)/high*100)else null end;
 return jsonb_build_object('cashMinor',cash,'reservedMinor',reserved,'availableMinor',cash-reserved,'equityMinor',equity,'drawdown',dd,'valuationDate',case when complete then latest else null end);
end$$;
create function public.paper_initialize(p_actor uuid,p_scope text)returns uuid language plpgsql security definer set search_path='' as $$
declare aid uuid;
begin
 if not public.paper_active(p_actor,p_scope='shared')or p_scope is null or p_scope not in('shared','mine')then raise exception 'Account activation denied';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-account:'||case when p_scope='shared'then'shared'else p_actor::text end,0));
 select id into aid from public.paper_accounts where scope=p_scope and user_id is not distinct from case when p_scope='mine'then p_actor else null end;
 if aid is not null then return aid;end if;
 insert into public.paper_accounts(scope,user_id)values(p_scope,case when p_scope='mine'then p_actor else null end)returning id into aid;
 insert into public.paper_ledger(account_id,event_key,kind,cash_minor)values(aid,'opening:'||aid,'opening',100000000);
 return aid;
end$$;
create function public.paper_save_policy(p_actor uuid,p_effective date,p_policy jsonb)returns uuid language plpgsql security definer set search_path='' as $$
declare pid uuid;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 if not public.paper_active(p_actor,true)or not public.paper_policy_valid(p_policy)or p_effective is null or p_effective>today or(p_policy->>'limitEffectiveDate')::date>p_effective then raise exception 'Verified complete owner execution policy required';end if;
 insert into public.paper_execution_policies(actor_id,effective_date,policy)values(p_actor,p_effective,p_policy)returning id into pid;return pid;
end$$;
create function public.paper_set_paused(p_actor uuid,p_paused boolean)returns void language plpgsql security definer set search_path='' as $$begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0)); if not public.paper_active(p_actor,true)or p_paused is null then raise exception'Owner required';end if;insert into public.paper_controls(actor_id,paused)values(p_actor,p_paused);end$$;
-- The account lock serializes every proposal, decision and fill. Caps include
-- already issued pending orders and fee reservations, independently of workers.
create function public.paper_safe_quantity(p_account uuid,p_opportunity uuid,p_rules jsonb,p_exclude uuid default null)returns bigint language plpgsql security definer set search_path='' as $$
declare o public.paper_opportunities;ep jsonb;s jsonb;r jsonb;equity numeric;cash numeric;dd numeric;position_exposure numeric:=0;sector_exposure numeric:=0;bucket_exposure numeric:=0;v record;remaining numeric;n bigint;gross bigint;fee bigint;risk numeric;stop_price numeric;cap numeric;personal_cap numeric;policy_paused boolean;purchase_budget numeric:=1000000000000000000;risk_budget numeric:=1000000000000000000;risk_distance numeric:=0;own_quantity bigint:=0;own_basis numeric:=0;own_exit_gross bigint;
begin
 select *into o from public.paper_opportunities where id=p_opportunity;if not found then return 0;end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||p_account,0));
 if o.side='sell'then
  select coalesce(sum(quantity),0)into remaining from public.paper_ledger where account_id=p_account and symbol=o.symbol;
  select remaining-coalesce(sum(public.paper_remaining(p.id)),0)into remaining from public.paper_proposals p join public.paper_opportunities x on x.id=p.opportunity_id where p.account_id=p_account and x.symbol=o.symbol and x.side='sell'and p.id is distinct from p_exclude;
  return greatest(0,remaining)::bigint;
 end if;
 if exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported)then return 0;end if;
 s:=public.paper_account_snapshot(p_account,p_exclude);equity:=(s->>'equityMinor')::numeric;cash:=(s->>'availableMinor')::numeric;dd:=(s->>'drawdown')::numeric;
 if equity is null or equity<=0 or cash<=0 or dd is null then return 0;end if;
 select policy into ep from public.paper_execution_policies where id=o.policy_id;
 if not public.paper_policy_valid(ep)then return 0;end if;
 -- A continuation shares the original lot's risk allowance. Filled shares and
 -- their actual fee-inclusive remaining basis are already committed risk.
 if p_exclude is not null then
  select coalesce(sum(f.quantity),0),coalesce(sum(f.basis_minor),0)into own_quantity,own_basis from public.paper_fills f join public.paper_proposals existing on existing.id=f.proposal_id where existing.id=p_exclude and existing.account_id=p_account;
  select greatest(0,own_quantity-coalesce(sum(f.quantity),0)),greatest(0,own_basis-coalesce(sum(f.basis_minor),0))into own_quantity,own_basis from public.paper_fills f join public.paper_proposals sold on sold.id=f.proposal_id where sold.lot_id=p_exclude and sold.account_id=p_account;
 end if;

 -- Current house and personal rules may tighten frozen rules, never relax them.
 personal_cap:=1000000000000;
 for r in select p_rules union all select public.paper_current_rules(p_account)union all select coalesce((select rules from public.strategy_rule_versions where scope='house'order by revision desc limit 1),public.paper_defaults())loop
  select coalesce((select paused from public.paper_controls order by created_at desc,id desc limit 1),false)into policy_paused;
  if(r->>'pauseNewTrades')::boolean or dd>=(r->>'haltDrawdown')::numeric or(policy_paused and exists(select 1 from public.paper_accounts where id=p_account and scope='shared'))then return 0;end if;
  position_exposure:=0;sector_exposure:=0;bucket_exposure:=0;
  for v in select p.id,x.symbol,x.sector,x.bucket,x.side,x.limit_price,coalesce((select sum(f.quantity)from public.paper_fills f where f.proposal_id=p.id),0)filled,case when p.id=p_exclude then 0 else public.paper_remaining(p.id)end pending from public.paper_proposals p join public.paper_opportunities x on x.id=p.opportunity_id where p.account_id=p_account and x.side='buy'loop
   select greatest(0,v.filled-coalesce(sum(f.quantity),0))into remaining from public.paper_fills f join public.paper_proposals sell on sell.id=f.proposal_id where sell.lot_id=v.id;
   remaining:=(remaining+v.pending)*greatest(v.limit_price,coalesce((select close from public.market_eod_prices where market='NGX'and symbol=v.symbol order by trade_date desc limit 1),v.limit_price))*100;
   if v.symbol=o.symbol then position_exposure:=position_exposure+remaining;end if;
   if v.sector=o.sector then sector_exposure:=sector_exposure+remaining;end if;
   if v.bucket=o.bucket then bucket_exposure:=bucket_exposure+remaining;end if;
  end loop;
  stop_price:=ceil(o.limit_price*(1-(r->>'stopPct')::numeric/100)*10000)/10000;
  risk:=equity*(r->>'riskPerTrade')::numeric/100/case when dd>=(r->>'halfRiskDrawdown')::numeric then 2 else 1 end;
  own_exit_gross:=floor(own_quantity*floor(stop_price*(1-(ep->>'slippageBps')::numeric/10000)*10000)/10000*100);
  risk:=greatest(0,risk-greatest(0,own_basis-own_exit_gross+case when own_quantity>0 then public.paper_fee(ep,'sell',own_exit_gross)else 0 end));
  cap:=least(floor(risk/((o.limit_price-stop_price)*100)),floor(greatest(0,equity*(r->>case when o.bucket='core'then'coreAllocation'else'satelliteAllocation'end)::numeric/100-bucket_exposure)/(o.limit_price*100)),floor(greatest(0,equity*(r->>case when o.bucket='core'then'maxCorePosition'else'maxSatellitePosition'end)::numeric/100-position_exposure)/(o.limit_price*100)),floor(greatest(0,equity*(r->>'maxSector')::numeric/100-sector_exposure)/(o.limit_price*100)),floor(greatest(0,cash-equity*(r->>'cashAllocation')::numeric/100)/(o.limit_price*100)),floor(greatest(0,(o.signal->>'avgDailyValue')::numeric*100*(r->>'maxDailyValue')::numeric/100-position_exposure)/(o.limit_price*100)));
  personal_cap:=least(personal_cap,greatest(0,cap));
  purchase_budget:=least(purchase_budget,greatest(0,equity*(r->>case when o.bucket='core'then'coreAllocation'else'satelliteAllocation'end)::numeric/100-bucket_exposure),greatest(0,equity*(r->>case when o.bucket='core'then'maxCorePosition'else'maxSatellitePosition'end)::numeric/100-position_exposure),greatest(0,equity*(r->>'maxSector')::numeric/100-sector_exposure),greatest(0,cash-equity*(r->>'cashAllocation')::numeric/100),greatest(0,(o.signal->>'avgDailyValue')::numeric*(r->>'maxDailyValue')::numeric-position_exposure));
  risk_budget:=least(risk_budget,risk);
  risk_distance:=greatest(risk_distance,(o.limit_price-stop_price*(1-(ep->>'slippageBps')::numeric/10000))*100);

 end loop;
 n:=personal_cap::bigint;
 -- Binary search for largest whole quantity with fees inside all cash reserves.
 cash:=greatest(0,cash-equity*greatest((p_rules->>'cashAllocation')::numeric,(public.paper_current_rules(p_account)->>'cashAllocation')::numeric)/100);
 declare lo bigint:=0;hi bigint:=n;mid bigint;begin
  while lo<hi loop mid:=(lo+hi+1)/2;gross:=ceil(mid*o.limit_price*100);fee:=public.paper_fee(ep,'buy',gross);if gross+fee<=least(cash,purchase_budget)and mid*risk_distance+fee+public.paper_fee(ep,'sell',ceil(mid*stop_price*100)::bigint)<=risk_budget then lo:=mid;else hi:=mid-1;end if;end loop;n:=lo;
 end;
 return n;
end$$;
create table public.paper_admissions(id uuid primary key default gen_random_uuid(),account_id uuid not null references public.paper_accounts(id),opportunity_id uuid not null references public.paper_opportunities(id),created_at timestamptz not null default clock_timestamp());
alter table public.paper_admissions enable row level security;
create index paper_admission_scope_idx on public.paper_admissions(account_id,opportunity_id,created_at desc);
revoke all on public.paper_admissions from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.paper_admissions to service_role;
create trigger paper_admission_immutable before update or delete on public.paper_admissions for each row execute function public.strategy_reject_mutation();
create function public.paper_proposal_guard()returns trigger language plpgsql security definer set search_path='' as $$
declare a public.paper_accounts;o public.paper_opportunities;n integer;rules jsonb;expected timestamptz;cap bigint;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 select *into a from public.paper_accounts where id=new.account_id;
 select *into o from public.paper_opportunities where id=new.opportunity_id;
 if not public.paper_enabled()or a.id is null or o.id is null or new.market<>'NGX'or new.currency<>'NGN'or new.quantity is null or new.quantity<=0 then raise exception'Invalid proposal scope';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
 if a.scope='mine'and not public.paper_active(a.user_id)then raise exception'Inactive account';end if;
 expected:=public.paper_expiry(clock_timestamp());
 if new.created_at>clock_timestamp()or new.created_at<clock_timestamp()-interval'30 seconds'or new.expires_at is distinct from expected or new.rules is null or not public.strategy_rules_valid(new.rules)then raise exception'Invalid immutable proposal';end if;
 if o.side='buy'then
  if(o.created_at<clock_timestamp()-interval'15 minutes'and not exists(select 1 from public.paper_admissions receipt where receipt.account_id=a.id and receipt.opportunity_id=o.id and receipt.created_at>=clock_timestamp()-interval'30 seconds'))or o.signal->>'score'is null or(o.signal->>'score')::numeric<70 or(o.signal->>'stale')::boolean is distinct from false or(o.signal->>'coverage')::numeric is distinct from 100 or coalesce((o.signal->>'volume')::numeric,0)<=0 or coalesce((o.signal->>'avgDailyValue')::numeric,0)<=0 or o.sector not in('Banking','Telecom','Oil & gas','Industrial goods','Consumer goods','Agriculture','Insurance','Financial services','Healthcare','Real estate')or new.lot_id is not null then raise exception'Complete fresh corroborated signal required';end if;
  if not exists(select 1 from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=o.observed_date and close=o.limit_price and volume>0)then raise exception'Observed verified close required';end if;
 else
  if new.lot_id is null or not exists(select 1 from public.paper_proposals p join public.paper_opportunities x on x.id=p.opportunity_id where p.id=new.lot_id and p.account_id=a.id and x.symbol=o.symbol and x.side='buy')then raise exception'Exit lot required';end if;
 end if;
 if o.side='sell'and new.quantity>(select coalesce(sum(case when x.id=new.lot_id then f.quantity else-f.quantity end),0)from public.paper_fills f join public.paper_proposals x on x.id=f.proposal_id where x.id=new.lot_id or x.lot_id=new.lot_id)-(select coalesce(sum(public.paper_remaining(id)),0)from public.paper_proposals where lot_id=new.lot_id)then raise exception'Lot share reservation exceeded';end if;
 rules:=public.paper_current_rules(a.id);
 if o.side='buy'and new.rule_revision is distinct from(select coalesce(max(revision),0)from public.strategy_rule_versions where scope=case when a.scope='shared'then'house'else'personal'end and user_id is not distinct from a.user_id)then raise exception'Current rule revision required';end if;
 if o.side='buy'and new.rules is distinct from rules then raise exception'Current rule snapshot required';end if;
 new.snapshot:=public.paper_account_snapshot(a.id);
 select count(*)into n from public.paper_proposals p where p.account_id=a.id and public.paper_remaining(p.id)>0;
 if n>=least(5,(rules->>'maxApprovalProposals')::integer)then raise exception'Pending proposal limit';end if;
 cap:=public.paper_safe_quantity(a.id,o.id,new.rules);
 if new.quantity>cap or cap<=0 then raise exception'Current safe quantity exceeded';end if;
 return new;
end$$;
create trigger paper_proposal_validate before insert on public.paper_proposals for each row execute function public.paper_proposal_guard();
create function public.paper_decision_guard()returns trigger language plpgsql security definer set search_path='' as $$
declare p public.paper_proposals;a public.paper_accounts;o public.paper_opportunities;n integer;cap bigint;r jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 select *into p from public.paper_proposals where id=new.proposal_id;
 select *into a from public.paper_accounts where id=p.account_id;
 select *into o from public.paper_opportunities where id=p.opportunity_id;
 if not public.paper_enabled()or p.id is null or a.id is null or new.account_id is distinct from a.id or new.action is null or new.quantity is null then raise exception'Invalid decision scope';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
 if public.paper_terminal(p.id)or exists(select 1 from public.paper_decisions where proposal_id=p.id)then raise exception'Proposal already decided';end if;
 if current_setting('role',true)='auto_approver'and(a.scope<>'shared'or new.action<>'approve'or new.actor_id is not null)then raise exception'Auto approval scope denied';end if;
 if a.scope='mine'and(new.actor_id is distinct from a.user_id or not public.paper_active(new.actor_id))and new.action not in('expire','cancel')then raise exception'Private decision denied';end if;
 if new.created_at>clock_timestamp()or new.created_at<clock_timestamp()-interval'30 seconds'then raise exception'Invalid decision time';end if;
 if new.action='approve'then
  if clock_timestamp()>=p.expires_at or new.quantity<=0 or new.quantity>p.quantity then raise exception'Approval expired or quantity invalid';end if;
  cap:=public.paper_safe_quantity(a.id,o.id,p.rules,p.id);if new.quantity>cap then raise exception'Current safe quantity exceeded';end if;
  if a.scope='shared'and o.side='buy'then
   perform pg_advisory_xact_lock(hashtextextended('paper-daily:'||(clock_timestamp()at time zone'Africa/Lagos')::date,0));
   r:=public.paper_current_rules(a.id);
   select count(distinct x.id)into n from public.paper_proposals x join public.paper_opportunities op on op.id=x.opportunity_id join public.paper_decisions d on d.proposal_id=x.id where x.account_id=a.id and d.action='approve'and op.side='buy'and(
    exists(select 1 from public.paper_fills f where f.proposal_id=x.id and f.trade_date=(clock_timestamp()at time zone'Africa/Lagos')::date and not exists(select 1 from public.paper_fills older where older.proposal_id=x.id and older.trade_date<f.trade_date))
    or((d.created_at at time zone'Africa/Lagos')::date=(clock_timestamp()at time zone'Africa/Lagos')::date and public.paper_remaining(x.id)>0 and not exists(select 1 from public.paper_fills where proposal_id=x.id)));
   if n>=least(3,(r->>'maxAutoTrades')::integer)then raise exception'AI daily new-buy limit';end if;
  end if;
 elsif new.action='expire'then if clock_timestamp()<p.expires_at then raise exception'Not expired';end if;
 elsif new.action='cancel'then if current_setting('role',true)in('auto_approver','ai_proposer')then raise exception'Cancellation denied';end if;
 elsif new.action<>'reject'or new.quantity<>0 then raise exception'Invalid terminal decision';end if;
 return new;
end$$;
create trigger paper_decision_validate before insert on public.paper_decisions for each row execute function public.paper_decision_guard();
create function public.paper_decide(p_actor uuid,p_proposal uuid,p_action text,p_quantity bigint default null)returns uuid language plpgsql security definer set search_path='' as $$
declare p public.paper_proposals;d uuid;a public.paper_accounts;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 select *into p from public.paper_proposals where id=p_proposal;select *into a from public.paper_accounts where id=p.account_id;
 if not public.paper_active(p_actor)or a.scope<>'mine'or a.user_id is distinct from p_actor or p_action is null or p_action not in('approve','reject')then raise exception'Private decision denied';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
 select id into d from public.paper_decisions where proposal_id=p.id and actor_id=p_actor and action=p_action and quantity=case when p_action='reject'then 0 else coalesce(p_quantity,p.quantity)end;if d is not null then return d;end if;
 insert into public.paper_decisions(proposal_id,account_id,actor_id,action,quantity)values(p.id,a.id,p_actor,p_action,case when p_action='reject'then 0 else coalesce(p_quantity,p.quantity)end)returning id into d;
 if p_action='reject'then insert into public.paper_shadow(account_id,proposal_id,decision_id,observation)values(a.id,p.id,d,jsonb_build_object('state','Awaiting eligible future observation'));end if;
 return d;
end$$;
-- Called exclusively by the trusted, schema-validating server signal coordinator.
create function public.paper_issue(p_actor uuid,p_scope text,p_fingerprint text,p_signal jsonb,p_bucket text default 'satellite')returns uuid language plpgsql security definer set search_path='' as $$
declare a public.paper_accounts;o public.paper_opportunities;ep public.paper_execution_policies;house jsonb;rules jsonb;rev integer;pid uuid;qty bigint;sigdate date;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 if not public.paper_enabled()or p_scope is null or p_scope not in('shared','mine')or(p_scope='mine'and not public.paper_active(p_actor))or(p_scope='shared'and p_actor is not null)or p_bucket not in('satellite','core')then raise exception'Invalid proposal actor';end if;
 select *into a from public.paper_accounts where scope=p_scope and user_id is not distinct from case when p_scope='mine'then p_actor else null end;if not found then raise exception'Start account first';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
 select *into ep from public.paper_execution_policies where effective_date<=today order by created_at desc,id desc limit 1;if ep.id is null or not public.paper_policy_valid(ep.policy)then raise exception'Owner execution setup required';end if;
 p_fingerprint:=md5(p_fingerprint||ep.id)||md5(ep.id||p_fingerprint);
 sigdate:=(p_signal->>'tradeDate')::date;
 if p_signal is null or not p_signal?&array['symbol','sector','tradeDate','score','coverage','stale','volume','avgDailyValue','levels','evidence'] or jsonb_typeof(p_signal->'score')is distinct from'number'or jsonb_typeof(p_signal->'coverage')is distinct from'number'or jsonb_typeof(p_signal->'stale')is distinct from'boolean'or jsonb_typeof(p_signal->'volume')is distinct from'number'or jsonb_typeof(p_signal->'avgDailyValue')is distinct from'number'or jsonb_typeof(p_signal->'levels')is distinct from'object'or(p_signal->>'score')::numeric<70 or(p_signal->>'stale')::boolean is distinct from false or(p_signal->>'coverage')::numeric<>100 or p_signal->'levels'='null'::jsonb or jsonb_typeof(p_signal->'evidence')<>'array'or(select count(distinct v->>'publisher')from jsonb_array_elements(p_signal->'evidence')v where(v->>'eligible')::boolean and v->>'direction'='up')<2 then raise exception'Complete fresh corroborated signal required';end if;
 if(select count(*)from public.market_calendar where market='NGX'and calendar_date between sigdate and today)<>today-sigdate+1 or exists(select 1 from public.market_calendar where market='NGX'and is_trading_day and calendar_date>sigdate and calendar_date<=today and(calendar_date<today or clock_timestamp()>=(today::text||'T16:00:00+01:00')::timestamptz))then raise exception'Signal is stale';end if;
 if (select count(distinct src.publisher_group)from jsonb_array_elements(p_signal->'evidence') e join public.news_articles ar on ar.id=(e->>'articleId')::uuid join public.news_sources src on src.id=ar.source_id join lateral(select t.*from public.news_tags t where t.article_id=ar.id order by t.created_at desc,t.id desc limit 1)tag on true where (e->>'eligible')::boolean and src.independence_verified and src.name=e->>'publisher'and tag.created_at=(e->>'taggedAt')::timestamptz and exists(select 1 from jsonb_array_elements(tag.tickers)t where t->>'symbol'=p_signal->>'symbol')and ar.published_at<=clock_timestamp()and ar.published_at>=clock_timestamp()-interval'7 days')<2 then raise exception'Exact stored independent ticker corroboration required';end if;
 select coalesce((select r.rules from public.strategy_rule_versions r where scope='house'order by revision desc limit 1),public.paper_defaults())into house;
 if(p_signal->'levels'->>'rulesRevision')::integer is distinct from(select coalesce(max(revision),0)from public.strategy_rule_versions where scope='house')then raise exception'House rules changed; revalidate signal';end if;
 insert into public.paper_opportunities(fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values(p_fingerprint,p_signal->>'symbol','buy',p_bucket,p_signal->>'sector',sigdate,(p_signal->'levels'->>'entry')::numeric,(p_signal->'levels'->>'stop')::numeric,(p_signal->'levels'->>'target1')::numeric,(p_signal->'levels'->>'target2')::numeric,p_signal,house,coalesce((p_signal->'levels'->>'rulesRevision')::integer,0),ep.id)on conflict(fingerprint)do nothing;
 select *into o from public.paper_opportunities where fingerprint=p_fingerprint;
 if(o.signal-'asOf')is distinct from(p_signal-'asOf')then raise exception'Opportunity changed; new validated identity required';end if;
 select id into pid from public.paper_proposals where account_id=a.id and opportunity_id=o.id;if pid is not null then return pid;end if;
 rules:=public.paper_current_rules(a.id);select coalesce(max(revision),0)into rev from public.strategy_rule_versions where scope=case when a.scope='shared'then'house'else'personal'end and user_id is not distinct from a.user_id;
 qty:=public.paper_safe_quantity(a.id,o.id,rules);if qty<=0 then raise exception'Current safe size unavailable';end if;
 insert into public.paper_admissions(account_id,opportunity_id)values(a.id,o.id);
 insert into public.paper_proposals(account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at)values(a.id,o.id,qty,rules,rev,public.paper_account_snapshot(a.id),public.paper_expiry(clock_timestamp()))returning id into pid;
 if a.scope='shared'then insert into public.paper_decisions(proposal_id,account_id,action,quantity)values(pid,a.id,'approve',qty);end if;
 return pid;
end$$;
create table public.paper_engine_controls(id uuid primary key default gen_random_uuid(),actor_id uuid not null references public.app_allowlist(user_id),enabled boolean not null,created_at timestamptz not null default clock_timestamp());
alter table public.paper_engine_controls enable row level security;
revoke all on public.paper_engine_controls from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.paper_engine_controls to service_role;
create trigger paper_engine_control_immutable before update or delete on public.paper_engine_controls for each row execute function public.strategy_reject_mutation();
create function public.paper_enabled()returns boolean language sql stable security definer set search_path=''as $$select coalesce((select enabled from public.paper_engine_controls order by created_at desc,id desc limit 1),false)$$;
create function public.paper_set_enabled(p_actor uuid,p_enabled boolean)returns void language plpgsql security definer set search_path=''as $$begin if not public.paper_active(p_actor,true)or p_enabled is null then raise exception'Owner required';end if;perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));insert into public.paper_engine_controls(actor_id,enabled)values(p_actor,p_enabled);end$$;
create function public.paper_save_corporate_cash(p_actor uuid,p_input jsonb)returns uuid language plpgsql security definer set search_path=''as $$
declare nid uuid;gross numeric;tax numeric;net numeric;unsupported boolean;
begin
 if not public.paper_active(p_actor,true)or p_input is null or jsonb_typeof(p_input)<>'object'or not p_input?&array['symbol','cutoffAt','paymentDate','convention','sourceUrl']or exists(select 1 from jsonb_object_keys(p_input)k where k not in('symbol','cutoffAt','paymentDate','grossMinorPerShare','withholdingPct','convention','sourceUrl','correctionOf','unsupported'))then raise exception'Verified corporate cash terms required';end if;
 unsupported:=coalesce((p_input->>'unsupported')::boolean,false)or p_input->>'convention'='unsupported';
 if not unsupported then gross:=(p_input->>'grossMinorPerShare')::numeric;tax:=(p_input->>'withholdingPct')::numeric;if gross is null or tax is null or gross not between 0 and 1000000 or tax not between 0 and 100 then raise exception'Unknown corporate cash terms';end if;net:=round(gross*(1-tax/100),6);end if;
 if not(p_input->>'sourceUrl'~'^https://[^/@?#[:space:]<>"''\\]+\.[^/@?#[:space:]<>"''\\]+(/[^#[:space:]<>"''\\]*)?$')then raise exception'Invalid provenance';end if;
 if p_input->>'correctionOf'is not null and not exists(select 1 from public.paper_corporate_cash prior where prior.id=(p_input->>'correctionOf')::uuid and prior.symbol=p_input->>'symbol'and not prior.unsupported and prior.payment_date<=(p_input->>'paymentDate')::date)then raise exception'Invalid correction';end if;
 insert into public.paper_corporate_cash(actor_id,symbol,cutoff_at,payment_date,net_minor_per_share,gross_minor_per_share,withholding_pct,convention,source_url,correction_of,unsupported)values(p_actor,p_input->>'symbol',(p_input->>'cutoffAt')::timestamptz,(p_input->>'paymentDate')::date,net,gross,tax,p_input->>'convention',p_input->>'sourceUrl',(p_input->>'correctionOf')::uuid,unsupported)returning id into nid;return nid;
end$$;
create function public.paper_post_corporate_cash()returns integer language plpgsql security definer set search_path=''as $$
declare c public.paper_corporate_cash;a public.paper_accounts;held bigint;credit bigint;old_credit bigint;n integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 for c in select event.*from public.paper_corporate_cash event where not event.unsupported and event.payment_date<=(clock_timestamp()at time zone'Africa/Lagos')::date
 and exists(select 1 from public.paper_accounts account where(account.opened_at<=event.cutoff_at or(event.correction_of is not null and exists(select 1 from public.paper_ledger previous where previous.account_id=account.id and previous.event_key='corporate:'||event.correction_of||':'||account.id)))and not exists(select 1 from public.paper_ledger posted where posted.event_key='corporate:'||event.id||':'||account.id))
 order by event.created_at,event.id limit 100 loop
  for a in select *from public.paper_accounts where opened_at<=c.cutoff_at or(c.correction_of is not null and exists(select 1 from public.paper_ledger where account_id=paper_accounts.id and event_key='corporate:'||c.correction_of||':'||paper_accounts.id))loop
   perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
   if exists(select 1 from public.paper_ledger where event_key='corporate:'||c.id||':'||a.id)then continue;end if;
   -- Entitlement uses market observation, never the later import timestamp.
   select coalesce(sum(case when o.side='buy'then f.quantity else-f.quantity end),0)into held from public.paper_fills f join public.paper_proposals p on p.id=f.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id where f.account_id=a.id and f.symbol=c.symbol and f.observed_at<c.cutoff_at;
   credit:=floor(greatest(0,held)*c.net_minor_per_share);
   old_credit:=0;
   if c.correction_of is not null then with recursive ancestry as(select id,correction_of from public.paper_corporate_cash where id=c.correction_of union all select x.id,x.correction_of from public.paper_corporate_cash x join ancestry parent on parent.correction_of=x.id)select coalesce(sum(l.cash_minor),0)into old_credit from ancestry x join public.paper_ledger l on l.event_key='corporate:'||x.id||':'||a.id;end if;
   insert into public.paper_ledger(account_id,event_key,kind,symbol,cash_minor)values(a.id,'corporate:'||c.id||':'||a.id,case when c.correction_of is null then'dividend'else'correction'end,c.symbol,credit-old_credit);n:=n+1;
  end loop;
 end loop;return n;
end$$;
-- Bounded FIFO pass holds the global engine lock and each instrument/session lock.
-- Ingestion time never replaces the market observation timestamp.
create function public.paper_execute()returns integer language plpgsql security definer set search_path=''as $$
declare d public.paper_decisions;p public.paper_proposals;o public.paper_opportunities;ep jsonb;current_ep jsonb;current_price numeric;px public.market_eod_prices;prior public.market_eod_prices;remaining bigint;qty bigint;capacity bigint;gross bigint;fee bigint;basis bigint;held bigint;lot_basis bigint;lot_qty bigint;cash bigint;price numeric;observation timestamptz;fid uuid;deadline timestamptz;reason text;s jsonb;n integer:=0;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;lo bigint;hi bigint;mid bigint;started integer;daily_limit integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 for d in select x.*from public.paper_decisions x join public.paper_proposals y on y.id=x.proposal_id join public.paper_opportunities candidate_o on candidate_o.id=y.opportunity_id where x.action='approve'and not public.paper_terminal(x.proposal_id)and(
  clock_timestamp()>=y.expires_at+interval'2 hours 2 minutes'or exists(select 1 from public.market_eod_prices candidate_px where candidate_px.market='NGX'and candidate_px.symbol=candidate_o.symbol and candidate_px.trade_date>candidate_o.observed_date and(candidate_px.trade_date::text||'T16:00:00+01:00')::timestamptz>x.created_at and(candidate_px.trade_date::text||'T16:00:00+01:00')::timestamptz<=y.expires_at and candidate_px.imported_at<=y.expires_at+interval'2 hours 2 minutes'and not exists(select 1 from public.paper_fills processed where processed.proposal_id=y.id and processed.trade_date=candidate_px.trade_date)and not exists(select 1 from public.paper_order_events evaluated where evaluated.proposal_id=y.id and evaluated.kind='blocked'and evaluated.trade_date=candidate_px.trade_date)))order by x.created_at,x.id limit 200 loop
  select *into p from public.paper_proposals where id=d.proposal_id;select *into o from public.paper_opportunities where id=p.opportunity_id;
  perform pg_advisory_xact_lock(hashtextextended('paper-book:'||p.account_id,0));
  deadline:=p.expires_at+interval'2 hours 2 minutes';
  if clock_timestamp()>=deadline then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,p.account_id,'expired','Next-session reconciliation deadline reached',(p.expires_at at time zone'Africa/Lagos')::date)on conflict do nothing;continue;end if;
  remaining:=public.paper_remaining(p.id);if remaining<=0 then continue;end if;
  select *into px from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date>o.observed_date and(trade_date::text||'T16:00:00+01:00')::timestamptz>d.created_at and(trade_date::text||'T16:00:00+01:00')::timestamptz<=p.expires_at and imported_at<=deadline and not exists(select 1 from public.paper_fills processed where processed.proposal_id=p.id and processed.trade_date=market_eod_prices.trade_date)and not exists(select 1 from public.paper_order_events evaluated where evaluated.proposal_id=p.id and evaluated.kind='blocked'and evaluated.trade_date=market_eod_prices.trade_date)order by trade_date limit 1;
  reason:=null;
  if px.symbol is not null and not exists(select 1 from public.paper_fills where proposal_id=p.id and trade_date=px.trade_date)and not exists(select 1 from public.paper_order_events where proposal_id=p.id and kind='blocked'and trade_date=px.trade_date)then
   observation:=(px.trade_date::text||'T16:00:00+01:00')::timestamptz;
   perform pg_advisory_xact_lock(hashtextextended('paper-volume:'||o.symbol||':'||px.trade_date,0));
   if observation>clock_timestamp()or px.volume is null or px.volume<=0 then reason:='Missing verified positive session volume';end if;
   if exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported)then reason:='Unsupported corporate action';end if;
   if(select count(*)from public.market_calendar where market='NGX'and calendar_date between px.trade_date and today)<>today-px.trade_date+1 or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=px.trade_date and is_trading_day)or exists(select 1 from public.market_calendar where market='NGX'and is_trading_day and calendar_date>px.trade_date and calendar_date<=today and(calendar_date<today or clock_timestamp()>=(today::text||'T16:00:00+01:00')::timestamptz))then reason:='Stale close or incomplete calendar';end if;
   select policy into ep from public.paper_execution_policies where id=o.policy_id;
   if not public.paper_policy_valid(ep)then reason:='Execution policy unavailable';end if;
   select *into prior from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=(select max(calendar_date)from public.market_calendar where market='NGX'and is_trading_day and calendar_date<px.trade_date);
   if prior.symbol is null or(ep->>'limitEffectiveDate')::date>px.trade_date then reason:='Prior-session reference or dated price limits unavailable';elsif px.close<prior.close*(1-(ep->>'lowerLimitPct')::numeric/100)or px.close>prior.close*(1+(ep->>'upperLimitPct')::numeric/100)then reason:='Observed close outside verified daily limits';end if;
   price:=case when o.side='buy'then ceil(px.close*(1+(ep->>'slippageBps')::numeric/10000)*10000)/10000 else floor(px.close*(1-(ep->>'slippageBps')::numeric/10000)*10000)/10000 end;
   if price<=0 or(o.side='buy'and price>o.limit_price)or(o.side='sell'and price<o.limit_price)then reason:='Adverse adjusted price violates limit';end if;
   select policy into current_ep from public.paper_execution_policies where effective_date<=today order by created_at desc,id desc limit 1;
   if current_ep is null or not public.paper_policy_valid(current_ep)then reason:='Current execution safety policy unavailable';
   else
    current_price:=case when o.side='buy'then ceil(px.close*(1+(current_ep->>'slippageBps')::numeric/10000)*10000)/10000 else floor(px.close*(1-(current_ep->>'slippageBps')::numeric/10000)*10000)/10000 end;
    if px.close<prior.close*(1-(current_ep->>'lowerLimitPct')::numeric/100)or px.close>prior.close*(1+(current_ep->>'upperLimitPct')::numeric/100)or(o.side='buy'and current_price>o.limit_price)or(o.side='sell'and current_price<o.limit_price)or public.paper_fee(current_ep,o.side,ceil(remaining*price*100)::bigint)>public.paper_fee(ep,o.side,ceil(remaining*price*100)::bigint)then reason:='Pending order blocked by current safety policy';end if;
   end if;

   select greatest(0,floor(px.volume::numeric/10)-coalesce(sum(quantity),0))into capacity from public.paper_fills where symbol=o.symbol and trade_date=px.trade_date;
   qty:=least(remaining,capacity);
   if o.side='buy'then qty:=least(qty,public.paper_safe_quantity(p.account_id,o.id,p.rules,p.id));else
    select coalesce(sum(case when x.side='buy'then f.quantity else-f.quantity end),0),coalesce(sum(case when x.side='buy'then f.basis_minor else-f.basis_minor end),0)into lot_qty,lot_basis from public.paper_fills f join public.paper_proposals z on z.id=f.proposal_id join public.paper_opportunities x on x.id=z.opportunity_id where z.id=p.lot_id or z.lot_id=p.lot_id;
    qty:=least(qty,greatest(0,lot_qty));
   end if;
   select coalesce(sum(cash_minor),0)into cash from public.paper_ledger where account_id=p.account_id;
   if o.side='buy'then
    s:=public.paper_account_snapshot(p.account_id,p.id);cash:=least(cash,(s->>'availableMinor')::bigint);
    lo:=0;hi:=qty;while lo<hi loop mid:=(lo+hi+1)/2;gross:=ceil(mid*price*100);fee:=public.paper_fee(ep,o.side,gross);if gross+fee<=cash then lo:=mid;else hi:=mid-1;end if;end loop;qty:=lo;
   end if;
   if qty<=0 and reason is null then reason:='No remaining safe cash, shares or global volume';end if;
   -- The first actual fill consumes the session's new-buy slot. Prior-day
   -- approvals retain their reservation but cannot multiply execution-day slots.
   if o.side='buy'and exists(select 1 from public.paper_accounts where id=p.account_id and scope='shared')and not exists(select 1 from public.paper_fills where proposal_id=p.id)then
    perform pg_advisory_xact_lock(hashtextextended('paper-daily:'||px.trade_date,0));
    daily_limit:=least(3,(p.rules->>'maxAutoTrades')::integer,(public.paper_current_rules(p.account_id)->>'maxAutoTrades')::integer);
    select count(distinct f.proposal_id)into started from public.paper_fills f join public.paper_proposals prior_p on prior_p.id=f.proposal_id join public.paper_opportunities prior_o on prior_o.id=prior_p.opportunity_id where f.account_id=p.account_id and prior_o.side='buy'and f.trade_date=px.trade_date and not exists(select 1 from public.paper_fills earlier where earlier.proposal_id=f.proposal_id and earlier.trade_date<f.trade_date);
    if started>=daily_limit then reason:='AI execution-day new-buy limit';end if;
   end if;

   if reason is not null then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,p.account_id,'blocked',reason,px.trade_date)on conflict do nothing;
   else
    gross:=case when o.side='buy'then ceil(qty*price*100)else floor(qty*price*100)end;fee:=public.paper_fee(ep,o.side,gross);
    if o.side='sell'and gross<fee then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,p.account_id,'blocked','Fees exceed sale proceeds',px.trade_date)on conflict do nothing;continue;end if;
    if clock_timestamp()>=deadline then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,p.account_id,'expired','Next-session reconciliation deadline reached',(p.expires_at at time zone'Africa/Lagos')::date)on conflict do nothing;continue;end if;
    basis:=case when o.side='buy'then gross+fee when qty=lot_qty then lot_basis else floor(lot_basis::numeric*qty/lot_qty)end;
    insert into public.paper_fills(proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor)values(p.id,p.account_id,d.id,o.symbol,px.trade_date,observation,qty,price,gross,fee,basis)returning id into fid;
    insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor)values(p.account_id,'fill:'||fid,'fill',fid,o.symbol,case when o.side='buy'then-gross-fee else gross-fee end,case when o.side='buy'then qty else-qty end,case when o.side='buy'then basis else-basis end);
    if qty=remaining then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,p.account_id,'filled','Order filled',px.trade_date);end if;n:=n+1;
   end if;
  end if;
  if clock_timestamp()>=deadline and not public.paper_terminal(p.id)then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,p.account_id,'expired','Next-session reconciliation deadline reached',(p.expires_at at time zone'Africa/Lagos')::date)on conflict do nothing;end if;
 end loop;
 for p in select *from public.paper_proposals where expires_at<=clock_timestamp()and not exists(select 1 from public.paper_decisions where proposal_id=paper_proposals.id)order by expires_at limit 200 loop
  perform pg_advisory_xact_lock(hashtextextended('paper-book:'||p.account_id,0));
  insert into public.paper_decisions(proposal_id,account_id,action,quantity)values(p.id,p.account_id,'expire',0)on conflict(proposal_id)do nothing;
 end loop;return n;
end$$;
create table public.paper_work_cursors(name text primary key,last_created timestamptz not null,last_id uuid not null);
alter table public.paper_work_cursors enable row level security;
revoke all on public.paper_work_cursors from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.paper_work_cursors to service_role;
create function public.paper_generate_exits()returns integer language plpgsql security definer set search_path=''as $$
declare p public.paper_proposals;o public.paper_opportunities;px public.market_eod_prices;a public.paper_accounts;qty bigint;remaining bigint;basis bigint;entry numeric;high numeric;stop_price numeric;trail_price numeric;t1 bigint;t2 bigint;c1 bigint;c2 bigint;r1 bigint;r2 bigint;alloc jsonb;reason text;oid uuid;pid uuid;finger text;n integer:=0;old public.paper_proposals;ep uuid;asof date;cursor_row public.paper_work_cursors;scanned integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 insert into public.paper_work_cursors values('exits','1970-01-01','00000000-0000-0000-0000-000000000000')on conflict do nothing;
 select *into cursor_row from public.paper_work_cursors where name='exits'for update;
 for p in select x.*from public.paper_proposals x join public.paper_opportunities y on y.id=x.opportunity_id where y.side='buy'and(x.created_at,x.id)>(cursor_row.last_created,cursor_row.last_id)and
 (select coalesce(sum(f.quantity),0)from public.paper_fills f where f.proposal_id=x.id)>(select coalesce(sum(f.quantity),0)from public.paper_fills f join public.paper_proposals sell on sell.id=f.proposal_id where sell.lot_id=x.id)
 order by x.created_at,x.id limit 200 loop
  scanned:=scanned+1;
  update public.paper_work_cursors set last_created=p.created_at,last_id=p.id where name='exits';
  begin
  select *into o from public.paper_opportunities where id=p.opportunity_id;select *into a from public.paper_accounts where id=p.account_id;
  perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));
  select coalesce(sum(quantity),0),coalesce(sum(basis_minor),0)into qty,basis from public.paper_fills where proposal_id=p.id;
  if public.paper_terminal(p.id)and not exists(select 1 from public.paper_order_events where proposal_id=p.id and kind='lot_finalized')then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date,details)values(p.id,a.id,'lot_finalized','Actual filled entry anchor',(clock_timestamp()at time zone'Africa/Lagos')::date,jsonb_build_object('originalQuantity',qty::text,'basisMinor',basis::text));end if;
  select qty-coalesce(sum(f.quantity),0)into remaining from public.paper_fills f join public.paper_proposals x on x.id=f.proposal_id where x.lot_id=p.id;
  if remaining<=0 then continue;end if;
  select *into px from public.market_eod_prices where market='NGX'and symbol=o.symbol order by trade_date desc limit 1;
  select max(calendar_date)into asof from public.market_calendar where market='NGX'and is_trading_day and(calendar_date<(clock_timestamp()at time zone'Africa/Lagos')::date or(calendar_date=(clock_timestamp()at time zone'Africa/Lagos')::date and clock_timestamp()>=(calendar_date::text||'T16:00:00+01:00')::timestamptz));
  if px.trade_date is distinct from asof or px.volume is null or px.volume<=0 or exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported)then continue;end if;
  entry:=basis::numeric/qty/100;
  select greatest(entry,coalesce(max(close),entry))into high from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date>=(select min(trade_date)from public.paper_fills where proposal_id=p.id)and trade_date<=px.trade_date;
  stop_price:=ceil(o.limit_price*(1-(p.rules->>'stopPct')::numeric/100)*10000)/10000;
  trail_price:=high*(1-(p.rules->>'trailingPct')::numeric/100);
  reason:=null;alloc:='{}';
  if px.close<=greatest(stop_price,trail_price)then reason:='protective';
  elsif px.trade_date>=(select min(trade_date)from public.paper_fills where proposal_id=p.id)+(p.rules->>'timeStopWeeks')::integer*7 then reason:='time';end if;
  if reason is not null then
   if not public.paper_terminal(p.id)then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(p.id,a.id,'canceled','Protective exit canceled entry remainder',px.trade_date)on conflict do nothing;end if;
   -- Retain an already live safety order across repeated stop/time evaluation.
   if exists(select 1 from public.paper_proposals safety join public.paper_opportunities safety_o on safety_o.id=safety.opportunity_id where safety.lot_id=p.id and public.paper_remaining(safety.id)>0 and(safety_o.signal->>'reason'='protective'or(reason='time'and safety_o.signal->>'reason'='time')))then continue;end if;
   -- A stronger trigger cancels only superseded profit reservations.
   for old in select x.*from public.paper_proposals x join public.paper_opportunities previous_o on previous_o.id=x.opportunity_id where x.lot_id=p.id and public.paper_remaining(x.id)>0 and(previous_o.signal->>'reason'='profit'or(reason='protective'and previous_o.signal->>'reason'='time'))loop
    if exists(select 1 from public.paper_decisions where proposal_id=old.id and action='approve')then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date)values(old.id,a.id,'canceled','Higher-priority protective exit',px.trade_date)on conflict do nothing;
    elsif not exists(select 1 from public.paper_decisions where proposal_id=old.id)then insert into public.paper_decisions(proposal_id,account_id,actor_id,action,quantity)values(old.id,a.id,a.user_id,'cancel',0)on conflict do nothing;end if;
   end loop;
   alloc:=jsonb_build_object('rest',remaining);
  else
   if not public.paper_terminal(p.id)then continue;end if;
   t1:=floor(qty::numeric/3);t2:=floor(qty::numeric/3);
   -- Tranches are consumed by fills only; outstanding reservations are separate.
   select coalesce(sum(u.used1),0),coalesce(sum(u.used2),0),coalesce(sum(case when u.active then u.ent1-u.used1 else 0 end),0),coalesce(sum(case when u.active then u.ent2-u.used2 else 0 end),0) into c1,c2,r1,r2 from (
    select least(z.filled,coalesce((x.allocations->>'t1')::bigint,0))used1,least(greatest(0,z.filled-coalesce((x.allocations->>'t1')::bigint,0)),coalesce((x.allocations->>'t2')::bigint,0))used2,coalesce((x.allocations->>'t1')::bigint,0)ent1,coalesce((x.allocations->>'t2')::bigint,0)ent2,not public.paper_terminal(x.id)active from public.paper_proposals x cross join lateral(select coalesce(sum(quantity),0)filled from public.paper_fills where proposal_id=x.id)z where x.lot_id=p.id
   )u;
   t1:=case when px.close>=entry*(1+(p.rules->>'target1Pct')::numeric/100)then greatest(0,t1-c1-r1)else 0 end;
   t2:=case when px.close>=entry*(1+(p.rules->>'target2Pct')::numeric/100)then greatest(0,t2-c2-r2)else 0 end;
   remaining:=least(remaining,t1+t2);if remaining<=0 then continue;end if;alloc:=jsonb_build_object('t1',t1,'t2',t2);reason:='profit';
  end if;
  if public.paper_terminal(p.id)and not exists(select 1 from public.paper_order_events where proposal_id=p.id and kind='lot_finalized')then insert into public.paper_order_events(proposal_id,account_id,kind,reason,trade_date,details)values(p.id,a.id,'lot_finalized','Actual filled entry anchor',px.trade_date,jsonb_build_object('originalQuantity',qty::text,'basisMinor',basis::text));end if;
  -- Only one live exit for the same lot/trigger is issued. Rejections may retry
  -- on a later session; same-session retries do not create duplicate proposals.
  if exists(select 1 from public.paper_proposals x join public.paper_opportunities y on y.id=x.opportunity_id where x.lot_id=p.id and y.observed_date=px.trade_date and(reason='profit'or y.signal->>'reason'=reason))then continue;end if;
  -- Full accounts defer this lot; a normal capacity limit is not a job failure.
  if(select count(*)from public.paper_proposals pending where pending.account_id=a.id and public.paper_remaining(pending.id)>0)>=least(5,(public.paper_current_rules(a.id)->>'maxApprovalProposals')::integer)then raise exception'Pending proposal limit';end if;
  finger:=md5(p.id||':'||px.trade_date||':'||reason)||md5(reason||':'||px.trade_date||':'||p.id);
  insert into public.paper_opportunities(fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)values(finger,o.symbol,'sell',o.bucket,o.sector,px.trade_date,floor(px.close*(1-(select(policy->>'slippageBps')::numeric from public.paper_execution_policies where id=o.policy_id)/10000)*10000)/10000,stop_price,o.target1,o.target2,jsonb_build_object('reason',reason),o.house_rules,o.house_revision,o.policy_id)on conflict do nothing;
  select id into oid from public.paper_opportunities where fingerprint=finger;
  remaining:=least(remaining,public.paper_safe_quantity(a.id,oid,p.rules));if remaining<=0 then raise exception'Exit current safety blocked';end if;
  insert into public.paper_proposals(account_id,opportunity_id,quantity,rules,rule_revision,snapshot,lot_id,allocations,expires_at)values(a.id,oid,remaining,p.rules,p.rule_revision,public.paper_account_snapshot(a.id),p.id,alloc,public.paper_expiry(clock_timestamp()))returning id into pid;
  if a.scope='shared'then insert into public.paper_decisions(proposal_id,account_id,action,quantity)values(pid,a.id,'approve',remaining);end if;n:=n+1;
  exception when raise_exception then
   if sqlerrm not in('Pending proposal limit','Exit current safety blocked')then raise;end if;
  end;
 end loop;
 if scanned<200 then update public.paper_work_cursors set last_created='1970-01-01',last_id='00000000-0000-0000-0000-000000000000'where name='exits';end if;return n;
end$$;
create function public.paper_read_state(p_actor uuid,p_scope text)returns jsonb language plpgsql security definer set search_path=''as $$
declare a public.paper_accounts;s jsonb;positions jsonb;proposals jsonb;activity jsonb;ready boolean;paused boolean;realized numeric;unrealized numeric;reasons jsonb:='[]';
begin
 if not public.paper_active(p_actor)or p_scope is null or p_scope not in('shared','mine')then raise exception'Paper read denied';end if;
 select *into a from public.paper_accounts where scope=p_scope and user_id is not distinct from case when p_scope='mine'then p_actor else null end;
 ready:=exists(select 1 from public.paper_execution_policies where effective_date<=(clock_timestamp()at time zone'Africa/Lagos')::date)and public.paper_enabled();
 if not ready then reasons:=reasons||jsonb_build_array('Owner must activate the engine and provide verified fees, slippage and daily price-limit policy before trading.');end if;
 if a.id is null then return jsonb_build_object('account',null,'executionReady',ready,'reasons',reasons||jsonb_build_array('Account has not been started.'));end if;
 s:=public.paper_account_snapshot(a.id);
 if s->>'equityMinor'is null then reasons:=reasons||jsonb_build_array('Complete fresh held prices and calendar coverage are required for valuation and new risk.');end if;
 select coalesce(jsonb_agg(jsonb_build_object('symbol',x.symbol,'quantity',x.quantity::text,'basis',x.basis::text,'value',case when s->>'valuationDate'is not null then(select floor(x.quantity*close*100)::text from public.market_eod_prices where market='NGX'and symbol=x.symbol and trade_date=(s->>'valuationDate')::date)else null end)),'[]')into positions from(select symbol,sum(quantity)quantity,sum(basis_minor)basis from public.paper_ledger where account_id=a.id and symbol is not null group by symbol having sum(quantity)>0)x;
 select coalesce(jsonb_agg(x),'[]')into proposals from(select p.id,o.symbol,o.side,p.quantity::text,o.limit_price::text,o.stop::text,p.created_at,p.expires_at,case when public.paper_terminal(p.id)then coalesce((select kind from public.paper_order_events where proposal_id=p.id and kind in('filled','expired','canceled')limit 1),(select action from public.paper_decisions where proposal_id=p.id))when d.action='approve'and clock_timestamp()>=p.expires_at+interval'2 hours 2 minutes'then'expired'when d.action='approve'then'approved'when clock_timestamp()>=p.expires_at then'expired'else'pending'end status,coalesce((select reason from public.paper_order_events where proposal_id=p.id order by created_at desc limit 1),'Frozen code-calculated simulation proposal')reason from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id left join public.paper_decisions d on d.proposal_id=p.id where p.account_id=a.id order by p.created_at desc limit 100)x;
 select coalesce(jsonb_agg(x),'[]')into activity from(select id,kind,created_at,cash_minor::text,quantity::text,symbol from public.paper_ledger where account_id=a.id order by created_at desc limit 100)x;
 select coalesce(sum(f.gross_minor-f.fee_minor-f.basis_minor),0)into realized from public.paper_fills f join public.paper_proposals p on p.id=f.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id where f.account_id=a.id and o.side='sell';
 realized:=realized+(select coalesce(sum(cash_minor),0)from public.paper_ledger where account_id=a.id and kind in('dividend','correction'));
 unrealized:=case when s->>'equityMinor'is null then null else(s->>'equityMinor')::numeric-(s->>'cashMinor')::numeric-(select coalesce(sum(basis_minor),0)from public.paper_ledger where account_id=a.id)end;
 select coalesce((select c.paused from public.paper_controls c order by created_at desc,id desc limit 1),false)into paused;
 return jsonb_build_object('account',to_jsonb(a)-'user_id','snapshot',s||jsonb_build_object('cashMinor',s->>'cashMinor','reservedMinor',s->>'reservedMinor','availableMinor',s->>'availableMinor','equityMinor',s->>'equityMinor'),'positions',positions,'proposals',proposals,'activity',activity,'executionReady',ready,'paused',paused,'realizedMinor',realized::text,'unrealizedMinor',unrealized::text,'reasons',reasons);
end$$;
create function public.paper_claim_job(p_key text)returns uuid language plpgsql security definer set search_path=''as $$
declare t uuid:=gen_random_uuid();begin
 if not public.paper_enabled()or p_key is null or length(p_key)>100 then return null;end if;
 insert into public.paper_job_claims(job_key,token,lease_until,status)values(p_key,t,clock_timestamp()+interval'45 seconds','running')on conflict(job_key)do update set token=excluded.token,lease_until=excluded.lease_until,status='running'where paper_job_claims.status='running'and paper_job_claims.lease_until<clock_timestamp();
 if not found then return null;end if;return t;
end$$;
create function public.paper_run_job(p_key text,p_token uuid,p_signals jsonb default '[]')returns jsonb language plpgsql security definer set search_path=''as $$
declare filled integer;exits integer;cash integer;a public.paper_accounts;s jsonb;v jsonb;issued integer:=0;finger text;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 if not public.paper_enabled()or not exists(select 1 from public.paper_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp()for update)then raise exception'Paper job lease unavailable';end if;
 if jsonb_typeof(p_signals)is distinct from'array'or jsonb_array_length(p_signals)>20 then raise exception'Paper signal bound exceeded';end if;
 cash:=public.paper_post_corporate_cash();
 for v in select *from jsonb_array_elements(p_signals)loop begin finger:=v->>'fingerprint';perform public.paper_issue(null,'shared',finger,v->'signal','satellite');issued:=issued+1;exception when raise_exception then null;end;end loop;
 filled:=public.paper_execute();exits:=public.paper_generate_exits();
 for a in select *from public.paper_accounts limit 1000 loop s:=public.paper_account_snapshot(a.id);if s->>'equityMinor'is not null and(s->>'equityMinor')::numeric>=0 then insert into public.paper_valuations(account_id,equity_minor,trade_date)values(a.id,floor((s->>'equityMinor')::numeric),(s->>'valuationDate')::date)on conflict do nothing;end if;end loop;
 -- Store separate private counterfactual observations without using volume/cash.
 insert into public.paper_shadow(account_id,proposal_id,decision_id,trade_date,observation)select d.account_id,p.id,d.id,px.trade_date,jsonb_build_object('close',px.close::text,'volume',px.volume::text,'observedAt',(px.trade_date::text||'T16:00:00+01:00'),'state','Observation only; Stage 6 performance unavailable')from public.paper_decisions d join public.paper_proposals p on p.id=d.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id join public.market_eod_prices px on px.market='NGX'and px.symbol=o.symbol and px.trade_date>o.observed_date and(px.trade_date::text||'T16:00:00+01:00')::timestamptz>d.created_at and(px.trade_date::text||'T16:00:00+01:00')::timestamptz<=p.expires_at where d.action='reject'and px.volume>0 on conflict do nothing;
 if not exists(select 1 from public.paper_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp())then raise exception'Paper job lease expired';end if;
 update public.paper_job_claims set status='done'where job_key=p_key and token=p_token;return jsonb_build_object('fills',filled,'exits',exits,'cashEvents',cash,'proposals',issued);
end$$;
-- Helpers have no public execution and no mutating escape for the LLM roles.
revoke all on function public.paper_policy_valid(jsonb) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_fee(jsonb,text,bigint) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_defaults() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_active(uuid,boolean) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_current_rules(uuid) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_terminal(uuid) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_remaining(uuid) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_expiry(timestamptz) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_account_snapshot(uuid,uuid) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_initialize(uuid,text) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_save_policy(uuid,date,jsonb) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_set_paused(uuid,boolean) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_safe_quantity(uuid,uuid,jsonb,uuid) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_proposal_guard() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_decision_guard() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_decide(uuid,uuid,text,bigint) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_issue(uuid,text,text,jsonb,text) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_enabled() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_set_enabled(uuid,boolean) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_save_corporate_cash(uuid,jsonb) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_post_corporate_cash() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_execute() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_generate_exits() from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_read_state(uuid,text) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_claim_job(text) from public,anon,authenticated,ai_proposer,auto_approver;
revoke all on function public.paper_run_job(text,uuid,jsonb) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.paper_initialize(uuid,text) to service_role;
grant execute on function public.paper_save_policy(uuid,date,jsonb) to service_role;
grant execute on function public.paper_set_paused(uuid,boolean) to service_role;
grant execute on function public.paper_decide(uuid,uuid,text,bigint) to service_role;
grant execute on function public.paper_issue(uuid,text,text,jsonb,text) to service_role;
grant execute on function public.paper_set_enabled(uuid,boolean) to service_role;
grant execute on function public.paper_save_corporate_cash(uuid,jsonb) to service_role;
grant execute on function public.paper_read_state(uuid,text) to service_role;
grant execute on function public.paper_claim_job(text) to service_role;
grant execute on function public.paper_run_job(text,uuid,jsonb) to service_role;
create function public.paper_shared_report_inputs()returns jsonb language sql stable security definer set search_path=''as $$
 select coalesce(jsonb_agg(z),'[]')from(
 select distinct on(o.symbol)o.symbol,case when exit_o.signal->>'reason'='profit'then'trim'when exit_o.id is not null then'sellWatch'else'hold'end action,coalesce(exit_o.id,o.id)::text as "opportunityId",coalesce(exit_o.signal->>'reason','Held shared simulation position; no current eligible exit')reason
 from public.paper_accounts a join public.paper_proposals p on p.account_id=a.id join public.paper_opportunities o on o.id=p.opportunity_id
 left join public.paper_proposals exit_p on exit_p.lot_id=p.id and public.paper_remaining(exit_p.id)>0
 left join public.paper_opportunities exit_o on exit_o.id=exit_p.opportunity_id
 where a.scope='shared'and a.user_id is null and o.side='buy'and(select coalesce(sum(l.quantity),0)from public.paper_ledger l where l.account_id=a.id and l.symbol=o.symbol)>0
 order by o.symbol,exit_o.created_at desc nulls last
 )z
$$;
revoke all on function public.paper_shared_report_inputs() from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.paper_shared_report_inputs() to service_role;

grant execute on function public.strategy_rules_valid(jsonb) to ai_proposer;
