-- User-entered current books are not broker/transaction ledgers. Every change appends.
create table public.portfolio_holding_revisions(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 symbol text not null,quantity bigint not null check(quantity between 0 and 1000000000000),total_cost numeric(18,2) not null check(total_cost between 0 and 1000000000000000),
 as_of date not null,created_at timestamptz not null default clock_timestamp(),previous_id uuid unique,
 check(quantity<>0 or total_cost=0),foreign key(market,symbol)references public.market_instruments(market,symbol),
 unique(user_id,market,symbol,id),foreign key(user_id,market,symbol,previous_id)references public.portfolio_holding_revisions(user_id,market,symbol,id)
);
create unique index portfolio_holding_initial on public.portfolio_holding_revisions(user_id,market,symbol)where previous_id is null;
create index portfolio_holding_user on public.portfolio_holding_revisions(user_id,created_at,id);
create table public.portfolio_cash_revisions(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 amount numeric(18,2) not null check(amount between 0 and 1000000000000000),as_of date not null,created_at timestamptz not null default clock_timestamp(),previous_id uuid unique,
 unique(user_id,id),foreign key(user_id,previous_id)references public.portfolio_cash_revisions(user_id,id)
);
create unique index portfolio_cash_initial on public.portfolio_cash_revisions(user_id)where previous_id is null;
create table public.portfolio_goal_revisions(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),
 start_value numeric(18,2) not null check(start_value>0 and start_value<=1000000000000000),target_value numeric(18,2) not null check(target_value>start_value and target_value<=1000000000000000),
 start_date date not null,end_date date not null check(end_date>start_date),created_at timestamptz not null default clock_timestamp(),previous_id uuid unique,
 unique(user_id,id),foreign key(user_id,previous_id)references public.portfolio_goal_revisions(user_id,id)
);
create unique index portfolio_goal_initial on public.portfolio_goal_revisions(user_id)where previous_id is null;
create table public.portfolio_goal_valuations(
 id uuid primary key default gen_random_uuid(),user_id uuid not null references auth.users(id),goal_revision uuid not null,
 market text not null default 'NGX' check(market='NGX'),currency text not null default 'NGN' check(currency='NGN'),session_date date not null,
 observed_at timestamptz not null default clock_timestamp(),value numeric(36,4) not null check(value>=0),sources jsonb not null,source_fingerprint text not null,
 correction_of uuid unique,unique(user_id,goal_revision,session_date,id),foreign key(user_id,goal_revision)references public.portfolio_goal_revisions(user_id,id),
 foreign key(user_id,goal_revision,session_date,correction_of)references public.portfolio_goal_valuations(user_id,goal_revision,session_date,id)
);
create unique index portfolio_valuation_initial on public.portfolio_goal_valuations(user_id,goal_revision,session_date)where correction_of is null;
create index portfolio_valuation_goal on public.portfolio_goal_valuations(user_id,goal_revision,session_date,observed_at);
alter table public.portfolio_holding_revisions enable row level security;
alter table public.portfolio_cash_revisions enable row level security;
alter table public.portfolio_goal_revisions enable row level security;
alter table public.portfolio_goal_valuations enable row level security;
create policy own_portfolio_holdings on public.portfolio_holding_revisions for select to authenticated using(user_id=(select auth.uid()));
create policy own_portfolio_cash on public.portfolio_cash_revisions for select to authenticated using(user_id=(select auth.uid()));
create policy own_portfolio_goal on public.portfolio_goal_revisions for select to authenticated using(user_id=(select auth.uid()));
create policy own_portfolio_valuations on public.portfolio_goal_valuations for select to authenticated using(user_id=(select auth.uid()));
revoke all on public.portfolio_holding_revisions,public.portfolio_cash_revisions,public.portfolio_goal_revisions,public.portfolio_goal_valuations from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create trigger portfolio_holding_immutable before update or delete on public.portfolio_holding_revisions for each row execute function public.strategy_reject_mutation();
create trigger portfolio_cash_immutable before update or delete on public.portfolio_cash_revisions for each row execute function public.strategy_reject_mutation();
create trigger portfolio_goal_immutable before update or delete on public.portfolio_goal_revisions for each row execute function public.strategy_reject_mutation();
create trigger portfolio_valuation_immutable before update or delete on public.portfolio_goal_valuations for each row execute function public.strategy_reject_mutation();

