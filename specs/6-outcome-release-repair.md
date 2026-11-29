# Stage 6 outcome release repair

## R1 requirements
Late automated review found three outcome defects after the initial release: entry reconciliation used proposal expiry instead of the selected first entry session; actual dividend attribution included fills exactly at cutoff unlike the real ledger; hypothetical corrections moving before entry could retain old credits. No outcome records existed when admission was stopped.

First revert outcome activation in a separate reviewed PR, preserving all schema/history, account state and race functionality. A server-only release switch must prevent outcome jobs and readers from reaching their RPCs while returning honest unavailable views after authorization. Persist the admission stop in mutable job state.

Then a separate reviewed forward migration corrects the evaluator and actual-lot attribution, adds boundary/correction regressions on disposable databases, and re-enables admission only after all gates pass. Never edit applied migrations. No extra model/source calls or paid service. Existing shared/private authorization, append-only rows and RLS remain unchanged.

Acceptance: no outcome RPC while disabled; signed-out readers remain denied; job returns zero processing; unavailable metrics never become zero. Corrections must enforce first-entry-session +2h2 deadline, strict before-cutoff ownership, and complete dividend correction ancestry including zero holding before entry. Test closure/replay and original concurrency/security suites. R4/R5 same-head PASS and CI green before each merge; postmerge exact migration/READY/logs/owner UI verification.

The selected first-entry session deadline is that trade date at 18:02 WAT (16:00 close plus two hours and two minutes), independent of proposal expiry. The durable admission stop remains in place through deployment; clear it explicitly only after the reviewed forward correction migration is applied and verified. Code deployment alone must not resume processing.

## R2 validation

**APPROVED — 2026-11-29.** Independently reviewed the targeted release-repair scope against the approved Stage 6 definitions and existing authorization, immutable-history and release gates. The activation revert preserves schema/history and race data, denies signed-out readers before returning unavailable metrics, and prevents disabled readers/jobs from invoking outcome RPCs. The separate forward migration must correct the selected first-entry session’s exact 18:02 WAT deadline, strict before-cutoff real holdings, and complete hypothetical dividend-correction ancestry including zero-holding cases, with actual disposable boundary/replay/concurrency/security regressions. The durable admission stop survives deployment and is cleared explicitly only after that reviewed migration is applied and verified. No product policy, collection/model call, paid service or access expansion is introduced. No remaining requirements gap; independent same-head R4/R5, CI and postmerge production verification remain required for each PR.
