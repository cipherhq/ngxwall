-- Read-only inventory gate, run against the fully migrated disposable database.
do $$
declare t record; r text; allowed_table text;
begin
 if exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity) then raise exception 'Application table lacks RLS';end if;
 if exists(select 1 from information_schema.role_table_grants where table_schema='public' and grantee in('anon','authenticated')) then raise exception 'Browser Data API table grants present';end if;
 if exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'paper\_%' escape '\' or p.proname like 'forecast\_%' escape '\') and (has_function_privilege('anon',p.oid,'EXECUTE') or has_function_privilege('authenticated',p.oid,'EXECUTE'))) then raise exception 'Stage 5 RPC exposed to browser roles';end if;
 foreach r in array array['ai_proposer','auto_approver'] loop
  allowed_table:=case when r='ai_proposer' then 'paper_proposals' else 'paper_decisions' end;
  for t in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','v','m') loop
   if has_table_privilege(r,t.oid,'SELECT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or (t.relname<>allowed_table and has_table_privilege(r,t.oid,'INSERT')) then raise exception 'Restricted role % has excess privileges on %',r,t.relname;end if;
  end loop;
  if not has_table_privilege(r,'public.'||allowed_table,'INSERT') then raise exception 'Restricted role % lacks intended INSERT',r;end if;
 end loop;
 for t in select c.oid,c.relname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and (c.relname like 'paper\_%' escape '\' or c.relname like 'forecast\_%' escape '\') loop
  if has_table_privilege('service_role',t.oid,'INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'History bypass grant on %',t.relname;end if;
 end loop;
end $$;
