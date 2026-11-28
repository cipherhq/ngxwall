-- Run after migration as a privileged test operator in a disposable database.
-- Any failed condition raises and causes psql -v ON_ERROR_STOP=1 to fail.
do $$
declare
  role_name text;
  table_name text;
  role_row record;
begin
  foreach role_name in array array['ai_proposer', 'auto_approver'] loop
    select * into role_row from pg_roles where rolname = role_name;
    if not found or role_row.rolcanlogin or role_row.rolinherit or role_row.rolbypassrls
       or role_row.rolsuper or role_row.rolcreatedb or role_row.rolcreaterole or role_row.rolreplication then
      raise exception 'role % has unsafe attributes or is missing', role_name;
    end if;
    if exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = role_name)
       or exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.roleid join pg_roles member on member.oid = m.member where r.rolname = role_name and not (member.rolname = 'postgres' and m.admin_option and not m.inherit_option and not m.set_option)) then
      raise exception 'role % has membership edges', role_name;
    end if;
    if exists (select 1 from pg_roles actor where actor.rolname in ('anon', 'authenticated', 'authenticator') and (pg_has_role(actor.oid, role_row.oid, 'MEMBER') or pg_has_role(actor.oid, 'postgres', 'MEMBER'))) then
      raise exception 'public-facing role can assume restricted or owner role';
    end if;
    foreach table_name in array array['app_allowlist','app_sessions','app_plans','app_entitlements','app_feature_flags'] loop
      if has_table_privilege(role_name, 'public.' || table_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
        raise exception 'role % has application privileges on %', role_name, table_name;
      end if;
    end loop;
  end loop;
end
$$;
