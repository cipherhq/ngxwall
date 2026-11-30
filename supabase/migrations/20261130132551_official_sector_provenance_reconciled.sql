-- Append-only official classification evidence; all Data API roles remain closed.
create table public.market_sector_evidence (
 trade_date date not null references public.market_verified_sessions(trade_date),
 symbol text not null, name text not null, source_parent text, source_subsection text,
 sector text, source_url text not null, body_sha256 text not null check(body_sha256~'^[0-9a-f]{64}$'),
 mapping_version text not null check(mapping_version='ngx-official-sections-v1'),
 recorded_at timestamptz not null default clock_timestamp(), primary key(trade_date,symbol),
 check(char_length(symbol) between 1 and 20), check(char_length(name) between 1 and 300)
);
alter table public.market_sector_evidence enable row level security;
revoke all on public.market_sector_evidence from public,anon,authenticated,service_role;
grant select on public.market_sector_evidence to service_role;
create function public.market_reject_sector_mutation() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Sector evidence is append only'; end $$;
revoke all on function public.market_reject_sector_mutation() from public,anon,authenticated,service_role;
create trigger market_sector_evidence_immutable before update or delete on public.market_sector_evidence for each row execute function public.market_reject_sector_mutation();
alter table public.market_instruments add column sector_report_date date,
 add column sector_source_url text, add column sector_source_sha256 text,
 add column sector_mapping_version text;

create function public.market_official_sector(p_parent text,p_subsection text) returns text
language sql immutable set search_path='' as $$
 select case
 when p_parent='FINANCIAL SERVICES' and p_subsection in('BANKING','MICRO-FINANCE BANKS') then 'Banking'
 when p_parent='FINANCIAL SERVICES' and p_subsection in('OTHER FINANCIAL INSTITUTIONS','MORTGAGE CARRIERS, BROKERS AND SERVICES','MORTGAGE CARRIERS,BROKERS AND SERVICES') then 'Financial services'
 when p_parent='FINANCIAL SERVICES' and p_subsection='INSURANCE CARRIERS, BROKERS AND SERVICES' then 'Insurance'
 when p_parent='ICT' and p_subsection='TELECOMMUNICATIONS SERVICES' then 'Telecom'
 when p_parent='CONSTRUCTION/REAL ESTATE' and p_subsection in('REAL ESTATE DEVELOPMENT','REAL ESTATE INVESTMENT TRUSTS (REITS)') then 'Real estate'
 when p_parent='AGRICULTURE' and p_subsection in('CROP PRODUCTION','LIVESTOCK/ANIMAL SPECIALTIES') then 'Agriculture'
 when p_parent='CONSUMER GOODS' and p_subsection in('BEVERAGES--BREWERS/DISTILLERS','FOOD PRODUCTS','FOOD PRODUCTS--DIVERSIFIED','HOUSEHOLD DURABLES','PERSONAL/HOUSEHOLD PRODUCTS') then 'Consumer goods'
 when p_parent='INDUSTRIAL GOODS' and p_subsection in('BUILDING MATERIALS','ELECTRONIC AND ELECTRICAL PRODUCTS','PACKAGING/CONTAINERS') then 'Industrial goods'
 when p_parent='HEALTHCARE' and p_subsection in('HEALTHCARE PROVIDERS','MEDICAL SUPPLIES','PHARMACEUTICALS') then 'Healthcare'
 when p_parent='OIL AND GAS' and p_subsection in('EXPLORATION AND PRODUCTION','ENERGY EQUIPMENT AND SERVICES','INTEGRATED OIL AND GAS SERVICES','PETROLEUM AND PETROLEUM PRODUCTS') then 'Oil & gas'
 end;
$$;
revoke all on function public.market_official_sector(text,text) from public,anon,authenticated,service_role;

