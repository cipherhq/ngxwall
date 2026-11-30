-- Run only in a disposable database with the full reviewed schema + this migration.
-- Synthetic fixture setup lives in a transaction and is rolled back.
\set ON_ERROR_STOP on
begin;
-- Isolate the selected session without rewriting existing fixture history.
insert into public.market_calendar(market,calendar_date,is_trading_day)values('NGX',current_date,true)on conflict(market,calendar_date)do update set is_trading_day=true;
insert into public.market_instruments(market,symbol,currency,name)values('NGX','HMAPSQL','NGN','Heatmap SQL company')on conflict do nothing;
do $$declare d date:=current_date;u text:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(current_date,'DD-MM-YYYY')||'.pdf';begin
 -- The isolated test database may contain fixtures, never production data.
 delete from public.market_eod_prices where trade_date=d;
 insert into public.market_eod_prices(market,symbol,currency,trade_date,close,market_cap,change_pct,source_url)values('NGX','HMAPSQL','NGN',d,20,100,2,u);
 -- ON CONFLICT is only fixture setup in this rolled-back disposable transaction.
 insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values(d,u,repeat('c',64),1,'[{"symbol":"HMAPSQL","name":"Heatmap SQL company"}]')on conflict(trade_date)do update set source_url=excluded.source_url,body_sha256=excluded.body_sha256,row_count=excluded.row_count,identities=excluded.identities;
end $$;
set local role service_role;
do $$declare x jsonb;begin
 x:=public.market_wall_heatmap();if x->>'verified'<>'true'or jsonb_array_length(x->'current')<>1 or x#>>'{current,0,symbol}'<>'HMAPSQL' or x#>>'{current,0,market_cap}'<>'100.00' then raise exception 'Complete snapshot rejected';end if;
 if not exists(select 1 from jsonb_array_elements(x->'coverage')r where r->>'symbol'<>'HMAPSQL')then raise exception 'Historical coverage lost';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from pg_proc p where p.oid='public.market_wall_heatmap()'::regprocedure and (p.provolatile<>'s'or p.prosecdef or p.proconfig is distinct from array['search_path=""']))then raise exception 'Unsafe volatility/security/search path';end if;
 if exists(select 1 from unnest(array['anon','authenticated','ai_proposer','auto_approver'])r where has_function_privilege(r,'public.market_wall_heatmap()','execute'))then raise exception 'Browser/AI function access';end if;
 if exists(select 1 from unnest(array['anon','authenticated','ai_proposer','auto_approver'])r cross join unnest(array['market_instruments','market_eod_prices','market_verified_sessions','market_sector_evidence'])t where has_table_privilege(r,'public.'||t,'select'))then raise exception 'Raw table access';end if;
end $$;
-- Source mismatch, canonical mismatch and incomplete membership reject global proof.
savepoint source_bad;
delete from public.market_verified_sessions where trade_date=current_date;
update public.market_eod_prices set source_url='https://example.test/wrong'where symbol='HMAPSQL';
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values(current_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(current_date,'DD-MM-YYYY')||'.pdf',repeat('c',64),1,'[{"symbol":"HMAPSQL","name":"Heatmap SQL company"}]');
set local role service_role;
do $$begin if public.market_wall_heatmap()->>'verified'<>'false' then raise exception 'Conflicting quote source accepted';end if;end $$;
reset role;rollback to source_bad;
savepoint identity_bad;
update public.market_instruments set name='Conflicting identity'where symbol='HMAPSQL';
set local role service_role;
do $$begin if public.market_wall_heatmap()->>'verified'<>'false' then raise exception 'Conflicting canonical identity accepted';end if;end $$;
reset role;rollback to identity_bad;
savepoint missing_quote;
delete from public.market_eod_prices where symbol='HMAPSQL';
set local role service_role;
do $$begin if public.market_wall_heatmap()->>'verified'<>'false' then raise exception 'Incomplete membership accepted';end if;end $$;
reset role;rollback to missing_quote;
savepoint cap_bad;
delete from public.market_verified_sessions where trade_date=current_date;
update public.market_eod_prices set market_cap=null,change_pct=null where symbol='HMAPSQL';
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values(current_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(current_date,'DD-MM-YYYY')||'.pdf',repeat('c',64),1,'[{"symbol":"HMAPSQL","name":"Heatmap SQL company"}]');
set local role service_role;
do $$declare x jsonb;begin x:=public.market_wall_heatmap();if x->>'verified'<>'true'or x#>'{current,0,market_cap}'<>'null'::jsonb or x#>'{current,0,change_pct}'<>'null'::jsonb then raise exception 'Nullable group data incorrectly rejected/coerced';end if;end $$;
reset role;rollback to cap_bad;
rollback;
-- STABLE cannot mutate even if a mutating callee is accidentally added later.
begin read only;
set local role service_role;
select public.market_wall_heatmap()->>'verified' as read_only_snapshot;
rollback;
