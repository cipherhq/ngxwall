# ngxwall handoff

Updated 2026-11-29 during Stage 3 implementation. This replaces obsolete pending Stage 2 notes.

## Confirmed production

- Repository: cipherhq/ngxwall. Site: https://ngxwall.vercel.app. Supabase project: rspbuhonkbnymdgszabo only.
- PR #9: https://github.com/cipherhq/ngxwall/pull/9. Squash merge: 01edbf38b8ba69f798af5e4eec8cb235e8828b0f. Reviewed head: b85db98e88d1e47d42ad3bcd0b4d64c3b020fb42. R1/R2 approved; independent R4/R5 PASS; CI 46262745211 green. Production dpl_GzuaYwxndCWpMf4Gj26G2F63Fes4 READY, clean logs.
- Live authenticated Wall verified: 146 “Close, Nov 27” labels and Unclassified group; historical failure banner absent. Anonymous requests redirect to /login. Supabase: 20 tables with RLS, zero API table grants, advisors zero ERRORs; existing warnings unchanged. No PR #9 migration or source request.
- Friday Nov 27 import succeeded on its third/final attempt: 146 prices, 20 separately headed mutual funds skipped, two earlier historical alerts, none from success. No further Friday imports. Monday 16:30 WAT schedule, retries 17:00/18:00. NGX two files count as one attempt; shares cached until weekly refresh or unknown entry.

## Active task and checkout

Owner asked to fix the Wall, pass gates and merge, then continue Stage 3 until news appears. Wall is complete. Branch stage/3-news was created from the merge above. At this checkpoint Stage 3 has not been committed or opened as a PR. Approved requirements: specs/3-news.md. Implementation covers private RSS ingestion/UI and budget/provider controls. Production has no LLM credentials/models, so real headlines must work while tags remain pending.

Active checkout: /private/tmp/ngxwall-stage2-spec. Its local Git HEAD is an old Stage 1 base; later files are modified/untracked by design. Do not reset/clean it or the original /Users/bajideace/Documents/ChatGPT/ngxwall workspace. Publish specific changed files through GitHub MCP trees based on actual remote main, not the stale local HEAD. Real publisher datasets remain in /private/tmp and must never be committed to this public repository.

Workers: news_ingestion owns lib/news except tagging, ingestion migration/tests/routes; news_tagging owns lib/llm, lib/news/tagging and budget migration/tests; root owns UI, proxy, config, dependencies and docs. Preserve others’ edits. Source readiness research and independent Stage 3 R2 approval are complete. Await final worker checks, combined typecheck/lint/tests/disposable DB/build, refreshed Graphify, independent R4/R5 on one exact head and green CI before squash merge. No production migration or source activation before merge.

## Standing decisions

- PRIVATE Google sign-in and active allowlist on every page. Data API anon/authenticated access denied; all tables have RLS. Owner bajideace@gmail.com already bootstrapped; never run the seed again.
- In-app alerts only; no Resend. No paid Vercel features. Existing NEXT_PUBLIC_AXIOM_INGEST_ENDPOINT was observed, not added/changed here.
- There is NO written NGX permission. Owner accepts terms risk for bounded private use; stop if NGX objects. After stop commits no new request admission; one previously admitted request may complete within 30 seconds. Owner accepts token-to-socket gap and platform maxDuration 60 seconds as termination proof; permit expires at lease start plus 90 seconds.
- LLM cap USD 3 per WAT day, exact maximum reservation before dispatch, 80% alert, 100% pause, measured settlement. Unknown cost retains maximum exposure and global safety pause across midnight. Do not read or expose provider secret values.
- News source candidates Nairametrics and Punch Latest News are verified ready but seeded disabled for post-merge owner activation. Premium Times stays disabled for unclear reuse terms. Real bounded parser checks returned 20 valid Nairametrics items and 26 valid Punch items, rejecting four future timestamps.
- Post-merge enable validated sources, run one bounded RSS import, verify real News/Wall display, deployment/logs/auth/privacy and database gates. Do not trigger another NGX import.
- Choose routine product details matching mockups/decisions, record spec Assumptions, continue. Ask only for new costs, weaker security/privacy, deletion or irreversible actions. AGENTS.md was reconciled to this direct owner guidance for Stage 3.
- User wants a Claude handover prepared near 95% token usage; no exact usage meter is available. Keep this file current before handover.

## Stage 3 review checkpoint

PR #10 is open: https://github.com/cipherhq/ngxwall/pull/10. Initial head 85443a6da3748f899318cb9f04b3c26f1c74f30d passed CI and R5, but R4 correctly failed it for (1) uncertainty/pause rolling back when alert insertion fails and (2) publisher Retry-After delays above one day being shortened. R3 fixes and regression tests are underway; this is one failed review round. Do not merge the initial head. Refresh Graphify and obtain independent R4/R5 PASS plus green CI on the replacement head. No Stage 3 production migration/activation has happened. Source and budget workers are handling their respective fixes; root handles commits and release verification.

Combined local checks on the initial implementation: typecheck/lint, 129 Node tests, 11 Python tests, normal production build, compiled PDF runtime and unchanged RLS guard passed. Disposable source SQL and budget SQL/race passed; the additional combined-failure cases are necessary. Source concurrency tests leave next_poll_at advanced in the disposable news database; reset that synthetic state inside a rolled-back transaction before rerunning fresh-state ingestion SQL fixtures. Never reset production data.

Second R4 round on 2c642cba8b7c05cff8da3742b0b744694fa10571 failed for unsolicited 304 handling and source backoff rolling back on alert failure. Both now have regression fixes. Root also tightened expired source reclaim to wait for the next permitted poll time, preserving the once-per-interval bound; stale tokens remain fenced. Final replacement head and exact-head reviews/CI are pending at this checkpoint. Review failure count is two; do not skip a gate.

## GitHub automated review checkpoint

R4/R5 passed head 7e276b981d595e9de4f1f895bce0346f6fd7e4cc and CI is green, but GitHub refused the merge because three automated review threads remain unresolved. PR #10 is NOT merged; no Stage 3 production migrations or sources were activated. Valid findings: measured billing should settle even when model output hits token limits; the displayed tag must satisfy the active cluster filters; filtered pagination must run in SQL rather than load all history into a 10,000-row client limit. R3 workers are fixing these, adding a third migration for filtered cluster pagination. Require new exact-head R4/R5 and CI, address and resolve each actual GitHub thread with test evidence, then merge normally. Do not bypass conversation protection. R4 failure count remains two; the last formal R4/R5 round passed.
