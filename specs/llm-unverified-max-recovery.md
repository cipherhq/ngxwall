# LLM unverified-maximum settlement and Forecast recovery

## Scope and owner decision

Replace indefinite uncertainty for dispatched calls without trustworthy usage with the owner's conservative settlement policy: charge the entire previously reserved maximum, retain an explicit unverified basis and explanation, alert in-app, and permit further work within the unchanged $3 shared daily cap. Pause new LLM admissions after the third such event in the same WAT day. Restore reliable Forecast generation while preserving all existing report validation, consumed fingerprints and audit history.

The observed failed report request elapsed approximately the configured thirty-second request timeout before failure. This is consistent with timeout, but does not establish the provider's exact cause or usage. Never describe unverified usage as measured or zero.

## Settlement requirements

1. Add an explicit ledger basis `settled_unverified_max` with a bounded explanatory note. Charge exactly the reservation's frozen maximum, against its original WAT budget day. Token fields that are not measured remain NULL; never invent token counts, measured provider usage or provider request identifiers. Preserve existing actual-usage rows and historical reservations.
2. Settlement atomically consumes the reservation, releases its reserved amount into committed spend at the same full amount, appends exactly one ledger record and records an in-app alert. Use a reviewed service-only RPC with fixed authorization and search path. An owner-only recovery operation may settle the specifically identified historical reservation after merge; no arbitrary client-supplied price or cost is accepted.
3. Apply this policy to future missing/untrustworthy usage and crashed expired dispatched reservations. Handle reserve-before-dispatch failures according to provable existing dispatch state; do not infer zero usage for admitted/dispatched work. Expiry reconciliation must use frozen reservation values and remain atomic under concurrent callers.
4. Actual settlement and maximum settlement race safely: exactly one wins; repeated recovery is idempotent. Late measured responses cannot overwrite the maximum charge, issue refunds, republish output or insert a second ledger row. Consumed reservation state fences publication permanently, including responses arriving after expiry/max settlement.
5. A measured response with invalid report/tag output settles its measured actual usage under existing checks. It is not a missing-usage event and does not count toward the three-event threshold. Preserve existing uncertainty records and pauses that are outside the explicitly authorized conversion policy; never blanket-clear independent pause causes.

## Admission and day-boundary requirements

Count unverified-maximum events by the reservation's original WAT day. The third event atomically records a daily pause with settlement so no admission can pass after that commit. Existing shared-budget locks must serialize settlement and admission. The next WAT day may admit jobs under its own cap and fresh daily event count, while independent unresolved security/pricing/usage pause causes remain enforced. Reconciliation of an older day must not accidentally pause or consume today's budget.

Keep the $3 daily cap, maximum-cost reservation before every request, verified model pricing, 80% warning and shared tagging/report accounting. No cap increase, deletion, reservation reset or fingerprint/version bypass is authorized. If a valid fresh Forecast reservation cannot fit the remaining budget, report that blocker and wait for a legitimate later budget day; never reduce the reservation dishonestly to force a run.

## Forecast and diagnostics repair

- Use a forty-five-second report HTTP timeout within the existing sixty-second function limit, leaving bounded settlement margin. Tagging timeout behavior may remain unchanged unless required for compatibility. Avoid automatic repeated paid retries.
- Use a stable, simple provider-native report JSON schema rather than per-snapshot enums/shape compilation. Preserve effort settings and tagging compatibility. Structural enforcement supplements, and never replaces, unchanged JS and SQL semantic validators. Do not normalize away ticker, citation, amount, numeric-text or other rejected assertions.
- Record finite safe provider phases/error codes: timeout, HTTP status class, response/stream failure, JSON parsing, unsupported response shape, missing billing metadata or billing/model identity mismatch, and publication/validation fencing where confirmed. No raw response body, rejected model text, reasoning, keys, prompts, arbitrary exception messages or private source text enters diagnostics/logs.
- Keep fingerprint/material-change eligibility unchanged. Only a genuinely fresh material snapshot can receive a new attempt; no reset or policy-version workaround. A valid news-only Forecast may retain empty stock sections when existing eligibility requires it. Never fabricate a fallback Forecast.
- Only successful committed publication resolves attributable older Forecast failure alerts, preserving alert history. Unverified-usage alerts remain honest billing notices and unrelated alerts remain untouched.

## Data, authorization and security