create function public.portfolio_check_bound(p_actor uuid)returns void language plpgsql stable security definer set search_path=''as $$begin
 if not public.paper_active(p_actor,false)then raise exception 'Active user required';end if;
 if(select count(*)from(select 1 from public.portfolio_holding_revisions where user_id=p_actor limit 10001)x)>10000 or(select count(*)from(select 1 from public.portfolio_cash_revisions where user_id=p_actor limit 10001)x)>10000 or(select count(*)from(select 1 from public.portfolio_goal_revisions where user_id=p_actor limit 1001)x)>1000 or(select count(*)from(select 1 from public.portfolio_goal_valuations where user_id=p_actor limit 10001)x)>10000 then raise exception 'Complete private history exceeds safe bound';end if;
end$$;
create function public.portfolio_save_revision(p_actor uuid,p_kind text,p_input jsonb)returns uuid language plpgsql security definer set search_path=''as $$
declare expected uuid;current_id uuid;result uuid;d date;start_d date;end_d date;qty bigint;a numeric;b numeric;s text;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 perform public.portfolio_check_bound(p_actor);
 if p_input is null or jsonb_typeof(p_input)<>'object'or octet_length(p_input::text)>4096 or not(p_input?'expectedRevision')then raise exception 'Invalid portfolio input';end if;
 if p_input->>'expectedRevision'is not null and p_input->>'expectedRevision'!~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'then raise exception 'Expected revision required';end if;
 expected:=(p_input->>'expectedRevision')::uuid;
 perform pg_advisory_xact_lock(hashtextextended('portfolio:'||p_actor::text,0));
 -- Repeat bound after serialization, so concurrent writers cannot cross it.
 perform public.portfolio_check_bound(p_actor);
 if p_kind='holding'then
  if(select count(*)from public.portfolio_holding_revisions where user_id=p_actor)>=10000 then raise exception 'Holding history bound reached';end if;
  if p_input-array['symbol','quantity','totalCost','asOf','expectedRevision']<>'{}'::jsonb or jsonb_typeof(p_input->'quantity')<>'string'or p_input->>'quantity'!~'^\d{1,13}$'or jsonb_typeof(p_input->'totalCost')<>'string'or p_input->>'totalCost'!~'^\d{1,16}(\.\d{1,2})?$'or p_input->>'asOf'!~'^20\d\d-\d\d-\d\d$'then raise exception 'Invalid holding';end if;
  s:=p_input->>'symbol';qty:=(p_input->>'quantity')::bigint;a:=(p_input->>'totalCost')::numeric;d:=(p_input->>'asOf')::date;
  if s is null or not exists(select 1 from public.market_instruments where market='NGX'and currency='NGN'and symbol=s)or qty>1000000000000 or a>1000000000000000 or d>today or(qty=0 and a<>0)then raise exception 'Invalid holding';end if;
  select h.id into current_id from public.portfolio_holding_revisions h where h.user_id=p_actor and h.symbol=s and not exists(select 1 from public.portfolio_holding_revisions n where n.previous_id=h.id);
  if current_id is distinct from expected then raise exception 'Stale holding revision';end if;
  insert into public.portfolio_holding_revisions(user_id,symbol,quantity,total_cost,as_of,previous_id)values(p_actor,s,qty,a,d,current_id)returning id into result;
 elsif p_kind='cash'then
  if(select count(*)from public.portfolio_cash_revisions where user_id=p_actor)>=10000 then raise exception 'Cash history bound reached';end if;
  if p_input-array['amount','asOf','expectedRevision']<>'{}'::jsonb or jsonb_typeof(p_input->'amount')<>'string'or p_input->>'amount'!~'^\d{1,16}(\.\d{1,2})?$'or p_input->>'asOf'!~'^20\d\d-\d\d-\d\d$'then raise exception 'Invalid cash';end if;
  a:=(p_input->>'amount')::numeric;d:=(p_input->>'asOf')::date;if a>1000000000000000 or d>today then raise exception 'Invalid cash';end if;
  select h.id into current_id from public.portfolio_cash_revisions h where h.user_id=p_actor and not exists(select 1 from public.portfolio_cash_revisions n where n.previous_id=h.id);
  if current_id is distinct from expected then raise exception 'Stale cash revision';end if;
  insert into public.portfolio_cash_revisions(user_id,amount,as_of,previous_id)values(p_actor,a,d,current_id)returning id into result;
 elsif p_kind='goal'then
  if(select count(*)from public.portfolio_goal_revisions where user_id=p_actor)>=1000 then raise exception 'Goal history bound reached';end if;
  if p_input-array['startValue','targetValue','startDate','endDate','expectedRevision']<>'{}'::jsonb or jsonb_typeof(p_input->'startValue')<>'string'or jsonb_typeof(p_input->'targetValue')<>'string'or p_input->>'startValue'!~'^\d{1,16}(\.\d{1,2})?$'or p_input->>'targetValue'!~'^\d{1,16}(\.\d{1,2})?$'or p_input->>'startDate'!~'^20\d\d-\d\d-\d\d$'or p_input->>'endDate'!~'^20\d\d-\d\d-\d\d$'then raise exception 'Invalid goal';end if;
  a:=(p_input->>'startValue')::numeric;b:=(p_input->>'targetValue')::numeric;start_d:=(p_input->>'startDate')::date;end_d:=(p_input->>'endDate')::date;
  if a<=0 or b<=a or b>1000000000000000 or end_d<=start_d then raise exception 'Invalid goal';end if;
  select h.id into current_id from public.portfolio_goal_revisions h where h.user_id=p_actor and not exists(select 1 from public.portfolio_goal_revisions n where n.previous_id=h.id);
  if current_id is distinct from expected then raise exception 'Stale goal revision';end if;
  insert into public.portfolio_goal_revisions(user_id,start_value,target_value,start_date,end_date,previous_id)values(p_actor,a,b,start_d,end_d,current_id)returning id into result;
 else raise exception 'Invalid portfolio kind';end if;
 return result;
