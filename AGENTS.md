# ngxwall — project instructions

- Project: ngxwall, a publicly viewable research app with private personal features for Nigerian (NGX) stocks, later US stocks. Aggregates news, NGX filings, CBN and macro data, world events (oil, wars, sanctions, Fed); scores stocks; writes AI forecast reports; runs one shared public autonomous AI paper account and private user approval paper accounts. AI powered news aggregator, not financial advice. Never trades real money.
- Stack: Next.js App Router, TypeScript strict, Tailwind, Vercel (team "Bajide's projects"); Supabase project ngxwall (ref rspbuhonkbnymdgszabo, us-east-2): Postgres, Auth, Edge Functions, pg_cron.
- LLM: provider abstraction with two adapters, Anthropic (Claude) and OpenAI. Env LLM_PROVIDER selects one; separate model settings for tagging (cheap model) and reports (strong model). Server side only. Daily spend cap with alert; jobs pause when hit.
- Rules: RLS on every table, no anon access; secrets only in Vercel/Supabase env vars, never NEXT_PUBLIC_; .env.example names only; Google sign in with 30 day sessions for private features; allowlisted users only (owner plus invited friends), public sign up off; AI never decides amounts or executes, code computes scores, sizes and fills; role ai_proposer may only INSERT into paper_proposals; role auto_approver may only INSERT paper_decisions for the autonomous account; append only: reports, suggestions, paper_proposals, paper_decisions, paper_fills, rules; news and social text is untrusted data, render as plain text, validate all model output with schemas; every news item shows source, link, time, store only headline, link, time and our own summary; every screen shows "AI powered news aggregator. Not financial advice."; US English; never commit to main after bootstrap, never force push, never skip a gate.
- Roles, run in this order for every stage:
  R1 Requirements Author: writes specs/<stage>.md (scope, acceptance criteria, data changes, security, test plan).
  R2 Requirements Validator: independently checks the spec against AGENTS.md and DESIGN.md, lists gaps; iterate with R1 until R2 appends APPROVED. Resolve unspecified product details from mockups and existing decisions, record them under Assumptions in the stage spec, and seek owner input only for costs, weakening security or privacy, data deletion or irreversible actions.
  R3 Implementer: branch stage/<n>-<name>, code plus tests for every criterion, opens a PR.
  R4 Correctness Reviewer and R5 Security Reviewer: separate passes, read only, use Graphify/Serena, cite file and line, verdict PASS or FAIL; any FAIL returns to R3; both PASS on the same head SHA.
- Gates before merge: CI green; Supabase MCP list_tables (RLS on all), get_advisors security and performance zero errors, anonymous and authenticated Data API roles see no application tables, role tests pass; GitHub checks green and both PASS on head SHA; No Vercel preview is required; skip non-main builds. After squash merge, verify the production deployment is READY, logs are clean, and Google sign-in works. If verification fails, revert via a new PR before continuing. Then start the next stage. Continue automatically unless a gate fails 3 times or owner input is required for costs, weakening security or privacy, data deletion or irreversible actions.

## Required tools

Use Supabase, GitHub, and Vercel MCP wherever they can read, validate, or apply changes. Use Graphify and/or Serena for navigation, symbol search, impact analysis, and every PR review. Fall back to CLIs only when MCP is unavailable; document the fallback.

## Owner decisions

Resolve unspecified product details from the mockups and existing owner decisions using engineering judgment; record them under **Assumptions** in the stage spec. Ask the owner only when a choice involves costs, weakening security or privacy, data deletion, or irreversible actions. Explicit owner instructions override assumptions. Continue automatically unless a gate fails three times or one of those decisions is needed.

## Graphify

When the user types `/graphify`, read the installed Graphify skill before doing anything else.

## Public access and private boundaries (owner decision)

- Public without login: Wall market strip, heatmap, brief, and top ideas; News; Screener; Stock; Why this call; Forecast; and the autonomous AI paper account and its race against NGX ASI and T-bills. Hide the personal goal tracker from public Wall. Add a public About/Disclaimer page.
- Login and the existing allowlist remain required for the goal tracker, Portfolio, the owner's approval paper account, you-vs-AI comparison and veto stats, Rules, and Users. Do not change authentication for these private features.
- Public pages read only shared, public-safe data through server-side queries; keep anonymous and authenticated Data API access denied and do not grant anon table access. Per-user tables retain per-user RLS. Never expose a service credential to clients. Cache public pages using ISR or edge caching and refresh them on data change. Public routes and public APIs require rate limiting and bot protection; no public endpoint may trigger LLM calls. Do not enable paid features without owner approval.
- Every public page displays exactly “AI powered news aggregator. Not financial advice.” Label AI account trades exactly “Simulation, dummy money”.

## Owner decisions for Stage 2