Migrations are additive. RLS remains enabled on all tables with no anon/authenticated Data API access. Owner recovery requires authenticated active owner authorization at the app boundary and service-only database access; members cannot recover reservations or change budgets. Fixed-cost accounting derives exclusively from the frozen database reservation. Preserve existing actual ledger, attempt, report, diagnostic and alert history. No production mutation or paid request occurs before merge.

## Test plan

Use offline provider fixtures and disposable databases for:

- Atomic actual-versus-maximum races, repeated recovery, crash expiry, old-day settlement, null unmeasured tokens, full frozen-cost ledger basis/note, and late-response publication denial.
- Concurrent shared $3 cap admission, third-event atomic pause, next-WAT-day reset, old-day reconciliation and preservation of independent pause causes. Confirm measured invalid output does not increment missing-usage counters.
- Forty-five-second report cancellation, provider phase classification, safe diagnostic bounds, stable schema/effort settings, and unchanged tagging compatibility.
- JS/SQL semantic agreement for valid reports and rejected numeric claims, Unicode, citations, symbols, actions, extra keys and unavailable datasets; unchanged material/fingerprint consumption and uncertainty history.
- Owner/member/anon permission boundaries, RLS and role tests, migration compatibility and the complete repository typecheck/lint/test/build gates.

## Review and production verification

R2 independently approves this spec before implementation. Refresh Graphify before separate read-only R4 and R5 reviews; both PASS on the exact head. Complete CI, Supabase table/RLS checks, anon/role tests and zero-error security/performance adviser gates. No preview is required.

After squash merge and READY production verification, apply only reviewed migrations, invoke the narrowly authorized historical recovery once, verify its original-day full maximum ledger charge and pause/admission state, and check clean logs and Google/allowlist access. Generate a Forecast only when normal fresh-material and budget checks permit. Verify the actual committed valid report in the live UI and its citations, spending basis, reservations and alert state. If budget/material prevents generation, report it explicitly and continue when eligible without changing the cap. Follow reviewed revert procedures if production verification fails, retaining all ledger/audit history.

## Assumptions

The new settlement policy supersedes indefinite unknown-usage pausing only for the owner's explicitly defined missing-usage class. Full-maximum charges are deliberately conservative estimates, not measured usage. No new source, paid feature, pricing change, auth relaxation, data deletion or cap increase is included.

A reservation too large for the remaining daily capacity is refused without pausing smaller affordable jobs. Actual full-cap exposure and the third unverified event still pause new admissions. This changes no cost bound and never lowers a reservation to force a call.

### Implementation clarification

The existing global safety flag has no recorded pause cause. Automatic maximum settlement must not clear it. Expiry conversion applies to expired reserved work; preexisting uncertain records require explicit owner recovery. For the specifically authorized historical recovery, settle the frozen maximum, then use the existing owner-resume checks only if no other uncertainty, invalid pricing or daily threshold remains. A failure of the accounting transaction itself stays fail-closed. Daily unverified-event pausing is separate from this global flag.

## R2 review

APPROVED — independent R2 requirements validation.

The owner's new conservative maximum-charge policy expressly supersedes indefinite uncertainty for the identified missing-usage class. It does not raise the USD 3 daily cap or authorize clearing other pause causes. Full frozen-reservation charging, NULL unmeasured tokens, an explicit unverified ledger basis, original-WAT-day attribution and the atomic third-event admission fence make this distinction auditable. Actual/max races and late-result publication fencing are acceptance requirements, not optional implementation details.

The provider changes are bounded engineering repairs of the existing Forecast contract: a stable structural schema and longer bounded report timeout do not replace JS/SQL validation, consumed-fingerprint rules or normal budget admission. Safe diagnostics and success-only attributable alert resolution remain required. No unresolved product choice is introduced.

Implementation must reconcile AGENTS.md/RUNBOOK descriptions of the superseded missing-usage policy, explicitly retain independent pause causes, and prove the owner-only historical operation cannot accept arbitrary costs or clear unrelated uncertainty. The supplied test plan covers these boundaries alongside same-head R4/R5, CI, disposable-database security checks and genuine post-merge verification. A budget/materiality blocker is an honest verification result, never grounds to reset state or reduce reservations.

R2 clarification acknowledgment: the implementation clarification is consistent with APPROVED. An unclassified legacy global pause is not automatically cleared by settlement; explicit owner recovery and the existing guarded owner-resume path remain distinct operations. Expired reserved work may follow the new conservative policy, while preexisting uncertain records retain their owner-recovery requirement. Accounting transaction failure remains fail-closed, and the daily event-count pause remains independently enforced.
