import unittest
from check_migration_rls import missing_rls

class MigrationGuardTests(unittest.TestCase):
    def test_trigger_with_rls_passes(self):
        sql = '''create table public.t (id int);
            alter table public.t enable row level security;
            create trigger guard before insert on auth.users
            for each row execute function app_private.guard_auth_signup();'''
        self.assertEqual(missing_rls(sql), [])

    def test_trigger_does_not_bypass_rls_requirement(self):
        sql = '''create table public.t (id int);
            create trigger guard before insert on auth.users
            for each row execute function app_private.guard_auth_signup();'''
        self.assertEqual(missing_rls(sql), ['public.t'])

    def test_dynamic_sql_in_do_or_function_body_is_rejected(self):
        for sql in ["do $$ begin execute 'create table public.t(id int)'; end $$;",
                    "create function public.f() returns void language plpgsql as $$ begin execute format('select 1'); end $$;"]:
            with self.subTest(sql=sql):
                self.assertTrue(missing_rls(sql))

    def test_static_function_execute_grants_and_dynamic_execution(self):
        self.assertEqual(missing_rls('grant execute on function public.f(text, boolean) to service_role;'), [])
        self.assertEqual(missing_rls('revoke all on function public.f(text) from public, anon;'), [])
        self.assertTrue(missing_rls("grant execute on function public.f(text) to x; do $$ begin execute 'select 1'; end $$;"))
        self.assertTrue(missing_rls("grant execute on function public.f(text); execute 'select 1';"))

    def test_static_table_creation_in_do_block_is_rejected(self):
        sql = 'do $$ begin create table public.t (id int); end $$;'
        self.assertTrue(missing_rls(sql))

    def test_execute_without_static_trigger_clause_is_rejected(self):
        self.assertTrue(missing_rls("execute 'create table t(id int)';"))
        self.assertTrue(missing_rls("execute function app_private.f();"))

if __name__ == '__main__':
    unittest.main()
