# Stage 1: Foundation

Status: APPROVED by R2; implementation and merge gates remain pending.

## Scope

Build the Next.js App Router application, strict TypeScript, Tailwind, Supabase authentication and authorization, user-scoped database foundation, plans and entitlements, feature flags, real page layouts, security headers, CI and Vercel linkage. Later stages implement actual market data, scoring, trading, forecasts and LLM jobs. Do not fabricate live data or financial results.

## Acceptance criteria

1. Use Supabase Google sign-in only, including previews and production. Passkeys, magic links, invitations, recovery workflows and a Resend domain are not part of this stage. Only the owner (`bajideace@gmail.com`) and explicitly allowlisted friends may access the app; public signup is off. The owner adds a friend by email in Users; the friend signs in with Google without an invitation email. Denied users see “ngxwall is invite only. Ask the owner for access.” and are signed out. Enforce allowlist membership server-side on each protected request and deny a removed user. Authentication provider and email delivery use replaceable interfaces.
2. Authenticated sessions last at most 30 days. Authentication cookies and redirects are protected, credentials are server-side, and production and preview credentials or sessions cannot be used to bypass their respective authorization checks. Public signup must not permit unapproved users to obtain app access.
3. All user data is scoped by `user_id`, with RLS enabled on every application table and no anonymous data access. Test access across multiple users. Database roles `ai_proposer` and `auto_approver` cannot read or mutate unrelated data; grant only their specified insert capabilities when their target tables and safeguards exist. No real-money trading capability exists.
4. Establish an internal founder plan, entitlements and feature flags with all features enabled for allowlisted users and authorization enforced on the server; do not show plan labels to users. The owner-only Users page lists email, name, role, status and last sign-in, and supports adding an email, revoking access and sessions, and restoring access. The owner cannot be revoked or demoted. Access changes take effect in authorization checks. No billing or paid plans are introduced without an owner decision.
5. Implement real responsive, phone-first desktop and mobile layouts for all pages specified by DESIGN.md, including Wall, News, Screener, Stock, Why this call, Forecast, Paper, Portfolio, Rules and Users, using `design/mockups/README.md` and the accompanying HTML as layout and style references. Main is the phone Wall, Desktop the desktop Wall, and News, Screener, Stock, Why, Forecast and Paper correspond to their named screens. Sign-in, Portfolio, Rules and Users follow the same style. Sample mockup values are illustrative and must not be shown as live data; ignore support.js and DCLogic. Use the documented palette, Inter body, Space Grotesk headings, tabular numbers and five-item phone bottom navigation. Dark theme; reserve green and red for price moves. Display the exact notice “AI powered news aggregator. Not financial advice.” on every screen, including sign-in and error states. Render calm empty states using the approved pattern “[What this shows]. Data appears once [source] is connected.” Do not present mock data as live data.
6. CI always reports the required quality job; it skips build steps only for verified docs-only changes, and otherwise runs npm ci, typecheck, lint, tests, build, and migration RLS checking. Gitleaks runs on PRs to main. Test both classifier paths. Configure and verify security headers for app and authentication flows.
7. Link the existing Vercel project `ngxwall` in “Bajide's projects” to `cipherhq/ngxwall`. An Ignored Build Step skips preview builds only for changes limited to `specs/`, `docs/`, `design/`, or `*.md`; production builds proceed. Unknown diff state triggers a build. If no READY preview exists, the latest READY production deployment may be reused under the same conditions. A docs-only change may reuse a prior READY preview only when CI confirms every changed file matches the skip list and app files are identical to that preview's commit; record the accessible READY preview URL and its deployed commit SHA, verify clean logs, and fail closed when proof is absent or ambiguous. Include rename, deletion, first-deployment and missing-base cases in the comparison. Other changes require a READY preview with clean logs for the current head. Do not enable paid Vercel features without owner approval.
8. Environment examples contain names and empty values only; secrets are configured server-side in Vercel or Supabase, never committed or exposed as `NEXT_PUBLIC_`. Include `RESEND_API_KEY`, `ALERT_FROM_ADDRESS`, and `OWNER_EMAIL`. Document where the owner supplies the key; do not request its value in chat. Resend test-mode alerts use `OWNER_EMAIL`; no verified production sender domain is required now.
9. Record the LLM budget policy for later implementation: USD 3 per WAT calendar day; alert at 80%; pause all LLM jobs at 100% until WAT midnight or an owner cap increase. Atomically reserve the maximum cost before each call, settle actual usage, and release the remainder. Fail closed and alert if pricing or usage is unavailable. No LLM jobs are introduced in Stage 1.
10. Build the Graphify index at the start of Stage 1 and refresh before each R4 and R5 review; record the indexed commit and any partial coverage.

## Data changes

Define minimal identity, allowlist, plans, entitlements and feature-flag records needed for the access design. Prices, news, tags, scores and Forecast are shared. Portfolio, Rules, both paper accounts and race data are per user; user-owned application data carries `user_id`. Migrations enable RLS and include indexes, ownership constraints and least-privilege grants. Avoid speculative market or paper trading tables. Service roles must not bypass RLS or be assumable by public clients.

## Security

Enforce Google identity verification, allowlisting, entitlement and flag authorization server-side; never rely on editable client metadata. Secure OAuth redirect URLs, cookies and session handling. Revalidate access after removal. Protect admin actions to manage allowlisted users. Use least privilege, validate inputs, and configure appropriate security headers. Avoid preview backdoors in production and do not expose service credentials or render untrusted content as HTML.

