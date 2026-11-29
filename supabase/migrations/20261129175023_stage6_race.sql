-- Stage 6 race policy v1: observations begin when the job actually observes a book.
-- No historical ledger replay, backdated valuations or synthetic benchmark accrual.
create table public.race_benchmarks (
 id uuid primary key default gen_random_uuid(), series text not null check(series in('ngx_asi','cbn_nfem','ng_tbill_364_net')),
 observation_date date not null, value numeric(28,12) not null check(value>0 and value<=1000000000000000),
 publisher text not null, convention text not null, source_url text not null check(length(source_url)<=2048),
 market text not null default 'NGX' check(market='NGX'), currency text not null default 'NGN' check(currency='NGN'), units text not null check(units in('index','NGN_per_USD')),
 actor_id uuid not null references public.app_allowlist(user_id), correction_of uuid unique references public.race_benchmarks(id),
 created_at timestamptz not null default clock_timestamp()
);
create unique index race_benchmark_original_idx on public.race_benchmarks(series,observation_date) where correction_of is null;
create index race_benchmark_date_idx on public.race_benchmarks(series,observation_date,created_at desc);
create index race_benchmark_actor_idx on public.race_benchmarks(actor_id);
create table public.race_valuations (
 id uuid primary key default gen_random_uuid(),account_id uuid not null references public.paper_accounts(id),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 session_date date not null, observed_at timestamptz not null default clock_timestamp(), equity_minor numeric(30,0) not null check(equity_minor>=0),
 policy text not null default 'race_v1' check(policy='race_v1'), source_fingerprint text not null,
 sources jsonb not null, correction_of uuid unique references public.race_valuations(id), unique(account_id,session_date,source_fingerprint)
);
create index race_valuations_account_idx on public.race_valuations(account_id,session_date,observed_at desc);
create table public.race_job_claims(job_key text primary key check(length(job_key)<=100),token uuid not null,lease_until timestamptz not null,status text not null check(status in('running','done')),created_at timestamptz not null default clock_timestamp());
create table public.race_work_cursor(name text primary key,last_created timestamptz not null,last_id uuid not null);
alter table public.race_benchmarks enable row level security;
alter table public.race_valuations enable row level security;
alter table public.race_job_claims enable row level security;
alter table public.race_work_cursor enable row level security;
revoke all on public.race_benchmarks,public.race_valuations,public.race_job_claims,public.race_work_cursor from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant select on public.race_benchmarks,public.race_valuations,public.race_job_claims,public.race_work_cursor to service_role;
create trigger race_benchmarks_immutable before update or delete on public.race_benchmarks for each row execute function public.strategy_reject_mutation();
create trigger race_valuations_immutable before update or delete on public.race_valuations for each row execute function public.strategy_reject_mutation();

