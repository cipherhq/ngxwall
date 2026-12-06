> Historical only. Use [the current rulebook](../AGENTS.md) and [status](STATUS.md) instead of these release instructions.

# ngxwall Stage 5 handoff

Stage 5 implements cited Forecast reports, one shared autonomous paper account, private per-user approval accounts and an end-of-day simulation fill engine. Requirements are in `specs/5-reports-paper.md` with independent R2 APPROVED. The owner selected 5:15 p.m. WAT for the post-close report; the existing final 6 p.m. price retry is unchanged.

Work on `stage/5-reports-paper`, based on the merged tagging-quality change. Preserve existing private Google/allowlist access, server-mediated reads, RLS and denied browser Data API access. Do not reset another checkout's edits or rerun owner bootstrap. Never read, copy or commit service/provider keys.

Implementation ownership: `lib/paper/` and the paper migration cover exact ledger accounting, proposal/decision/fill rules and owner execution policy; `lib/reports/` and the report migration cover immutable evidence snapshots, report validation and shared LLM reservations; Forecast/Paper pages follow `design/mockups/`; the internal Stage 5 coordinator uses existing included server cron and bearer/write-limit controls. No extra price/news fetch, broker order, paid Vercel feature or email.

Missing real execution inputs block simulated trading. Do not fabricate production data, rates, signals, prices or benchmark returns. Reports share the existing daily cap and persistent uncertainty pause with tagging; retain original-day billing and immutable history. Account starts are explicit user actions, never read-side inserts.

Remaining release workflow: complete implementation and disposable database/role/concurrency tests; run unchanged quality/secrets CI; refresh Graphify; obtain separate R4/R5 PASS on the identical head; resolve conversations; squash merge; apply reviewed migrations and verify production deployment, logs, Google access, private boundaries, RLS/grants/advisors and honest input gaps. A failed release requires stopping affected jobs and a new reviewed revert PR without deleting history.

Keep production account, cohort, security inventory and spending verification details in the owner's private chat/local operational notes. Do not publish those details in this public repository or PR comments.
