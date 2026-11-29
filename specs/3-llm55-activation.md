# Stage 3 addition: Claude 5.5 pricing and existing-news activation

## R1 scope and authority

The owner configured Vercel Production with `LLM_PROVIDER=anthropic`, sensitive `ANTHROPIC_API_KEY`, `LLM_TAGGING_MODEL=claude-haiku-5-5`, `LLM_REPORT_MODEL=claude-sonnet-5-5` and `LLM_DAILY_SPEND_CAP_USD=3`. Verify both exact model IDs in the reservation pricing policy, redeploy through the existing gates, resume tagging the 47 already imported stories, and report validated tag counts, measured spend, remaining reservations and alerts. Reports, signals, trades and any new paid Vercel feature remain outside this addition. Existing USD 3 daily authorization covers these tagging calls; no cap increase is authorized.

Current JS and SQL pricing recognize only the previous Haiku 4.5 snapshot and an OpenAI snapshot. Preserve the existing pause until the new pricing and request compatibility have been reviewed and deployed. Never substitute a similarly named model, alias or estimated rate to make activation succeed.

## Official evidence checked 2026-11-29

- [Haiku 5.5 overview](https://platform.claude.com/docs/en/models/haiku-5-5/overview): exact ID `claude-haiku-5-5`, 1M context, pricing per million tokens at input <=100,000: input USD 0.10, output USD 0.50, cache reads USD 0.01; for input >100,000: input USD 0.50, output USD 2.50, cache reads USD 0.05.
- [Sonnet 5.5 overview](https://platform.claude.com/docs/en/models/sonnet-5-5/overview): exact ID `claude-sonnet-5-5`, 1M context, input USD 2, output USD 10 and cache reads USD 0.10 per million tokens.
- [Haiku migration guide](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide): fixed model ID without separate date alias, omit temperature/top_p/top_k, adaptive thinking is enabled by default, choose lower effort for lightweight tasks, select content blocks by type, and include billed thinking output in token usage. Max-token termination can contain thinking without final text.
- [Official pricing](https://platform.claude.com/docs/en/about-claude/pricing) confirms the Haiku tier threshold and separate cache-write rates. The app does not request caching writes, tools, batch, priority or regional routing. An unexpected billable category must fail closed rather than be treated as free.

These are versioned verification facts, not perpetual pricing assumptions. Keep an explicit review/expiry boundary and deny unverified or expired models/pricing.

## Assumptions and engineering choices

1. Keep the existing 1,600-token output bound, including thinking. Use Haiku's documented adaptive thinking and low effort. Do not assume `between_tools` is supported by Haiku merely because Sonnet supports it. No model reasoning is requested, stored or displayed.
2. Reserve using the full verified input context maximum and worst applicable tier, then settle the measured response tier. A bound of 1,000,000 input tokens plus 1,600 output tokens reserves 504,000 micro-USD for Haiku and 2,016,000 micro-USD for Sonnet. If a verified provider limit differs, update both policies and the evidence before enabling; never under-reserve.
3. The currently imported original cohort has `first_seen_at < 2026-11-29T13:06:00Z` and contains 47 articles. Record its pre-activation tag and usage baseline using read-only production checks. Prefer oldest-first queue selection by `first_seen_at,id` so newer feed imports cannot indefinitely starve this cohort. Do not delete or suppress later arrivals.
4. An owner-only manual action may process one already queued article per invocation using the same reservation/settlement runner as scheduled tagging. This allows bounded verification without exposing the cron credential. Repeat only under the existing write quota and financial safety states, until the original cohort is tagged or a real pause/failure requires intervention. This is not an automatic free retry loop for uncertain or invalid calls.
5. The database's audited cap remains authoritative and must equal USD 3 for this activation. The env value does not silently overwrite an owner-edited setting or clear a global uncertainty pause. If the configured value and DB cap disagree, report the mismatch and deny activation rather than raising the cap implicitly.

## Acceptance criteria

### Pricing and financial safety

1. Add both exact Claude 5.5 IDs to the server-side JS and SQL reservation/settlement policy with consistent integer micro-USD arithmetic, provider context bounds, tier rules, pricing version and expiry. Existing settled rows retain the version and rates needed for immutable historical accounting; upgrading active policy must not rewrite prior provenance or erase a reservation.
2. Haiku settlement selects the documented prompt-length tier at 100,000/100,001 total billed input tokens, including relevant cached input according to the official billing definition. Do not choose the lower tier from uncached tokens alone. No cache-write request is sent; unexpected write/tool/other unmeasurable usage retains maximum exposure and pauses work. Measured cached usage is either priced correctly or explicitly rejected conservatively before any assumption of free cost.
3. A full-context reservation uses the higher Haiku tier for input and output and never the short-prompt headline rate. Sonnet has verified pricing but this task makes no report-model call. Unknown/missing/mismatched model, pricing version, expired pricing or missing configuration cannot grant a provider call. Activation checks both configured tagging and report model pricing.
4. Preserve atomic reservations, USD 3/WAT-day cap, 80% alert, 100% pause, original accounting-day settlement, immutable usage, uncertain maximum exposure and durable global pause even when alert persistence fails. No manual action or environment change clears uncertain usage, manufactures usage, bypasses the cap or permits an unreserved call.

### Provider compatibility and output

5. The Claude 5.5 request omits unsupported sampling parameters, uses a documented compatible lightweight thinking/effort setting, ends with a user message, and requests no tools, caching writes or report work. Preserve 30-second outbound timeout, bounded response body and zero automatic provider retries.
6. Require the actual response model and request ID and complete billable usage before measured settlement. Account for thinking through measured output usage. Safely find the final text block by type when thinking/redacted-thinking blocks precede it; never persist those reasoning/signature blocks or raw provider output. Reject malformed/ambiguous output as an analysis failure rather than trusting block position.
7. Known billed usage with no complete valid text, refusal or `max_tokens` settles actual cost without publishing a tag. Unknown usage or model/pricing mismatch retains uncertainty and pauses; do not confuse an ordinary measured truncation with unknown billing. Strict existing tag schema, known symbols, quoted untrusted headlines and no execution amounts remain unchanged.

### Owner invocation and privacy

8. Add a minimal owner-only POST action/control to tag the next already queued story. Require current active owner session, same-origin protection, existing 30-per-rolling-minute write limiter, no arbitrary model/article/provider/URL parameter, and the existing single-call runner. Never return credentials. Set the function maxDuration to 60 seconds. Empty body and no query parameters are sufficient. Member/anonymous/CSRF requests do not reach the runner. Reader GETs cannot initiate LLM work.
9. A successful owner action reports a sanitized outcome and fresh counts/status. A paused, uncertain, unavailable or rate-limited result stops repeated dispatch; honor Retry-After before any further owner action. Invalid schema/output is billed and reported accurately, with no fabricated tag or unbounded retry loop. Normal scheduled tagging remains available under the same oldest-first and financial controls.
10. Preserve private access, server-only secrets, per-user isolation, RLS and denied anon/authenticated Data API access, immutable histories, mandatory disclaimer and in-app-only alerts. Do not use email, change NGX scheduling/collection or re-import prices.

## Data changes and security

Use a forward migration for new pricing functions/version handling and oldest-first queue selection, preserving existing rows and function privileges. New or changed RPCs remain service-only with fixed search paths. No existing migration is rewritten to pretend production already has new pricing. No new user-facing access or secret storage. Any new table must enable RLS and retain denied API access; a new table is not required for the fixed initial cohort monitor.

The owner POST uses server-selected existing queue data and configured model only. It must not accept caller-provided owner identity, financial rate, request cost, model, article text or provider endpoint. Preserve the existing audited owner resume/reconciliation flows; do not automatically reconcile old unknown charges.

## Test plan

- JS and disposable SQL agree exactly for both model rates, cache reads, full-context maximums, fractional micro-USD rounding, unknown/mismatched/expired versions, 100,000/100,001 Haiku tier boundary and context/output bounds.
- Provider requests omit forbidden fields; adaptive/low-effort settings are correct; thinking-plus-text, thinking-only truncation, refusal, unknown block, missing model/ID/usage and unexpected billable categories follow the intended measured/uncertain branches. No reasoning, raw output or credentials reach persistence/logs.
- Existing cap/race/80%/100%/cross-midnight/late-settlement/alert-outage regressions remain green under new active pricing. Verify old historical provenance stays unchanged and no config/cap mismatch silently increases spend.
- Owner/member/anonymous/CSRF/query/body and rate-limiter tests prove only authorized bounded POST work can dispatch. Reader tests prove no LLM call; repeated owner calls honor pause and quota. Oldest-first queue and original cohort counting remain deterministic when new stories arrive.
- R1 -> independent R2 APPROVED -> R3 PR -> refreshed Graphify before independent read-only R4/R5 PASS on one exact head -> CI typecheck/lint/test/build/RLS/secrets and existing merge gates. Production DB mutation/calls occur only after the approved merge and migration; no paid pre-merge smoke calls.

## Post-merge verification and report

Apply the reviewed forward migration, redeploy with the owner's Production settings and verify READY, private owner access and clean logs. Inspect only env metadata/non-secret model configuration; do not read or print API-key values. Confirm both configured models are verified and DB cap is USD 3 before any paid call. If either model/cost is unverified, remain paused and report the blocker instead of dispatching.

Resume safely through existing owner checks and the bounded manual action. Process the initial 47-story cohort under the cap, pausing immediately for real uncertainty or other fail-closed state. Verify tag counts on that fixed cohort separately from newly ingested articles; count validated tags, settled invalid outputs, pending items, uncertain reservations and any in-flight exposure. Report actual ledger spend (with accounting day and as-of), remaining reservations, alerts and production deployment/PR/head/merge evidence. Do not claim all 47 were tagged merely because 47 requests were attempted. Make no Sonnet report calls. If production verification exposes a release defect, disable the affected tagging trigger and revert through a new reviewed PR per existing rules.

## R2 validation

## R2 independent validation — APPROVED

Independently reviewed this addition against the owner’s configured model IDs, existing USD 3 authorization, current AGENTS.md instructions, DESIGN.md and official Anthropic model/pricing/migration documentation. Scope, acceptance criteria, data/security changes and test/release plan are sufficient for R3. No new owner product decision is required to verify the configured models and process the already imported cohort. The owner-only single-call POST is an engineering mechanism for the expressly requested activation, not a public signup, report or trading feature.

Approval requires these precise interpretations:

- Anthropic’s [long-context pricing section](https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing), checked 2026-11-29, states that Haiku’s prompt threshold counts all input, including cache reads and cache writes. For this app, reject unexpected cache writes and normalize any supported cached-read usage into total input before selecting the 100,000/100,001 tier; never choose a tier from uncached `input_tokens` alone. Rejecting unexpected cache reads conservatively is acceptable until their measured accounting path is verified. No category is silently free.
- Keep the worst applicable tier for the full-context reservation. The 1,000,000-input bound is conservative within the documented 1M context; output remains capped at 1,600. JS and SQL must agree on the actual accepted limits and exact micro-USD result. No short-prompt price may be used for the maximum reservation.
- Haiku compatibility is supported by adaptive thinking with documented low effort, omitted sampling controls and content-block selection by type. `between_tools` is not presumed for Haiku from Sonnet documentation. Thinking output is included in billed output usage and is never persisted or displayed.
- Config/env cap consistency is an activation preflight. It must not overwrite the authoritative audited DB cap or implicitly authorize new spending. Future owner cap changes still use the existing audited control rather than being silently reset from this deployment’s environment.
- Capture and report the original 47-item cohort independently from later imports. Oldest-first queue ordering is an engineering fairness choice; it must retain lease/idempotency, finite retry/backoff, authorization and budget safeguards. A request attempt is not a validated tag.
- No real paid call or production mutation is authorized before all existing gates and reviewed merge/migration. After activation, any unverified model/pricing or uncertain usage remains fail-closed. Sonnet is priced/verified but no report call is made in this addition.

APPROVED
