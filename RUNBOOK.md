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

## NGX data licensing and visibility

The owner reports written permission for automated NGX collection and public end-of-day distribution. The permission document has not been independently reviewed; record its scope and conditions before activating the adapter. Respect source robots.txt and terms. `public_prices` and `intraday_snapshots` stay off; only signed-in allowlisted users may see prices. EOD prices show “Source: NGX, end of day” and an as-of date. No paid data or Vercel feature is authorized.

## Stage 2 market setup and scheduling (not provisioned)

The owner-only `/market-setup` accepts verified instrument mappings and trading-calendar CSVs with official source provenance. Populate needed history and calendar before enabling imports; missing or ambiguous inputs fail closed. Include equities and REITs; exclude the separately headed mutual-fund section. Validate complete, unambiguous symbol mappings for every included row; reject duplicates and fail closed for missing or unrecognized section boundaries.

The proposed scheduler is Vercel Cron, using `CRON_SECRET` as a server-only bearer secret. The intended slots are 16:30, 17:00 and 18:00 WAT (15:30, 16:00 and 17:00 UTC), on verified trading days. Vercel Cron is included with the existing Pro plan and supports minute-level scheduling; invocations still consume ordinary metered function usage. The owner has not authorized paid Vercel features. Never put the secret in repository files or public configuration.

The schedule is proposed and has not been provisioned, deployed or activated. Vercel Cron is best effort: a run can be missed or delivered more than once. Verify the authenticated endpoint, idempotent slot claims, trading-day calendar and retry behavior; a mechanism that detects and alerts on missed runs is unresolved. Confirm the usage and cost implications, in-app alert behavior, and auth/write limiter before activation. Test the schedule on deployment only; do not describe it as operational until a real authorized EOD import, missed-run monitoring and the end-to-end schedule are verified.

## Private access and alerts

All pages require sign-in and active allowlist membership. Retain rate limiting for auth and write routes, failing closed when unavailable. No public WAF budget or public-site bot protection applies. Alerts are in-app only: the Wall banner and owner-only alerts list cover failed price imports, LLM-cap events, auth anomalies and job failures. Only the owner sees details; members see a generic operational indicator without sensitive detail. If persistence fails, log the failure, do not claim an alert was recorded, and keep auth and writes fail-closed if their limiter is unavailable. The alert interface remains available for future email, but no email or Resend delivery gate applies. `RESEND_API_KEY` and `ALERT_FROM_ADDRESS` are unused; do not remove configured secrets without owner instruction. Historical Resend test outcomes do not establish in-app alert operation.