end$$;

-- Returns exact four-decimal marks plus proof for a later explicit capture.
create function public.portfolio_state(p_actor uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare cash public.portfolio_cash_revisions;h record;px public.market_eod_prices;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;pos jsonb:='[]';proof jsonb:='[]';instruments jsonb;reasons jsonb:='[]';total numeric:=0;gain numeric:=0;good boolean:=true;stale boolean;v numeric;u numeric;last_known date;
begin
 perform public.portfolio_check_bound(p_actor);
 if(select count(*)from public.market_instruments where market='NGX')>2000 then raise exception 'Instrument universe exceeds safe bound';end if;
 select coalesce(jsonb_agg(jsonb_build_object('symbol',symbol,'name',name)order by symbol),'[]')into instruments from public.market_instruments where market='NGX'and currency='NGN';
 select *into cash from public.portfolio_cash_revisions c where c.user_id=p_actor and not exists(select 1 from public.portfolio_cash_revisions n where n.previous_id=c.id);
 if cash.id is null then good:=false;reasons:=reasons||jsonb_build_array('Enter your NGN cash balance, including zero, to configure Portfolio.');else total:=cash.amount;end if;
 for h in select r.*,i.name,i.sector from public.portfolio_holding_revisions r join public.market_instruments i on i.market=r.market and i.symbol=r.symbol where r.user_id=p_actor and not exists(select 1 from public.portfolio_holding_revisions n where n.previous_id=r.id)order by r.symbol loop
  px:=null;v:=null;u:=null;stale:=false;last_known:=null;
  if h.quantity>0 then
   select p.*into px from public.market_eod_prices p join public.market_calendar c on c.market=p.market and c.calendar_date=p.trade_date and c.is_trading_day where p.market='NGX'and p.currency='NGN'and p.symbol=h.symbol and p.trade_date<=today and(p.trade_date::text||'T16:00:00+01:00')::timestamptz<=clock_timestamp()and p.imported_at>=(p.trade_date::text||'T16:00:00+01:00')::timestamptz and p.imported_at<=clock_timestamp() order by p.trade_date desc limit 1;
   if px.symbol is null then select max(trade_date)into last_known from public.market_eod_prices where market='NGX'and symbol=h.symbol and trade_date<=today and imported_at<=clock_timestamp();end if;
   if px.symbol is not null then
    stale:=today-px.trade_date>32 or(select count(*)from public.market_calendar where market='NGX'and calendar_date between px.trade_date and today)<>today-px.trade_date+1 or(select count(*)from public.market_calendar where market='NGX'and calendar_date>px.trade_date and calendar_date<=today and is_trading_day)>1;
   end if;
   if px.symbol is null or stale then good:=false;reasons:=reasons||jsonb_build_array(case when px.symbol is null then 'Price unavailable for '||h.symbol||'.'else 'Stale price for '||h.symbol||'.'end);else v:=px.close*h.quantity;u:=v-h.total_cost;total:=total+v;gain:=gain+u;end if;
  end if;
  pos:=pos||jsonb_build_array(jsonb_build_object('revision',h.id,'symbol',h.symbol,'name',h.name,'sector',h.sector,'quantity',h.quantity::text,'cost',h.total_cost::text,'value',v::text,'price',px.close::text,'tradeDate',coalesce(px.trade_date,last_known),'stale',stale,'asOf',h.as_of,'unrealizedPnl',u::text));
  proof:=proof||jsonb_build_array(jsonb_build_object('revision',h.id,'symbol',h.symbol,'quantity',h.quantity::text,'cost',h.total_cost::text,'asOf',h.as_of,'tradeDate',px.trade_date,'price',px.close::text,'importedAt',px.imported_at,'source',px.source_url,'currency','NGN','market','NGX'));
 end loop;
 return jsonb_build_object('unavailable',false,'asOf',clock_timestamp(),'cash',case when cash.id is null then null else jsonb_build_object('revision',cash.id,'amount',cash.amount::text,'asOf',cash.as_of)end,'positions',pos,'totalValue',case when good then total::text end,'unrealizedPnl',case when good then gain::text end,'instruments',instruments,'reasons',reasons,'proof',jsonb_build_object('holdings',proof,'cash',case when cash.id is null then null else to_jsonb(cash)end));
end$$;
create function public.portfolio_read_state(p_actor uuid)returns jsonb language sql stable security definer set search_path=''as $$select public.portfolio_state(p_actor)-'proof'$$;

create function public.portfolio_read_goal(p_actor uuid)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare g public.portfolio_goal_revisions;s jsonb;history jsonb;comparison jsonb;first_v public.portfolio_goal_valuations;last_v public.portfolio_goal_valuations;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;capture_reason text;capture_ok boolean:=false;current_value numeric;start_asi numeric;end_asi numeric;start_fx numeric;end_fx numeric;snapshot_id uuid;
begin
 s:=public.portfolio_state(p_actor);
 select *into g from public.portfolio_goal_revisions h where h.user_id=p_actor and not exists(select 1 from public.portfolio_goal_revisions n where n.previous_id=h.id);
 select id into snapshot_id from public.portfolio_goal_valuations v where v.user_id=p_actor and v.goal_revision=g.id and v.session_date=today and not exists(select 1 from public.portfolio_goal_valuations n where n.correction_of=v.id);
 current_value:=(s->>'totalValue')::numeric;
 capture_reason:=case when g.id is null then 'Configure your goal first.'when today<g.start_date or today>g.end_date then 'Today is outside your configured goal period.'when not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=today and is_trading_day)then 'Today is not a verified NGX trading session.'when(clock_timestamp()at time zone'Africa/Lagos')::time<time'16:00'then 'Record current value after today''s NGX close.'when current_value is null then 'Configure cash and refresh every held price before recording value.'when exists(select 1 from jsonb_array_elements(s->'positions')p where(p->>'quantity')::bigint>0 and(p->>'tradeDate'is null or(p->>'tradeDate')::date<>today))then 'Every held stock needs today''s verified close.'else 'Ready to record today''s current value.'end;
 capture_ok:=g.id is not null and capture_reason='Ready to record today''s current value.';
 select coalesce(jsonb_agg(jsonb_build_object('id',v.id,'date',v.session_date,'observedAt',v.observed_at,'value',v.value::text)order by v.session_date),'[]')into history from public.portfolio_goal_valuations v join public.market_calendar c on c.market=v.market and c.calendar_date=v.session_date and c.is_trading_day where v.user_id=p_actor and v.goal_revision=g.id and v.observed_at>=g.created_at and v.observed_at<=clock_timestamp()and v.observed_at>=(v.session_date::text||'T16:00:00+01:00')::timestamptz and v.session_date<=today and v.session_date>=g.start_date and v.session_date<=g.end_date and not exists(select 1 from public.portfolio_goal_valuations n where n.correction_of=v.id);
 if jsonb_array_length(history)>=2 then
  select *into first_v from public.portfolio_goal_valuations where id=(history->0->>'id')::uuid;select *into last_v from public.portfolio_goal_valuations where id=(history->-1->>'id')::uuid;
  select value into start_asi from public.race_benchmarks b where series='ngx_asi'and observation_date=first_v.session_date and not exists(select 1 from public.race_benchmarks n where n.correction_of=b.id);
  select value into end_asi from public.race_benchmarks b where series='ngx_asi'and observation_date=last_v.session_date and not exists(select 1 from public.race_benchmarks n where n.correction_of=b.id);
  select value into start_fx from public.race_benchmarks b where series='cbn_nfem'and observation_date=first_v.session_date and not exists(select 1 from public.race_benchmarks n where n.correction_of=b.id);
  select value into end_fx from public.race_benchmarks b where series='cbn_nfem'and observation_date=last_v.session_date and not exists(select 1 from public.race_benchmarks n where n.correction_of=b.id);
  comparison:=jsonb_build_object('start',first_v.session_date,'end',last_v.session_date,'portfolioValueChangePct',case when first_v.value>0 then round((last_v.value/first_v.value-1)*100,6)::text end,'asiChangePct',case when start_asi>0 and end_asi>0 then round((end_asi/start_asi-1)*100,6)::text end,'usdValueChangePct',case when first_v.value>0 and start_fx>0 and end_fx>0 then round(((last_v.value/end_fx)/(first_v.value/start_fx)-1)*100,6)::text end);
 end if;
 return jsonb_build_object('unavailable',false,'asOf',s->'asOf','markDates',(select coalesce(jsonb_agg(distinct(p->>'tradeDate')order by(p->>'tradeDate')),'[]'::jsonb)from jsonb_array_elements(s->'positions')p where(p->>'quantity')::bigint>0 and p->>'price'is not null and p->>'tradeDate'is not null),'cashAsOf',s->'cash'->>'asOf','goal',case when g.id is null then null else jsonb_build_object('revision',g.id,'startValue',g.start_value::text,'targetValue',g.target_value::text,'startDate',g.start_date,'endDate',g.end_date,'createdAt',g.created_at)end,'currentValue',s->'totalValue','remaining',case when g.id is not null and current_value is not null then greatest(0,g.target_value-current_value)::text end,'progressPct',case when g.id is not null and current_value is not null then round((current_value-g.start_value)/(g.target_value-g.start_value)*100,6)::text end,'valueChangePct',comparison->'portfolioValueChangePct','history',history,'comparison',comparison,'captureAllowed',capture_ok,'captureReason',capture_reason,'snapshotRevision',snapshot_id,'reasons',s->'reasons');
