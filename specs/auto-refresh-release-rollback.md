# Auto-refresh release rollback

## R1 requirements

Production verification of the auto-refresh release found that applying Screener GET filters can leave the refresh guard blocked after the URL and server defaults commit. A subsequent manual refresh and stale focus return do not complete a new read. The independent pre-merge reviews and native CI passed, but this real browser acceptance failure means the release is not verified.

Restore the complete application and reference files from the last production-verified predecessor commit f84ccb6c0c3684046f961b707d2c2d3fc869b825 through a new, non-destructive revert PR. Preserve Git history and add this specification as the rollback audit. Do not alter database schema or records, source schedules or allowances, authentication, financial accounts, execution policy, the shared daily LLM cap, or operational controls. No source download or model call is required.

Acceptance: all predecessor source blobs are restored byte-for-byte, with this specification the only added file; no user data is deleted; native quality/secrets/build/PDF/RLS checks pass; fresh independent R4/R5 and completed automated review pass on the exact revert head. Squash merge with an expected-head check. Confirm exact-merge production READY, clean application logs, owner Google-session access, anonymous login redirect/private no-store behavior, real market indicators and the stored Forecast. No migration or source/model action is permitted. Record the failed feature verification and keep the original feature objective open for a corrected later PR.

Tests: complete manifest/tree comparison against the predecessor, normal native CI, static role/privacy invariants, read-only Supabase RLS/advisor checks and actual production browser verification. Do not approve/reject a paper proposal, change settings, or invoke imports simply to test this rollback.

Assumption: the existing failed-production-verification rule authorizes this reversible code rollback; it does not authorize deleting or rewriting persisted business history. The later repair must cover persistent GET navigation with already applied values, in addition to initial mount and successful/failed server actions.

## R2 validation

APPROVED — independent R2 requirements validation.

The actual production acceptance failure invokes AGENTS.md’s required reviewed revert procedure; prior green CI/reviews cannot substitute for the failed browser workflow. Restoring the complete last production-verified455-file predecessor tree plus only this audit specification is an appropriately bounded code rollback. PR33 introduced no migration, so the rollback requires no schema reversal, record deletion, source-state reset or financial/accounting repair. Preserve all already-applied NBS/Tagger/Forecast migrations, current source controls, historical business data and the shared$3cap unchanged.

Before merge, prove the exact predecessor application/reference blobs and the absence of extra candidate files, retain the failed release/verification record and existing gate-failure history, and obtain all required exact-head review/CI/secrets/compiled-runtime/automated-review results. The expected-head squash prevents an unrelated new main change being overwritten. Production acceptance must show the exact rollback merge READY and the specified authenticated/private real-data reads, with no source/model/approval/configuration action. There is no affected new server scheduler in this client-only feature; removing its deployed refresh code is the rollback containment, not permission to disable or reset unrelated healthy source, news, Forecast or paper schedules.

This approval does not abandon the requested refresh/v2 objective, mark the failed release verified, weaken quality gates or approve an in-place unreviewed hotfix. A later repair needs its own concrete specification, complete exact-base reconciliation and tests for applied persistent GET navigation, initial ref ordering, server-action drafts and real router receipts, followed by normal independent gates and actual browser verification. No product choice, new cost, weaker security, persisted-data deletion or irreversible action is introduced.

Navigation evidence: read the current project rules and DESIGN, and used the existing Graphify refresh/receipt/coordinator/form/read/request/pending vocabulary traversal to locate the failed feature boundaries. Only this requirements specification was edited; no application, production, source, model or account operation was performed.
