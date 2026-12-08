-- Policy effective at 13:45 WAT on December 8. Only decision timestamps determine eligibility.
CREATE OR REPLACE FUNCTION public.outcome_actual_lot(p_proposal uuid, p_cutoff timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.paper_proposals;o public.paper_opportunities;d public.paper_decisions;buy_qty bigint;sold_qty bigint;buy_basis numeric;proceeds numeric;first_at timestamptz;last_at timestamptz;c public.paper_corporate_cash;held bigint;total_held bigint;absolute_credit numeric;share_credit numeric;floor_total numeric;remainder bigint;ordinal bigint;previous_credit numeric;dividends numeric:=0;values_by_event jsonb:='{}';status text;begin
 select *into p from public.paper_proposals where id=p_proposal;select *into o from public.paper_opportunities where id=p.opportunity_id;select *into d from public.paper_decisions where proposal_id=p.id;
 if o.side<>'buy'or d.action<>'approve'then return jsonb_build_object('status','unsupported');end if;
 select coalesce(sum(quantity),0),coalesce(sum(basis_minor),0),min(observed_at)into buy_qty,buy_basis,first_at from public.paper_fills where proposal_id=p.id and created_at<=p_cutoff;
 select coalesce(sum(f.quantity),0),coalesce(sum(f.gross_minor-f.fee_minor),0),max(f.observed_at)into sold_qty,proceeds,last_at from public.paper_fills f join public.paper_proposals x on x.id=f.proposal_id where x.lot_id=p.id and f.created_at<=p_cutoff;
 status:=case when buy_qty=0 then'unfilled'when sold_qty=buy_qty and(buy_qty=d.quantity or p.expires_at+(case when d.created_at >= timestamptz '2026-12-08 12:45:00+00' then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end)<=p_cutoff or exists(select 1 from public.paper_order_events where proposal_id=p.id and kind in('filled','expired','canceled')and created_at<=p_cutoff))then'closed'when sold_qty>0 then'partial'else'open'end;
 if(select count(*)from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff)>1000 or(select count(*)from public.paper_proposals where account_id=p.account_id)>1000 then raise exception'Complete actual-lot history exceeds safe bound';end if;
 for c in select x.*from public.paper_corporate_cash x join public.paper_ledger l on l.account_id=p.account_id and l.event_key='corporate:'||x.id||':'||p.account_id where x.symbol=o.symbol and l.created_at<=p_cutoff and x.created_at<=p_cutoff order by x.created_at,x.id loop
  with holdings as(select b.id,greatest(0,coalesce((select sum(quantity)from public.paper_fills where proposal_id=b.id and observed_at<c.cutoff_at and created_at<=p_cutoff),0)-coalesce((select sum(f.quantity)from public.paper_fills f join public.paper_proposals s on s.id=f.proposal_id where s.lot_id=b.id and f.observed_at<c.cutoff_at and f.created_at<=p_cutoff),0))q from public.paper_proposals b join public.paper_opportunities op on op.id=b.opportunity_id where b.account_id=p.account_id and op.side='buy'and op.symbol=o.symbol)
  select coalesce(sum(q),0),coalesce(sum(floor(q*c.net_minor_per_share)),0),coalesce(max(q)filter(where id=p.id),0),count(*)filter(where q>0 and id<p.id)into total_held,floor_total,held,ordinal from holdings;
  absolute_credit:=floor(total_held*c.net_minor_per_share);remainder:=(absolute_credit-floor_total)::bigint;share_credit:=floor(held*c.net_minor_per_share)+case when held>0 and ordinal<remainder then 1 else 0 end;previous_credit:=0;
  if c.correction_of is not null then with recursive ancestry as(select id,correction_of from public.paper_corporate_cash where id=c.correction_of union all select x.id,x.correction_of from public.paper_corporate_cash x join ancestry a on a.correction_of=x.id)select coalesce(sum((values_by_event->>id::text)::numeric),0)into previous_credit from ancestry;end if;
  dividends:=dividends+share_credit-previous_credit;values_by_event:=values_by_event||jsonb_build_object(c.id::text,share_credit-previous_credit);
 end loop;
 return jsonb_build_object('status',status,'netPnlMinor',case when status='closed'then(proceeds-buy_basis+dividends)::text else null end,'quantity',buy_qty::text,'firstAt',first_at,'lastAt',last_at,'opportunityId',o.id);
end$function$;

CREATE OR REPLACE FUNCTION public.paper_execute()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare d public.paper_decisions;p public.paper_proposals;o public.paper_opportunities;ep jsonb;current_ep jsonb;current_price numeric;px public.market_eod_prices;prior public.market_eod_prices;remaining bigint;qty bigint;capacity bigint;gross bigint;fee bigint;basis bigint;held bigint;lot_basis bigint;lot_qty bigint;cash bigint;price numeric;observation timestamptz;fid uuid;deadline timestamptz;reason text;s jsonb;n integer:=0;today date:=(clock_timestamp()at time zone'Africa/Lagos')::date;lo bigint;hi bigint;mid bigint;started integer;daily_limit integer;
begin
 perform pg_advisory_xact_lock(hashtextextended('paper-engine',0));
 for d in select x.*from public.paper_decisions x join public.paper_proposals y on y.id=x.proposal_id join public.paper_opportunities candidate_o on candidate_o.id=y.opportunity_id where x.action='approve'and not public.paper_terminal(x.proposal_id)and(
  clock_timestamp()>=y.expires_at+(case when x.created_at >= timestamptz '2026-12-08 12:45:00+00' then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end)or exists(select 1 from public.market_eod_prices candidate_px where candidate_px.market='NGX'and candidate_px.symbol=candidate_o.symbol and candidate_px.trade_date>candidate_o.observed_date and(candidate_px.trade_date::text||'T16:00:00+01:00')::timestamptz>x.created_at and(candidate_px.trade_date::text||'T16:00:00+01:00')::timestamptz<=y.expires_at and candidate_px.imported_at<=y.expires_at+(case when x.created_at >= timestamptz '2026-12-08 12:45:00+00' then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end)and not exists(select 1 from public.paper_fills processed where processed.proposal_id=y.id and processed.trade_date=candidate_px.trade_date)and not exists(select 1 from public.paper_order_events evaluated where evaluated.proposal_id=y.id and evaluated.kind='blocked'and evaluated.trade_date=candidate_px.trade_date)))order by x.created_at,x.id limit 200 loop
  select *into p from public.paper_proposals where id=d.proposal_id;select *into o from public.paper_opportunities where id=p.opportunity_id;
  perform pg_advisory_xact_lock(hashtextextended('paper-book:'||p.account_id,0));
  deadline:=p.expires_at+(case when d.created_at >= timestamptz '2026-12-08 12:45:00+00' then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end);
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
end$function$;

CREATE OR REPLACE FUNCTION public.paper_read_state(p_actor uuid, p_scope text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
 select coalesce(jsonb_agg(x),'[]')into proposals from(select p.id,o.symbol,o.side,p.quantity::text,o.limit_price::text,o.stop::text,p.created_at,p.expires_at,case when public.paper_terminal(p.id)then coalesce((select kind from public.paper_order_events where proposal_id=p.id and kind in('filled','expired','canceled')limit 1),(select action from public.paper_decisions where proposal_id=p.id))when d.action='approve'and clock_timestamp()>=p.expires_at+(case when d.created_at >= timestamptz '2026-12-08 12:45:00+00' then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end)then'expired'when d.action='approve'then'approved'when clock_timestamp()>=p.expires_at then'expired'else'pending'end status,coalesce((select reason from public.paper_order_events where proposal_id=p.id order by created_at desc limit 1),'Frozen code-calculated simulation proposal')reason from public.paper_proposals p join public.paper_opportunities o on o.id=p.opportunity_id left join public.paper_decisions d on d.proposal_id=p.id where p.account_id=a.id order by p.created_at desc limit 100)x;
 select coalesce(jsonb_agg(x),'[]')into activity from(select id,kind,created_at,cash_minor::text,quantity::text,symbol from public.paper_ledger where account_id=a.id order by created_at desc limit 100)x;
 select coalesce(sum(f.gross_minor-f.fee_minor-f.basis_minor),0)into realized from public.paper_fills f join public.paper_proposals p on p.id=f.proposal_id join public.paper_opportunities o on o.id=p.opportunity_id where f.account_id=a.id and o.side='sell';
 realized:=realized+(select coalesce(sum(cash_minor),0)from public.paper_ledger where account_id=a.id and kind in('dividend','correction'));
 unrealized:=case when s->>'equityMinor'is null then null else(s->>'equityMinor')::numeric-(s->>'cashMinor')::numeric-(select coalesce(sum(basis_minor),0)from public.paper_ledger where account_id=a.id)end;
 select coalesce((select c.paused from public.paper_controls c order by created_at desc,id desc limit 1),false)into paused;
 return jsonb_build_object('account',to_jsonb(a)-'user_id','snapshot',s||jsonb_build_object('cashMinor',s->>'cashMinor','reservedMinor',s->>'reservedMinor','availableMinor',s->>'availableMinor','equityMinor',s->>'equityMinor'),'positions',positions,'proposals',proposals,'activity',activity,'executionReady',ready,'paused',paused,'realizedMinor',realized::text,'unrealizedMinor',unrealized::text,'reasons',reasons);
end$function$;

CREATE OR REPLACE FUNCTION public.paper_remaining(p_proposal uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$select case when public.paper_terminal(p.id)or(d.id is null and clock_timestamp()>=p.expires_at)or(d.action='approve'and clock_timestamp()>=p.expires_at+(case when d.created_at >= timestamptz '2026-12-08 12:45:00+00' then interval '5 hours 45 minutes' else interval '2 hours 2 minutes' end))then 0 else coalesce(d.quantity,p.quantity)-coalesce((select sum(quantity)from public.paper_fills where proposal_id=p.id),0)end from public.paper_proposals p left join public.paper_decisions d on d.proposal_id=p.id where p.id=p_proposal$function$;