create function public.market_apply_sector_evidence(p_date date,p_sha text,p_records jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare manifest public.market_verified_sessions; item jsonb; ids jsonb; n integer;
begin
 -- Prevent a new complete session or concurrent canonical metadata change from
 -- racing the latest-only check. No price/identity/history mutation occurs here.
 lock table public.market_instruments in share row exclusive mode;
 lock table public.market_eod_prices in share mode;
 lock table public.market_verified_sessions in share mode;
 select * into manifest from public.market_verified_sessions where trade_date=p_date;
 if manifest.trade_date is null or p_date is distinct from (select max(trade_date)from public.market_verified_sessions)
 or p_date is distinct from (select max(trade_date)from public.market_eod_prices where market='NGX'and currency='NGN')
 or manifest.source_url is distinct from 'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(p_date,'DD-MM-YYYY')||'.pdf'
 or p_date>(clock_timestamp()at time zone'Africa/Lagos')::date or p_sha is distinct from manifest.body_sha256
 or not exists(select 1 from public.market_calendar where market='NGX'and calendar_date=p_date and is_trading_day)
 or manifest.row_count<>(select count(*)from public.market_eod_prices where market='NGX'and currency='NGN'and trade_date=p_date)
 or not exists(select 1 from public.market_document_cache c where c.source_url=manifest.source_url and c.body_sha256=p_sha and encode(sha256(decode(c.body_base64,'base64')),'hex')=p_sha)
 then raise exception 'Latest verified sector source unavailable'; end if;
 if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records)<>manifest.row_count then raise exception 'Incomplete sector universe'; end if;
 select jsonb_agg(jsonb_build_object('symbol',x->>'symbol','name',x->>'name')order by x->>'symbol')into ids from jsonb_array_elements(p_records)x;
 if ids is distinct from manifest.identities or (select count(distinct x->>'symbol')from jsonb_array_elements(p_records)x)<>manifest.row_count then raise exception 'Sector identity mismatch'; end if;
 for item in select value from jsonb_array_elements(p_records)loop
  if jsonb_typeof(item) is distinct from 'object' or (item-'symbol'-'name'-'parent'-'subsection'-'sector')<>'{}'::jsonb
   or not(item ?& array['symbol','name','parent','subsection','sector'])
   or jsonb_typeof(item->'symbol')<>'string' or jsonb_typeof(item->'name')<>'string'
   or jsonb_typeof(item->'parent')not in('string','null') or jsonb_typeof(item->'subsection')not in('string','null') or jsonb_typeof(item->'sector')not in('string','null')
   or item->>'sector' is distinct from public.market_official_sector(item->>'parent',item->>'subsection')
   or length(coalesce(item->>'parent',''))>100 or length(coalesce(item->>'subsection',''))>150
   or not exists(select 1 from public.market_instruments i where i.market='NGX'and i.currency='NGN'and i.symbol=item->>'symbol'and i.name=item->>'name'and(i.sector_report_date is null or i.sector_report_date<=p_date))
   then raise exception 'Invalid sector evidence or canonical identity'; end if;
  if exists(select 1 from public.market_sector_evidence e where e.trade_date=p_date and e.symbol=item->>'symbol'and(e.name is distinct from item->>'name'or e.source_parent is distinct from item->>'parent'or e.source_subsection is distinct from item->>'subsection'or e.sector is distinct from item->>'sector'or e.body_sha256 is distinct from p_sha))then raise exception 'Conflicting sector evidence'; end if;
 end loop;
 insert into public.market_sector_evidence(trade_date,symbol,name,source_parent,source_subsection,sector,source_url,body_sha256,mapping_version)
 select p_date,x->>'symbol',x->>'name',x->>'parent',x->>'subsection',x->>'sector',manifest.source_url,p_sha,'ngx-official-sections-v1'from jsonb_array_elements(p_records)x on conflict do nothing;
 update public.market_instruments i set sector=x->>'sector',sector_report_date=p_date,sector_source_url=manifest.source_url,sector_source_sha256=p_sha,sector_mapping_version='ngx-official-sections-v1'
 from jsonb_array_elements(p_records)x where i.market='NGX'and i.symbol=x->>'symbol';
 get diagnostics n=row_count;return n;
end $$;
revoke all on function public.market_apply_sector_evidence(date,text,jsonb) from public,anon,authenticated;
grant execute on function public.market_apply_sector_evidence(date,text,jsonb) to service_role;