end$$;
create function public.portfolio_capture_goal(p_actor uuid,p_expected_goal uuid,p_expected_snapshot uuid)returns uuid language plpgsql security definer set search_path=''as $$
declare g public.portfolio_goal_revisions;state jsonb;goal_state jsonb;proof jsonb;finger text;prev public.portfolio_goal_valuations;result uuid;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;
begin
 perform public.portfolio_check_bound(p_actor);perform pg_advisory_xact_lock(hashtextextended('portfolio:'||p_actor::text,0));perform public.portfolio_check_bound(p_actor);
 select *into g from public.portfolio_goal_revisions h where h.user_id=p_actor and not exists(select 1 from public.portfolio_goal_revisions n where n.previous_id=h.id);
 if g.id is null or g.id is distinct from p_expected_goal then raise exception 'Stale goal revision';end if;
 -- Lock the verified current calendar/held-price rows as well as the private book.
 perform 1 from public.market_calendar where market='NGX'and calendar_date=today for share;
 perform 1 from public.market_eod_prices p where p.market='NGX'and p.trade_date=today and exists(select 1 from public.portfolio_holding_revisions h where h.user_id=p_actor and h.symbol=p.symbol and h.quantity>0 and not exists(select 1 from public.portfolio_holding_revisions n where n.previous_id=h.id))for share;
 goal_state:=public.portfolio_read_goal(p_actor);if not(goal_state->>'captureAllowed')::boolean then raise exception 'Current session valuation prerequisites unavailable';end if;
 select *into prev from public.portfolio_goal_valuations v where v.user_id=p_actor and v.goal_revision=g.id and v.session_date=today and not exists(select 1 from public.portfolio_goal_valuations n where n.correction_of=v.id);
 if prev.id is distinct from p_expected_snapshot then raise exception 'Stale snapshot revision';end if;
 state:=public.portfolio_state(p_actor);proof:=jsonb_build_object('policy','manual-current-value-v1','goal',to_jsonb(g),'book',state->'proof','calendar',jsonb_build_object('market','NGX','date',today,'trading',true),'value',state->'totalValue');finger:=md5(proof::text);
 if prev.id is not null and prev.source_fingerprint=finger and prev.sources=proof then return prev.id;end if;
 if(select count(*)from public.portfolio_goal_valuations where user_id=p_actor)>=10000 then raise exception 'Valuation history bound reached';end if;
 insert into public.portfolio_goal_valuations(user_id,goal_revision,session_date,value,sources,source_fingerprint,correction_of)values(p_actor,g.id,today,(state->>'totalValue')::numeric,proof,finger,prev.id)returning id into result;return result;
