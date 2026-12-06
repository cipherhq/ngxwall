-- Freeze the effective time of source attributes used for scoring. Polling
-- fields do not change the policy timestamp; explicit policy edits do. Existing
-- policies become attributable from migration time, never retroactively.
alter table public.news_sources add column score_policy_updated_at timestamptz not null default clock_timestamp();
create function public.news_fence_score_policy_time() returns trigger language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then new.score_policy_updated_at:=clock_timestamp();
 elsif (new.name,new.publisher_group,new.source_type,new.independence_verified) is distinct from (old.name,old.publisher_group,old.source_type,old.independence_verified) then new.score_policy_updated_at:=clock_timestamp();
 elsif new.score_policy_updated_at is distinct from old.score_policy_updated_at then raise exception 'Source policy time is system managed';end if;
 return new;
end $$;
revoke all on function public.news_fence_score_policy_time() from public,anon,authenticated,service_role,ai_proposer,auto_approver;
create trigger news_score_policy_time before insert or update on public.news_sources for each row execute function public.news_fence_score_policy_time();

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

create function public.forecast_verified_price_facts(p_symbol text,p_date date,p_cutoff timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare first_day date; oldest_observed date; sessions integer; observations integer; avg_volume numeric; avg_value numeric; old_close numeric; current_close numeric; current_volume numeric; total_volume numeric; price_history jsonb; momentum double precision; result double precision;
begin
  with days as materialized (
    select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<p_date and calendar_date>=p_date-32 order by calendar_date desc limit 20
  ), observed as (
    select d.calendar_date,p.close,p.volume from days d
    join public.market_verified_sessions v on v.trade_date=d.calendar_date and v.verified_at<=p_cutoff
    join public.market_eod_prices p on p.market='NGX' and p.currency='NGN' and p.trade_date=d.calendar_date and p.symbol=p_symbol and p.imported_at<=p_cutoff and p.close>0 and p.close<=999999999999.9999 and p.volume between 0 and 9007199254740991
    where v.row_count=(select count(*) from public.market_eod_prices all_prices where all_prices.market='NGX' and all_prices.currency='NGN' and all_prices.trade_date=v.trade_date)
  )
  select (select min(calendar_date) from days),(array_agg(calendar_date order by calendar_date))[1],(select count(*) from days),count(*),avg(volume),trunc(avg(close*volume)*10000)/10000,(array_agg(close order by calendar_date))[1],sum(volume),jsonb_agg(jsonb_build_object('date',calendar_date,'close',close,'volume',volume) order by calendar_date desc)
  into first_day,oldest_observed,sessions,observations,avg_volume,avg_value,old_close,total_volume,price_history from observed;
  if sessions<>20 or observations<15 or first_day is null or (select count(*) from public.market_calendar where market='NGX' and calendar_date between first_day and p_date-1)<>p_date-first_day or total_volume>9007199254740991 or avg_volume is null or avg_volume<=0 or avg_value<10000000 or avg_value*10000>9007199254740991 then return null;end if;
  select p.close,p.volume into current_close,current_volume from public.market_eod_prices p join public.market_verified_sessions v on v.trade_date=p.trade_date
  where p.market='NGX' and p.currency='NGN' and p.symbol=p_symbol and p.trade_date=p_date and p.close>0 and p.close<=9007199254740991 and p.volume between 1 and 9007199254740991 and p.imported_at<=p_cutoff and v.verified_at<=p_cutoff
    and v.row_count=(select count(*) from public.market_eod_prices all_prices where all_prices.market='NGX' and all_prices.currency='NGN' and all_prices.trade_date=v.trade_date);
  if current_close is null then return null;end if;
  -- Match the application's binary floating-point operations and Math.round
  -- for nonnegative scores, including values immediately below a half.
  momentum:=(current_close::float8-old_close::float8)/old_close::float8*100;
  result:=least(1::float8,greatest(0::float8,(momentum+20)/40))*37.5::float8+least(1::float8,greatest(0::float8,current_volume::float8/avg_volume::float8/2))*15::float8+least(1::float8,greatest(0::float8,avg_value::float8/100000000))*7.5::float8;
  return jsonb_build_object('momentum20Pct',momentum,'momentumStartDate',oldest_observed,'historyObservations',observations,'avgVolume20',avg_volume::float8,'avgDailyValue',avg_value::float8,'volume',current_volume::float8,'priceWeighted',result,'history',price_history);
end $$;
revoke all on function public.forecast_verified_price_facts(text,date,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create or replace function public.forecast_verified_price_parts(p_symbol text,p_date date,p_cutoff timestamptz)
returns double precision language sql stable set search_path='' as $$
 select (public.forecast_verified_price_facts(p_symbol,p_date,p_cutoff)->>'priceWeighted')::float8;
$$;
revoke all on function public.forecast_verified_price_parts(text,date,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;


create or replace function public.forecast_verified_price_score(p_symbol text,p_date date,p_cutoff timestamptz)
returns integer language sql stable set search_path='' as $$
 select floor(public.forecast_verified_price_parts(p_symbol,p_date,p_cutoff)/60*100+0.5)::integer;
$$;
revoke all on function public.forecast_verified_price_score(text,date,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

-- A deliberately conservative subset of URLs accepted by the application's
-- WHATWG URL parser. In particular, a regex that accepts an arbitrary port
-- or authority is not equivalent to new URL() and could validate a bonus the
-- application rejected. Exotic valid URLs fail closed rather than promoting a
-- signal on evidence whose parser semantics differ.
create function public.forecast_safe_evidence_url(p_url text)
returns boolean language sql immutable set search_path='' as $$
 select coalesce(length(p_url)<=2048 and p_url !~ '[^!-~]' and position(chr(92) in p_url)=0 and p_url !~* '^https://[^/?#]*xn--'
   and p_url ~ '^https://([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?[.])+[A-Za-z]{2,63}(:443)?([/?#]|$)',false);
$$;
revoke all on function public.forecast_safe_evidence_url(text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;


-- Reconstruct the news bonus at the frozen cutoff using the same latest-tag,
-- publisher-group and horizon rules as the signal engine.
create function public.forecast_verified_news_evidence(p_symbol text,p_cutoff timestamptz)
returns table(cluster_id uuid,article_id uuid,tag_id uuid,tagged_at timestamptz,direction text,source_id text,source_name text,publisher_group text,source_type text,independence_verified boolean,source_policy_updated_at timestamptz,headline text,url text,published_at timestamptz,sentiment numeric,confidence numeric,impact integer,horizon integer,contribution double precision) language sql stable set search_path='' as $$
 with latest as materialized (
  select a.id as article_id,a.cluster_id,a.source_id,a.headline,a.published_at,a.url,s.name as source_name,s.publisher_group,s.independence_verified,s.source_type,s.score_policy_updated_at as source_policy_updated_at,
   t.id as tag_id,t.created_at,t.sentiment,t.impact,t.horizon,t.confidence,
   (case when t.deterministic_matched_at<=p_cutoff and jsonb_typeof(t.deterministic_tickers)='array' then t.deterministic_tickers else t.tickers end)
    || (case when t.reviewed_ticker_added_at<=p_cutoff and jsonb_typeof(t.reviewed_ticker_additions)='array' then t.reviewed_ticker_additions else '[]'::jsonb end) as tickers
  from public.news_articles a join public.news_sources s on s.id=a.source_id
  join lateral (select * from public.news_tags t where t.article_id=a.id and t.created_at<=p_cutoff order by date_trunc('milliseconds',t.created_at) desc,t.id desc limit 1) t on true
  where a.market='NGX' and a.currency='NGN' and a.published_at between p_cutoff-interval '7 days' and p_cutoff and s.score_policy_updated_at<=p_cutoff
 ), valid as materialized (
  select l.*,j.value->>'direction' direction
  from latest l cross join lateral jsonb_array_elements(case when jsonb_typeof(l.tickers)='array' then l.tickers else '[]'::jsonb end) j(value)
  where l.independence_verified and l.publisher_group is not null and btrim(l.publisher_group)<>''
   and public.forecast_safe_evidence_url(l.url)
   and jsonb_typeof(l.tickers)='array' and jsonb_array_length(l.tickers)<=12
   and not exists(select 1 from jsonb_array_elements(l.tickers) x where jsonb_typeof(x)<>'object' or jsonb_typeof(x->'symbol') is distinct from 'string' or x->>'direction' not in ('up','down','neutral') or x->>'direction' is null)
   and (select count(*) from jsonb_array_elements(l.tickers))=(select count(distinct x->>'symbol') from jsonb_array_elements(l.tickers) x)
   and j.value->>'symbol'=p_symbol and l.confidence>=0.5 and l.confidence<=1 and l.sentiment between -1 and 1 and l.impact between 1 and 5 and l.horizon between 0 and 365
   and (case when l.horizon=0 then (l.published_at at time zone 'Africa/Lagos')::date=(p_cutoff at time zone 'Africa/Lagos')::date else p_cutoff<=l.published_at+make_interval(days=>l.horizon) end)
 ), social_filtered as materialized (
  select v.* from valid v where v.source_type<>'social' or exists(select 1 from valid f where f.cluster_id=v.cluster_id and f.source_type='filing')
 ), groups as materialized (
  select distinct on(cluster_id,publisher_group) cluster_id,publisher_group,article_id,tag_id,created_at,direction,source_id,source_name,source_type,independence_verified,source_policy_updated_at,headline,url,published_at,sentiment,confidence,impact,horizon,
    (case direction when 'up' then 1::float8 when 'down' then -1::float8 else 0::float8 end)*abs(sentiment::float8)*confidence::float8*impact::float8/5 as value
  from social_filtered order by cluster_id,publisher_group,date_trunc('milliseconds',created_at) desc,article_id desc
 )
 select g.cluster_id,g.article_id,g.tag_id,g.created_at,g.direction,g.source_id,g.source_name,g.publisher_group,g.source_type,g.independence_verified,g.source_policy_updated_at,g.headline,g.url,g.published_at,g.sentiment,g.confidence,g.impact,g.horizon,g.value from groups g
 where (select count(*) from groups x where x.cluster_id is not distinct from g.cluster_id)>=2;
$$;
revoke all on function public.forecast_verified_news_evidence(text,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create function public.forecast_verified_news_bonus(p_symbol text,p_cutoff timestamptz)
returns double precision language sql stable set search_path='' as $$
 with qualified as (
  select cluster_id,avg(contribution) value from public.forecast_verified_news_evidence(p_symbol,p_cutoff) group by cluster_id
 ) select case when count(*)=0 then null else (1+avg(value))/2*10 end from qualified;
$$;
revoke all on function public.forecast_verified_news_bonus(text,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;


-- Return the exact attributable fundamental used by the application, so the
-- frozen score retains its source and vintage instead of just a total.
create function public.forecast_verified_fundamental(p_symbol text,p_date date,p_cutoff timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare primary_row jsonb; primary_count integer; raw_fund public.market_fundamental_snapshots; today date:=(p_cutoff at time zone 'Africa/Lagos')::date;
begin
 select count(*),min(value::text)::jsonb into primary_count,primary_row from public.primary_fundamental_projection(p_cutoff) value where value->>'symbol'=p_symbol;
 if primary_count=1 and primary_row->>'status'='accepted' and primary_row->>'provenance'='agent_primary_review'
   -- Version 2 explicitly forbids an actionable dividend yield in the JS
   -- projection, so it cannot provide a complete scoring fundamental.
   and coalesce(primary_row->>'packetVersion','')<>'primary-fundamentals-packet-v2'
   and primary_row->>'identityDigest'~'^[0-9a-f]{64}$' and primary_row->>'packetDigest'~'^[0-9a-f]{64}$'
   and primary_row->>'sessionHash'~'^[0-9a-f]{64}$' and primary_row->>'rowHash'~'^[0-9a-f]{64}$' and primary_row->>'rowSetHash'~'^[0-9a-f]{64}$'
   and primary_row->>'method' in ('primary_marketcap_ttm_ordinary_v1','ttm_attributable_earnings_current_issued_shares_v1')
   and primary_row->>'priceDate'=p_date::text and jsonb_typeof(primary_row->'close')='string' and (primary_row->>'close')::numeric=(select close from public.market_eod_prices where market='NGX' and currency='NGN' and symbol=p_symbol and trade_date=p_date)
   and primary_row->'currentQuote'='true'::jsonb and primary_row->'freshEarnings'='true'::jsonb and primary_row->'peActionable'='true'::jsonb and primary_row->'yieldActionable'='true'::jsonb
   and primary_row->>'pe'~'^(0|[1-9][0-9]{0,23})[.][0-9]{8}$' and primary_row->>'dividendYield'~'^(0|[1-9][0-9]{0,23})[.][0-9]{8}$'
   and (primary_row->>'pe')::numeric>0 and (primary_row->>'pe')::numeric<=1000000 and (primary_row->>'dividendYield')::numeric between 0 and 1000
   and primary_row->>'ttmStart'~'^\d{4}-\d{2}-\d{2}$' and (primary_row->>'ttmStart')::date is not null
   and primary_row->>'ttmEnd'~'^\d{4}-\d{2}-\d{2}$' and (primary_row->>'ttmEnd')::date<=p_date and today-(primary_row->>'ttmEnd')::date<=180
   and (primary_row->>'informationCutoff')::timestamptz<=p_cutoff and (primary_row->>'reviewedAt')::timestamptz<=p_cutoff and (primary_row->>'acceptedAt')::timestamptz<=p_cutoff
   and primary_row->>'sourceUrl' ~ '^https://doclib[.]ngxgroup[.]com/DownloadsContent/[^?#[:space:]]+$'
 then return jsonb_build_object('id',primary_row->>'identityDigest','pe',(primary_row->>'pe')::float8,'dividendYield',(primary_row->>'dividendYield')::float8,'asOf',p_date,'sourceUrl',primary_row->>'sourceUrl','recordedAt',primary_row->>'acceptedAt','provenance','agent_primary_review'); end if;
 select * into raw_fund from public.market_fundamental_snapshots where market='NGX' and currency='NGN' and symbol=p_symbol and as_of<=today and created_at<=p_cutoff order by as_of desc,date_trunc('milliseconds',created_at) desc,id desc limit 1;
 if found and raw_fund.pe>0 and raw_fund.pe<=1000000 and raw_fund.dividend_yield between 0 and 1000 and today-raw_fund.as_of<=180 and public.forecast_safe_evidence_url(raw_fund.source_url)
 then return jsonb_build_object('id',raw_fund.id,'pe',raw_fund.pe,'dividendYield',raw_fund.dividend_yield,'asOf',raw_fund.as_of,'sourceUrl',raw_fund.source_url,'recordedAt',raw_fund.created_at,'provenance','owner_assertion'); end if;
 return null;
exception when data_exception then return null;
end $$;
revoke all on function public.forecast_verified_fundamental(text,date,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

-- Rebuild the full score from stored, cutoff-valid inputs. No caller supplies
-- component weights or a bonus; a changed input invalidates the frozen score.
create function public.forecast_verified_full_score(p_symbol text,p_date date,p_cutoff timestamptz)
returns integer language plpgsql stable set search_path='' as $$
declare price_parts double precision; base_weight double precision:=60; bonus double precision; pe double precision; yield_value double precision; fundamental jsonb; result double precision;
begin
 price_parts:=public.forecast_verified_price_parts(p_symbol,p_date,p_cutoff);
 if price_parts is null then return null; end if;
 fundamental:=public.forecast_verified_fundamental(p_symbol,p_date,p_cutoff);
 if fundamental is not null then pe:=(fundamental->>'pe')::float8;yield_value:=(fundamental->>'dividendYield')::float8;end if;
 if pe is not null and yield_value is not null then
  price_parts:=price_parts+(least(1::float8,greatest(0::float8,(30::float8-pe)/25::float8))+least(1::float8,greatest(0::float8,yield_value/10::float8)))*15::float8;
  base_weight:=90;
 end if;
 bonus:=public.forecast_verified_news_bonus(p_symbol,p_cutoff);
 result:=least(100::float8,price_parts/base_weight*100+coalesce(bonus,0));
 return floor(result+0.5)::integer;
exception when data_exception then return null;
end $$;
revoke all on function public.forecast_verified_full_score(text,date,timestamptz) from public,anon,authenticated,service_role,ai_proposer,auto_approver;


-- Keep the deployed v1 admission function intact while the code deploys.
CREATE FUNCTION public.forecast_reserve_grounded(p_fingerprint text, p_window text, p_snapshot jsonb, p_provider text, p_model text, p_version text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare settings public.llm_settings%rowtype; day public.llm_days%rowtype; maximum bigint; token uuid; current_day date; source jsonb; cutoff timestamptz; sig jsonb; mover jsonb; action jsonb; context jsonb; house jsonb; fundamental jsonb; verified_news_bonus double precision; execution public.paper_execution_policies%rowtype; expected_thresholds jsonb;
begin
 -- The exact same global settings lock is held by all legacy tagging paths.
 select * into settings from public.llm_settings where id for update;
 if not found or public.llm_expire_uncertain() or clock_timestamp()>='2027-01-05T00:00:00Z'::timestamptz or p_version not in ('2026-11-29-claude55','2026-12-05-reviewed') or (p_version='2026-11-29-claude55' and clock_timestamp()>='2026-12-06T00:00:00Z'::timestamptz) then return null;end if;
 if p_fingerprint is null or p_fingerprint !~ '^[a-f0-9]{64}$' or p_window is null or length(p_window) not between 1 and 100 then raise exception 'Invalid report identity';end if;
 if exists(select 1 from public.forecast_attempts where fingerprint=p_fingerprint or trigger_window=p_window) then return null;end if;
 if jsonb_typeof(p_snapshot)<>'object' or (select count(*) from jsonb_object_keys(p_snapshot))<>9 or p_snapshot-array['reportPolicy','signalThresholds','cutoff','sources','signals','movers','knownSymbols','gaps','houseRevision']<>'{}'::jsonb or p_snapshot->>'reportPolicy'<>'grounded-report-v2' then raise exception 'Invalid snapshot';end if;
 if octet_length(p_snapshot::text)>200000 or jsonb_typeof(p_snapshot->'sources')<>'array' or jsonb_array_length(p_snapshot->'sources') not between 1 and 24 or jsonb_typeof(p_snapshot->'signals')<>'array' or jsonb_array_length(p_snapshot->'signals')>20 or jsonb_typeof(p_snapshot->'gaps')<>'array' or jsonb_typeof(p_snapshot->'knownSymbols')<>'array' then raise exception 'Invalid snapshot bounds';end if;
 if jsonb_typeof(p_snapshot->'cutoff') is distinct from 'string' or jsonb_typeof(p_snapshot->'houseRevision') is distinct from 'number' or p_snapshot->>'houseRevision' !~ '^[0-9]{1,9}$' then raise exception 'Invalid snapshot metadata';end if;
 if coalesce((select revision from public.strategy_rule_versions where scope='house' and created_at<=(p_snapshot->>'cutoff')::timestamptz order by revision desc limit 1),0)<>(p_snapshot->>'houseRevision')::integer then raise exception 'Stale house revision';end if;
 if (p_snapshot->>'houseRevision')::integer<>0 and not exists(select 1 from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer and created_at<=(p_snapshot->>'cutoff')::timestamptz) then raise exception 'Unknown house revision';end if;
 if exists(select 1 from jsonb_array_elements(p_snapshot->'knownSymbols') k where jsonb_typeof(k)<>'string' or not exists(select 1 from public.market_instruments where market='NGX' and symbol=k#>>'{}')) or (select count(*) from jsonb_array_elements(p_snapshot->'knownSymbols'))<>(select count(distinct value) from jsonb_array_elements(p_snapshot->'knownSymbols')) then raise exception 'Invalid known universe';end if;
 if (select count(*) from jsonb_array_elements(p_snapshot->'sources'))<>(select count(distinct value->>'id') from jsonb_array_elements(p_snapshot->'sources')) then raise exception 'Duplicate sources';end if;
 cutoff:=(p_snapshot->>'cutoff')::timestamptz;
 if cutoff>clock_timestamp() or cutoff<clock_timestamp()-interval '2 minutes' then raise exception 'Stale snapshot';end if;
 select * into execution from public.paper_execution_policies where effective_date<=(cutoff at time zone 'Africa/Lagos')::date and created_at<=cutoff order by created_at desc,id desc limit 1;
 expected_thresholds:=coalesce(execution.policy->'signalThresholds','{"minScore":60,"minCoverage":80}'::jsonb)||jsonb_build_object('sourceId',execution.id);
 if jsonb_typeof(p_snapshot->'signalThresholds') is distinct from 'object' or p_snapshot->'signalThresholds' is distinct from expected_thresholds or jsonb_typeof(p_snapshot->'signalThresholds'->'minScore') is distinct from 'number' or jsonb_typeof(p_snapshot->'signalThresholds'->'minCoverage') is distinct from 'number' or (p_snapshot->'signalThresholds'->>'minScore')::numeric not between 0 and 100 or (p_snapshot->'signalThresholds'->>'minCoverage')::numeric not between 0 and 100 then raise exception 'Invalid signal thresholds';end if;
 if jsonb_typeof(p_snapshot->'movers') is distinct from 'array' or jsonb_array_length(p_snapshot->'movers')>10 or (select count(*) from jsonb_array_elements(p_snapshot->'movers'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'movers')) then raise exception 'Invalid mover bounds';end if;
 for mover in select value from jsonb_array_elements(p_snapshot->'movers') loop
  if jsonb_typeof(mover) is distinct from 'object' or (select count(*) from jsonb_object_keys(mover))<>4 or mover-array['symbol','tradeDate','price','changePct']<>'{}'::jsonb or not p_snapshot->'knownSymbols' @> jsonb_build_array(mover->'symbol') or jsonb_typeof(mover->'tradeDate') is distinct from 'string' or jsonb_typeof(mover->'price') is distinct from 'number' or jsonb_typeof(mover->'changePct') is distinct from 'number' or (mover->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date or (cutoff at time zone 'Africa/Lagos')::date-(mover->>'tradeDate')::date>32 or not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=mover->>'symbol' and px.trade_date=(mover->>'tradeDate')::date and px.close=(mover->>'price')::numeric and px.change_pct=(mover->>'changePct')::numeric and px.imported_at<=cutoff and vs.verified_at<=cutoff) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(mover->>'tradeDate')::date and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date and vs.verified_at<=cutoff) or exists(select 1 from generate_series((mover->>'tradeDate')::date+1,(cutoff at time zone 'Africa/Lagos')::date,interval '1 day') as calendar_day(d) left join public.market_calendar c on c.market='NGX' and c.calendar_date=calendar_day.d::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(mover->>'tradeDate')::date and calendar_date<=(cutoff at time zone 'Africa/Lagos')::date)>1 then raise exception 'Unverified mover';end if;
  if (mover->>'tradeDate')::date is distinct from public.forecast_due_session(cutoff) then raise exception 'Unverified mover';end if;
 end loop;
 for source in select value from jsonb_array_elements(p_snapshot->'sources') loop
  if jsonb_typeof(source)<>'object' or (select count(*) from jsonb_object_keys(source))<>7 or source-array['id','headline','summary','url','sourceName','publishedAt','impact']<>'{}'::jsonb or not exists(
   select 1 from public.news_articles a join public.news_sources s on s.id=a.source_id join lateral(select t.* from public.news_tags t where t.article_id=a.id and t.created_at<=cutoff order by t.created_at desc,t.id desc limit 1)t on true
   where a.id::text=source->>'id' and a.headline=source->>'headline' and a.url=source->>'url' and s.name=source->>'sourceName' and s.score_policy_updated_at<=cutoff and a.published_at=(source->>'publishedAt')::timestamptz and a.published_at<=cutoff and a.published_at>=cutoff-interval '24 hours' and t.summary=source->>'summary' and t.impact=(source->>'impact')::integer and t.impact between 1 and 5 and a.market='NGX' and a.currency='NGN'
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
 if jsonb_array_length(p_snapshot->'gaps')>8 or not (p_snapshot->'gaps') @> jsonb_build_array('Company financial evidence is incomplete for long-term investment research.') or exists(select 1 from jsonb_array_elements(p_snapshot->'gaps') g where jsonb_typeof(g)<>'string' or length(g#>>'{}') not between 1 and 250) then raise exception 'Invalid data-gap projection';end if;
 select coalesce((select rules from public.strategy_rule_versions where scope='house' and revision=(p_snapshot->>'houseRevision')::integer),jsonb_build_object('stopPct',10,'target1Pct',15,'target2Pct',30)) into house;
 -- Only the explicit frozen public projection is accepted. No private account
 -- or arbitrary model-supplied amounts can hide in this durable snapshot.
 if (select count(*) from jsonb_array_elements(p_snapshot->'signals'))<>(select count(distinct value->>'symbol') from jsonb_array_elements(p_snapshot->'signals')) then raise exception 'Duplicate signals';end if;
 for sig in select value from jsonb_array_elements(p_snapshot->'signals') loop
  if jsonb_typeof(sig) is distinct from 'object' or (select count(*) from jsonb_object_keys(sig))<>15 or sig-array['symbol','eligible','evidence','score','priceFacts','scoreFundamental','scoreNewsBonus','scoreNews','levels','tradeDate','price','changePct','policyVersion','allowedActions','positionContext']<>'{}'::jsonb then raise exception 'Invalid signal shape';end if;
  if jsonb_typeof(sig->'symbol') is distinct from 'string' or not p_snapshot->'knownSymbols' @> jsonb_build_array(sig->'symbol') or jsonb_typeof(sig->'eligible') is distinct from 'boolean' or jsonb_typeof(sig->'evidence') is distinct from 'array' or jsonb_typeof(sig->'allowedActions') is distinct from 'array' or jsonb_typeof(sig->'positionContext') is distinct from 'array' or jsonb_array_length(sig->'allowedActions')>4 or jsonb_typeof(sig->'policyVersion') is distinct from 'string' or length(sig->>'policyVersion') not between 1 and 100 or jsonb_typeof(sig->'tradeDate') is distinct from 'string' or (sig->>'tradeDate')::date>(cutoff at time zone 'Africa/Lagos')::date then raise exception 'Invalid signal metadata';end if;
  if jsonb_typeof(sig->'score') not in ('number','null') or jsonb_typeof(sig->'price') not in ('number','null') or (sig->'score'<>'null'::jsonb and ((sig->>'score')::numeric not between 0 and 100 or (sig->>'score')::numeric<>floor((sig->>'score')::numeric))) then raise exception 'Invalid frozen numerical facts';end if;
  if sig->'price'<>'null'::jsonb and ((cutoff at time zone 'Africa/Lagos')::date-(sig->>'tradeDate')::date>32 or not exists(select 1 from public.market_eod_prices px join public.market_verified_sessions vs on vs.trade_date=px.trade_date join public.market_calendar c on c.market=px.market and c.calendar_date=px.trade_date and c.is_trading_day where px.market='NGX' and px.currency='NGN' and px.symbol=sig->>'symbol' and px.trade_date=(sig->>'tradeDate')::date and px.close=(sig->>'price')::numeric and px.close>0 and px.imported_at<=cutoff and vs.verified_at<=cutoff) or exists(select 1 from public.market_verified_sessions vs where vs.trade_date>(sig->>'tradeDate')::date and vs.trade_date<=(cutoff at time zone 'Africa/Lagos')::date and vs.verified_at<=cutoff) or exists(select 1 from generate_series((sig->>'tradeDate')::date+1,(cutoff at time zone 'Africa/Lagos')::date,interval '1 day') as calendar_day(d) left join public.market_calendar c on c.market='NGX' and c.calendar_date=calendar_day.d::date where c.calendar_date is null) or (select count(*) from public.market_calendar where market='NGX' and is_trading_day and calendar_date>(sig->>'tradeDate')::date and calendar_date<=(cutoff at time zone 'Africa/Lagos')::date)>1) then raise exception 'Unverified frozen price';end if;
  if jsonb_typeof(sig->'changePct') not in ('number','null') or (sig->'changePct'<>'null'::jsonb and (sig->'price'='null'::jsonb or not exists(select 1 from public.market_eod_prices where market='NGX' and currency='NGN' and symbol=sig->>'symbol' and trade_date=(sig->>'tradeDate')::date and change_pct=(sig->>'changePct')::numeric and imported_at<=cutoff))) then raise exception 'Unverified frozen price change';end if;
  if jsonb_typeof(sig->'levels') is distinct from 'null' then
   if sig->'price'='null'::jsonb or jsonb_typeof(sig->'levels') is distinct from 'object' or (select count(*) from jsonb_object_keys(sig->'levels'))<>5 or (sig->'levels')-array['entry','stop','target1','target2','rulesRevision']<>'{}'::jsonb or exists(select 1 from jsonb_each(sig->'levels') e where jsonb_typeof(e.value)<>'number') then raise exception 'Invalid frozen level shape';end if;
   if (sig->'levels'->>'entry')::numeric<>(sig->>'price')::numeric or (sig->'levels'->>'rulesRevision')::integer<>(p_snapshot->>'houseRevision')::integer or (sig->'levels'->>'stop')::numeric<>trunc((sig->>'price')::numeric*(1-(house->>'stopPct')::numeric/100),4) or (sig->'levels'->>'target1')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target1Pct')::numeric/100),4) or (sig->'levels'->>'target2')::numeric<>trunc((sig->>'price')::numeric*(1+(house->>'target2Pct')::numeric/100),4) then raise exception 'Unsupported frozen numerical level';end if;
  end if;
  if (sig->>'eligible')::boolean is distinct from (jsonb_array_length(sig->'allowedActions')>0) then raise exception 'Invalid action eligibility';end if;
  -- Ranked non-actionable context is sent to the model too; stale data must
  -- not become a current-looking score or quote merely because no action was
  -- authorized for the symbol.
  if ((sig->>'eligible')::boolean or sig->'score'<>'null'::jsonb or sig->'price'<>'null'::jsonb) and (
    (select count(*) from public.market_calendar where market='NGX' and calendar_date between (sig->>'tradeDate')::date and (cutoff at time zone 'Africa/Lagos')::date)<>(cutoff at time zone 'Africa/Lagos')::date-(sig->>'tradeDate')::date+1
    or (sig->>'tradeDate')::date is distinct from public.forecast_due_session(cutoff)
  ) then raise exception 'Stale snapshot';end if;
  if (sig->>'eligible')::boolean and (jsonb_typeof(sig->'price') is distinct from 'number' or not sig->'evidence' @> jsonb_build_array('ngx-eod:'||(sig->>'tradeDate'))) then raise exception 'Incomplete action evidence';end if;
  if (sig->'score'='null'::jsonb and sig->'priceFacts'<>'null'::jsonb) or (sig->'score'<>'null'::jsonb and sig->'priceFacts' is distinct from public.forecast_verified_price_facts(sig->>'symbol',(sig->>'tradeDate')::date,cutoff)) then raise exception 'Unverified signal price facts';end if;
  fundamental:=case when sig->'score'='null'::jsonb then null else public.forecast_verified_fundamental(sig->>'symbol',(sig->>'tradeDate')::date,cutoff) end;
  if (fundamental is null and sig->'scoreFundamental'<>'null'::jsonb) or (fundamental is not null and (jsonb_typeof(sig->'scoreFundamental') is distinct from 'object' or (select count(*) from jsonb_object_keys(sig->'scoreFundamental'))<>7 or (sig->'scoreFundamental')-array['id','pe','dividendYield','asOf','sourceUrl','recordedAt','provenance']<>'{}'::jsonb or (sig->'scoreFundamental')-array['recordedAt'] is distinct from fundamental-array['recordedAt'] or (sig->'scoreFundamental'->>'recordedAt')::timestamptz is distinct from (fundamental->>'recordedAt')::timestamptz)) then raise exception 'Unverified signal fundamental';end if;
  if sig->'score'<>'null'::jsonb and public.forecast_verified_full_score(sig->>'symbol',(sig->>'tradeDate')::date,cutoff) is distinct from (sig->>'score')::integer then raise exception 'Unverified signal score';end if;
  verified_news_bonus:=case when sig->'score'='null'::jsonb then null else public.forecast_verified_news_bonus(sig->>'symbol',cutoff) end;
  if (verified_news_bonus is null and sig->'scoreNewsBonus'<>'null'::jsonb) or (verified_news_bonus is not null and (jsonb_typeof(sig->'scoreNewsBonus') is distinct from 'number' or abs((sig->>'scoreNewsBonus')::float8-verified_news_bonus)>1e-12)) then raise exception 'Unverified signal news evidence';end if;
  -- Freeze the exact seven-day scoring evidence separately from the report's
  -- last-24-hour prompt sources. Reconstruct contributors at the cutoff and
  -- reject omitted, substituted, duplicated or later-corrected tags.
  if jsonb_typeof(sig->'scoreNews') is distinct from 'array' or jsonb_array_length(sig->'scoreNews')>64 or
    (sig->'score'='null'::jsonb and sig->'scoreNews'<>'[]'::jsonb) or
    (sig->'score'<>'null'::jsonb and exists(
      with expected as materialized (select * from public.forecast_verified_news_evidence(sig->>'symbol',cutoff)),
      actual as materialized (select value as n from jsonb_array_elements(sig->'scoreNews'))
      select 1 where (select count(*) from actual)<>(select count(*) from expected)
       or (select count(*) from actual)<>(select count(distinct n->>'articleId') from actual)
       or exists(select 1 from actual a where jsonb_typeof(a.n)<>'object' or (select count(*) from jsonb_object_keys(a.n))<>18 or a.n-array['articleId','tagId','taggedAt','direction','clusterId','sourceId','sourceName','publisherGroup','sourceType','independenceVerified','sourcePolicyUpdatedAt','headline','url','publishedAt','sentiment','confidence','impact','horizon']<>'{}'::jsonb or jsonb_typeof(a.n->'articleId') is distinct from 'string' or jsonb_typeof(a.n->'tagId') is distinct from 'string' or jsonb_typeof(a.n->'taggedAt') is distinct from 'string' or jsonb_typeof(a.n->'direction') is distinct from 'string' or jsonb_typeof(a.n->'independenceVerified') is distinct from 'boolean' or jsonb_typeof(a.n->'sentiment') is distinct from 'number' or jsonb_typeof(a.n->'confidence') is distinct from 'number' or jsonb_typeof(a.n->'impact') is distinct from 'number' or jsonb_typeof(a.n->'horizon') is distinct from 'number' or not exists(select 1 from expected e where e.article_id::text=a.n->>'articleId' and e.tag_id::text=a.n->>'tagId' and e.tagged_at=(a.n->>'taggedAt')::timestamptz and e.direction=a.n->>'direction' and e.cluster_id::text=a.n->>'clusterId' and e.source_id=a.n->>'sourceId' and e.source_name=a.n->>'sourceName' and e.publisher_group=a.n->>'publisherGroup' and e.source_type=a.n->>'sourceType' and e.independence_verified=(a.n->>'independenceVerified')::boolean and e.source_policy_updated_at=(a.n->>'sourcePolicyUpdatedAt')::timestamptz and e.headline=a.n->>'headline' and e.url=a.n->>'url' and e.published_at=(a.n->>'publishedAt')::timestamptz and e.sentiment=(a.n->>'sentiment')::numeric and e.confidence=(a.n->>'confidence')::numeric and e.impact=(a.n->>'impact')::integer and e.horizon=(a.n->>'horizon')::integer))
    )) then raise exception 'Unverified signal news evidence';end if;
  if exists(select 1 from jsonb_array_elements(sig->'evidence') e where jsonb_typeof(e)<>'string' or not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') src where src->'id'=e)) then raise exception 'Unknown signal evidence';end if;
  for action in select value from jsonb_array_elements(sig->'allowedActions') loop
   if jsonb_typeof(action)<>'string' or action#>>'{}' not in ('buyNow','trim','sellWatch','hold') then raise exception 'Unsupported action';end if;
   if action='"buyNow"'::jsonb and (coalesce(house->'pauseNewTrades','false'::jsonb)<>'false'::jsonb or jsonb_typeof(sig->'score') is distinct from 'number' or (sig->>'score')::numeric<(p_snapshot->'signalThresholds'->>'minScore')::numeric or jsonb_typeof(sig->'levels') is distinct from 'object') then raise exception 'Incomplete buy signal';end if;
   if action<>'"buyNow"'::jsonb and not exists(select 1 from jsonb_array_elements(sig->'positionContext') pos where pos->'action'=action) then raise exception 'Missing shared position context';end if;
  end loop;
  for context in select value from jsonb_array_elements(sig->'positionContext') loop
   if jsonb_typeof(context)<>'object' or (select count(*) from jsonb_object_keys(context))<>4 or context-array['symbol','action','opportunityId','reason']<>'{}'::jsonb or context->'symbol'<>sig->'symbol' or not exists(select 1 from jsonb_array_elements(public.paper_shared_report_inputs()) actual where actual=context) then raise exception 'Invalid shared position context';end if;
  end loop;
 end loop;
 maximum:=public.forecast_cost_micro(p_provider,p_model,100000,6000,0);
 if maximum>300000 then raise exception 'Report reservation exceeds bounded budget';end if;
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
revoke all on function public.forecast_reserve_grounded(text,text,jsonb,text,text,text) from public,anon,authenticated,service_role,ai_proposer,auto_approver;
grant execute on function public.forecast_reserve_grounded(text,text,jsonb,text,text,text) to service_role;

create function public.forecast_safe_attribution_text(p_text text,p_max integer) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(octet_length(p_text) between 1 and p_max and btrim(p_text)=p_text and not exists(
  select 1 from generate_series(1,char_length(p_text)) i where ascii(substr(p_text,i,1)) between 0 and 31 or ascii(substr(p_text,i,1)) between 127 and 159 or ascii(substr(p_text,i,1)) between 8203 and 8207 or ascii(substr(p_text,i,1)) between 8234 and 8238 or ascii(substr(p_text,i,1)) between 8288 and 8303 or ascii(substr(p_text,i,1))=65279 or substr(p_text,i,1) in ('<','>')
 ),false);
$$;
revoke all on function public.forecast_safe_attribution_text(text,integer) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

-- A model chooses from fixed, previously qualified facts; it cannot submit
-- prose, numeric assertions, unsupported sources or a private position.
-- The application renders these selections from the immutable snapshot.
create function public.forecast_validate_grounded(p_content jsonb,p_snapshot jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare item jsonb; signal jsonb; driver jsonb;
begin
 if jsonb_typeof(p_content) is distinct from 'object' or octet_length(p_content::text)>12000 or (select count(*) from jsonb_object_keys(p_content))<>2 or p_content-array['headlineSourceId','selections']<>'{}'::jsonb or jsonb_typeof(p_content->'headlineSourceId') is distinct from 'string' or jsonb_typeof(p_content->'selections') is distinct from 'array' or jsonb_array_length(p_content->'selections')>20 then return false;end if;
 if not exists(select 1 from jsonb_array_elements(p_snapshot->'sources') s where s->'id'=p_content->'headlineSourceId' and s->>'id'~'^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$' and public.forecast_safe_attribution_text(s->>'headline',240) and public.forecast_safe_attribution_text(s->>'sourceName',100) and length(s->>'publishedAt')<=40 and (s->>'publishedAt')::timestamptz<=(p_snapshot->>'cutoff')::timestamptz and (s->>'id' like 'ngx-eod:%' or (s->>'publishedAt')::timestamptz>=(p_snapshot->>'cutoff')::timestamptz-interval '24 hours')) then return false;end if;
 if (select count(*) from jsonb_array_elements(p_content->'selections'))<>(select count(distinct (value->>'symbol',value->>'action')) from jsonb_array_elements(p_content->'selections')) then return false;end if;
 for item in select value from jsonb_array_elements(p_content->'selections') loop
  if jsonb_typeof(item) is distinct from 'object' or (select count(*) from jsonb_object_keys(item))<>5 or item-array['symbol','action','drivers','scenarioFocus','sourceId']<>'{}'::jsonb or jsonb_typeof(item->'symbol') is distinct from 'string' or jsonb_typeof(item->'action') is distinct from 'string' or item->>'action' not in ('buyNow','trim','sellWatch','hold') or jsonb_typeof(item->'drivers') is distinct from 'array' or jsonb_array_length(item->'drivers')>5 or jsonb_typeof(item->'scenarioFocus') is distinct from 'string' or item->>'scenarioFocus' not in ('balanced','upside','downside') or jsonb_typeof(item->'sourceId') not in ('null','string') then return false;end if;
  if (select count(*) from jsonb_array_elements(item->'drivers'))<>(select count(distinct value) from jsonb_array_elements(item->'drivers')) then return false;end if;
  for driver in select value from jsonb_array_elements(item->'drivers') loop
   if jsonb_typeof(driver) is distinct from 'string' or driver#>>'{}' not in ('momentum','volume','liquidity','score','news') then return false;end if;
  end loop;
  select value into signal from jsonb_array_elements(p_snapshot->'signals') where value->>'symbol'=item->>'symbol';
  if signal is null or signal->'eligible' is distinct from 'true'::jsonb or not signal->'allowedActions' @> jsonb_build_array(item->>'action') or jsonb_typeof(signal->'price') is distinct from 'number' or (item->>'action'='buyNow' and (jsonb_typeof(signal->'levels') is distinct from 'object' or jsonb_typeof(signal->'priceFacts') is distinct from 'object' or jsonb_typeof(signal->'score') is distinct from 'number')) or (jsonb_array_length(item->'drivers')>0 and jsonb_typeof(signal->'priceFacts') is distinct from 'object') or (jsonb_array_length(item->'drivers')=0 and jsonb_typeof(signal->'priceFacts')='object') then return false;end if;
  if item->'drivers' @> '["news"]'::jsonb and (jsonb_typeof(signal->'scoreNewsBonus') is distinct from 'number' or jsonb_typeof(signal->'scoreNews') is distinct from 'array' or jsonb_array_length(signal->'scoreNews')=0) then return false;end if;
  if jsonb_typeof(signal->'priceFacts')='object' and not (item->'drivers' ?| array['momentum','volume','liquidity']) then return false;end if;
  if item->'sourceId'<>'null'::jsonb and (not item->'drivers' @> '["news"]'::jsonb or not exists(select 1 from (select n from jsonb_array_elements(signal->'scoreNews') with ordinality entries(n,ord) where n->>'articleId'~'^[A-Za-z0-9][A-Za-z0-9._:-]{0,95}$' and public.forecast_safe_attribution_text(n->>'headline',240) and public.forecast_safe_attribution_text(n->>'sourceName',100) and (n->>'publishedAt')::timestamptz between (p_snapshot->>'cutoff')::timestamptz-interval '24 hours' and (p_snapshot->>'cutoff')::timestamptz order by ord limit 2) sample where sample.n->'articleId'=item->'sourceId')) then return false;end if;
  if item->>'action'<>'buyNow' and not exists(select 1 from jsonb_array_elements(signal->'positionContext') pos where pos->>'symbol'=item->>'symbol' and pos->>'action'=item->>'action' and exists(select 1 from jsonb_array_elements(public.paper_shared_report_inputs()) actual where actual=pos)) then return false;end if;
 end loop;
 return true;
exception when others then return false;
end $$;
revoke all on function public.forecast_validate_grounded(jsonb,jsonb) from public,anon,authenticated,service_role,ai_proposer,auto_approver;

create or replace function public.forecast_validate(p_content jsonb,p_snapshot jsonb) returns boolean
language plpgsql stable set search_path='' as $$
declare section text; row jsonb; citation jsonb; symbol text; expected integer; numeric_signal jsonb;
begin
 if p_snapshot->>'reportPolicy'='grounded-report-v2' then return public.forecast_validate_grounded(p_content,p_snapshot);end if;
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

-- Permit the additional immutable content version without rewriting reports.
alter table public.forecast_reports drop constraint forecast_reports_policy_version_check;
alter table public.forecast_reports add constraint forecast_reports_policy_version_check check (policy_version in ('cited-report-v1','grounded-report-v2'));

-- Preserve the v1 path for in-flight jobs and historical reports.
create or replace function public.forecast_settle_checked(p_reservation uuid,p_input integer,p_output integer,p_cached integer,p_request text,p_content jsonb,p_rejection text) returns boolean
language plpgsql security definer set search_path='' as $$
declare r public.llm_reservations%rowtype; a public.forecast_attempts%rowtype; actual bigint; valid boolean; reason text; failure_alert uuid;
begin
 if p_rejection is not null and p_rejection not in ('provider_refusal','provider_limit','provider_shape','json','schema','text','citation','ticker','action','dataset','unclassified') then raise exception 'Invalid Forecast rejection code';end if;
 if p_content is not null and p_rejection is not null then raise exception 'Conflicting Forecast settlement';end if;
 perform 1 from public.llm_settings where id for update;
 select * into r from public.llm_reservations where id=p_reservation and purpose='report' for update;
 if not found then raise exception 'Unknown report reservation';end if;
 if r.state='settled' then return false;end if;
 actual:=public.forecast_cost_micro(r.provider,r.model,p_input,p_output,p_cached);
 if p_output>r.max_output_tokens or actual>r.maximum_micro or p_request is null or p_request !~ '^[A-Za-z0-9_.:-]{1,200}$' then raise exception 'Unmeasurable report usage';end if;
 select * into a from public.forecast_attempts where reservation_id=r.id;
 if not found then raise exception 'Missing attempt fence';end if;
 insert into public.llm_usage_ledger(reservation_id,input_tokens,output_tokens,cached_tokens,cost_micro,provider_request_id) values(r.id,p_input,p_output,p_cached,actual,p_request);
 update public.llm_days set reserved_micro=reserved_micro-r.maximum_micro,committed_micro=committed_micro+actual where wat_day=r.wat_day;
 update public.llm_reservations set state='settled' where id=r.id;
 -- Once legacy admission is revoked, settle measured in-flight usage but do
 -- not publish new reports under the old free-text validator.
 valid:=r.state='reserved' and r.lease_expires_at>clock_timestamp() and (a.snapshot->>'reportPolicy'='grounded-report-v2' or has_function_privilege('service_role','public.forecast_reserve(text,text,jsonb,text,text,text)','execute')) and public.forecast_validate(p_content,a.snapshot);
 if valid then
  insert into public.forecast_reports(attempt_id,reservation_id,trigger,snapshot,content,provider,model,policy_version) values(a.id,r.id,a.trigger_window,a.snapshot,p_content,r.provider,r.model,case when a.snapshot->>'reportPolicy'='grounded-report-v2' then 'grounded-report-v2' else 'cited-report-v1' end);
  perform public.forecast_record_status('A cited report was published from stored evidence.');
  reason:='published';
  -- Only failures older than this admitted attempt can be recovered. Keep all
  -- history and unrelated/newer job failures, including concurrent attempts.
  update public.app_operational_alerts alert set resolved_at=clock_timestamp()
  where alert.kind='job_failed' and alert.resolved_at is null and alert.created_at<a.created_at
   and (alert.detail='Forecast output failed validation or publication fencing. No model text was retained.'
     or exists(select 1 from public.forecast_attempt_diagnostics d where d.alert_id=alert.id and d.reason<>'published'));

 else
  reason:=case when r.state<>'reserved' or r.lease_expires_at<=clock_timestamp() then 'publication_fence'
    when p_content is not null then 'sql_validation' else coalesce(p_rejection,'unclassified') end;
  perform public.forecast_record_status('Forecast did not publish: '||reason||'. The attempt remains consumed.');
  begin
   insert into public.app_operational_alerts(kind,detail) values('job_failed','Forecast output rejected: '||reason||'. No model text was retained.') returning id into failure_alert;
  exception when others then raise warning 'Forecast validation alert unavailable';end;
 end if;
 insert into public.forecast_attempt_diagnostics(reservation_id,reason,alert_id) values(r.id,reason,failure_alert);
 return valid;
end $$;

notify pgrst,'reload schema';
