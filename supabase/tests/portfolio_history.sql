-- Real observed dates are synthetic fixture data here, never backfilled by the app.
begin;
insert into auth.users(id)values('77300000-0000-4000-8000-000000000001'),('77300000-0000-4000-8000-000000000002');
insert into public.app_allowlist(user_id,email,role,status)values('77300000-0000-4000-8000-000000000001','history-one@synthetic.test','member','active'),('77300000-0000-4000-8000-000000000002','history-large@synthetic.test','member','active');
insert into public.portfolio_goal_revisions(id,user_id,start_value,target_value,start_date,end_date,created_at)values('77310000-0000-4000-8000-000000000001','77300000-0000-4000-8000-000000000001',100,200,'2026-01-01','2027-12-31',clock_timestamp()-interval'10 days');
insert into public.market_calendar(market,calendar_date,is_trading_day)select'NGX',(clock_timestamp()at time zone'Africa/Lagos')::date-i,true from generate_series(0,4)i on conflict(market,calendar_date)do update set is_trading_day=true;
insert into public.portfolio_goal_valuations(user_id,goal_revision,session_date,observed_at,value,sources,source_fingerprint)select'77300000-0000-4000-8000-000000000001','77310000-0000-4000-8000-000000000001',(clock_timestamp()at time zone'Africa/Lagos')::date-i,clock_timestamp()-i*interval'1 day',case when i=2 then 100 else 110 end,'{}',md5(i::text)from unnest(array[2,0])i;
do $$declare x jsonb;d date:=(clock_timestamp()at time zone'Africa/Lagos')::date;begin
 x:=public.portfolio_read_goal('77300000-0000-4000-8000-000000000001');if x->'comparison'->>'start'<>(d-2)::text or x->'comparison'->>'end'<>d::text or(x->'comparison'->>'portfolioValueChangePct')::numeric<>10 or x->'comparison'->>'asiChangePct'is not null or x->'comparison'->>'usdValueChangePct'is not null then raise exception 'Unavailable benchmarks moved own interval or fake rates: %',x;end if;
 insert into public.race_benchmarks(series,observation_date,value,publisher,convention,source_url,units,actor_id)values('ngx_asi',d-2,100,'NGX','official_price_index','https://ngxgroup.com/synthetic','index','77300000-0000-4000-8000-000000000001'),('ngx_asi',d,105,'NGX','official_price_index','https://ngxgroup.com/synthetic','index','77300000-0000-4000-8000-000000000001'),('cbn_nfem',d-2,1000,'CBN','official_ngn_per_usd','https://cbn.gov.ng/synthetic','NGN_per_USD','77300000-0000-4000-8000-000000000001'),('cbn_nfem',d,1100,'CBN','official_ngn_per_usd','https://cbn.gov.ng/synthetic','NGN_per_USD','77300000-0000-4000-8000-000000000001');
 x:=public.portfolio_read_goal('77300000-0000-4000-8000-000000000001');if(x->'comparison'->>'asiChangePct')::numeric<>5 or(x->'comparison'->>'usdValueChangePct')::numeric<>0 then raise exception 'Reference/NGN-per-USD direction failed: %',x;end if;
 update public.market_calendar set is_trading_day=false where market='NGX'and calendar_date=d-2;
 if public.portfolio_read_goal('77300000-0000-4000-8000-000000000001')->'comparison'<>'null'::jsonb then raise exception 'Closed historical endpoint retained';end if;
 update public.market_calendar set is_trading_day=true where market='NGX'and calendar_date=d-2;
 if public.portfolio_read_goal('77300000-0000-4000-8000-000000000001')->'comparison'->>'start'<>(d-2)::text then raise exception 'Reopened endpoint lost preserved observation';end if;
end$$;
-- Complete user bounds isolate an oversized private book from everyone else.
do $$declare ids uuid[];begin
 select array_agg(gen_random_uuid())into ids from generate_series(1,10000);
 insert into public.portfolio_cash_revisions(id,user_id,amount,as_of,previous_id)select ids[i],'77300000-0000-4000-8000-000000000002',0,'2026-01-01',case when i=1 then null else ids[i-1]end from generate_series(1,10000)i;
 perform public.portfolio_read_state('77300000-0000-4000-8000-000000000002');
 begin perform public.portfolio_save_revision('77300000-0000-4000-8000-000000000002','cash',jsonb_build_object('amount','1','asOf','2026-01-01','expectedRevision',ids[10000]));raise exception 'Write crossed complete bound';exception when raise_exception then if sqlerrm='Write crossed complete bound'then raise;end if;end;
 insert into public.portfolio_cash_revisions(user_id,amount,as_of,previous_id)values('77300000-0000-4000-8000-000000000002',0,'2026-01-01',ids[10000]);
 begin perform public.portfolio_read_state('77300000-0000-4000-8000-000000000002');raise exception 'Partial bounded history accepted';exception when raise_exception then if sqlerrm='Partial bounded history accepted'then raise;end if;end;
 perform public.portfolio_read_state('77300000-0000-4000-8000-000000000001');
end$$;
rollback;
