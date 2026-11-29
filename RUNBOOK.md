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

The owner accepts the licensing risk of ingesting, using and publicly displaying NGX end-of-day prices, charts, price-derived filters and shared AI levels. This decision does not establish or assert a license or permission from NGX. The [NGX data page](https://www.ngxgroup.com/exchange/data/) states NGX data use and distribution are subject to its Market Data Agreement; the [API FAQ](https://marketdataapiv3.ngxgroup.com/portal/Home/BenefitsFAQ) describes distributor agreements and fees. Verify and record robots.txt, source terms, actual source capabilities and any NGX licensing evidence, including restrictions and effective dates; public document access alone does not prove permission. Respect source terms and robots rules. Do not enable paid data services without explicit owner approval.

`public_prices` is on under the owner’s decision and remains an off switch; `intraday_snapshots` remains off. Public price data and charts show “Source: NGX, end of day” and as-of dates. Preserve private personal data, including approval-account trades and veto stats. The shared AI levels are public without position size.

## Public WAF rate-limit budget

The owner authorizes up to $5/month for public WAF rate limiting, with an alert at $3. Before a further charge would exceed $5, switch to an app-level limiter and notify the owner; do not spend more. Treat proactive enforcement as a hard gate before enabling billable WAF rate limiting. Verify and document whether the actual provider and accounting mechanism can enforce this in advance, including delayed usage reporting, concurrent requests and in-flight charges; do not assume Vercel provides a proactive cap. Demonstrate that the app-level fallback enforces the approved limits and preserves privacy/security, while retaining the specified protection-outage behavior. If the cap cannot be guaranteed, do not enable billable WAF rate limiting; obtain owner direction. Other paid features require separate owner approval.

Current investigation has not established a way to enforce a WAF-only $5 hard cap or switch traffic preemptively before the cap is exceeded. [Vercel Spend Management](https://vercel.com/docs/spend-management) supports team, project and product budget scopes. A product budget covers one product across the team and cannot pause deployments; a project budget covers all metered usage for the project and can pause the entire production site. Vercel checks usage every few minutes, so notifications and actions may arrive after the threshold is exceeded. Neither establishes the required proactive, WAF-only $5 hard cap and switch. The [WAF rate-limiting documentation](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) describes metered requests. Leave billable WAF rate-limit rules disabled until a mechanism that meets the owner's hard-cap and fallback requirements is proven. Design and verify the app-level limiter without weakening the specified security, privacy or rate controls; account for its own infrastructure and operating costs and obtain owner approval for any unapproved charge. Record evidence of the enforcement and cost behavior before enabling any billable WAF rule.

## Owner confirmation: NGX written permission

The owner reports having written permission for automated NGX collection and public end-of-day price distribution. Record the permission scope and any conditions before enabling the adapter; this report has not been independently verified here. Continue to respect applicable NGX terms and robots rules. Intraday snapshots remain off. This confirmation supersedes earlier statements that no permission had been reported; it does not authorize unrelated paid services.

## Stage 2 market setup and scheduling (not provisioned)

The owner-only `/market-setup` accepts verified instrument mappings and trading-calendar CSVs with official source provenance. Populate the needed history and calendar before enabling imports; missing or ambiguous inputs fail closed. The NGX EOD endpoint accepts only a POST with the server-stored scheduler bearer secret and runs only for a verified trading day in an approved WAT slot.

The intended slots are 15:00, 15:30 and 17:00 WAT (14:00, 14:30 and 16:00 UTC), on verified trading days. A scheduler must supply the authorization header securely without embedding the secret in repository files or public configuration, and its charges require owner approval. The scheduler has not been provisioned. Confirm trusted client IP handling, idempotent slot claims, alerts and the fallback limiter before activation. Do not represent this setup as operational until a real authorized EOD import and the end-to-end schedule are verified.

## Owner decision: app-level protection cost

The owner authorizes $0 additional monthly spend for the app-level rate-limit fallback. Its Vercel compute and Supabase traffic may be metered outside the $5 WAF authorization. Do not enable the fallback or expose public routes until its required limits and bot protections can be maintained without additional charges; prove the cost controls and preserve fail-closed behavior for private, auth and write routes. Do not assume an allowance or delayed spend alert is a hard cap.

## Owner decision: alert recipient

Send operational alerts to `info@cipherhq.com`, the owner’s Resend account address, using `ALERT_TO_ADDRESS`; keep `OWNER_EMAIL` for the Google sign-in owner. The connected Resend test message was accepted but its status was suppressed, so delivery must be verified before release.