end$$;

-- Holdings selection and validated ticker matching happen before news pagination.
create function public.portfolio_news_clusters(p_actor uuid,p_min_impact integer,p_page integer,p_limit integer)
returns table(id uuid,headline text,latest_published_at timestamptz,held_symbols text[])language plpgsql stable security definer set search_path=''as $$
declare symbols text[];begin
 perform public.portfolio_check_bound(p_actor);
 if(p_min_impact is not null and p_min_impact not between 1 and 5)or p_page is null or p_page not between 0 and 9998 or p_limit is null or p_limit not between 1 and 50 then raise exception 'Invalid holdings news query';end if;
 select coalesce(array_agg(h.symbol),'{}')into symbols from public.portfolio_holding_revisions h where h.user_id=p_actor and h.quantity>0 and not exists(select 1 from public.portfolio_holding_revisions n where n.previous_id=h.id);
 return query select c.id,c.headline,c.latest_published_at,symbols from public.news_clusters c where exists(select 1 from public.news_articles a join public.news_latest_tags t on t.article_id=a.id where a.cluster_id=c.id and(p_min_impact is null or t.impact>=p_min_impact)and exists(select 1 from jsonb_array_elements(t.tickers)k where k->>'symbol'=any(symbols)))order by c.latest_published_at desc,c.id asc limit p_limit+1 offset p_page*p_limit;
end$$;
revoke all on function public.portfolio_check_bound(uuid),public.portfolio_save_revision(uuid,text,jsonb),public.portfolio_state(uuid),public.portfolio_read_state(uuid),public.portfolio_read_goal(uuid),public.portfolio_capture_goal(uuid,uuid,uuid),public.portfolio_news_clusters(uuid,integer,integer,integer) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.portfolio_save_revision(uuid,text,jsonb) to service_role;
grant execute on function public.portfolio_read_state(uuid) to service_role;
grant execute on function public.portfolio_read_goal(uuid) to service_role;
grant execute on function public.portfolio_capture_goal(uuid,uuid,uuid) to service_role;
grant execute on function public.portfolio_news_clusters(uuid,integer,integer,integer) to service_role;
