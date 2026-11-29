# Forecast validation repair

## Scope and verified diagnosis

Repair the existing cited Forecast generation and publication pipeline without changing its approved product contract. Keep ngxwall private and preserve the shared $3 daily LLM cap. Investigate and explain missing market data separately; this repair does not authorize new data sources or invented values.

Read-only production metadata confirms an attempted report returned measured provider usage and settled without publication. Settlement occurred before the reservation lease expired, ruling out lease expiry for that observed attempt. Invalid model text was correctly discarded. The old generic alert did not retain a bounded rejection reason, so the exact historical content/shape rejection cannot be recovered and must not be asserted as fact.

Code inspection verifies a reliability gap: Anthropic currently receives prompt-only JSON instructions, while Forecast requires an exact structural schema and additional semantic constraints. The API supports provider-native JSON schema output. Provider structural enforcement can improve compatibility but does not prove the historical failure's precise cause and must never replace the existing independent validators.

## Requirements and acceptance criteria

1. Generate Forecast responses using a provider-compatible, bounded structural schema based on the existing report contract and frozen snapshot. Preserve existing Anthropic effort controls when adding schema configuration. Avoid unsupported schema keywords. Keep other provider callers compatible; tagging must not accidentally inherit the Forecast schema.
2. Preserve every current JS and SQL semantic restriction: exact sections/keys, qualitative ASCII claims, prohibited amounts/numeric assertions, frozen citations, known-symbol policy, eligible stock actions and supporting evidence, and unavailable calendar/scorecard datasets. A news-only Forecast is valid only when its genuine cited claims pass both validators; stock sections remain empty when no actions qualify. No fabricated or deterministic fallback report may bypass model validation.
3. Record bounded, non-sensitive rejection codes covering provider termination/refusal or unusable shape, JSON parsing, schema/text/citation/ticker/action/dataset rejection, and publication fencing as applicable. Distinguish confirmed phases; do not infer a content reason when no content was available. Never persist raw rejected output, reasoning, prompts, credentials, arbitrary provider errors, or private source text in diagnostics/logs.
4. Measured failed output settles actual usage exactly once and publishes nothing. Unmeasurable usage remains fail-closed/persistently uncertain under existing reconciliation rules. Preserve existing committed spend, reservations, uncertainty, ledger history, attempts and consumed fingerprints. Do not reset/rewrite historical attempts, change policy/fingerprint versions to bypass consumption, or add automatic repeated paid retries.
5. Preserve maximum-cost reservation before dispatch, actual-cost settlement, model/pricing verification, $3 shared daily cap, 80% warning and WAT day boundary behavior. Include schema/request overhead in existing conservative input bounds; reject requests outside measured/priced limits. No paid model calls before merge.
6. A post-merge repair run may consume only a legitimately fresh material source/signal/rules snapshot through normal eligibility, fingerprint, reservation and cap checks. A previously consumed identical snapshot remains consumed. Report budget/material blockers honestly rather than altering state to force success.
7. Resolve only earlier Forecast-specific failure alerts after a valid Forecast is successfully committed through the same publication pipeline. Preserve alert history using the existing resolution mechanism. Do not acknowledge all job alerts, resolve failures merely on provider success, hide new/unresolved failures, or mutate append-only report/attempt history. Existing private-page authorization remains unchanged.

## Data and security changes

Any diagnostic storage must be narrowly bounded and service-only, with RLS enabled and no anon/authenticated Data API access. Prefer extending existing attempt/status handling without exposing raw content. Any necessary migration is additive and preserves billing/audit history. Publication and associated successful recovery marking must be atomic or fenced to the committed report so crashes cannot falsely report recovery. Diagnostic failures must not double-charge or silently convert rejected output into a report.

## Test plan

- Offline provider fixtures prove the exact Forecast schema is sent, effort controls survive, unsupported keywords are absent, tagging compatibility is retained, and truncation/refusal/ambiguous content cannot publish.
- Valid qualitative cited report fixtures pass both JS and disposable-database SQL validators. Invalid Unicode/numeric assertions, extra keys, missing sections, unknown/duplicate citations, unqualified ticker/action/evidence and nonempty unavailable datasets remain rejected.
- Tests cover bounded diagnostic classification without raw output leakage, measured invalid settlement, unknown-usage uncertainty, expired/revoked publication fences, idempotent settlement, shared cap/reservation concurrency, and unchanged consumed-fingerprint behavior.
- Successful publication resolves only attributable older Forecast failures; failed publication and unrelated alerts remain active. Retain owner alert history.
- Run the repository's required typecheck, lint, test, build and disposable-database RLS/role tests. No production mutation or paid generation is needed for pre-merge testing.

## Gates and production verification

R2 independently validates these requirements before implementation. Refresh Graphify before separate read-only R4 correctness and R5 security passes; both must PASS on the exact PR head. Complete CI and required Supabase RLS, role, anon-denial and security/performance adviser checks. No preview deployment is required.

After an authorized squash merge, apply only reviewed migrations, verify production READY, clean logs and existing Google/allowlist access, then run one bounded Forecast attempt only if a legitimate fresh material snapshot and current shared budget allow it. Verify the committed report is readable in production with genuine citations, required sections and appropriate empty stock sections; verify actual/reserved/uncertain spend and narrowly resolved old alert. Never claim success from a provider response alone. If production verification fails, follow AGENTS.md's reviewed revert procedure while retaining spent/audit history; report the actual blocker.

## Assumptions

This is an engineering repair of the existing approved Forecast contract. Rejection diagnostics are finite codes, not a new owner-facing product taxonomy. Missing historical inputs remain unavailable; no new ingestion, backfill, paid feature, cap increase, auth change or data deletion is included. The precise historic validation reason is unrecoverable because retaining rejected model text was intentionally prohibited.

## R2 review

APPROVED — independent R2 requirements validation.

Reviewed against AGENTS.md, DESIGN.md and the existing report-policy contract. This is a bounded repair of approved Forecast behavior and an explanation of existing unavailable-data states, not a new source, scoring rule, investment action or product capability. No unresolved owner product decision is introduced.

The spec preserves private access, untrusted-input handling, independent semantic validation, append-only report/attempt and billing history, maximum-cost reservation, the shared USD 3 daily cap, consumed-snapshot fences and uncertainty pauses. Provider-native schema output is an engineering reliability control, not evidence that the historical failure has been precisely diagnosed. Success is a committed, independently validated report, not merely a successful provider response; old alerts may be resolved only after that commit and only for attributable Forecast failures.

Implementation verification must also cover the missing-data explanations: distinguish unavailable change from zero; explain insufficient history and missing sourced fundamentals without implying that a feed or backfill exists; do not show benchmark total-return indices as yields. Existing authenticated navigation and mandatory disclaimer remain unchanged. All pre-merge mutations stay on a disposable database, with separate R4/R5 passes on the same head, CI and Supabase gates, followed by actual production publication verification within normal budget/materiality checks.

### Missing-data explanations

Show concise explanations on the Screener and Wall for unavailable inputs instead of presenting unexplained dashes. Explain that volume/20-day and 52-week measures require sufficient verified history; P/E and yield require sourced fundamentals; complete scores require all their approved inputs; sentiment requires eligible linked evidence. Do not substitute zero for unknown change. The Wall index/macro strip has no connected feeds; explain this explicitly, retaining unavailable values. Existing owner-entered benchmark total-return indices must not be presented as yields. No new collection, backfill or fabricated input is included.
