\set ON_ERROR_STOP on
-- Synthetic data only. The first operation rejects non-disposable databases.
begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end$$;

do $fixture$
declare
 actor uuid:='d1000000-0000-4000-8000-000000000001';
 account uuid:='d1000000-0000-4000-8000-000000000002';
 policy_id uuid:='d1000000-0000-4000-8000-000000000003';
 buy_id uuid:='d1000000-0000-4000-8000-000000000004';
 proposal_id uuid:='d1000000-0000-4000-8000-000000000005';
 decision_id uuid:='d1000000-0000-4000-8000-000000000006';
 fill_id uuid:='d1000000-0000-4000-8000-000000000007';
 exit_id uuid:='d1000000-0000-4000-8000-000000000008';
 exit_proposal uuid:='d1000000-0000-4000-8000-000000000009';
 trade_day date:=public.forecast_due_session(clock_timestamp());
 summary_url text; rules jsonb:='{"coreAllocation":60,"satelliteAllocation":30,"cashAllocation":10,"maxCorePosition":15,"maxSatellitePosition":6,"maxSector":30,"riskPerTrade":1,"maxDailyValue":10,"stopPct":10,"target1Pct":15,"target2Pct":30,"trailingPct":10,"timeStopWeeks":8,"halfRiskDrawdown":10,"haltDrawdown":15,"maxApprovalProposals":5,"maxAutoTrades":3,"pauseNewTrades":false}';
 source jsonb; held jsonb; sig jsonb; snapshot jsonb; expected_content jsonb; forged jsonb; token uuid; failed boolean;
