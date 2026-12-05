-- Synthetic evidence only. Never run against production.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end$$;
insert into public.market_instruments(market,symbol,currency,name) values('NGX','PRICEIDEA','NGN','Synthetic Idea PLC');
insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url) values('NGX','PRICEIDEA','NGN','2026-12-04',120,200000,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf');
insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities) values('2026-12-04','https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%2004-12-2026.pdf',repeat('a',64),1,'[{"symbol":"PRICEIDEA","name":"Synthetic Idea PLC"}]');
do $$
declare snapshot jsonb; source jsonb; sig jsonb; report_id uuid; content jsonb; failed boolean;
begin
  if public.forecast_due_session('2026-12-07T14:59:59Z')<>'2026-12-04'::date or public.forecast_due_session('2026-12-07T15:00:00Z')<>'2026-12-07'::date then raise exception 'Pre/post-close session cutoff incorrect';end if;
  select jsonb_build_object('id','ngx-eod:'||trade_date,'headline','NGX daily summary '||trade_date,'summary','Verified NGX end-of-day closing prices and trading volume.','url',source_url,'sourceName','Nigerian Exchange','publishedAt',verified_at,'impact',1) into source from public.market_verified_sessions where trade_date='2026-12-04';
  sig:=jsonb_build_object('symbol','PRICEIDEA','eligible',true,'evidence',jsonb_build_array('ngx-eod:2026-12-04'),'score',78,'levels',jsonb_build_object('entry',120,'stop',108,'target1',138,'target2',156,'rulesRevision',0),'tradeDate','2026-12-04','price',120,'changePct',null,'policyVersion','synthetic','allowedActions',jsonb_build_array('buyNow'),'positionContext','[]'::jsonb);
  snapshot:=jsonb_build_object('cutoff',clock_timestamp(),'sources',jsonb_build_array(source),'signals',jsonb_build_array(sig),'movers','[]'::jsonb,'knownSymbols',jsonb_build_array('PRICEIDEA'),'gaps',jsonb_build_array('Company financial evidence is incomplete for long-term investment research.'),'houseRevision',0);
  failed:=false;begin perform public.forecast_reserve(repeat('a',64),'wrong-source',jsonb_set(snapshot,'{sources,0,url}','"https://example.test/forged"'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Invalid stored source';end;
  if not failed then raise exception 'Forged price source was accepted';end if;
  failed:=false;begin perform public.forecast_reserve(repeat('f',64),'insufficient-history',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Unverified signal score';end;
  if not failed then raise exception 'Single-session forged score was accepted';end if;
  insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)
    select 'NGX','PRICEIDEA','NGN',calendar_date,100,200000,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf'
    from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<'2026-12-04' order by calendar_date desc limit 20) days;
  insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)
    select calendar_date,'https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(calendar_date,'DD-MM-YYYY')||'.pdf',repeat('b',64),1,'[{"symbol":"PRICEIDEA","name":"Synthetic Idea PLC"}]'
    from (select calendar_date from public.market_calendar where market='NGX' and is_trading_day and calendar_date<'2026-12-04' order by calendar_date desc limit 20) days;
  snapshot:=jsonb_set(snapshot,'{cutoff}',to_jsonb(clock_timestamp()));
  if public.forecast_verified_price_score('PRICEIDEA','2026-12-04',clock_timestamp())<>78 then raise exception 'Synthetic score did not match verified history';end if;
  failed:=false;begin perform public.forecast_reserve(repeat('b',64),'low-score',jsonb_set(snapshot,'{signals,0,score}','59'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm in ('Unverified signal score','Incomplete buy signal');end;
  if not failed then raise exception 'Below-threshold signal was accepted';end if;
  failed:=false;begin perform public.forecast_reserve(repeat('c',64),'missing-price-citation',jsonb_set(snapshot,'{signals,0,evidence}','[]'),'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Incomplete action evidence';end;
  if not failed then raise exception 'Uncited signal was accepted';end if;
  report_id:=public.forecast_reserve(repeat('d',64),'price-only',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');
  if report_id is null then raise exception 'Price-only signal was not reserved';end if;
  content:=jsonb_build_object('headline',jsonb_build_object('text','Verified NGX prices are available.','evidence',jsonb_build_array('ngx-eod:2026-12-04')),'whatChanged','[]'::jsonb,'buyNow',jsonb_build_array(jsonb_build_object('text','PRICEIDEA has a short-term price signal.','symbol','PRICEIDEA','evidence',jsonb_build_array('ngx-eod:2026-12-04'))),'trim','[]'::jsonb,'sellWatch','[]'::jsonb,'hold','[]'::jsonb,'bull','[]'::jsonb,'base','[]'::jsonb,'bear','[]'::jsonb,'risks','[]'::jsonb,'calendar','[]'::jsonb,'scorecard','[]'::jsonb);
  if not public.forecast_validate(content,snapshot) then raise exception 'Valid cited action rejected';end if;
  if public.forecast_validate(jsonb_set(content,'{buyNow,0,evidence}','[]'),snapshot) then raise exception 'Uncited action accepted';end if;
  if public.forecast_validate(jsonb_set(content,'{buyNow,0,text}','"PRICEIDEA reported record profits and has no debt."'),snapshot) then raise exception 'Invented financial claim accepted';end if;
  if public.forecast_validate(jsonb_set(content,'{headline,text}','"Management resigned."'),snapshot) then raise exception 'Invented management claim accepted';end if;
  if not public.forecast_settle(report_id,1000,100,0,'synthetic-price-report',content) then raise exception 'Price-only report failed to publish';end if;
end $$;
rollback;
