# ngxwall: agent rulebook

Read this whole file before every task. It replaces the earlier staged R1 to R5 process. Older owner decisions live in `docs/owner-decisions-archive.md`; this file wins where they differ.

Start with [status](docs/STATUS.md), [roadmap](docs/ROADMAP.md) and [product](docs/PRODUCT.md). Verify the local base against GitHub main. See [architecture](docs/ARCHITECTURE.md), [sources](docs/DATA-SOURCES.md), [scoring](docs/SCORING.md), [forecast](docs/FORECAST.md), [paper](docs/PAPER-TRADING.md) and [decisions](docs/DECISIONS.md). The owner approved evaluating Investo and NGN Market and integrating a validated free provider within its usage rights. This does not expand direct NGX collection limits.

## 1. What ngxwall is

A private, Finviz-style research app for Nigerian (NGX) stocks, used by the owner and a few allowlisted friends. It imports official end-of-day prices, aggregates and tags news, scores stocks, publishes AI forecast reports, and runs two paper accounts with dummy money (₦1,000,000 each): one autonomous AI account and one owner approval account. It never trades real money. Every screen shows "AI powered news aggregator. Not financial advice."

Stack: Next.js App Router, TypeScript strict, Tailwind, Vercel (team "Bajide's projects", project ngxwall). Supabase project `rspbuhonkbnymdgszabo` (Postgres, Auth, pg_cron). LLM: Anthropic, Haiku for tagging, Sonnet for reports.

## 2. Priorities, in this order

1. **Never weaken security, privacy or legal limits** (section 3).
2. **Make the core loop work every trading day** (section 4).
3. Everything else: polish, new screens, extra data, extra safeguards.

Do not start priority 3 work while any core loop check is failing. **Scope is frozen**: no new features, tables, pages or data sources until the core loop passes on five (5) consecutive NGX trading days, unless the owner asks for something specific.

## 3. Non-negotiable rules

- RLS on every table. No anon access. Users only ever see their own private data.
- Google sign-in plus an active allowlist entry for every page. No public pages.
- Secrets only in Vercel or Supabase env vars. Never `NEXT_PUBLIC_`, never in code, logs, PRs or chat. `.env.example` holds names only.
- News and model output are untrusted. Render as plain text and validate model output with schemas.
- Code computes scores, sizes, fees and fills. The AI never sets amounts or executes anything.
- No real orders and no broker connections.
- **NGX collection limits** (owner risk acceptance, no written permission): official doclib files only, the existing daily window and retry slots, the existing stop control, and no intraday data. Never add NGX requests beyond the current schedule without owner approval, and never claim NGX permission.
- **LLM spend** stays within the $3 per WAT day cap, with reservation before each call.
- Append-only history for reports, proposals, decisions, fills and ledgers. Never delete or rewrite it.
- Never force push. Never commit directly to `main`.

## 4. Definition of done: the core loop

The app works when all five checks pass for the latest NGX trading day. Prove each one with a SQL query run through Supabase MCP.

| # | Check | Pass when |
|---|---|---|
| A | Prices | `market_eod_prices` has about 140 or more rows for the latest trading day by 21:35 WAT |
| B | News | New articles are tagged within 2 hours. At least 40% of company-relevant tags link a ticker |
| C | Signals | At least 3 stocks have a non-null score at or above the configured threshold |
| D | Paper | The AI account creates proposals and gets fills on the next session. The owner account shows proposals to approve |
| E | Forecast | Scheduled forecasts publish. No two scheduled windows in a row fail |

If a check fails, fixing it is the top task.

## 5. How to work

**One builder, light review.**
- Build on a branch, open a PR, and keep it small (aim for under 300 changed lines).
- A PR may merge when CI is green and you have checked it against sections 3 and 4.
- A separate security review pass is required only when the PR touches auth, RLS, roles, secrets, fees or money math, or NGX collection. One reviewer, one verdict, PASS or FAIL with file and line.
- Specs are optional. Write a short spec only for a new feature the owner requested.

**Find the root cause first.** Before adding logging, guards or retries, answer this: *can this feature work at all with today's real production data?* Query the data and do the arithmetic. Examples from past mistakes:
- Signals could never pass because fundamentals were empty and coverage could not reach the threshold.
- Forecasts failed because the validator banned every number.

Diagnostics are a means, not a deliverable.

**Fix forward.** Do not revert merged work unless production is down or data is being corrupted. Ship a follow-up PR instead.

**Keep it simple.**
- Prefer readable, multi-line SQL and TypeScript over dense one-liners.
- Prefer changing an existing table or function over adding a new one.
- Do not add new layers of leases, fences, permits or exception lists unless a real production failure needs them. Many of these already exist; keep them working, but do not extend them by default.

**Never stall.**
- Time-box any single step to 20 minutes. Time-box browser automation to 2 minutes; if it hangs, skip it and report.
- After two (2) failed attempts at the same problem, write a five-line blocker note (what, evidence, suspected cause, options, recommendation) in the PR or report, then move to the next item.
- Never wait silently on the owner. Do every other item first, and keep asks for the end of the report.

## 6. Decisions you may make without asking

- Signal thresholds, score weights, retry timing within the NGX limits, and alert wording.
- LLM reservation sizes and prompts, and settling missing usage at the reserved maximum, all within the $3 cap.
- Additive schema changes, indexes, refactors, and deleting your own unused branches.
- Merging your own PR under section 5, then deploying and applying migrations.
- One-time recoveries that reuse already downloaded official files and make no new external request or AI spend.
- Product details the mockups in `design/mockups` and DESIGN.md already show.

Record each such decision in one line in the PR description.

## 7. Ask the owner only for

- New paid services, or raising the $3 cap.
- Any weakening of section 3.
- Deleting or rewriting stored data or history.
- Extra NGX requests beyond the schedule.
- Product choices the mockups and DESIGN.md do not answer.

Ask with clear options and a recommendation, in one message, at the end of your report.

## 8. Verification after deploy (automated, no browser)

Within 15 minutes of each production deploy, using MCP or CLI:

1. Vercel deployment is READY, with no new runtime errors in the logs for 10 minutes.
2. An unauthenticated request to `/` redirects to sign-in, and `/api/health` (if present) returns 200.
3. Supabase advisors show no new security warnings, and every public table still has RLS.
4. The section 4 checks that the change affects are rerun.

The owner checks signed-in use personally once a day. Do not block on it.

## 9. Tools

Use Supabase, GitHub and Vercel MCP to read, validate and apply. Use Graphify or Serena for code navigation and impact analysis. When the user types `/graphify`, read the installed Graphify skill first. Fall back to CLIs only when MCP is unavailable, and say so.

## 10. Report format

End every work session with this, and nothing longer:

```
Core loop: A ✅/❌  B ✅/❌  C ✅/❌  D ✅/❌  E ✅/❌   (with the SQL numbers)
Merged:    PR #, head SHA, one line each
Blocked:   five-line note per blocker, if any
Owner asks: numbered, with options and a recommendation
Next:      the next one to three tasks
```
