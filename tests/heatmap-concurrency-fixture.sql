\set ON_ERROR_STOP on
insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX','2026-11-26',true),('NGX','2026-11-30',true)on conflict(market,calendar_date)do update set is_trading_day=true;
insert into public.market_instruments(market,symbol,currency,name,sector,sector_report_date,sector_source_url,sector_source_sha256,sector_mapping_version)values
('NGX','HMAPA','NGN','Heatmap Alpha','Banking','2026-11-26','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2026-11-2026.pdf',repeat('a',64),'ngx-official-sections-v1'),('NGX','HMAPB','NGN','Heatmap Beta',null,null,null,null,null),('NGX','HMAPOLD','NGN','Historical company',null,null,null,null,null);
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,market_cap,change_pct,source_url)values
('NGX','HMAPA','NGN','2026-11-26',20,100,2,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2026-11-2026.pdf'),('NGX','HMAPB','NGN','2026-11-26',30,300,-1,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2026-11-2026.pdf'),('NGX','HMAPOLD','NGN','2026-11-20',10,999,7,'https://example.test/historical');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values('2026-11-26','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2026-11-2026.pdf',repeat('a',64),2,'[{"symbol":"HMAPA","name":"Heatmap Alpha"},{"symbol":"HMAPB","name":"Heatmap Beta"}]');
insert into public.market_sector_evidence(trade_date,symbol,name,source_parent,source_subsection,sector,source_url,body_sha256,mapping_version)values('2026-11-26','HMAPA','Heatmap Alpha','FINANCIAL SERVICES','BANKING','Banking','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2026-11-2026.pdf',repeat('a',64),'ngx-official-sections-v1');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,market_cap,change_pct,source_url)values
('NGX','HMAPA','NGN','2026-11-30',22,110,3,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2030-11-2026.pdf'),('NGX','HMAPB','NGN','2026-11-30',33,330,1,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2030-11-2026.pdf');
set role service_role;
select market_wall_heatmap()->'verified',market_wall_heatmap()->'current';
reset role;
