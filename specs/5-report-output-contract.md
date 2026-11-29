# Stage 5 report output contract clarification

## Scope and problem
The Anthropic report path returns plain text, and the runner accepts only a strict JSON object. The existing prompt describes fields but does not explicitly require valid JSON, double-quoted keys/string values, or prohibit Markdown/prose. Clarify the contract without changing validation, provider/billing behavior or immutable admission. Invalid model output remains an expected safe rejection; this clarification cannot prove why any discarded output failed.

## Acceptance criteria
- Prompt explicitly requires exactly one valid JSON object, no Markdown/code fences or surrounding explanation, all keys and string values double quoted, and no extra properties.
- State exact root fields and claim shapes: headline and non-stock arrays use text/evidence; stock claim objects have exactly text/evidence/symbol and are permitted only in sections listed by that symbol's frozen allowedActions (allowedActions is an input constraint, never an output property); unsupported arrays remain empty. Include a JSON shape example using empty unsupported arrays and placeholder IDs clearly described as structural only, never evidence.
- Clarify printable ASCII and existing prohibited numerical/financial vocabulary; do not relax any validator or citation/source/action guard.
- Keep policy version, snapshot fingerprint, one-attempt admission, reservation, measured settlement, cap and uncertainty fence unchanged. Never retry a consumed production snapshot or retain raw output.

## Data/security changes
None. No migration, schema, grants, authentication, provider configuration, new dependency, new cost authorization, source fetch or new scheduler. Existing USD 3 shared cap remains.

## Test plan
Prompt-contract assertions for strict JSON and exact shapes; fake-provider fenced output must settle measured invalid once with no publication/repair/retry. Run relevant report suites, typecheck/lint, full CI and independent same-head R4/R5. Existing production invalid output is discarded; do not recover/log it. After release verify configuration/health and unchanged consumed-attempt history; a later normal material snapshot may generate under ordinary budget admission.

## Assumptions
This is a reliability clarification, not evidence that formatting caused any particular rejection. Preserve strict JSON parsing rather than repairing output. Missing verified trading inputs continue to block proposals and fills.

## R2 independent validation — APPROVED

Independently checked AGENTS.md, DESIGN.md, the approved Stage 5 requirements and the current report prompt, strict validator and runner. The clarification accurately describes the existing claim shapes and preserves evidence/action restrictions, untrusted-source boundaries, no raw-output retention, maximum-cost shared budget accounting, measured invalid settlement and immutable consumed-attempt admission. Clarified that frozen allowedActions constrains stock-section eligibility rather than adding a validator-rejected output key.

No data/security change, new cost or unresolved product decision is required. Structural example IDs must remain explicitly illustrative; tests must prove fenced output is rejected and settled once without repair, publication or another attempt. The discarded production response cannot establish formatting as the cause of rejection. Normal same-head R4/R5 and CI/release gates remain required.

APPROVED
