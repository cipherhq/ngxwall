# Stage 2 addition: Wall price visibility and current import status

## R1 scope

Repair the authenticated Wall after the successful first EOD import. Imported prices must be visible even when the official documents do not supply sector metadata. An old failed-import alert must not imply that the current price import is failed after a later successful import. Keep historical alerts available to the owner. News ingestion and tagging remain Stage 3, with the existing calm empty states until connected.

## Acceptance criteria

1. Every valid price returned by the existing authenticated market projection appears exactly once in the Wall heatmap. Group known sectors as before; group missing/blank sector metadata under `Unclassified`. Do not infer sectors from company names. Each tile shows symbol, price in naira, its close date and existing stale badge. Tiles link to the corresponding Stock page.
2. The heatmap shows the existing NGX source label, and a link to the Screener. With no imported prices, retain an explicit empty state. The Screener heatmap must use the same grouping rule so it cannot hide imported prices merely because their sector is absent.
3. ASI, NGX30, FX, T-bill, inflation and Brent remain unestimated when no verified source is connected. Replace ambiguous indicator-only dashes with a compact explanatory note that their sources are not connected. Do not substitute an individual stock price for an index or fabricate macro data.
4. Derive import failure status from the latest completed import observation, not the presence of any historical unacknowledged failure alert. If a successful import is later than a price-import failure alert, that alert no longer drives the Wall operational banner. A subsequent failure drives the banner again. Do not suppress unrelated active alerts (LLM cap, auth anomalies, job failures or protection failures).
5. Preserve all alert rows, acknowledgment state and owner-only alert history. Owner Wall may display only currently actionable alert details; members receive only the existing generic indicator. A recovered price failure must not leak its old detail through either owner fallback selection or member indicator.
6. If import-status or alert reads fail, do not claim recovery or success. Use the existing explicit unavailable/operational state rather than fabricate data. Compare server timestamps consistently; tie handling is conservative (a failure is recovered only by a strictly later success).
7. Every page remains private and allowlisted; no new public endpoints, data privileges, paid services, source requests or LLM calls are introduced. Preserve the mandatory disclaimer and existing auth, write limiting and per-user boundaries.

## Assumptions

The owner explicitly requested that the Wall gaps be fixed and authorized routine product details matching the mockups and existing decisions. `Unclassified` is a display fallback for absent metadata, not a new sector claim. Macro sources and news are separate connections; no prices or scores are estimated to fill empty cards. Recovery affects the current operational banner only; historical failures remain auditable.

## Data changes

Prefer existing market import run timestamps and statuses and existing alert fields. No data deletion or blanket acknowledgment. A read-only helper/projection may be added; any database change must retain RLS and denied anon/authenticated Data API access.

## Security

All shared reads require an active allowlist session and run server-side. Do not expose owner alert details or alert timestamps/identifiers to members. Treat symbols and labels as text and use validated stock destinations. No sensitive values in logs or fixtures.

## Test plan

- Missing/null/blank sectors, mixed known/unknown sectors, every imported row exactly once, empty dataset, existing stale date and prices.
- Failure then success hides the recovered banner; success then failure shows it; equal timestamps conservatively retain failure; unrelated unacknowledged alert remains visible; acknowledged alerts do not drive it; historical rows remain unchanged.
- Owner and member views use the same actionability policy while member output stays generic. Query failure does not claim recovery.
- Typecheck, lint, existing unit/integration tests and production build; disposable database tests if SQL changes. Refresh Graphify and require independent R4/R5 PASS on one head SHA, CI green and remaining AGENTS gates. After merge verify READY deployment, clean logs, authenticated Wall shows Nov 27 prices and no recovered-failure banner, unauthenticated access still requires login. No additional Friday source import: the successful import and three-attempt ledger must remain unchanged.

## R2 validation

**APPROVED — independent R2 validation, 2026-11-29.**

Checked against AGENTS.md, DESIGN.md and the owner's current Wall-repair request. Scope preserves private access, source attribution, truthful empty states, alert history and owner/member boundaries. The shared unknown-sector fallback repairs both existing heatmaps without inventing metadata. No new source or paid service is authorized.

Implementation clarification: only a strictly later successful NGX import resolves a price-import failure for banner purposes. A later `no session`, pending, failed or unavailable observation is not evidence of recovery. Read the latest success independently from the latest completed status, so a later unrelated run cannot erase that recovery boundary or conceal a newer failure. On a failed import-status lookup, retain conservative operational/unavailable behavior. Tests must include these statuses and a newer unrelated active alert. No premerge or postmerge extra NGX fetch is needed for this read/display-only repair; verify the already authorized successful Friday data remains intact.

No blocking requirements gaps remain. R3 may proceed; R4/R5 and all applicable merge gates remain mandatory.
