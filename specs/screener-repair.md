# Screener repair

## Scope and evidence

Repair the existing private Screener's misleading unavailable-data explanation and missing favicon. Production read-only checks found 149 summary rows, all matching verified latest-session prices, with latest session December 2; no `avg_volume20` or 52-week ranges, and zero rows in the fundamentals table. The 20-session averages are unavailable because verified November 5 and 9 sessions are missing. Do not manufacture values to fill the screen.

The user explicitly requested the explanation and favicon repair and approved the existing scoring policy. Use factual wording matching the implemented policy and reuse ngxwall's existing blue-on-dark brand styling for the icon. Do not alter the market projection or database in this PR. Separately track the existing unverified-latest-price provenance issue: a newer CSV observation can supersede an older verified session in the summary, so a later, independently specified change must establish truthful source/as-of labels and filter eligibility without treating an unverified row as verified or silently discarding an authorized observation. Current production checks do not prove this invariant for future imports.

## Acceptance criteria

1. The Screener's explanation reflects the existing implemented policy. Scoring requires a fresh close and its required price-based momentum, volume and liquidity components and configured coverage; fundamentals and qualifying independently corroborated news can contribute when available, but are not universal prerequisites. Explain the existing separate requirements for sentiment, P/E and yield, volume comparison, sector, and complete 52-week highs/lows. Where the existing projection supplies an official or adjacent-verified-close derived change, describe both accurately. Preserve source and as-of dates and existing stale labels; do not describe observed close ranges as complete 52-week high/low data.
2. Preserve the existing market summary, signal projection, numerical values, filtering, presets and freshness policies unchanged. An unavailable value stays unavailable: no zero substitution, interpolation, source relabeling or fabricated data. Do not assert that every future imported price is verified; the separate unverified-latest follow-up remains open.
3. Preserve existing search, active filters including disabled values, presets, table/heatmap views, saved-screen ownership, empty states and current no-match behavior. Existing failure behavior and GET submissions are unchanged.
4. A normal `/favicon.ico` request returns a valid, appropriately typed static icon using the existing ngxwall blue-on-dark visual language instead of 404. The icon contains no user, market or secret data and does not weaken protection of application routes or APIs.

## Data and security

No database, shared market projection, data source, network fetch, model call, market request, table, page, score formula, threshold or source/freshness policy changes. Preserve RLS, service-role boundaries, authenticated allowlisted screens, private saved screens, no-store behavior and the disclaimer. Do not expose secrets or private account data.

## Tests and verification

- Render the real Screener explanation and verify it no longer claims fundamentals and news are mandatory for every score. Check the existing explanations of official/derived change, sentiment, volume, fundamentals, sector and 52-week range against the current implementation. Regression checks preserve unavailable and real-zero displays, stale labels, search/filter state and table/heatmap behavior.
- Use an existing signal-policy fixture to confirm a qualifying price-derived score can exist with missing fundamentals/news; preserve fail-closed behavior when required inputs are missing. No shared market-projection change means Wall and Stock data paths remain unchanged.
- Request `/favicon.ico` from the built application and assert success and a valid image content type; confirm the Screener remains inaccessible without a signed-in allowlisted session.
- Run affected unit/integration tests, typecheck, lint and CI. Post-deploy use automated checks and read-only production SQL to report stale dates and remaining data gaps honestly. Do not trigger imports, LLM calls or paper-trading writes to test the page.

## R2 requirements validation

The revised scope limits this repair to factual explanations and a static icon using the existing brand; these are routine choices within the user's expressly authorized fixes. No shared market projection or database change is permitted, so the previously requested cross-consumer projection tests are outside this stage. The existing unverified-latest-price provenance problem is explicitly recorded as a separate follow-up rather than being represented as fixed. The test plan checks the implemented scoring policy, unavailable values and zero values, existing filter behavior, authentication and the icon response.

APPROVED