## Test plan

- Exercise Google auth callback, valid and invalid identities, disallowed users, allowlist removal, session expiration, OAuth redirect restrictions, direct protected-route access, the exact denied message, and sign-out on denial. Verify public signup is disabled and production and preview authorization remain isolated.
- Apply migrations in a test environment and assert RLS and grants for all application tables, anonymous denial, cross-user isolation, owner-only listing and management, add/revoke/session revocation/restore, owner cannot be revoked or demoted, shared versus per-user access, entitlement/flag enforcement and forbidden operations for service roles. Inspect Supabase MCP `list_tables` and security/performance advisors.
- Verify real page layouts and exact notice on all states, responsive navigation, calm empty states, security headers and protected routes. Test ignored-build classification including production, docs-only, mixed changes, unavailable diffs, app file identity and recorded preview URL/SHA.
- Run all CI checks. Before squash merge require independent R4 correctness and R5 security PASS on the same head SHA, required live role and anon tests, and preview gate evidence with clean logs.

## Open questions for R2 / owner

- None identified by R1 after the latest owner decisions and receipt of the mockups. R2 must independently assess whether any remain.

## R2 independent revalidation — NOT APPROVED

The revised draft incorporates the supplied Google-only authentication decision, owner/friend allowlist, user isolation, enabled entitlements, source-specific empty-state pattern, strict LLM reservation policy, and conditional reuse of an equivalent READY preview. Those newer owner decisions supersede the earlier passkey, magic-link and recovery requirements. The mockups are still needed to validate and implement the requested layouts, and plan/feature labels remain an open product decision; no APPROVED verdict is possible yet.

R1 should address these remaining gaps before resubmission:

1. Identify the mockup source and its authority, then map each required screen and its empty state to acceptance criteria. Identify the actual source named in each empty state without inventing a data source or copy.
2. Define how an owner adds and removes friends, what fields the Users screen shows, and how the allowlisted friend obtains their first Google-backed account while public signup remains disabled. The implementation must prove unapproved identities never gain app access; do not assume Google OAuth and disabled Supabase signups automatically provide this lifecycle. Owner decisions are needed for user-visible workflow and wording.
3. Specify concrete plan labels and feature/flag names, or obtain owner authorization to keep them internal and define which functions are gated. Test user-scoped data isolation independently of any owner-only management permissions.
4. Specify a verifiable 30-day maximum session lifetime, revocation behavior, and how preview sessions are prevented from bypassing production authorization. Test OAuth callback, redirects and both environments. Clearly distinguish identity sharing from access isolation if environments share a Supabase project.
5. Specify measurable security-header expectations and required environment names for Google/Supabase configuration without exposing secrets. Validate how and where the owner configures OAuth credentials and callbacks; provider configuration may require owner action.
6. For docs-only preview reuse, require proof that the prior READY deployment actually corresponds to the verified identical app tree, is accessible, and has clean logs; CI must fail closed on absent or ambiguous evidence. Test first deployment, missing base, rename/delete and mixed changes. Do not treat the current PR's skipped build alone as READY.
7. Explicitly require both security and performance advisor results to contain zero errors and enumerate R1 → independent R2 approval → R3 → separate read-only R4 and R5 verdicts on the same head SHA. Record a fresh Graphify index immediately before each review and disclose partial coverage.
8. Clarify the budget enforcement scope for future stages: a reservation must cover a call's maximum cost, cap changes and concurrent calls must be serialized, and unavailable pricing/usage must fail closed. The later-stage implementation and its tests remain out of Stage 1, with no LLM jobs introduced now.

This is a requirements validation, not an implementation or security review. R1 should revise the spec after the mockups and outstanding owner decisions are supplied, then return it for R2 review.

## R1 revision after R2 feedback

Mockups are now available at `design/mockups/`; mapping and style guidance are incorporated above. Owner decisions resolve friend onboarding, Users management, internal founder plan and feature visibility. The docs-only preview gate now explicitly requires an accessible prior READY deployment, matching app tree, clean logs, URL and deployed SHA, and fail-closed evidence. The preceding R2 feedback is retained as historical review; independent R2 revalidation is required and no approval is asserted here.

## R2 final revalidation — APPROVED

The latest owner decisions supersede the prior passkey and magic-link requirements. The referenced mockup package now identifies the screen mappings and visual system; mock data is explicitly excluded from live presentation. The revised criteria specify owner-managed friend access, the owner-only Users screen, internal founder entitlements, shared and user-scoped data, source-based empty states, spend policy, and evidence required for preview reuse. No unresolved product question prevents Stage 1 implementation.

Implementation must prove the Google onboarding flow works for newly allowlisted users with public signup disabled, enforce the 30-day session limit and revocation, and verify preview/production authorization. The implementer selects and documents the engineering mechanism and concrete security headers; tests must exercise them. LLM reservation implementation remains deferred to the stage introducing jobs. The existing AGENTS.md gates remain binding, including zero-error Supabase security and performance advisors, independent R4 and R5 read-only PASS verdicts on the same head SHA, and Graphify refresh immediately before each review. If implementation reveals a new product question or conflicts with these criteria, stop and obtain the owner's decision before proceeding.

APPROVED
