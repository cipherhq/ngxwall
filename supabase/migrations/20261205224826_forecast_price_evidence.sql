-- Exact-date verified NGX summaries are first-class report evidence.
-- Compute the price-only score from the same 20-session verified history used
-- by the application; reject incomplete calendars, thin history and liquidity.
create or replace function public.forecast_due_session(p_cutoff timestamptz) returns date
language sql stable set search_path='' as $$
  select max(calendar_date) from public.market_calendar
  where market='NGX' and is_trading_day and calendar_date<=case
    when (p_cutoff at time zone 'Africa/Lagos')::time>=time '16:00' then (p_cutoff at time zone 'Africa/Lagos')::date
    else (p_cutoff at time zone 'Africa/Lagos')::date-1 end;
$$;
revoke all on function public.forecast_due_session(timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create or replace function public.forecast_verified_price_score(p_symbol text,p_date date,p_cutoff timestamptz)
returns integer language plpgsql stable set search_path='' as $$
declare first_day date; sessions integer; observations integer; avg_volume numeric; avg_value numeric; old_close numeric; current_close numeric; current_volume numeric; result numeric;
begin
  with days as materialized (
    select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<p_date and calendar_date>=p_date-32 order by calendar_date desc limit 20
  ), observed as (
    select d.calendar_date,p.close,p.volume from days d
    join public.market_verified_sessions v on v.trade_date=d.calendar_date and v.verified_at<=p_cutoff
    join public.market_eod_prices p on p.market='NGX' and p.currency='NGN' and p.trade_date=d.calendar_date and p.symbol=p_symbol and p.imported_at<=p_cutoff and p.close>0 and p.volume>=0
    where v.row_count=(select count(*) from public.market_eod_prices all_prices where all_prices.market='NGX' and all_prices.currency='NGN' and all_prices.trade_date=v.trade_date)
  )
  select (select min(calendar_date) from days),(select count(*) from days),count(*),avg(volume),trunc(avg(close*volume)*10000)/10000,(array_agg(close order by calendar_date))[1]
  into first_day,sessions,observations,avg_volume,avg_value,old_close from observed;
  if sessions<>20 or observations<15 or first_day is null or (select count(*) from public.market_calendar where market='NGX' and calendar_date between first_day and p_date-1)<>p_date-first_day or avg_volume is null or avg_volume<=0 or avg_value<10000000 then return null;end if;
  select p.close,p.volume into current_close,current_volume from public.market_eod_prices p join public.market_verified_sessions v on v.trade_date=p.trade_date
  where p.market='NGX' and p.currency='NGN' and p.symbol=p_symbol and p.trade_date=p_date and p.close>0 and p.volume>0 and p.imported_at<=p_cutoff and v.verified_at<=p_cutoff
    and v.row_count=(select count(*) from public.market_eod_prices all_prices where all_prices.market='NGX' and all_prices.currency='NGN' and all_prices.trade_date=v.trade_date);
  if current_close is null then return null;end if;
  -- Match the application's binary floating-point operations and Math.round
  -- for nonnegative scores, including values immediately below a half.
  result:=floor((least(1::float8,greatest(0::float8,((current_close::float8-old_close::float8)/old_close::float8*100+20)/40))*37.5::float8+least(1::float8,greatest(0::float8,current_volume::float8/avg_volume::float8/2))*15::float8+least(1::float8,greatest(0::float8,avg_value::float8/100000000))*7.5::float8)/60*100+0.5);
  return result::integer;
end $$;
revoke all on function public.forecast_verified_price_score(text,date,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;


CREATE OR REPLACE FUNCTION public.forecast_reserve(p_fingerprint text, p_window text, p_snapshot jsonb, p_provider text, p_model text, p_version text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; source jsonb; cutoff timestamptz; sig jsonb; mover jsonb; action jsonb; context jsonb; house jsonb;
begin
 -- The exact same global settings lock is held by all legacy tagging paths.
 select * into settings from public.llm_settings where id for update;
 if not found or public.llm_expire_uncertain() or clock_timestamp()>='2027-01-05T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-claude55','2026-12-05-reviewed') or (p_version='2026-11-29-claude55' and clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz) then return null;end if;
 if p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_window is null or length(p_window) not between 1 and 100 then raise exception 'Invalid report identity';end if;
 if exists(select 1 from public.forecast_attempts where fingerprint=p_fingerprint or trigger_window=p_window) then return null;end if;
 if jsonb_typeof(p_snapshot)<>'object' or (select count(*) from jsonb_object_keys(p_snapshot))<>7 or p_snapshot-array['cutoff','sources','signals','movers','knownSymbols','gaps','houseRevision']<>'{}'::jsonb then raise exception 'Invalid snapshot';end if;
 if octet_length(p_snapshot::text)>200000 or jsonb_typeof(p_snapshot->'sources')<>'array' or jsonb_array_length(p_snapshot->'sources') not between 1 and 24 or jsonb_typeof(p_snapshot->'signals')<>'array' or jsonb_array_length(p_snapshot->'signals')>20 or jsonb_typeof(p_snapshot->'gaps')<>'array' or jsonb_typeof(p_snapshot->'knownSymbols')<>'array' then raise exception 'Invalid snapshot bounds';end if;
 if jsonb_typeof(p_snapshot->'cutoff') is distinct from 'string' or jsonb_typeof(p_snapshot->'houseRevision') is distinct from 'number' or p_snapshot->>'houseRevision' !~ '^[0-9]{1,9}$' then raise exception 'Invalid snapshot metadata';end if;
 if coalesce((select revision from public.strategy_rule_versions where scope='house' and created_at<=(p_snapshot->>'cutoff')::timestamptz order by revision desc limit 1),0)<>(p_snapshot->>'houseRevision')::integer then raise exception 'Stale house revision';end if;
 if (p_snapshot->>'houseRevision')::integer<>0 and not exists(select 1 from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer and created_at<=(p_snapshot->>'cutoff')::timestamptz) then raise exception 'Unknown house revision';end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'knownSymbols') k where jsonb_typeof(k)<>'string' or not exists(select 1 from public.market_instruments where market='NGX' and symbol=k#>>'{}')) or (select count(*) from jsonb_array_elements(p_snapshot->'knownSymbols'))<>(select count(distinct value) from jsonb_array_elements(p_snapshot->'knownSymbols')) then raise exception 'Invalid known universe';end if;
 if (select count(*) from jsonb_array_elements(p_snapshot->'sources'))<>(select count(distinct value->>'id') from jsonb_array_elements(p_snapshot->'sources')) then raise exception 'Duplicate sources';end if;
 cutoff:=(p_snapshot->>'cutoff')::timestamptz;
 if cutoff>clock_timestamp() or cutoff<clock_timestamp()-interval '2 minutes' then raise exception 'Stale snapshot';end if;
 if jsonb_typeof(p_snapshot->'movers') is distinct from 'array' or jsonb_array_length(p_snapshot->'movers')>10 or (select count(*) from jsonb_array_elements(p_snapshot->'movers'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'movers')) then raise exception 'Invalid mover bounds';end if;
 for mover in select value from jsonb_array_elements(p_snapshot->'movers') loop
  if jsonb_typeof(mover) is distinct from 'object' or (select count(*) from jsonb_object_keys(mover))<>4 or mover-array['symbol','tradeDate','price','changePct']<>'{}'::jsonb or not p_snapshot->'knownSymbols' @> jsonb_build_array(mover->'symbol') or jsonb_typeof(mover->'tradeDate') is distinct from 'string' or jsonb_typeof(mover->'price') is distinct from 'number' or jsonb_typeof(mover->'changePct') is distinct from 'number' or (mover->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date or (cutoff at time zone 'Africa/Lagos')::date-(mover->>'tradeDate')::date>32 or not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=mover->>'symbol' and px.trade_date=(mover->>'tradeDate')::date and px.close=(mover->>'price')::numeric and px.change_pct=(mover->>'changePct')::numeric and px.imported_at<=cutoff and vs.verified_at<=cutoff) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(mover->>'tradeDate')::date and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date and vs.verified_at<=cutoff) or exists(select 1 from generate_series((mover->>'tradeDate')::date+1,(cutoff at time zone 'Africa/Lagos')::date,interval '1 day') as calendar_day(d) left join public.market_calendar c on c.market='NGX' and c.calendar_date=calendar_day.d::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(mover->>'tradeDate')::date and calendar_date<=(cutoff at time zone 'Africa/Lagos')::date)>1 then raise exception 'Unverified mover';end if;
  if (mover->>'tradeDate')::date is distinct from public.forecast_due_session(cutoff) then raise exception 'Unverified mover';end if;
 end loop;
 for source in select value from jsonb_array_elements(p_snapshot->'sources') loop
  if jsonb_typeof(source)<>'object' or (select count(*) from jsonb_object_keys(source))<>7 or source-array['id','headline','summary','url','sourceName','publishedAt','impact']<>'{}'::jsonb or not exists(
   select 1 from public.news_articles a join public.news_sources s on s.id=a.source_id join lateral(select t.* from public.news_tags t where t.article_id=a.id and t.created_at<=cutoff order by t.created_at desc,t.id desc limit 1)t on true
   where a.id::text=source->>'id' and a.headline=source->>'headline' and a.url=source->>'url' and s.name=source->>'sourceName' and a.published_at=(source->>'publishedAt')::timestamptz and a.published_at<=cutoff and a.published_at>=cutoff-interval '24 hours' and t.summary=source->>'summary' and t.impact=(source->>'impact')::integer and t.impact between 1 and 5 and a.market='NGX' and a.currency='NGN'
  ) and not exists(
   select 1 from public.market_verified_sessions vs
   where source->>'id'='ngx-eod:'||vs.trade_date::text
     and source->>'headline'='NGX daily summary '||vs.trade_date::text
     and source->>'summary'='Verified NGX end-of-day closing prices and trading volume.'
     and source->>'sourceName'='Nigerian Exchange'
     and source->>'url'=vs.source_url
     and vs.source_url='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(vs.trade_date,'DD-MM-YYYY')||'.pdf'
     and (source->>'publishedAt')::timestamptz=vs.verified_at
     and (source->>'impact')::integer=1 and vs.verified_at<=cutoff
     and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date
  ) then raise exception 'Invalid stored source';end if;
 end loop;
 if jsonb_array_length(p_snapshot->'gaps')>8 or exists(select 1 from jsonb_array_elements(p_snapshot->'gaps') g where jsonb_typeof(g)<>'string' or length(g#>>'{}') not between 1 and 250) then raise exception 'Invalid data-gap projection';end if;
 select coalesce((select rules from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer),jsonb_build_object('stopPct',10,'target1Pct',15,'target2Pct',30)) into house;
 -- Only the explicit frozen public projection is accepted. No private account
 -- or arbitrary model-supplied amounts can hide in this durable snapshot.
 if (select count(*) from jsonb_array_elements(p_snapshot->'signals'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'signals')) then raise exception 'Duplicate signals';end if;
 for sig in select value from jsonb_array_elements(p_snapshot->'signals') loop
  if jsonb_typeof(sig) is distinct from 'object' or (select count(*) from jsonb_object_keys(sig))<>11 or sig-array['symbol','eligible','evidence','score','levels','tradeDate','price','changePct','policyVersion','allowedActions','positionContext']<>'{}'::jsonb then raise exception 'Invalid signal shape';end if;
  if jsonb_typeof(sig->'symbol') is distinct from 'string' or not p_snapshot->'knownSymbols' @> jsonb_build_array(sig->'symbol') or jsonb_typeof(sig->'eligible') is distinct from 'boolean' or jsonb_typeof(sig->'evidence') is distinct from 'array' or jsonb_typeof(sig->'allowedActions') is distinct from 'array' or jsonb_typeof(sig->'positionContext') is distinct from 'array' or jsonb_array_length(sig->'allowedActions')>4 or jsonb_typeof(sig->'policyVersion') is distinct from 'string' or length(sig->>'policyVersion') not between 1 and 100 or jsonb_typeof(sig->'tradeDate') is distinct from 'string' or (sig->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date then raise exception 'Invalid signal metadata';end if;
  if jsonb_typeof(sig->'score') not in ('number','null') or jsonb_typeof(sig->'price') not in ('number','null') or (sig->'score'<>'null'::jsonb and ((sig->>'score')::numeric not between 0 and 100 or (sig->>'score')::numeric<>floor((sig->>'score')::numeric))) then raise exception 'Invalid frozen numerical facts';end if;
  if sig->'price'<>'null'::jsonb and ((cutoff at time zone 'Africa/Lagos')::date-(sig->>'tradeDate')::date>32 or not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=sig->>'symbol' and px.trade_date=(sig->>'tradeDate')::date and px.close=(sig->>'price')::numeric and px.close>0 and px.imported_at<=cutoff and vs.verified_at<=cutoff) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(sig->>'tradeDate')::date and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date and vs.verified_at<=cutoff) or exists(select 1 from generate_series((sig->>'tradeDate')::date+1,(cutoff at time zone 'Africa/Lagos')::date,interval '1 day') as calendar_day(d) left join public.market_calendar c on c.market='NGX' and c.calendar_date=calendar_day.d::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(sig->>'tradeDate')::date and calendar_date<=(cutoff at time zone 'Africa/Lagos')::date)>1) then raise exception 'Unverified frozen price';end if;
  if jsonb_typeof(sig->'changePct') not in ('number','null') or (sig->'changePct'<>'null'::jsonb and (sig->'price'='null'::jsonb or not exists(select 1 from public.market_eod_prices where market='NGX' and currency='NGN' and symbol=sig->>'symbol' and trade_date=(sig->>'tradeDate')::date and change_pct=(sig->>'changePct')::numeric and imported_at<=cutoff))) then raise exception 'Unverified frozen price change';end if;
  if jsonb_typeof(sig->'levels') is distinct from 'null' then
   if sig->'price'='null'::jsonb or jsonb_typeof(sig->'levels') is distinct from 'object' or (select count(*) from jsonb_object_keys(sig->'levels'))<>5 or (sig->'levels')-array['entry','stop','target1','target2','rulesRevision']<>'{}'::jsonb or exists(select 1 from jsonb_each(sig->'levels') e where jsonb_typeof(e.value)<>'number') then raise exception 'Invalid frozen level shape';end if;
   if (sig->'levels'->>'entry')::numeric<>(sig->>'price')::numeric or (sig->'levels'->>'rulesRevision')::integer<>(p_snapshot->>'houseRevision')::integer or (sig->'levels'->>'stop')::numeric<>trunc((sig->>'price')::numeric*(1-(house->>'stopPct')::numeric/100),4) or (sig->'levels'->>'target1')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target1Pct')::numeric/100),4) or (sig->'levels'->>'target2')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target2Pct')::numeric/100),4) then raise exception 'Unsupported frozen numerical level';end if;
  end if;
  if (sig->>'eligible')::boolean is distinct from (jsonb_array_length(sig->'allowedActions')>0) then raise exception 'Invalid action eligibility';end if;
  if (sig->>'eligible')::boolean and (
    (select count(*) from public.market_calendar where market='NGX' and calendar_date between (sig->>'tradeDate')::date and (cutoff at time zone 'Africa/Lagos')::date)<>(cutoff at time zone 'Africa/Lagos')::date-(sig->>'tradeDate')::date+1
    or (sig->>'tradeDate')::date is distinct from public.forecast_due_session(cutoff)
  ) then raise exception 'Stale snapshot';end if;
  if (sig->>'eligible')::boolean and (jsonb_typeof(sig->'score') is distinct from 'number' or jsonb_typeof(sig->'price') is distinct from 'number' or not sig->'evidence' @> jsonb_build_array('ngx-eod:'||(sig->>'tradeDate'))) then raise exception 'Incomplete action evidence';end if;
  if (sig->>'eligible')::boolean and public.forecast_verified_price_score(sig->>'symbol',(sig->>'tradeDate')::date,cutoff) is distinct from (sig->>'score')::integer then raise exception 'Unverified signal score';end if;
  if exists(select 1 from jsonb_array_elements(sig->'evidence') e where jsonb_typeof(e)<>'string' or not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') src where src->'id'=e)) then raise exception 'Unknown signal evidence';end if;
  for action in select value from jsonb_array_elements(sig->'allowedActions') loop
   if jsonb_typeof(action)<>'string' or action#>>'{}' not in ('buyNow','trim','sellWatch','hold') then raise exception 'Unsupported action';end if;
   if action='"buyNow"'::jsonb and ((sig->>'score')::numeric<coalesce((select (policy->'signalThresholds'->>'minScore')::numeric from public.paper_execution_policies where effective_date<=(cutoff at time zone 'Africa/Lagos')::date order by created_at desc,id desc limit 1),60) or jsonb_typeof(sig->'levels') is distinct from 'object') then raise exception 'Incomplete buy signal';end if;
   if action<>'"buyNow"'::jsonb and not exists(select 1 from jsonb_array_elements(sig->'positionContext') pos where pos->'action'=action) then raise exception 'Missing shared position context';end if;
  end loop;
  for context in select value from jsonb_array_elements(sig->'positionContext') loop
   if jsonb_typeof(context)<>'object' or (select count(*) from jsonb_object_keys(context))<>4 or context-array['symbol','action','opportunityId','reason']<>'{}'::jsonb or context->'symbol'<>sig->'symbol' or not exists(select 1 from jsonb_array_elements(public.paper_shared_report_inputs()) actual where actual=context) then raise exception 'Invalid shared position context';end if;
  end loop;
 end loop;
 maximum:=public.forecast_cost_micro(p_provider,p_model,100000,6000,0);
 if maximum>400000 then raise exception 'Report reservation exceeds bounded budget';end if;
 current_day:=(clock_timestamp() at time zone 'Africa/Lagos')::date;
 insert into public.llm_days(wat_day) values(current_day) on conflict do nothing;
 select * into day from public.llm_days where wat_day=current_day for update;
 if day.paused or day.committed_micro+day.reserved_micro+maximum>settings.daily_cap_micro then return null;end if;
 insert into public.llm_reservations(article_id,wat_day,provider,model,pricing_version,maximum_micro,state,purpose,max_output_tokens) values(null,current_day,p_provider,p_model,p_version,maximum,'reserved','report',6000) returning id into token;
 insert into public.forecast_attempts(fingerprint,trigger_window,snapshot,reservation_id) values(p_fingerprint,p_window,p_snapshot,token);
 update public.llm_days set reserved_micro=reserved_micro+maximum where wat_day=current_day;
 if (day.committed_micro+day.reserved_micro+maximum)*5>=settings.daily_cap_micro*4 and not day.alerted_80 then
  insert into public.app_operational_alerts(kind,detail) values('llm_cap','Shared LLM exposure has reached the daily alert threshold.');
  update public.llm_days set alerted_80=true where wat_day=current_day;
 end if;
 return token;
end $function$;

create or replace function public.forecast_validate(p_content jsonb,p_snapshot jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare section text; row jsonb; citation jsonb; symbol text; expected integer; numeric_signal jsonb;
begin
 if p_content is null or octet_length(p_content::text)>40000 or jsonb_typeof(p_content)<>'object' or (select count(*) from jsonb_object_keys(p_content))<>12 or p_content-array['headline','whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard']<>'{}'::jsonb then return false;end if;
 foreach section in array array['headline','whatChanged','buyNow','trim','sellWatch','hold','bull','base','bear','risks','calendar','scorecard'] loop
  if section<>'headline' and (jsonb_typeof(p_content->section)<>'array' or jsonb_array_length(p_content->section)>8) then return false;end if;
  if section in ('calendar','scorecard') and p_content->section<>'[]'::jsonb then return false;end if;
  for row in select value from jsonb_array_elements(case when section='headline' then jsonb_build_array(p_content->section) else p_content->section end) loop
   expected:=case when section in ('buyNow','trim','sellWatch','hold') then 3 else 2 end;
   if jsonb_typeof(row)<>'object' or (select count(*) from jsonb_object_keys(row))<>expected or row-array['text','evidence','symbol']<>'{}'::jsonb or (section not in ('buyNow','trim','sellWatch','hold') and row ? 'symbol') or jsonb_typeof(row->'text')<>'string' or length(trim(row->>'text')) not between 1 and 600 then return false;end if;
   if row->>'text' ~ '[^ -~]' or row->>'text' ~ '[$<>[:cntrl:]]' or row->>'text' ~* '(https?:|www\.|\m(percent|percentage|million|billion|trillion|naira|dollars?|shares?|quantity|zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand)\M)' then return false;end if;
   numeric_signal:=null;
   if section in ('buyNow','trim','sellWatch','hold') then
    select s into numeric_signal from jsonb_array_elements(p_snapshot->'signals') s where s->>'symbol'=row->>'symbol' and s->'eligible'='true'::jsonb limit 1;
   elsif jsonb_typeof(row->'evidence')='array' then
    select case when count(*)=1 then (jsonb_agg(s)->0) else null end into numeric_signal from jsonb_array_elements(p_snapshot->'signals') s where (s->'evidence') @> (row->'evidence') and jsonb_array_length(row->'evidence')>0 and exists(select 1 from regexp_matches(row->>'text','\m[A-Z][A-Z0-9.-]{1,19}\M','g') word where word[1]=(s->>'symbol'));
   end if;
   if numeric_signal is not null and row->>'text' ~ '[0-9$%]' then
    if jsonb_typeof(numeric_signal->'price') is distinct from 'number' or jsonb_typeof(numeric_signal->'tradeDate') is distinct from 'string' or jsonb_typeof(p_snapshot->'cutoff') is distinct from 'string' or (numeric_signal->>'tradeDate')::date>((p_snapshot->>'cutoff')::timestamptz at time zone 'Africa/Lagos')::date or ((p_snapshot->>'cutoff')::timestamptz at time zone 'Africa/Lagos')::date-(numeric_signal->>'tradeDate')::date>32 or row->>'text' ~* '\mtoday\M' and (numeric_signal->>'tradeDate')::date<>((p_snapshot->>'cutoff')::timestamptz at time zone 'Africa/Lagos')::date then return false;end if;
    if not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=numeric_signal->>'symbol' and px.trade_date=(numeric_signal->>'tradeDate')::date and px.close=(numeric_signal->>'price')::numeric and px.close>0 and px.imported_at<=(p_snapshot->>'cutoff')::timestamptz and (not numeric_signal ? 'changePct' or numeric_signal->'changePct'='null'::jsonb or jsonb_typeof(numeric_signal->'changePct')='number' and px.change_pct=(numeric_signal->>'changePct')::numeric) and vs.verified_at<=(p_snapshot->>'cutoff')::timestamptz) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(numeric_signal->>'tradeDate')::date and vs.trade_date<=((p_snapshot->>'cutoff')::timestamptz at time zone 'Africa/Lagos')::date and vs.verified_at<=(p_snapshot->>'cutoff')::timestamptz) or exists(select 1 from generate_series((numeric_signal->>'tradeDate')::date+1,((p_snapshot->>'cutoff')::timestamptz at time zone 'Africa/Lagos')::date,interval '1 day') day left join public.market_calendar c on c.market='NGX' and c.calendar_date=day::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(numeric_signal->>'tradeDate')::date and calendar_date<=((p_snapshot->>'cutoff')::timestamptz at time zone 'Africa/Lagos')::date)>1 then return false;end if;
   end if;
   if not public.forecast_numeric_facts_valid(row->>'text',numeric_signal) then return false;end if;
   if jsonb_typeof(row->'evidence')<>'array' or jsonb_array_length(row->'evidence') not between 1 and 8 or (select count(*) from jsonb_array_elements(row->'evidence'))<>(select count(distinct value) from jsonb_array_elements(row->'evidence')) then return false;end if;
   -- New price-grounded stock claims must cite their own frozen NGX session.
   -- Older stored reports have no such source and remain readable.
   if section in ('buyNow','trim','sellWatch','hold') and exists(
     select 1 from jsonb_array_elements(p_snapshot->'signals') s
     where s->>'symbol'=row->>'symbol' and s->'evidence' @> jsonb_build_array('ngx-eod:'||(s->>'tradeDate'))
       and not row->'evidence' @> jsonb_build_array('ngx-eod:'||(s->>'tradeDate'))
   ) then return false;end if;
   -- A market-price document cannot substantiate arbitrary qualitative claims.
   if exists(select 1 from jsonb_array_elements(row->'evidence') e where e#>>'{}' like 'ngx-eod:%')
     and row->>'text' is distinct from (case section
       when 'buyNow' then (row->>'symbol')||' has a short-term price signal.'
       when 'trim' then (row->>'symbol')||' is flagged for trimming.'
       when 'sellWatch' then (row->>'symbol')||' is on sell watch.'
       when 'hold' then (row->>'symbol')||' is on hold watch.'
       else 'Verified NGX prices are available.' end) then return false;end if;
   for citation in select value from jsonb_array_elements(row->'evidence') loop
    if jsonb_typeof(citation)<>'string' or not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') s where s->>'id'=citation#>>'{}') then return false;end if;
    if section in ('buyNow','trim','sellWatch','hold') and not exists(select 1 from jsonb_array_elements(p_snapshot->'signals') s where s->>'symbol'=row->>'symbol' and s->'eligible'='true'::jsonb and s->'allowedActions' @> jsonb_build_array(section) and s->'evidence' @> jsonb_build_array(citation)) then return false;end if;
   end loop;
   for symbol in select m[1] from regexp_matches(row->>'text','\m[A-Z][A-Z0-9.-]{1,19}\M','g') m loop
    if not(section in ('buyNow','trim','sellWatch','hold') and symbol=row->>'symbol') and not(numeric_signal is not null and symbol=numeric_signal->>'symbol' and row->>'text' ~ '[0-9]') and (
      p_snapshot->'knownSymbols' @> jsonb_build_array(symbol) or
      (symbol<>all(array['NGX','CBN','WAT','US','UK','EU','OPEC','FED','FX','GDP','AI','RSS','NGN']) and not exists(
       select 1 from jsonb_array_elements(p_snapshot->'sources') src, lateral regexp_matches((src->>'headline')||' '||(src->>'summary'),'\m[A-Z][A-Z0-9.-]{1,19}\M','g') observed where observed[1]=symbol
      ))) then return false;end if;
   end loop;
  end loop;
 end loop;
 return true;
exception when others then return false;
end $$;

notify pgrst,'reload schema';
