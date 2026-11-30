-- Isolated disposable database only; synthetic source evidence rolls back.
begin;
create function pg_temp.sector_assert(ok boolean,message text)returns void language plpgsql as $$begin if ok is distinct from true then raise exception '%',message;end if;end$$;
create function pg_temp.reject_sector(d date,h text,r jsonb)returns void language plpgsql as $$
begin
 begin perform public.market_apply_sector_evidence(d,h,r);
 exception when others then return;end;
 raise exception 'Invalid sector evidence unexpectedly accepted';
end$$;
create temporary table sector_fixture as select '2026-11-30'::date as d,
 'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2030-11-2026.pdf'::text as url,
 encode(sha256(convert_to('%PDF-synthetic-sector-proof','UTF8')),'hex')as sha,
 '[{"symbol":"SECTORFIXA","name":"Synthetic Bank","parent":"FINANCIAL SERVICES","subsection":"BANKING","sector":"Banking"},{"symbol":"SECTORFIXB","name":"Synthetic Chemicals","parent":"NATURAL RESOURCES","subsection":"CHEMICALS","sector":null}]'::jsonb as records;
grant select on sector_fixture to service_role;
insert into public.market_instruments(market,symbol,currency,name,sector)values('NGX','SECTORFIXA','NGN','Synthetic Bank',null),('NGX','SECTORFIXB','NGN','Synthetic Chemicals','Wrong old metadata');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
select 'NGX',x->>'symbol','NGN',d,10,100,url from sector_fixture,jsonb_array_elements(records)x;
insert into public.market_document_cache(source_url,body_base64,body_sha256)select url,encode(convert_to('%PDF-synthetic-sector-proof','UTF8'),'base64'),sha from sector_fixture;
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
select d,url,sha,(select count(*)from public.market_eod_prices where market='NGX'and currency='NGN'and trade_date=d),
 (select jsonb_agg(jsonb_build_object('symbol',x->>'symbol','name',x->>'name')order by x->>'symbol')from jsonb_array_elements(records)x)from sector_fixture;
set local role service_role;
select pg_temp.sector_assert((select public.market_apply_sector_evidence(d,sha,records)=2 from sector_fixture),'Actual service role cannot apply verified evidence');
select pg_temp.sector_assert((select public.market_apply_sector_evidence(d,sha,records)=2 from sector_fixture),'Identical replay is not idempotent');
select pg_temp.sector_assert((select sector='Banking'and sector_report_date='2026-11-30'from public.market_instruments where symbol='SECTORFIXA'),'Classified projection missing');
select pg_temp.sector_assert((select sector is null and sector_report_date='2026-11-30'from public.market_instruments where symbol='SECTORFIXB'),'Unknown source retained unsupported old metadata');
select pg_temp.reject_sector(d,repeat('0',64),records)from sector_fixture;
select pg_temp.reject_sector(d,sha,records-0)from sector_fixture;
select pg_temp.reject_sector(d,sha,jsonb_set(records,'{0,name}','"Fake identity"'))from sector_fixture;
select pg_temp.reject_sector(d,sha,jsonb_set(records,'{1,sector}','"Industrial goods"'))from sector_fixture;
select pg_temp.reject_sector(d,sha,jsonb_set(records,'{0,subsection}','"MICRO-FINANCE BANKS"'))from sector_fixture;
reset role;
-- Canonical rename, changed cache, incomplete manifest and older dates cannot
-- update metadata or evidence. No source or price row is modified by apply.
update public.market_instruments set name='Canonical renamed bank'where symbol='SECTORFIXA';
set local role service_role;
select pg_temp.reject_sector(d,sha,records)from sector_fixture;
reset role;
update public.market_instruments set name='Synthetic Bank'where symbol='SECTORFIXA';
update public.market_document_cache set body_base64=encode(convert_to('changed cache','UTF8'),'base64')where source_url=(select url from sector_fixture);
set local role service_role;
select pg_temp.reject_sector(d,sha,records)from sector_fixture;
reset role;
update public.market_document_cache set body_base64=encode(convert_to('%PDF-synthetic-sector-proof','UTF8'),'base64')where source_url=(select url from sector_fixture);
update public.market_verified_sessions set row_count=row_count+1 where trade_date='2026-11-30';
set local role service_role;
select pg_temp.reject_sector(d,sha,records)from sector_fixture;
reset role;
update public.market_verified_sessions set row_count=row_count-1 where trade_date='2026-11-30';
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values('2026-12-01','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2001-12-2026.pdf',repeat('c',64),1,'[]');
set local role service_role;
select pg_temp.reject_sector(d,sha,records)from sector_fixture;
reset role;
select pg_temp.sector_assert((select count(*)=2 from public.market_sector_evidence),'Rejected evidence changed append-only count');
select pg_temp.sector_assert((select count(*)=2 and min(close)=10 from public.market_eod_prices where symbol in('SECTORFIXA','SECTORFIXB')),'Classification changed raw prices');
select pg_temp.sector_assert((select sector='Banking'and sector_report_date='2026-11-30'from public.market_instruments where symbol='SECTORFIXA'),'Rejected evidence changed current metadata');
select pg_temp.sector_assert((select relrowsecurity from pg_class where oid='public.market_sector_evidence'::regclass),'Evidence RLS disabled');
select pg_temp.sector_assert((select not bool_or(has_table_privilege(r.rolname,'public.market_sector_evidence','select,insert,update,delete'))from pg_roles r where r.rolname in('anon','authenticated','ai_proposer','auto_approver')),'Browser or AI role accesses evidence');
select pg_temp.sector_assert((select not bool_or(has_function_privilege(r.rolname,'public.market_apply_sector_evidence(date,text,jsonb)','execute'))from pg_roles r where r.rolname in('anon','authenticated','ai_proposer','auto_approver')),'Browser or AI role applies evidence');
do $$begin
 begin update public.market_sector_evidence set sector='Telecom';exception when raise_exception then return;end;
 raise exception 'Evidence mutation accepted';end$$;
rollback;
