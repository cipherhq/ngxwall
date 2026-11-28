# ngxwall operations

## Auth signup settings and permits

The owner reported that **Allow new users to sign up** was off in the Supabase dashboard, while the cache-bypassed `/auth/v1/settings` endpoint reported `disable_signup: false`. The cause of the discrepancy has not been established. Leave the dashboard setting as configured by the owner. The app does not use that field to authorize sign-in; the database guard controls new Auth user inserts and the active application allowlist remains required for access.

The owner adds a friend's email through Users. The server inserts a temporary signup permit before creating that Auth user. After the trigger consumes it, the server inserts a fenced permit, adds a revoked allowlist entry and founder entitlement, and activates the entry only after those steps succeed. The fence is removed after activation is confirmed. Member access is denied while any permit remains or its lookup fails; the owner is exempt because the owner permit is permanent. The Auth trigger consumes a permit for a newly created, not-yet-allowlisted user in the same database transaction; a permit does not grant app access. Each permit has an internal operation ID so a request can clean up only its own permit, even if another request follows for the same email. The existing owner's permit is seeded by the migration. Permit management uses the server-only service role; anonymous and authenticated API roles have no access.

If adding a user fails, do not repeatedly retry until the account and permit have been inspected. In the Supabase SQL editor for project `rspbuhonkbnymdgszabo`, an authorized operator can inspect `public.app_signup_permits`, `public.app_allowlist`, and the relevant Auth user through the dashboard. A transport failure may leave a permit or an Auth user whose creation could not be confirmed; a cleanup failure may also leave an incomplete allowlist entry. First ensure no addition for that email is in progress. Verify record ownership and remove only stale records from the failed attempt; never remove an existing legitimate user or another request's permit. Then retry from Users. Do not put keys or private account details in chat, logs, or source control.

To inspect Auth triggers without changing them, an authorized operator can use:

```sql
select tgname, tgenabled, pg_get_triggerdef(oid)
from pg_trigger
where tgrelid = 'auth.users'::regclass and not tgisinternal;
```

The dashboard Auth settings and the project's `/auth/v1/settings` endpoint can be checked independently. Do not log API keys or tokens when checking settings. Verify owner sign-in and refusal of a non-permitted account after production deployment. If production verification fails, follow the project rule to revert through a new PR.
