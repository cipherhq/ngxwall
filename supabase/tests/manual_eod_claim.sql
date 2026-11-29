-- Disposable-only: this test temporarily overrides the private clock-bound
-- helper to exercise midnight crossings without changing the host clock.
begin;
do $$ begin
 if current_database()<>'ngxwall_manual_disposable' then raise exception 'Disposable manual database required'; end if;
 if public.market_manual_eod_deadline('2026-11-28T22:59:59Z') is not null or
    public.market_manual_eod_deadline('2026-11-28T23:00:00Z')<>'2026-11-29T23:00:00Z'::timestamptz or
    public.market_manual_eod_deadline('2026-11-29T22:59:59Z')<>'2026-11-29T23:00:00Z'::timestamptz or
    public.market_manual_eod_deadline('2026-11-29T23:00:00Z') is not null then raise exception 'WAT boundary failed'; end if;
 if has_function_privilege('anon','public.market_claim_manual_eod()','execute') or has_function_privilege('authenticated','public.market_claim_manual_eod()','execute') or
    has_function_privilege('service_role','public.market_manual_eod_deadline(timestamptz)','execute') then raise exception 'manual scope exposed'; end if;
end $$;
insert into public.market_calendar values ('NGX','2026-11-27',true),('NGX','2026-11-28',false),('NGX','2026-11-29',false);
update public.market_feature_flags set enabled=true where name='ngx_collection_enabled';
create or replace function public.market_manual_eod_deadline(p_now timestamptz) returns timestamptz
language sql volatile security invoker set search_path='' as $$ select clock_timestamp()+interval '2 seconds' $$;
do $$
declare c record; permit uuid; denied boolean:=false;
begin
 select * into c from public.market_claim_manual_eod();
 if c.slot<>'16:30' or c.token is null then raise exception 'manual claim failed'; end if;
 if (select lease_expires_at>clock_timestamp()+interval '3 seconds' from public.market_scheduler_claims where lease_token=c.token) then raise exception 'manual lease not clipped'; end if;
 if exists(select 1 from public.market_claim_manual_eod()) then raise exception 'overlapping manual claim'; end if;
 permit:=public.market_begin_ngx_request('2026-11-27',c.slot,c.token);
 if permit is null or (select expires_at>clock_timestamp()+interval '3 seconds' from public.market_ngx_request_permits where id=permit) then raise exception 'permit not clipped'; end if;
 if public.market_admit_ngx_request(permit) is null then raise exception 'predeadline admission denied'; end if;
 perform pg_sleep(2.2);
 if public.market_admit_ngx_request(permit) is not null or public.market_begin_ngx_request('2026-11-27',c.slot,c.token) is not null then raise exception 'postdeadline source grant'; end if;
 begin perform public.market_put_ngx_document(permit,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2027-11-2026.pdf','JVBERi0=',repeat('a',64),null,null); exception when others then denied:=true; end;
 if not denied then raise exception 'postdeadline cache write'; end if;
 denied:=false;
 begin perform public.market_import_scheduled('2026-11-27',c.slot,c.token,'[]'::jsonb,'https://doclib.ngxgroup.com/test.pdf'); exception when others then denied:=true; end;
 if not denied then raise exception 'postdeadline price write'; end if;
end $$;
-- A call whose DB scope already expired never creates a ledger claim.
create or replace function public.market_manual_eod_deadline(p_now timestamptz) returns timestamptz
language sql immutable security invoker set search_path='' as $$ select null::timestamptz $$;
do $$ begin
 if exists(select 1 from public.market_claim_manual_eod()) or (select count(*) from public.market_scheduler_claims where trade_date='2026-11-27')<>1 then raise exception 'expired authorization claimed'; end if;
end $$;
create or replace function public.market_manual_eod_deadline(p_now timestamptz) returns timestamptz
language sql volatile security invoker set search_path='' as $$ select clock_timestamp()+interval '10 minutes' $$;
do $$ declare c record;
begin
 select * into c from public.market_claim_manual_eod();
 if c.slot<>'17:00' then raise exception 'retry not next unused slot'; end if;
 update public.market_scheduler_claims set status='failed' where lease_token=c.token;
 select * into c from public.market_claim_manual_eod();
 if c.slot<>'18:00' then raise exception 'second retry not final slot'; end if;
 update public.market_scheduler_claims set status='success' where lease_token=c.token;
 if exists(select 1 from public.market_claim_manual_eod()) then raise exception 'successful replay accepted'; end if;
 update public.market_scheduler_claims set status='failed' where trade_date='2026-11-27';
 if exists(select 1 from public.market_claim_manual_eod()) then raise exception 'attempt budget exceeded'; end if;
end $$;
rollback;
