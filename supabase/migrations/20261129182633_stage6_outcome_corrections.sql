-- Forward-only correction of diagnostics; existing tables, history and grants remain intact.
create or replace function public.outcome_evaluate(p_opportunity uuid,p_admitted timestamptz,p_expiry timestamptz,p_quantity bigint,p_cutoff timestamptz,p_shadow boolean)returns jsonb
language plpgsql stable security definer set search_path=''as $$
declare o public.paper_opportunities;ep jsonb;px public.market_eod_prices;prior public.market_eod_prices;day record;c public.paper_corporate_cash;
 first_day date;previous_day date;last_day date;end_day date;horizon date;entry_date date;exit_date date;entry_raw numeric;entry_price numeric;adjusted numeric;entry_qty bigint;remaining bigint;qty bigint;gross bigint;fee bigint;cash numeric:=0;dividend numeric:=0;held bigint;credit numeric;prior_credit numeric;trigger_kind text;status text:='pending';reason text:='Awaiting verified future closes';
 events jsonb:='[]';proof jsonb:='[]';corporate_proof jsonb:='[]';corporate_values jsonb:='{}';path_count integer:=0;entry_observation timestamptz;observation timestamptz;result jsonb;
begin
 select *into o from public.paper_opportunities where id=p_opportunity;
 if o.id is null or o.side<>'buy'then return jsonb_build_object('status','unsupported','reason','Only BUY diagnostics are supported','events',events);end if;
 select policy into ep from public.paper_execution_policies where id=o.policy_id;
 if not public.paper_policy_valid(ep)or p_quantity<=0 or p_quantity>1000000000000 or p_admitted>p_cutoff or o.stop>=o.target1 or o.stop>=o.limit_price or o.target1<=o.limit_price then return jsonb_build_object('status','incomplete','reason','Frozen policy or price bounds unavailable','events',events);end if;
 if p_expiry is null then return jsonb_build_object('status','incomplete','reason','Complete entry calendar unavailable','events',events);end if;
 select min(calendar_date)into first_day from public.market_calendar where market='NGX'and is_trading_day and calendar_date>o.observed_date and(calendar_date::text||'T16:00:00+01:00')::timestamptz>p_admitted and(calendar_date::text||'T16:00:00+01:00')::timestamptz<=p_expiry;
 if first_day is null or(select count(*)from public.market_calendar where market='NGX'and calendar_date between o.observed_date and first_day)<>first_day-o.observed_date+1 or(select count(*)from public.market_calendar where market='NGX'and calendar_date between(p_admitted at time zone'Africa/Lagos')::date and first_day)<>first_day-(p_admitted at time zone'Africa/Lagos')::date+1 then return jsonb_build_object('status','incomplete','reason','Complete entry calendar unavailable','events',events);end if;
 entry_observation:=(first_day::text||'T16:00:00+01:00')::timestamptz;
 if p_cutoff<entry_observation then return jsonb_build_object('status','pending','reason','Awaiting next eligible session','events',events);end if;
 select *into px from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=first_day and imported_at<=least(p_cutoff,entry_observation+interval'2 hours 2 minutes');
 if px.symbol is null then return jsonb_build_object('status',case when p_cutoff<entry_observation+interval'2 hours 2 minutes'then'pending'else'incomplete'end,'reason','Required first entry close unavailable by reconciliation deadline','events',events);end if;
 select max(calendar_date)into previous_day from public.market_calendar where market='NGX'and is_trading_day and calendar_date<first_day;
 select *into prior from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=previous_day and imported_at<=p_cutoff;
 proof:=proof||jsonb_build_array(jsonb_build_object('date',px.trade_date,'close',px.close::text,'volume',px.volume::text,'importedAt',to_char(px.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source',px.source_url,'priorDate',prior.trade_date,'priorClose',prior.close::text,'priorImportedAt',to_char(prior.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'priorSource',prior.source_url));
 if exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported and created_at<=p_cutoff and cutoff_at<=entry_observation)then return jsonb_build_object('status','incomplete','reason','Unsupported corporate action affects entry','events',events,'proof',proof);end if;
 if prior.symbol is null or px.volume is null or px.volume<=0 or(ep->>'limitEffectiveDate')::date>px.trade_date or px.close<prior.close*(1-(ep->>'lowerLimitPct')::numeric/100)or px.close>prior.close*(1+(ep->>'upperLimitPct')::numeric/100)then return jsonb_build_object('status','incomplete','reason','Entry volume or verified daily bands unavailable','events',events,'proof',proof);end if;
 adjusted:=ceil(px.close*(1+(ep->>'slippageBps')::numeric/10000)*10000)/10000;
 if adjusted>o.limit_price or px.close<=o.stop or px.close>=o.target1 or adjusted<=o.stop or adjusted>=o.target1 then return jsonb_build_object('status','unfilled','reason','First entry close violates frozen limit or strict stop/target bounds','events',events,'proof',proof);end if;
 entry_qty:=case when p_shadow then least(p_quantity,floor(px.volume::numeric/10)::bigint)else 1 end;
 if entry_qty<=0 then return jsonb_build_object('status','unfilled','reason','Independent first-session volume supports no whole shares','events',events,'proof',proof);end if;
 entry_date:=first_day;entry_raw:=px.close;entry_price:=adjusted;remaining:=entry_qty;horizon:=entry_date+56;
 gross:=ceil(entry_qty*entry_price*100);fee:=public.paper_fee(ep,'buy',gross);cash:=-gross-fee;
 events:=jsonb_build_array(jsonb_build_object('kind','entry','date',entry_date,'observedAt',to_char(entry_observation at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'quantity',entry_qty::text,'price',entry_price::text,'grossMinor',gross::text,'feeMinor',fee::text));
 select max(calendar_date)into last_day from public.market_calendar where market='NGX'and is_trading_day and(calendar_date::text||'T16:00:00+01:00')::timestamptz<=p_cutoff;
 end_day:=(p_cutoff at time zone'Africa/Lagos')::date;
 if end_day-entry_date>370 then end_day:=entry_date+370;end if;
 for day in select d::date calendar_date from generate_series(entry_date+1,end_day,interval'1 day')d order by d loop
   if not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=day.calendar_date)then status:='incomplete';reason:='Required path calendar has gaps';exit;end if;
   if not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=day.calendar_date and is_trading_day)or(day.calendar_date::text||'T16:00:00+01:00')::timestamptz>p_cutoff then continue;end if;
   path_count:=path_count+1;observation:=(day.calendar_date::text||'T16:00:00+01:00')::timestamptz;
   select *into px from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=day.calendar_date and imported_at<=p_cutoff;
   if px.symbol is null then status:='incomplete';reason:='Required outcome path close unavailable';exit;end if;
   select max(calendar_date)into previous_day from public.market_calendar where market='NGX'and is_trading_day and calendar_date<day.calendar_date;
   select *into prior from public.market_eod_prices where market='NGX'and symbol=o.symbol and trade_date=previous_day and imported_at<=p_cutoff;
   proof:=proof||jsonb_build_array(jsonb_build_object('date',px.trade_date,'close',px.close::text,'volume',px.volume::text,'importedAt',to_char(px.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'source',px.source_url,'priorDate',prior.trade_date,'priorClose',prior.close::text,'priorImportedAt',to_char(prior.imported_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'priorSource',prior.source_url));
   if prior.symbol is null or px.volume is null or px.volume<=0 or px.close<prior.close*(1-(ep->>'lowerLimitPct')::numeric/100)or px.close>prior.close*(1+(ep->>'upperLimitPct')::numeric/100)then status:='incomplete';reason:='Outcome path volume or daily bands unavailable';exit;end if;
   if exists(select 1 from public.paper_corporate_cash where symbol=o.symbol and unsupported and created_at<=p_cutoff and cutoff_at between entry_observation and observation)then status:='incomplete';reason:='Unsupported corporate action affects outcome';exit;end if;
   if trigger_kind is null then
    if px.close<=o.stop then trigger_kind:='stop';elsif px.close>=o.target1 then trigger_kind:='target';elsif px.trade_date>=horizon then trigger_kind:='horizon';end if;
   end if;
   if trigger_kind is not null then
    if not p_shadow then exit_date:=px.trade_date;status:=trigger_kind;reason:='Mature EOD research diagnostic';exit;end if;
    qty:=least(remaining,floor(px.volume::numeric/10)::bigint);
    adjusted:=floor(px.close*(1-(ep->>'slippageBps')::numeric/10000)*10000)/10000;
    if qty>0 and adjusted>0 then
     gross:=floor(qty*adjusted*100);fee:=public.paper_fee(ep,'sell',gross);
     if gross<fee then status:='incomplete';reason:='Exit fees exceed hypothetical proceeds';exit;end if;
     cash:=cash+gross-fee;remaining:=remaining-qty;
     events:=events||jsonb_build_array(jsonb_build_object('kind','exit','date',px.trade_date,'observedAt',to_char(observation at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'quantity',qty::text,'price',adjusted::text,'grossMinor',gross::text,'feeMinor',fee::text));
    end if;
    if remaining=0 then exit_date:=px.trade_date;status:='completed';reason:='Independent first-target/stop/horizon BUY counterfactual';exit;end if;
   end if;
 end loop;
 if status='pending'and end_day>=entry_date+370 then status:='incomplete';reason:='Bounded exit path requires unavailable completion';end if;
 if p_shadow then
  if status='pending'then status:=case when remaining<entry_qty then'partial'else'open'end;end if;
  if(select count(*)from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff)>1000 then return jsonb_build_object('status','incomplete','reason','Corporate history exceeds verified evaluation bound','events',events,'proof',proof);end if;
  -- Corporate credits use actual hypothetical holdings at the verified cutoff.
  -- Every correction appends the difference from its complete ancestry.
  for c in select *from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff and not unsupported and payment_date<=(p_cutoff at time zone'Africa/Lagos')::date order by created_at,id loop
   held:=case when entry_observation<c.cutoff_at then entry_qty-coalesce((select sum((e->>'quantity')::bigint)from jsonb_array_elements(events)e where e->>'kind'='exit'and(e->>'observedAt')::timestamptz<c.cutoff_at),0)else 0 end;
   if c.net_minor_per_share is null or c.convention not in('ex_date','record_date')then status:='incomplete';reason:='Verified corporate cash terms unavailable';exit;end if;
   credit:=floor(greatest(0,held)*c.net_minor_per_share);prior_credit:=0;
   if c.correction_of is not null then
    with recursive ancestry as(select id,correction_of from public.paper_corporate_cash where id=c.correction_of union all select x.id,x.correction_of from public.paper_corporate_cash x join ancestry a on a.correction_of=x.id)
    select coalesce(sum((corporate_values->>id::text)::numeric),0)into prior_credit from ancestry;
   end if;
   dividend:=dividend+credit-prior_credit;corporate_values:=corporate_values||jsonb_build_object(c.id::text,credit-prior_credit);
   corporate_proof:=corporate_proof||jsonb_build_array(jsonb_build_object('id',c.id,'cutoffAt',to_char(c.cutoff_at at time zone'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'paymentDate',c.payment_date,'netMinorPerShare',c.net_minor_per_share::text,'held',held::text,'creditMinor',(credit-prior_credit)::text,'correctionOf',c.correction_of,'source',c.source_url));
  end loop;
 end if;
 result:=jsonb_build_object('status',status,'reason',reason,'entryDate',entry_date,'exitDate',exit_date,'trigger',trigger_kind,'quantity',entry_qty::text,'unfilledQuantity',(p_quantity-entry_qty)::text,'rawEntry',entry_raw::text,'rawExit',case when exit_date is not null then px.close::text else null end,'grossReturnPct',case when not p_shadow and exit_date is not null then round((px.close/entry_raw-1)*100,10)::text else null end,'netPnlMinor',case when p_shadow and status='completed'then(cash+dividend)::text else null end,'events',events,'proof',proof,'corporate',corporate_proof,'pathCount',path_count,'policyVersion','eod-diagnostic-v1');
 return result;
end$$;


create or replace function public.outcome_actual_lot(p_proposal uuid,p_cutoff timestamptz)returns jsonb language plpgsql stable security definer set search_path=''as $$
declare p public.paper_proposals;o public.paper_opportunities;d public.paper_decisions;buy_qty bigint;sold_qty bigint;buy_basis numeric;proceeds numeric;first_at timestamptz;last_at timestamptz;c public.paper_corporate_cash;held bigint;total_held bigint;absolute_credit numeric;share_credit numeric;floor_total numeric;remainder bigint;ordinal bigint;previous_credit numeric;dividends numeric:=0;values_by_event jsonb:='{}';status text;begin
 select *into p from public.paper_proposals where id=p_proposal;select *into o from public.paper_opportunities where id=p.opportunity_id;select *into d from public.paper_decisions where proposal_id=p.id;
 if o.side<>'buy'or d.action<>'approve'then return jsonb_build_object('status','unsupported');end if;
 select coalesce(sum(quantity),0),coalesce(sum(basis_minor),0),min(observed_at)into buy_qty,buy_basis,first_at from public.paper_fills where proposal_id=p.id and created_at<=p_cutoff;
 select coalesce(sum(f.quantity),0),coalesce(sum(f.gross_minor-f.fee_minor),0),max(f.observed_at)into sold_qty,proceeds,last_at from public.paper_fills f join public.paper_proposals x on x.id=f.proposal_id where x.lot_id=p.id and f.created_at<=p_cutoff;
 status:=case when buy_qty=0 then'unfilled'when sold_qty=buy_qty and(buy_qty=d.quantity or p.expires_at+interval'2 hours 2 minutes'<=p_cutoff or exists(select 1 from public.paper_order_events where proposal_id=p.id and kind in('filled','expired','canceled')and created_at<=p_cutoff))then'closed'when sold_qty>0 then'partial'else'open'end;
 if(select count(*)from public.paper_corporate_cash where symbol=o.symbol and created_at<=p_cutoff)>1000 or(select count(*)from public.paper_proposals where account_id=p.account_id)>1000 then raise exception'Complete actual-lot history exceeds safe bound';end if;
 for c in select x.*from public.paper_corporate_cash x join public.paper_ledger l on l.account_id=p.account_id and l.event_key='corporate:'||x.id||':'||p.account_id where x.symbol=o.symbol and l.created_at<=p_cutoff and x.created_at<=p_cutoff order by x.created_at,x.id loop
  with holdings as(select b.id,greatest(0,coalesce((select sum(quantity)from public.paper_fills where proposal_id=b.id and observed_at<c.cutoff_at and created_at<=p_cutoff),0)-coalesce((select sum(f.quantity)from public.paper_fills f join public.paper_proposals s on s.id=f.proposal_id where s.lot_id=b.id and f.observed_at<c.cutoff_at and f.created_at<=p_cutoff),0))q from public.paper_proposals b join public.paper_opportunities op on op.id=b.opportunity_id where b.account_id=p.account_id and op.side='buy'and op.symbol=o.symbol)
  select coalesce(sum(q),0),coalesce(sum(floor(q*c.net_minor_per_share)),0),coalesce(max(q)filter(where id=p.id),0),count(*)filter(where q>0 and id<p.id)into total_held,floor_total,held,ordinal from holdings;
  absolute_credit:=floor(total_held*c.net_minor_per_share);remainder:=(absolute_credit-floor_total)::bigint;share_credit:=floor(held*c.net_minor_per_share)+case when held>0 and ordinal<remainder then 1 else 0 end;previous_credit:=0;
  if c.correction_of is not null then with recursive ancestry as(select id,correction_of from public.paper_corporate_cash where id=c.correction_of union all select x.id,x.correction_of from public.paper_corporate_cash x join ancestry a on a.correction_of=x.id)select coalesce(sum((values_by_event->>id::text)::numeric),0)into previous_credit from ancestry;end if;
  dividends:=dividends+share_credit-previous_credit;values_by_event:=values_by_event||jsonb_build_object(c.id::text,share_credit-previous_credit);
 end loop;
 return jsonb_build_object('status',status,'netPnlMinor',case when status='closed'then(proceeds-buy_basis+dividends)::text else null end,'quantity',buy_qty::text,'firstAt',first_at,'lastAt',last_at,'opportunityId',o.id);
end$$;