begin
 if trade_day is null then raise exception 'Fixture requires a due NGX trading session';end if;
 if exists(select 1 from public.paper_accounts where scope='shared') or exists(select 1 from public.market_instruments where market='NGX' and symbol='HELDPROOF') then raise exception 'Fresh disposable paper fixture required';end if;
 summary_url:='https://doclib.ngxgroup.com/DownloadsContent/DAILY%20SUMMARY%20FOR%20'||to_char(trade_day,'DD-MM-YYYY')||'.pdf';
 -- These fixture rows form a coherent synthetic buy/fill/ledger chain. Replica
 -- mode is local to this rolled-back transaction and bypasses application
 -- admission only for data setup; all tested forecast functions run normally.
 perform set_config('session_replication_role','replica',true);
 insert into auth.users(id)values(actor);
 insert into public.app_allowlist(user_id,email,role,status)values(actor,'held-fixture@example.test','owner','active');
 insert into public.paper_accounts(id,scope,user_id)values(account,'shared',null);
 insert into public.paper_execution_policies(id,actor_id,effective_date,policy)values(policy_id,actor,trade_day,'{}'::jsonb);
 insert into public.market_instruments(market,symbol,currency,name)values('NGX','HELDPROOF','NGN','Synthetic Held Issuer PLC');
 insert into public.market_eod_prices(market,symbol,currency,trade_date,close,volume,source_url)values('NGX','HELDPROOF','NGN',trade_day,100,1000,summary_url);
 insert into public.market_verified_sessions(trade_date,source_url,body_sha256,row_count,identities)values(trade_day,summary_url,repeat('a',64),1,'[{"symbol":"HELDPROOF","name":"Synthetic Held Issuer PLC"}]'::jsonb);
 insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)
 values(buy_id,repeat('a',64),'HELDPROOF','buy','satellite','Banking',trade_day,100,90,115,130,'{}'::jsonb,rules,0,policy_id);
 insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at)
 values(proposal_id,account,buy_id,10,rules,0,'{}'::jsonb,clock_timestamp()+interval '1 day');
 insert into public.paper_decisions(id,proposal_id,account_id,action,quantity)values(decision_id,proposal_id,account,'approve',10);
 insert into public.paper_fills(id,proposal_id,account_id,decision_id,symbol,trade_date,observed_at,quantity,price,gross_minor,fee_minor,basis_minor)
 values(fill_id,proposal_id,account,decision_id,'HELDPROOF',trade_day,clock_timestamp()-interval '1 minute',10,100,100000,0,100000);
 insert into public.paper_ledger(account_id,event_key,kind,fill_id,symbol,cash_minor,quantity,basis_minor)
 values(account,'held-forecast-fixture:buy','fill',fill_id,'HELDPROOF',-100000,10,100000);
 perform set_config('session_replication_role','origin',true);
 select value into held from jsonb_array_elements(public.paper_shared_report_inputs()) where value->>'symbol'='HELDPROOF';
 if held is null or held->>'action'<>'hold' or held->>'opportunityId'<>buy_id::text then raise exception 'Real shared held position not projected';end if;
 select jsonb_build_object('id','ngx-eod:'||trade_date,'headline','NGX daily summary '||trade_date,'summary','Verified NGX end-of-day closing prices and trading volume.','url',source_url,'sourceName','Nigerian Exchange','publishedAt',verified_at,'impact',1) into source from public.market_verified_sessions where trade_date=trade_day;
 sig:=jsonb_build_object('symbol','HELDPROOF','eligible',true,'evidence',jsonb_build_array('ngx-eod:'||trade_day),'score',null,'priceFacts',null,'scoreFundamental',null,'scoreNews','[]'::jsonb,'scoreNewsBonus',null,'levels',null,'tradeDate',trade_day,'price',100,'changePct',null,'policyVersion','synthetic-held','allowedActions',jsonb_build_array('hold'),'positionContext',jsonb_build_array(held));
 snapshot:=jsonb_build_object('reportPolicy','grounded-report-v2','signalThresholds',jsonb_build_object('minScore',60,'minCoverage',80,'sourceId',policy_id),'cutoff',clock_timestamp(),'sources',jsonb_build_array(source),'signals',jsonb_build_array(sig),'movers','[]'::jsonb,'knownSymbols',jsonb_build_array('HELDPROOF'),'gaps',jsonb_build_array('Company financial evidence is incomplete for long-term investment research.'),'houseRevision',0);
 expected_content:=jsonb_build_object('headlineSourceId','ngx-eod:'||trade_day,'selections',jsonb_build_array(jsonb_build_object('symbol','HELDPROOF','action','hold','drivers','[]'::jsonb,'scenarioFocus','balanced','sourceId',null)));
 if not public.forecast_validate(expected_content,snapshot) then raise exception 'Valid held selection with empty drivers rejected';end if;
 if public.forecast_validate(jsonb_set(expected_content,'{selections,0,action}','"buyNow"'),snapshot) then raise exception 'Buy accepted without score, history or levels';end if;
 if public.forecast_validate(jsonb_set(expected_content,'{selections,0,drivers}','["score"]'),snapshot) then raise exception 'Missing held score accepted as a driver';end if;
 forged:=jsonb_set(snapshot,'{signals,0,positionContext,0,opportunityId}','"d1000000-0000-4000-8000-000000000099"');
 if public.forecast_validate(expected_content,forged) then raise exception 'Forged shared position accepted by forecast_validate';end if;
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('b',64),'fixture-forged-held',forged,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Invalid shared position context';end;
 if not failed then raise exception 'Forged shared position accepted by reservation';end if;
 forged:=jsonb_set(snapshot,'{signals,0,allowedActions}','["buyNow"]');
 failed:=false;begin perform public.forecast_reserve_grounded(repeat('c',64),'fixture-forged-buy',forged,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');exception when raise_exception then failed:=sqlerrm='Incomplete buy signal';end;
 if not failed then raise exception 'Buy without score, price facts or levels accepted by reservation';end if;
 token:=public.forecast_reserve_grounded(repeat('d',64),'fixture-held-position',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');
 if token is null then raise exception 'Valid held reservation rejected';end if;
 if not public.forecast_settle(token,1000,100,0,'held-fixture',expected_content) then raise exception 'Valid held report failed settlement';end if;
 if not exists(select 1 from public.forecast_reports r where r.reservation_id=token and r.content=expected_content and r.policy_version='grounded-report-v2' and r.snapshot#>'{signals,0,priceFacts}'='null'::jsonb and r.snapshot#>'{signals,0,score}'='null'::jsonb and r.snapshot#>'{signals,0,levels}'='null'::jsonb) then raise exception 'Held report not retained with missing facts';end if;
 -- Add a genuine open protective exit and re-read the shared projection.
 perform set_config('session_replication_role','replica',true);
 insert into public.paper_opportunities(id,fingerprint,symbol,side,bucket,sector,observed_date,limit_price,stop,target1,target2,signal,house_rules,house_revision,policy_id)
 values(exit_id,repeat('e',64),'HELDPROOF','sell','satellite','Banking',trade_day,100,90,115,130,'{"reason":"protective"}'::jsonb,rules,0,policy_id);
 insert into public.paper_proposals(id,account_id,opportunity_id,quantity,rules,rule_revision,snapshot,lot_id,expires_at)
 values(exit_proposal,account,exit_id,10,rules,0,'{}'::jsonb,proposal_id,clock_timestamp()+interval '1 day');
 perform set_config('session_replication_role','origin',true);
 select value into held from jsonb_array_elements(public.paper_shared_report_inputs()) where value->>'symbol'='HELDPROOF';
 if held is null or held->>'action'<>'sellWatch' or held->>'opportunityId'<>exit_id::text then raise exception 'Real open shared exit not projected';end if;
 snapshot:=jsonb_set(jsonb_set(jsonb_set(snapshot,'{cutoff}',to_jsonb(clock_timestamp())),'{signals,0,allowedActions}','["sellWatch"]'),'{signals,0,positionContext}',jsonb_build_array(held));
 expected_content:=jsonb_set(expected_content,'{selections,0,action}','"sellWatch"');
 if not public.forecast_validate(expected_content,snapshot) then raise exception 'Valid sellWatch selection with empty drivers rejected';end if;
 if public.forecast_validate(jsonb_set(expected_content,'{selections,0,action}','"hold"'),snapshot) then raise exception 'Outdated held action accepted';end if;
 token:=public.forecast_reserve_grounded(repeat('f',64),'fixture-sellwatch-position',snapshot,'anthropic','claude-sonnet-5-5','2026-12-05-reviewed');
 if token is null then raise exception 'Valid sellWatch reservation rejected';end if;
 if not public.forecast_settle(token,1000,100,0,'sellwatch-fixture',expected_content) then raise exception 'Valid sellWatch report failed settlement';end if;
 if not exists(select 1 from public.forecast_reports r where r.reservation_id=token and r.content#>>'{selections,0,action}'='sellWatch' and r.content#>'{selections,0,drivers}'='[]'::jsonb) then raise exception 'SellWatch selection not retained';end if;
 raise notice 'PASS: real shared hold and protective sellWatch with fresh quote, absent score/history/levels, forged-position/buy rejection and settlement';
end $fixture$;
rollback;
