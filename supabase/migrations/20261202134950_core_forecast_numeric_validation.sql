-- Numeric amounts must be labeled, stock-specific and supported by a frozen
-- already-verified price or rules-derived level. Rounding follows display digits.
create function public.forecast_numeric_facts_valid(p_text text,p_signal jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare m text[]; n numeric; actual numeric; precision integer; remaining text; pat constant text := '\m(price|entry|stop|target1|target2|change|rose|fell|gained|lost)[[:space:]]*(is|at|of|was|:|=)?[[:space:]]*(NGN[[:space:]]*)?(-?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)([.][0-9]{1,4})?)(%)?(?![[:alnum:]_]|[.][0-9]|,[0-9])(?=$|[.!?]([[:space:]]|$)|[,;:]([[:space:]]+(and|but|while|with|as|or|versus|compared|reflects|remains|was|is|has|suggests|indicating|respectively|during|today)\M|$)|[[:space:]]+(and|but|while|with|as|or|versus|compared|reflects|remains|was|is|has|suggests|indicating|respectively|during|today)\M)';
begin
 if p_text ~ '[0-9]' and p_text ~* '\m(euros?|eur|usd|gbp|jpy|cad|chf|cny|aud|zar|dollars?|pounds?|sterling|yen|yuan|million|billion|trillion|thousand)\M' then return false;end if;
 for m in select regexp_matches(p_text,pat,'gi') loop
  if p_signal is null then return false;end if;
  n:=replace(m[4],',','')::numeric;precision:=case when position('.' in m[4])>0 then length(split_part(m[4],'.',2)) else 0 end;
  actual:=case lower(m[1]) when 'price' then (p_signal->>'price')::numeric when 'entry' then (p_signal->'levels'->>'entry')::numeric when 'stop' then (p_signal->'levels'->>'stop')::numeric when 'target1' then (p_signal->'levels'->>'target1')::numeric when 'target2' then (p_signal->'levels'->>'target2')::numeric when 'change' then (p_signal->>'changePct')::numeric when 'rose' then (p_signal->>'changePct')::numeric when 'fell' then (p_signal->>'changePct')::numeric when 'gained' then (p_signal->>'changePct')::numeric when 'lost' then (p_signal->>'changePct')::numeric end;
  if lower(m[1]) in ('fell','lost') then if n<0 then return false;end if;n:=-n;elsif lower(m[1]) in ('rose','gained') and n<0 then return false;end if;
  if (lower(m[1]) in ('change','rose','fell','gained','lost')) is distinct from coalesce(m[6]='%',false) or (lower(m[1]) in ('change','rose','fell','gained','lost') and m[3] is not null) then return false;end if;
  if actual is null or abs(n-actual)>0.5*power(10::numeric,-precision) then return false;end if;
 end loop;
 remaining:=regexp_replace(p_text,pat,'','gi');return remaining !~ '[0-9$%]';
exception when others then return false;end $$;
revoke all on function public.forecast_numeric_facts_valid(text,jsonb) from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.forecast_numeric_facts_valid(text,jsonb) to service_role;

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

-- Measured settlement and safe numeric diagnostics are committed together.
create function public.forecast_settle_checked_numeric(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_content jsonb,p_rejection text,p_field text,p_numeric_diagnostics jsonb) returns boolean language plpgsql security definer set search_path='' as $$
declare result boolean; d jsonb; was_settled boolean; part integer; total integer; claim record;
begin
 if jsonb_typeof(p_numeric_diagnostics) is distinct from 'array' or jsonb_array_length(p_numeric_diagnostics)>20000 or octet_length(p_numeric_diagnostics::text)>2000000 then raise exception 'Invalid numeric diagnostics';end if;
 for d in select value from jsonb_array_elements(p_numeric_diagnostics) loop
  if jsonb_typeof(d)<>'object' or (select count(*) from jsonb_object_keys(d))<>2 or d- array['field','token']<>'{}'::jsonb or coalesce(d->>'field','') !~ '^(headline[.]text|(whatChanged|buyNow|trim|sellWatch|hold|bull|base|bear|risks|calendar|scorecard)\[[0-7]\][.]text)$' or length(coalesce(d->>'token',''))>600 or coalesce(d->>'token','') !~ '^(-?[0-9][0-9,]*([.][0-9]+)?%?|[$%])$' then raise exception 'Invalid numeric diagnostic';end if;
 end loop;
 perform 1 from public.llm_settings where id for update;
 select state='settled' into was_settled from public.llm_reservations where id=p_reservation for update;
 result:=public.forecast_settle_checked_field(p_reservation,p_input,p_output,p_cached,p_request,p_content,p_rejection,p_field);
 if not coalesce(was_settled,false) then
  if jsonb_array_length(p_numeric_diagnostics)<=100 then
   for d in select value from jsonb_array_elements(p_numeric_diagnostics) loop
   if length(d->>'token')<=300 then
    insert into public.app_operational_alerts(kind,detail,resolved_at) values('job_failed','Forecast numeric claim removed; stage=validation; field='||(d->>'field')||'; token='||(d->>'token')||'; reservation='||p_reservation::text,clock_timestamp());
   else
    total:=ceil(length(d->>'token')::numeric/300)::integer;
    for part in 1..total loop
     insert into public.app_operational_alerts(kind,detail,resolved_at) values('job_failed','Forecast numeric claim removed; stage=validation; field='||(d->>'field')||'; token-part='||part||'/'||total||'; token='||substr(d->>'token',1+(part-1)*300,300)||'; reservation='||p_reservation::text,clock_timestamp());
    end loop;
   end if;
   end loop;
  else
   -- Compact pathological output by claim while preserving every token and
   -- its order. Numbered 300-character parts reconstruct the exact JSON list.
   for claim in select value->>'field' as field,jsonb_agg(value->'token' order by ordinal)::text as tokens from jsonb_array_elements(p_numeric_diagnostics) with ordinality t(value,ordinal) group by value->>'field' loop
    total:=ceil(length(claim.tokens)::numeric/300)::integer;
    for part in 1..total loop
     insert into public.app_operational_alerts(kind,detail,resolved_at) values('job_failed','Forecast numeric claims removed; stage=validation; field='||claim.field||'; tokens-part='||part||'/'||total||'; data='||substr(claim.tokens,1+(part-1)*300,300)||'; reservation='||p_reservation::text,clock_timestamp());
    end loop;
   end loop;
  end if;
 end if;
 return result;
end $$;
revoke all on function public.forecast_settle_checked_numeric(uuid,integer,integer,integer,text,jsonb,text,text,jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.forecast_settle_checked_numeric(uuid,integer,integer,integer,text,jsonb,text,text,jsonb) to service_role;
notify pgrst,'reload schema';
