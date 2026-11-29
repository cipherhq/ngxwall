# Screener search and advanced-filter state

## Scope
Fix the advanced-filter disclosure reopening after search because a GET form serializes blank fields. This is a presentation/query-state repair; no data, auth, billing, schema or source changes.

## Acceptance
- Search-only submissions remain collapsed when advanced query fields are absent, empty or whitespace-only. Search, preset and view state do not themselves open advanced filters; unrelated or inherited query keys do not count.
- A meaningful value in a recognized advanced field opens the disclosure so the applied state is visible and editable. Numeric zero remains a meaningful value. Existing parameter interpretation and result filtering stay unchanged.
- Searching preserves existing advanced values, the selected supported preset and table/heatmap view. Clearing retains its existing explicit reset behavior. Preserve active advanced values even when their controls are disabled because an input dataset is unavailable; do not silently broaden the results after submitting search.
- Keep all filter controls, accessible native disclosure/labels, private saved-screen behavior and narrow-screen density. Query strings remain untrusted, bounded and rendered safely.

## Assumptions
Use an explicit list of the existing advanced-field names and scalar nonblank values. Do not invent filters or change calculation/validation rules. Preserve existing approved preset IDs only. Invalid/unknown query keys need not be retained as filter state.

## Verification and gates
Regression-render real Screener states for search-only blank/whitespace/unknown keys, advanced values including zero, active preset/view, and disabled active controls. Verify submitted form state, results and disclosure after a browser GET roundtrip. Existing privacy/access and full CI remain required. R2 independently approves before R3. Refresh Graphify; separate read-only R4/R5 PASS on identical published head; unchanged native CI and automated Codex review completed on the head with all findings resolved. Squash merge, then verify exact-merge production READY, logs, Google/allowlist and anonymous denial plus actual search-only and combined-filter submissions on production. No model calls, imports or database writes for verification.

## R2 review
APPROVED — independent R2 requirements validation.

Reviewed against current AGENTS.md, DESIGN.md and the released Screener implementation. The spec isolates the two query-state defects: blank/unrelated parameters reopening the disclosure, and search dropping an applied preset or disabled advanced value. Recognized scalar nonblank advanced values, including numeric zero, are explicit; existing filtering semantics and the Clear reset remain unchanged.

Scope preserves all controls, private saved screens, accessible native disclosure, compact responsive presentation and untrusted-query handling. It authorizes no data/schema, authorization, source, execution or billing changes and introduces no unresolved product decision. Regression rendering plus a real GET roundtrip must prove both disclosure state and retained submitted values/results, including unavailable-input cases. Existing privacy, independent same-head reviews, unchanged CI/Codex review and exact-merge production verification remain required; verification must not trigger imports, model calls or database writes.

## R3 verification
The form uses one explicit advanced-field list and a shared disabled-state map. Only own scalar nonblank advanced values open the disclosure. An active sector missing from the current option list remains a selected enabled option labeled unavailable, so browser submission preserves it and All sectors can still clear it. Valid preset/view state is retained; active disabled inputs receive one hidden successful control, while enabled controls are not duplicated.

Real-component regression tests cover empty, whitespace, unrelated, inherited and array query values; numeric zero; combined enabled filters; supported preset/view; disabled active values; escaping and Clear. Isolated browser GET submissions verify both the resulting query and rendered disclosure/results for search-only, combined enabled and disabled-input cases. Fixtures use synthetic local data and cannot invoke providers, imports or production mutations.

Full Node/Python regressions, typecheck and lint passed. The local native build encounters the existing sandbox loopback-port restriction; required CI keeps the native build and traced PDF runtime checks unchanged. Applicable disposable privacy/role tests and read-only RLS/advisor gates are required separately. No schema, authorization, source or budget changes.
