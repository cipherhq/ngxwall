-- Wall-only, coherent stored-data read. Never changes the shared job/Screener universe.
create function public.market_wall_heatmap() returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare ref jsonb; day date:=(statement_timestamp()at time zone'Africa/Lagos')::date;
 session_date date; rows jsonb; coverage jsonb; calendar jsonb;
begin
 if (select count(*)from public.market_instruments where market='NGX'and currency='NGN')>2000 then
  return jsonb_build_object('verified',false,'today',day,'session',null,'current','[]'::jsonb,'coverage','[]'::jsonb,'calendar','[]'::jsonb);
 end if;
 -- Preserve dated registry coverage even when current proof is unavailable.
 select coalesce(jsonb_agg(jsonb_build_object('symbol',i.symbol,'name',i.name,
  'market',i.market,'currency',i.currency,'trade_date',p.trade_date,'close',p.close::text)order by i.symbol),'[]'::jsonb)
 into coverage from public.market_instruments i left join lateral (
  select x.trade_date,x.close from public.market_eod_prices x where x.market=i.market
   and x.symbol=i.symbol and x.currency='NGN'and x.trade_date<=day order by x.trade_date desc limit 1
 )p on true where i.market='NGX'and i.currency='NGN';
 select coalesce(jsonb_agg(jsonb_build_object('calendar_date',calendar_date,'is_trading_day',is_trading_day)order by calendar_date),'[]'::jsonb)
 into calendar from public.market_calendar where market='NGX'and calendar_date between day-32 and day;
 -- This STABLE, SELECT-only helper binds full canonical identity sets, not counts alone.
 ref:=public.news_tag_current_reference();
 if ref is not null then session_date:=(ref->>'as_of')::date;end if;
 if ref is null or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=session_date and is_trading_day)
 or (select count(*)from public.market_eod_prices where market='NGX'and trade_date=session_date)<>(ref->>'row_count')::integer
 or exists(select 1 from public.market_eod_prices p where p.market='NGX'and p.trade_date=session_date
  and(p.currency<>'NGN'or p.source_url is distinct from ref->>'source_url'or not(p.close>0 and p.close<=9007199254740991)))then
  return jsonb_build_object('verified',false,'today',day,'session',null,'current','[]'::jsonb,'coverage',coverage,'calendar',calendar);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('symbol',s.symbol,'name',i.name,'market',s.market,'currency',s.currency,
  'trade_date',s.trade_date,'close',s.close::text,'market_cap',s.market_cap::text,'change_pct',s.change_pct::text,
  'sector',case when e.name=i.name and e.source_url=ref->>'source_url'and e.body_sha256=ref->>'body_sha256'
    and e.mapping_version='ngx-official-sections-v1'and i.sector_report_date=session_date
    and i.sector_source_url=e.source_url and i.sector_source_sha256=e.body_sha256 and i.sector_mapping_version=e.mapping_version
    and i.sector=e.sector and e.sector in('Banking','Telecom','Oil & gas','Industrial goods','Consumer goods','Agriculture','Insurance','Financial services','Healthcare','Real estate')then e.sector end,
  'sector_evidence',case when e.name=i.name and e.source_url=ref->>'source_url'and e.body_sha256=ref->>'body_sha256'
    and e.mapping_version='ngx-official-sections-v1'and i.sector_report_date=session_date
    and i.sector_source_url=e.source_url and i.sector_source_sha256=e.body_sha256 and i.sector_mapping_version=e.mapping_version
    and i.sector=e.sector then jsonb_build_object('date',e.trade_date,'url',e.source_url,'sha',e.body_sha256,'version',e.mapping_version)end
 )order by s.symbol),'[]'::jsonb)into rows
 from public.market_eod_summary(session_date)s join public.market_instruments i on i.market=s.market and i.symbol=s.symbol and i.currency=s.currency
 left join public.market_sector_evidence e on e.trade_date=session_date and e.symbol=s.symbol
 where s.market='NGX'and s.currency='NGN'and s.trade_date=session_date;
 if jsonb_array_length(rows)<>(ref->>'row_count')::integer then
  return jsonb_build_object('verified',false,'today',day,'session',null,'current','[]'::jsonb,'coverage',coverage,'calendar',calendar);
 end if;
 select coalesce(jsonb_agg(x order by x->>'symbol'),'[]'::jsonb)into coverage
 from jsonb_array_elements(coverage)x where not exists(select 1 from jsonb_array_elements(ref->'instruments')i where i->>'symbol'=x->>'symbol');
 return jsonb_build_object('verified',true,'today',day,'session',ref,'current',rows,'coverage',coverage,'calendar',calendar);
end $$;
revoke all on function public.market_wall_heatmap() from public,anon,authenticated,ai_proposer,auto_approver;
grant execute on function public.market_wall_heatmap() to service_role;
