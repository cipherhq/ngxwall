-- Read-only release inventory. Synthetic denial/mutation fixtures stay disposable.
do $$declare t text;r text;f record;begin
 foreach t in array array['portfolio_holding_revisions','portfolio_cash_revisions','portfolio_goal_revisions','portfolio_goal_valuations']loop
  if not(select relrowsecurity from pg_class where oid=('public.'||t)::regclass)then raise exception 'Private tracking RLS missing';end if;
  foreach r in array array['anon','authenticated','service_role','ai_proposer','auto_approver']loop if has_table_privilege(r,'public.'||t,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')then raise exception 'Private tracking raw privilege % %',r,t;end if;end loop;
  if not exists(select 1 from pg_trigger where tgrelid=('public.'||t)::regclass and not tgisinternal and tgenabled='O'and tgfoid='public.strategy_reject_mutation()'::regprocedure)then raise exception 'Immutable trigger missing';end if;
 end loop;
 for f in select oid,proname,proconfig from pg_proc where pronamespace='public'::regnamespace and proname like 'portfolio_%'loop
  if f.proconfig is null then raise exception 'Private helper search path missing';end if;
  foreach r in array array['anon','authenticated','ai_proposer','auto_approver']loop if has_function_privilege(r,f.oid,'EXECUTE')then raise exception 'Private RPC exposed';end if;end loop;
  if has_function_privilege('service_role',f.oid,'EXECUTE')<>(f.proname in('portfolio_save_revision','portfolio_read_state','portfolio_read_goal','portfolio_capture_goal','portfolio_news_clusters'))then raise exception 'Unexpected service helper privilege';end if;
 end loop;
end$$;
