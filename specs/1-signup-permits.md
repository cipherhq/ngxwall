# Stage 1 addition: database-enforced signup permits

Status: APPROVED by R2; implementation and merge gates remain pending.

## Scope

Enforce the owner's closed-signup decision at the database boundary, rather than making access depend on the public Auth settings endpoint's `disable_signup` field. This amends Stage 1; its Google-only sign-in, owner-managed allowlist, session controls, RLS, CI and merge gates remain applicable. Leave the dashboard signup toggle unchanged.

## Acceptance criteria

1. A migration creates `public.app_signup_permits` with `email text primary key check (email = lower(email))` and `created_at`. It enables RLS and explicitly denies anon and authenticated roles access. Only trusted server-side administration may manage permits. Seed `bajideace@gmail.com` idempotently without disturbing the existing confirmed Auth user, owner allowlist row or founder entitlement.
2. A `BEFORE INSERT` trigger on `auth.users` rejects an insert unless `lower(NEW.email)` matches an existing `public.app_allowlist.email` or `public.app_signup_permits.email`. Null or empty addresses must not accidentally pass. The trigger applies irrespective of provider and fails closed on errors. The trigger function is `SECURITY DEFINER` with a fixed, safe `search_path`, fully qualified relations, minimal privileges, and no public/anon/authenticated RPC execution. Migrations must preserve Supabase Auth operation and not weaken existing grants or RLS.
3. The owner-only Users action normalizes and inserts the friend's permit before pre-creating their Auth user. Unauthorized callers cannot create permits. Handle duplicate, failed, and concurrent provisioning without granting an unintended identity access or leaving a silently reusable orphan permit; avoid deleting pre-existing data created by another request. A permit alone is not an application session or allowlist entry. Revocation and restoration continue to enforce existing session invalidation and user access rules; the owner cannot be revoked or demoted.
4. Remove the runtime requirement that `/auth/v1/settings` return `disable_signup: true`. Preserve the per-request active allowlist, session, entitlement and verified Google identity checks. The signup trigger does not authorize a password or other provider to use the app.
5. `RUNBOOK.md` records that the dashboard toggle was reported off while the cache-bypassed public settings endpoint reported `disable_signup: false`; no assumption about the cause is made. Document owner-managed permit provisioning, least-privilege access, failed provisioning cleanup/retry and how to inspect the database trigger and settings without exposing secrets.
6. Before merge, require CI green, Supabase MCP table/RLS inspection, anon denial, role tests, security/performance advisors with zero errors, and independent R4 correctness and R5 security PASS on the same head SHA. Refresh Graphify immediately before each review. No preview is required. After squash merge, verify production deployment READY, clean logs, owner Google sign-in works and a non-permitted account is refused; if production verification fails, revert via a new PR.

## Data and security

This migration adds a single permit table and an Auth insert guard; it must be versioned after the already-applied foundation migration. No service secret is committed or sent to the browser. The trigger's execution identity and safe object resolution are explicitly tested, including direct insert attempts, lower-case matching, null or malformed email, all existing Auth insert pathways, revoked users and privilege boundaries. Guard errors must not expose sensitive allowlist or permit data. Keep the existing allowlist as the decisive application authorization check after every login.

The new trigger must run before an untrusted signup can be persisted. PostgreSQL transaction behavior and provisioning cleanup must be checked for concurrent adds and failures, including failure after Auth user creation or entitlement insertion, to avoid granting a stray permit or removing another operation's permit. The owner may later restore a revoked member; access must remain denied until restoration.

## Test plan

- Run integration tests with the actual Supabase Auth API and project publishable key: a randomly generated non-permitted email's direct `signUp` fails and creates no `auth.users` row; a distinct permitted test email's direct `signUp` succeeds and persists the intended user. Use test-only records, avoid disclosing credentials, and clean up only records created by the test. If Supabase rejects signup before the database trigger because the dashboard toggle is disabled, record that as an unresolved verification conflict rather than claiming the positive test passed.
- Exercise the trigger directly in controlled database transactions for case normalization, missing/null email, permitted and allowlisted addresses, and non-permitted users. Verify actual trigger registration on `auth.users`, fixed `search_path`, security-definer ownership, grants and lack of anon/authenticated table/function access via Supabase MCP.
- Test Users owner authorization, permit-before-create ordering, duplicate/concurrent requests, rollback or safe cleanup of failures, restore/revoke and session invalidation. Verify existing owner row and entitlement remain unchanged; run actual owner Google sign-in after production deployment.
- Test Google callback/session verification with both values of `disable_signup`, keeping other Google-only and allowlist checks intact. Run CI, migration checks, R4/R5 reviews, advisor and role gates, and record exact head SHA.

## Open validation item

The required positive direct `signUp` test may be blocked upstream if Supabase itself enforces the dashboard's disabled-signup setting before the database trigger. R2 should verify whether both requested tests are simultaneously executable in the target environment and identify any owner decision required if they are not.

## R2 independent validation — APPROVED

The scope and acceptance criteria reflect the owner's database-enforced signup decision, preserve the existing per-request authorization and Google proof, and retain the production-only deployment and review gates. The permit must never itself authorize application access; provisioning cleanup must not remove another concurrent request's permit or user. The trigger must use a fixed search path, fully qualified relations and fail closed for null emails, and the permit table and trigger function must remain inaccessible to anonymous and authenticated API roles.

No additional product decision is required to begin implementation. The positive public `signUp` test is an explicit, non-waivable acceptance criterion: execute it against the specified environment without changing the dashboard toggle. If Supabase rejects permitted signups upstream, report the observed failure and do not claim this criterion or the merge gate passed. Direct signup test addresses must be controlled test-only identities; cleanup must remove only records created by the test. Inspect existing Auth triggers and migration history before applying changes; validate in a transaction or isolated environment where possible, then verify the deployed trigger, table privileges, owner state, advisors and role tests through Supabase MCP. Test permit cleanup and concurrent provisioning, including failure to create or delete an Auth user, before R4 and R5.

APPROVED
