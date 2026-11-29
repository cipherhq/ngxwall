# Revert failed Forecast generation change

## Scope and reason

Post-merge production verification of the Forecast structural-output repair failed before a valid report was published. No measured provider usage response or valid report was available. The failure timing is consistent with a request timeout, but the exact cause is not proven. Follow AGENTS.md's requirement to revert failed production behavior through a reviewed PR.

Restore the pre-repair Forecast generation code and its corresponding tests from baseline commit `84cf9c7cb6d72bb3fd4e1885c14babe9e2844151`. Preserve additive database audit/diagnostic changes, measured and uncertain billing history, and the existing global uncertainty pause. This is a narrow behavioral revert, not a retry or billing reconciliation.

## Acceptance criteria

1. Restore `lib/llm/providers.ts`, Forecast policy implementation/declarations, Forecast runner, and their report-adapter/policy/runner tests to the baseline behavior. Review the exact diff to ensure only the failed generation path and directly corresponding tests are reverted.
2. Retain the additive Forecast diagnostic migration/table, safe SQL legacy compatibility wrapper and budget tests. Retain unrelated missing-data UI and RUNBOOK improvements. No migration rollback, audit deletion, historical attempt/report rewrite or schema removal is authorized.
3. Preserve the persistent global uncertainty pause, outstanding reservations, consumed fingerprints, usage ledger and all alert history. Do not release unknown spend, reset attempts, resume jobs, invoke a model, increase the $3 daily cap, or change pricing verification. The unresolved original Forecast alert remains unresolved until a genuinely valid publication proves recovery.
4. The restored caller remains compatible with the retained SQL wrapper and database contract. All model dispatch remains blocked while global uncertainty is active. Retained diagnostics must not create a publication bypass or weaken authorization, validation or billing checks.
5. A provider-console usage investigation is separate reconciliation work. This PR must not infer usage or treat a timeout as proof of zero cost.

## Security and data changes

No new data changes or production writes are required by this revert beyond deploying the reviewed application code. RLS, service-only diagnostic access, append-only histories and existing private Google/allowlist access remain enforced. Do not include rejected model content, private production identifiers or sensitive usage details in public artifacts.

## Test plan and gates

Run typecheck, lint, the complete relevant offline test suite, build, and required disposable-database RLS/role tests. Verify the restored adapter/policy/runner behavior and retained SQL compatibility wrapper; specifically verify that active global uncertainty prevents reservation/dispatch and that no test clears real production state.

R2 independently approves this spec before implementation. Refresh Graphify for separate read-only R4 correctness and R5 security reviews, both PASS on the same head SHA. Complete required CI, Supabase RLS/anon/role checks and security/performance adviser checks. No preview or paid model call is required.

After squash merge, verify production deployment READY, clean runtime logs and existing Google/allowlist access. Verify paused LLM state remains intact with no new dispatch from this verification. Report the unresolved Forecast and uncertainty state honestly; this revert does not claim a valid Forecast or resolve the original incident.

## Assumptions

The baseline application path is restored because the newly deployed generation path failed production verification. Retaining additive SQL changes avoids destructive rollback and preserves incident evidence. Restoring the old caller does not authorize another generation attempt while billing remains uncertain.

## R2 review

APPROVED — independent R2 requirements validation.

The scope follows the mandatory failed-production-verification revert in AGENTS.md without introducing a product choice. Restoring only the baseline provider/report generation path and corresponding tests is compatible with retaining additive diagnostic storage and the legacy `forecast_settle` wrapper. The test plan explicitly requires proving that compatibility and the persistent global pause before release.

The revert preserves the shared USD 3 cap, unknown-spend reservations, consumed fingerprints, usage and alert history, private authorization and semantic validators. No fresh model dispatch, release of uncertain spend, resumption, destructive rollback or inferred zero-cost reconciliation is authorized. Existing missing-data explanations remain intact. Production verification must confirm the exact reverted deployment and continued pause; it must not claim recovery of the original Forecast incident. Separate R4/R5, CI, disposable security checks and post-merge access/log checks remain required.
