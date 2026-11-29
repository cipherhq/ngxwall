-- Disposable only. Synthetic fixtures are rolled back.
begin;
insert into auth.users(id)values('85000000-0000-4000-8000-000000000001'),('85000000-0000-4000-8000-000000000002'),('85000000-0000-4000-8000-000000000003');
insert into public.app_allowlist(user_id,email,role,status)values('85000000-0000-4000-8000-000000000001','paper-owner@synthetic.test','owner','active'),('85000000-0000-4000-8000-000000000002','paper-member@synthetic.test','member','active'),('85000000-0000-4000-8000-000000000003','paper-other@synthetic.test','member','active');
select public.paper_initialize('85000000-0000-4000-8000-000000000001','shared');
select public.paper_initialize('85000000-0000-4000-8000-000000000002','mine');
select public.paper_initialize('85000000-0000-4000-8000-000000000003','mine');
do $$declare t text;r text;f record;p jsonb;k text;bad jsonb;
begin
 foreach t in array array['paper_accounts','paper_execution_policies','paper_controls','paper_opportunities','paper_proposals','paper_decisions','paper_order_events','paper_fills','paper_ledger','paper_shadow','paper_corporate_cash','paper_valuations','paper_job_claims','paper_engine_controls','paper_work_cursors','paper_admissions']loop
  if not(select relrowsecurity from pg_class where oid=('public.'||t)::regclass)then raise exception'RLS missing %',t;end if;
  foreach r in array array['anon','authenticated']loop if has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')then raise exception'Data API open %',t;end if;end loop;
  foreach r in array array['ai_proposer','auto_approver']loop
   if has_table_privilege(r,'public.'||t,'SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')then raise exception'Restricted role unsafe privilege % %',r,t;end if;
   if has_table_privilege(r,'public.'||t,'INSERT')is distinct from((r='ai_proposer'and t='paper_proposals')or(r='auto_approver'and t='paper_decisions'))then raise exception'Restricted role insert inventory % %',r,t;end if;
  end loop;
 end loop;
 for f in select oid from pg_proc where pronamespace='public'::regnamespace and proname like'paper_%'loop
  foreach r in array array['anon','authenticated','ai_proposer','auto_approver']loop if has_function_privilege(r,f.oid,'EXECUTE')then raise exception'Privileged RPC escape % %',r,f.oid::regprocedure;end if;end loop;
 end loop;
 p:='{"slippageBps":0,"buy":{"components":[{"name":"synthetic fixture","bps":0}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sell":{"components":[{"name":"synthetic fixture","bps":0}],"fixedMinor":0,"minimumMinor":0,"rounding":"ceil"},"sourceUrl":"https://synthetic.test/fee","limitSourceUrl":"https://synthetic.test/limits","limitEffectiveDate":"2026-11-01","lowerLimitPct":10,"upperLimitPct":10,"exceptions":[]}';
 if not public.paper_policy_valid(p)then raise exception'Valid fixture rejected';end if;
 for k in select jsonb_object_keys(p)loop bad:=jsonb_set(p,array[k],'null');if public.paper_policy_valid(bad)then raise exception'Null policy field accepted %',k;end if;end loop;
 foreach k in array array['fixedMinor','minimumMinor','rounding','components']loop if public.paper_policy_valid(jsonb_set(p,array['buy',k],'null'))then raise exception'Null fee field accepted %',k;end if;end loop;
 if public.paper_policy_valid(jsonb_set(p,'{buy,components,0,bps}','null'))or public.paper_policy_valid(jsonb_set(p,'{buy,components,0,name}','null'))then raise exception'Null fee component accepted';end if;
 begin perform public.paper_initialize('85000000-0000-4000-8000-000000000002','shared');raise exception'member owner operation allowed';exception when raise_exception then if sqlerrm='member owner operation allowed'then raise;end if;end;
 begin perform public.paper_set_enabled('85000000-0000-4000-8000-000000000002',true);raise exception'member enabled engine';exception when raise_exception then if sqlerrm='member enabled engine'then raise;end if;end;
 if public.paper_read_state('85000000-0000-4000-8000-000000000002','mine')->'snapshot'->>'cashMinor'<>'100000000'then raise exception'Opening ledger incorrect';end if;
 if public.paper_enabled()then raise exception'Engine enabled by default';end if;
end$$;
set local role ai_proposer;
do $$begin begin insert into public.paper_proposals(account_id,opportunity_id,quantity,rules,rule_revision,snapshot,expires_at)values('85000000-0000-4000-8000-000000000001','85000000-0000-4000-8000-000000000002',1,'{}',0,'{}',clock_timestamp()+interval'1 day');raise exception'Invalid proposer insert admitted';exception when others then if sqlerrm='Invalid proposer insert admitted'then raise;end if;end;end$$;
reset role;
set local role auto_approver;
do $$begin begin insert into public.paper_decisions(proposal_id,account_id,action,quantity)values('85000000-0000-4000-8000-000000000001','85000000-0000-4000-8000-000000000002','approve',1);raise exception'Invalid approver insert admitted';exception when others then if sqlerrm='Invalid approver insert admitted'then raise;end if;end;end$$;
reset role;
set local role service_role;
do $$begin begin update public.paper_ledger set cash_minor=0;raise exception'Ledger mutation allowed';exception when insufficient_privilege then null;end;end$$;
reset role;
rollback;