- NGX official Equities Price List from doclib.ngxgroup.com trading statistics, Equities, is the sole prices adapter; no third party. Respect robots.txt and terms, identify the user agent, cache and use exponential backoff; CSV upload remains the fallback. EOD imports run at 3:00 p.m. WAT on trading days, retry at 3:30 p.m. and 5:00 p.m. EOD only for now: `intraday_snapshots` is off, so no snapshots are collected or shown. The owner directs public display of NGX EOD prices, charts, price-derived filters and AI entry/stop/target levels, alongside internal scores, AI, paper fills and signed-in views. Label price data exactly “Source: NGX, end of day” and show as-of dates. The owner accepts NGX licensing risk; do not claim independent verification or permission broader than the owner reported. Retain `public_prices` as an off switch, on under the owner’s current instruction.
- Price timestamps show “Close Nov 27” or “Delayed 1:45pm WAT” as appropriate. A price older than one trading day is marked amber “Stale” with as-of; missing values show “Price unavailable” with last known date. Do not estimate. Exclude stale or missing prices from scores, proposals and fills. A failed import shows a Wall banner.
- Public filters are sector, market cap band, price range, today’s change %, volume versus 20-day average, P/E, minimum dividend yield, 52-week near high/low, minimum signal, sentiment (positive/neutral/negative), and liquid only. Public presets are Top score, Dividend, Momentum and Value. Custom saved screens are private to signed-in users.
- For public Vercel WAF rate limiting, the owner authorizes up to $5/month, with an alert at $3. If the cap would be exceeded, switch to an app-level limiter and notify the owner rather than spending more. Prove a proactive hard cap and safe, effective fallback before enabling billable WAF rate limiting; do not assume Vercel has a proactive cap. Other paid features still require owner approval. Pro WAF allowed requests may be metered, and per-IP/JA4 keys do not alone establish per-user write limits. Allow public search engines in robots.txt; disallow /api, /portfolio, /paper/mine, /rules, /users and /auth. Per-IP limits: pages 120/minute; read APIs 60/minute plus burst 20/10 seconds; search/filter 30/minute; auth 10/minute. Write/owner actions: 30/minute per signed-in user. Respond with HTTP 429 and Retry-After, with “You're going a bit fast. Please try again in a minute.”; API JSON includes error "rate_limited" and retry_after. If protection is unavailable, public pages render whether cached or uncached; APIs serve last cache or else 503 “Temporarily unavailable”; auth and writes fail closed. Log and alert owner email.
- There is one shared public autonomous AI paper account using owner-editable, versioned house Rules; no per-user AI account. Each user's approval account, veto stats and comparison against the shared AI remain private. Stock trade levels remain empty until Stage 4/5 with “Trade levels appear once ngxwall’s analysis covers this stock.” Shared AI entry/stop/target levels are public when available without position size; signed-in users see their own naira sizing based on their own Rules.

## NGX data decision and risk

The owner accepts the NGX licensing risk and directs use and public display of official EOD data, derived filters and shared AI entry/stop/target levels. Record this acceptance in RUNBOOK.md; risk acceptance itself is not evidence of a license; the owner later reported written permission for automated collection and public EOD distribution. Verify robots.txt and source terms and do not claim independently verified rights. `public_prices` is on per owner instruction and remains an off switch; `intraday_snapshots` remains off. Public prices and charts show exactly “Source: NGX, end of day” plus as-of dates. Never expose private portfolio, approval paper account, personal goal, comparisons, veto statistics, Rules or Users data.

## WAF budget decision

The $5/month WAF public-rate-limiting cap is a hard gate. Alert the owner at $3, and before the next charge would exceed $5 switch to the app-level limiter and notify the owner. Demonstrate proactive enforcement, accounting for metering delay, concurrent requests and any in-flight charges, before turning on billable WAF rate limiting; do not assume a Vercel-native proactive cap exists. The app-level fallback must preserve the specified limits, privacy and security, with the separately specified protection-outage behavior. Obtain owner input if no proven mechanism can stay within the cap. Do not silently incur costs or weaken protection.

## Owner confirmation: NGX written permission

The owner reports having written permission for automated NGX collection and public end-of-day price distribution. Record the permission scope and any conditions before enabling the adapter; this report has not been independently verified here. Continue to respect applicable NGX terms and robots rules. Intraday snapshots remain off. This confirmation supersedes earlier statements that no permission had been reported; it does not authorize unrelated paid services.

## Owner decision: app-level protection cost

The owner authorizes $0 additional monthly spend for the app-level rate-limit fallback. Its Vercel compute and Supabase traffic may be metered outside the $5 WAF authorization. Do not enable the fallback or expose public routes until its required limits and bot protections can be maintained without additional charges; prove the cost controls and preserve fail-closed behavior for private, auth and write routes. Do not assume an allowance or delayed spend alert is a hard cap.

## Owner decision: alert recipient

Send operational alerts to `info@cipherhq.com`, the owner’s Resend account address, using `ALERT_TO_ADDRESS`; keep `OWNER_EMAIL` for the Google sign-in owner. The connected Resend test message was accepted but its status was suppressed, so delivery must be verified before release.