create function public.race_save_benchmark(p_actor uuid,p_input jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare s text:=p_input->>'series';d date;v numeric;prev public.race_benchmarks;cid uuid;result uuid;url text:=p_input->>'sourceUrl';publisher text:=p_input->>'publisher';convention text:=p_input->>'convention';
begin
 if not public.paper_active(p_actor,true) then raise exception 'Owner required';end if;
 if jsonb_typeof(p_input)<>'object' or s is null or s not in('ngx_asi','cbn_nfem','ng_tbill_364_net') or coalesce(p_input->>'date','')!~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' or coalesce(p_input->>'value','')!~'^[0-9]{1,16}(\.[0-9]{1,12})?$' then raise exception 'Invalid benchmark';end if;
 d:=(p_input->>'date')::date;v:=(p_input->>'value')::numeric;
 if d>(clock_timestamp()at time zone'Africa/Lagos')::date or v<=0 or v>1000000000000000 or length(url)>2048 or url is null then raise exception 'Invalid benchmark date or value';end if;
 if not(case s when 'ngx_asi' then publisher='NGX' and convention='official_price_index' and url~'^https://(www\.)?ngxgroup\.com(/[^[:space:]]*)?$' when 'cbn_nfem' then publisher='CBN' and convention='official_ngn_per_usd' and url~'^https://(www\.)?cbn\.gov\.ng(/[^[:space:]]*)?$' when 'ng_tbill_364_net' then publisher='DMO' and convention='364_day_net_total_return_index' and url~'^https://(www\.)?dmo\.gov\.ng(/[^[:space:]]*)?$' else false end) or publisher is null or convention is null then raise exception 'Official fixed convention required';end if;
 perform pg_advisory_xact_lock(hashtextextended('race-benchmark:'||s||':'||d,0));
 cid:=nullif(p_input->>'correctionOf','')::uuid;
 if cid is not null then select *into prev from public.race_benchmarks where id=cid; if prev.id is null or prev.series<>s or prev.observation_date<>d or exists(select 1 from public.race_benchmarks where correction_of=cid)then raise exception 'Correction must extend current same-series/date revision';end if;end if;
 insert into public.race_benchmarks(series,observation_date,value,publisher,convention,source_url,units,actor_id,correction_of)values(s,d,v,publisher,convention,url,case when s='cbn_nfem'then'NGN_per_USD'else'index'end,p_actor,cid)returning id into result;
 return result;
end$$;

create function public.race_claim_job(p_key text) returns uuid language plpgsql security definer set search_path='' as $$
declare t uuid:=gen_random_uuid();begin
 if p_key is null or length(p_key)>100 or p_key!~'^race:[0-9]+$'then raise exception 'Invalid race job key';end if;
 insert into public.race_job_claims(job_key,token,lease_until,status)values(p_key,t,clock_timestamp()+interval '5 minutes','running') on conflict(job_key)do update set token = (excluded.token),
 lease_until=excluded.lease_until where race_job_claims.status='running'and race_job_claims.lease_until<clock_timestamp() returning
 token into t;
 return t;
end$$;

create function public.race_run_job(p_key text,p_token uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare a record;s jsonb;inputs jsonb;finger text;prior uuid;processed integer:=0;written integer:=0;blocked integer:=0;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;cutoff timestamptz;cursor_created timestamptz;cursor_id uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 perform 1 from public.race_job_claims where job_key=p_key and token=p_token and status='running'and lease_until>clock_timestamp() for update;
 if not found then raise exception 'Race job fence expired';end if;
 insert into public.race_work_cursor values('accounts','epoch','00000000-0000-0000-0000-000000000000')on conflict do nothing;
 select last_created,last_id into cursor_created,cursor_id from public.race_work_cursor where name='accounts' for update;
 for a in select *from public.paper_accounts where(opened_at,id)>(cursor_created,cursor_id)order by opened_at,id limit 50 loop
  processed:=processed+1;perform pg_advisory_xact_lock(hashtextextended('paper-book:'||a.id,0));cutoff:=clock_timestamp();
  -- Only the actual present session may be observed. Never relabel a current book
  -- as last Friday's historical equity on a weekend, even for cash-only books.
  if exists(select 1 from public.market_calendar where market='NGX'and calendar_date=today and is_trading_day)and cutoff>=(today::text||'T16:00:00+01:00')::timestamptz and a.opened_at<=(today::text||'T16:00:00+01:00')::timestamptz then
   if(select count(*)from(select 1 from public.paper_ledger where account_id=a.id limit 2001)bounded)>2000 then
    blocked:=blocked+1;update public.race_work_cursor set last_created=a.opened_at,last_id=a.id where name='accounts';continue;
   end if;
   s:=public.paper_account_snapshot(a.id);
   if s->>'equityMinor'is not null and(s->>'valuationDate')::date=today then
    select jsonb_build_object('ledger',coalesce((select jsonb_agg(jsonb_build_object('id',l.id,'cashMinor',l.cash_minor::text,'quantity',l.quantity::text,'basisMinor',l.basis_minor::text,'fillId',l.fill_id,'createdAt',l.created_at)order by l.created_at,l.id)from public.paper_ledger l where l.account_id=a.id),'[]'), 'prices',coalesce((select jsonb_agg(jsonb_build_object('symbol',p.symbol,'date',p.trade_date,'close',p.close::text,'importedAt',p.imported_at,'sourceUrl',p.source_url)order by p.symbol)from public.market_eod_prices p where p.market='NGX'and p.trade_date=today and exists(select 1 from public.paper_ledger l where l.account_id=a.id and l.symbol=p.symbol)),'[]'),'equityMinor',s->>'equityMinor') into inputs;
    finger:=md5(inputs::text);select id into prior from public.race_valuations where account_id=a.id and session_date=today order by observed_at desc,id desc limit 1;
    insert into public.race_valuations(account_id,session_date,equity_minor,source_fingerprint,sources,correction_of)values(a.id,today,(s->>'equityMinor')::numeric,finger,inputs,prior)on conflict(account_id,session_date,source_fingerprint)do nothing;
    if found then written:=written+1;end if;
   end if;
  end if;
  update public.race_work_cursor set last_created=a.opened_at,last_id=a.id where name='accounts';
 end loop;
 if processed<50 then update public.race_work_cursor set last_created='epoch',last_id='00000000-0000-0000-0000-000000000000'where name='accounts';end if;
 if not exists(select 1 from public.race_job_claims where job_key=p_key and token=p_token and lease_until>clock_timestamp())then raise exception 'Race job fence expired';end if;
 update public.race_job_claims set status='done'where job_key=p_key and token=p_token;
 return jsonb_build_object('processed',processed,'written',written,'blocked',blocked);
end$$;

create function public.race_read_sources(p_actor uuid,p_scope text) returns jsonb language plpgsql security definer set search_path='' as $$
declare accounts jsonb;benchmarks jsonb;calendar jsonb;start_date date;begin
 if not public.paper_active(p_actor)or p_scope is null or p_scope not in('shared','mine')then raise exception 'Race access denied';end if;
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 select min((a.opened_at at time zone'Africa/Lagos')::date)into start_date from public.paper_accounts a where a.scope='shared'or(p_scope='mine'and a.user_id=p_actor);
 -- Bounds fail closed, never truncate a baseline/path. Other private books cannot
 -- consume the current reader's allowance. Jobs still advance past blocked books.
 if exists(select 1 from public.paper_accounts a where(a.scope='shared'or(p_scope='mine'and a.user_id=p_actor))and((select count(*)from(select 1 from public.paper_ledger l where l.account_id=a.id limit 2001)bounded)>2000 or(select count(*)from(select 1 from public.race_valuations v where v.account_id=a.id limit 10001)bounded)>10000))then raise exception 'Race book exceeds complete safe history bound';end if;
 if(select count(*)from(select 1 from public.race_benchmarks b where b.observation_date>=start_date limit 10001)bounded)>10000 or(select count(*)from(select 1 from public.market_calendar c where c.market='NGX'and c.calendar_date>=start_date and c.calendar_date<=(clock_timestamp()at time zone'Africa/Lagos')::date limit 10001)bounded)>10000 then raise exception 'Race series exceeds complete safe history bound';end if;
 -- Owner privilege does not widen private account selection.
 select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'scope',a.scope,'openedAt',a.opened_at,'openingMinor',(select l.cash_minor::text from public.paper_ledger l where l.account_id=a.id and l.kind='opening'),'snapshot',jsonb_build_object('equityMinor',public.paper_account_snapshot(a.id)->>'equityMinor'),'points',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'date',v.session_date,'equityMinor',v.equity_minor::text,'observedAt',v.observed_at)order by v.session_date)from public.race_valuations v where v.account_id=a.id and v.observed_at<=clock_timestamp()and v.observed_at>=(v.session_date::text||'T16:00:00+01:00')::timestamptz and(v.session_date::text||'T16:00:00+01:00')::timestamptz>=a.opened_at and not exists(select 1 from public.race_valuations n where n.correction_of=v.id)),'[]'))),'[]')into accounts from public.paper_accounts a where a.scope='shared'or(p_scope='mine'and a.scope='mine'and a.user_id=p_actor);
 select coalesce(jsonb_agg(jsonb_build_object('id',b.id,'series',b.series,'date',b.observation_date,'value',b.value::text,'publisher',b.publisher,'convention',b.convention,'sourceUrl',b.source_url,'createdAt',b.created_at,'correctionOf',b.correction_of)order by b.observation_date),'[]')into benchmarks from public.race_benchmarks b where b.observation_date>=start_date and not exists(select 1 from public.race_benchmarks n where n.correction_of=b.id);
 select coalesce(jsonb_agg(jsonb_build_object('date',calendar_date,'trading',is_trading_day)order by calendar_date),'[]')into calendar from public.market_calendar where market='NGX'and calendar_date>=(select min((a.opened_at at time zone'Africa/Lagos')::date)from public.paper_accounts a where a.scope='shared'or(p_scope='mine'and a.user_id=p_actor))and calendar_date<=(clock_timestamp()at time zone'Africa/Lagos')::date;
 return jsonb_build_object('accounts',accounts,'benchmarks',benchmarks,'calendar',calendar,'asOf',clock_timestamp());
end$$;

create function public.race_benchmark_setup(p_actor uuid)returns jsonb language plpgsql security definer set search_path='' as $$begin
 if not public.paper_active(p_actor,true)then raise exception 'Owner required';end if;
 return coalesce((select jsonb_agg(x)from(select id,series,observation_date as date,value::text,publisher,convention,source_url as "sourceUrl",created_at as "createdAt",correction_of as "correctionOf"from public.race_benchmarks b where not exists(select 1 from public.race_benchmarks n where n.correction_of=b.id)order by observation_date desc,series limit 300)x),'[]');
end$$;
revoke all on function public.race_save_benchmark(uuid,jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.race_claim_job(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.race_run_job(text,uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.race_read_sources(uuid,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
revoke all on function public.race_benchmark_setup(uuid) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.race_save_benchmark(uuid,jsonb) to service_role;
grant execute on function public.race_claim_job(text) to service_role;
grant execute on function public.race_run_job(text,uuid) to service_role;
grant execute on function public.race_read_sources(uuid,text) to service_role;
grant execute on function public.race_benchmark_setup(uuid) to service_role;
