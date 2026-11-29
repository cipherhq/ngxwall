begin;
do $$begin if current_database() not like '%disposable%' then raise exception 'Disposable database required';end if;end $$;
do $$begin if to_regclass('public.app_signup_permits') is not null then execute 'insert into public.app_signup_permits(email) values(''stage4-owner@synthetic.test''),(''stage4-member@synthetic.test''),(''stage4-other@synthetic.test''),(''stage4-revoked@synthetic.test'')';end if;end $$;
do $$begin if exists(select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='email') then execute 'insert into auth.users(id,email) values(''74000000-0000-4000-8000-000000000001'',''stage4-owner@synthetic.test''),(''74000000-0000-4000-8000-000000000002'',''stage4-member@synthetic.test''),(''74000000-0000-4000-8000-000000000003'',''stage4-other@synthetic.test''),(''74000000-0000-4000-8000-000000000004'',''stage4-revoked@synthetic.test'')';else insert into auth.users(id) values('74000000-0000-4000-8000-000000000001'),('74000000-0000-4000-8000-000000000002'),('74000000-0000-4000-8000-000000000003'),('74000000-0000-4000-8000-000000000004');end if;end $$;
insert into public.app_allowlist(user_id,email,role,status) values('74000000-0000-4000-8000-000000000001','stage4-owner@synthetic.test','owner','active'),('74000000-0000-4000-8000-000000000002','stage4-member@synthetic.test','member','active'),('74000000-0000-4000-8000-000000000003','stage4-other@synthetic.test','member','active'),('74000000-0000-4000-8000-000000000004','stage4-revoked@synthetic.test','member','revoked');
insert into public.market_instruments(market,symbol,currency,name) values('NGX','SYNTH4','NGN','Synthetic Stage4');
create temporary table rules_fixture as select '{"coreAllocation":60,"satelliteAllocation":30,"cashAllocation":10,"maxCorePosition":15,"maxSatellitePosition":6,"maxSector":30,"riskPerTrade":1,"maxDailyValue":10,"stopPct":10,"target1Pct":15,"target2Pct":30,"trailingPct":10,"timeStopWeeks":8,"halfRiskDrawdown":10,"haltDrawdown":15,"maxApprovalProposals":5,"maxAutoTrades":3,"pauseNewTrades":false}'::jsonb rules;
do $$declare denied boolean; tab text;fn text;r jsonb;
begin
 select rules into r from rules_fixture;
 foreach tab in array array['strategy_rule_versions','market_fundamental_snapshots'] loop
  if not(select relrowsecurity from pg_class where oid=('public.'||tab)::regclass) or has_table_privilege('anon','public.'||tab,'select,insert,update,delete,truncate')or has_table_privilege('authenticated','public.'||tab,'select,insert,update,delete,truncate')or has_table_privilege('service_role','public.'||tab,'insert,update,delete,truncate') then raise exception 'Unsafe table grants %',tab;end if;
 end loop;
 foreach fn in array array['strategy_save_rules(uuid,text,integer,jsonb)','strategy_save_fundamental(uuid,text,numeric,numeric,date,text)']loop
  if has_function_privilege('anon','public.'||fn,'execute')or has_function_privilege('authenticated','public.'||fn,'execute')or has_function_privilege('ai_proposer','public.'||fn,'execute')or has_function_privilege('auto_approver','public.'||fn,'execute')then raise exception 'Unsafe RPC grants';end if;
 end loop;
 if not public.strategy_rules_valid(r)or public.strategy_rules_valid(r||'{"cashAllocation":9}')or public.strategy_rules_valid(r||'{"unknown":1}')or public.strategy_rules_valid(r||'{"stopPct":7}')or public.strategy_rules_valid(r||'{"pauseNewTrades":null}')then raise exception 'Rule schema failed';end if;
 if public.strategy_save_rules('74000000-0000-4000-8000-000000000002','personal',0,r)<>1 then raise exception 'Personal save failed';end if;
 perform public.strategy_save_rules('74000000-0000-4000-8000-000000000003','personal',0,r);
 perform public.strategy_save_rules('74000000-0000-4000-8000-000000000001','house',0,r);
 denied:=false;begin perform public.strategy_save_rules('74000000-0000-4000-8000-000000000002','personal',0,r);exception when others then denied:=sqlerrm='Rule revision conflict';end;if not denied then raise exception 'Stale revision allowed';end if;
 if public.strategy_save_rules('74000000-0000-4000-8000-000000000002','personal',1,r||'{"stopPct":8}')<>2 or (select rules->>'stopPct' from public.strategy_rule_versions where user_id='74000000-0000-4000-8000-000000000002' and revision=1)<>'10' then raise exception 'Historical revision overwritten';end if;
 foreach fn in array array['74000000-0000-4000-8000-000000000002','74000000-0000-4000-8000-000000000004','74000000-0000-4000-8000-000000000099']loop
  denied:=false;begin perform public.strategy_save_rules(fn::uuid,'house',1,r);exception when others then denied:=true;end;if not denied then raise exception 'Nonowner house save allowed';end if;
  denied:=false;begin perform public.strategy_save_fundamental(fn::uuid,'SYNTH4',4,0,current_date,'https://issuer.example/report.pdf');exception when others then denied:=true;end;if not denied then raise exception 'Nonowner fundamentals allowed';end if;
 end loop;
 denied:=false;begin perform public.strategy_save_rules('74000000-0000-4000-8000-000000000004','personal',0,r);exception when others then denied:=true;end;if not denied then raise exception 'Revoked personal save allowed';end if;
 perform public.strategy_save_fundamental('74000000-0000-4000-8000-000000000001','SYNTH4',4,0,current_date,'https://issuer.example/report.pdf');
 denied:=false;begin perform public.strategy_save_fundamental('74000000-0000-4000-8000-000000000001','SYNTH4',4,0,current_date+1,'https://issuer.example/report.pdf');exception when others then denied:=true;end;if not denied then raise exception 'Future snapshot allowed';end if;
 denied:=false;begin perform public.strategy_save_fundamental('74000000-0000-4000-8000-000000000001','SYNTH4',4,0,current_date,'javascript:alert(1)');exception when others then denied:=true;end;if not denied then raise exception 'Unsafe source allowed';end if;
 denied:=false;begin perform public.strategy_save_fundamental('74000000-0000-4000-8000-000000000001','UNKNOWN4',4,0,current_date,'https://issuer.example/report.pdf');exception when others then denied:=true;end;if not denied then raise exception 'Unknown instrument allowed';end if;
 denied:=false;begin update public.strategy_rule_versions set revision=99;exception when others then denied:=true;end;if not denied then raise exception 'Rules update allowed';end if;
 denied:=false;begin delete from public.market_fundamental_snapshots;exception when others then denied:=true;end;if not denied then raise exception 'Fundamentals delete allowed';end if;
end $$;
-- Disposable auth claim stub, transactionally restored by rollback.
create or replace function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
-- Temporary grant tests the row policy itself in addition to denied DataAPI grants.
grant select on public.strategy_rule_versions to authenticated;
set local role authenticated;
select set_config('request.jwt.claim.sub','74000000-0000-4000-8000-000000000002',true);
do $$begin if(select count(*)from public.strategy_rule_versions where scope='personal')<>2 or exists(select 1 from public.strategy_rule_versions where scope='personal' and user_id<>'74000000-0000-4000-8000-000000000002')then raise exception 'Cross-user RLS leak';end if;end $$;
reset role;
rollback;
