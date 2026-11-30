# Wall heatmap: verified weights and explicit coverage

Status: Existing R2-approved product scope. The following release-base amendment awaits independent R2 validation; the frozen earlier preparation remains unpublished. Intended repository path: specs/heatmap-weight-coverage.md.

## Problem and scope

The supplied Desktop mockup specifies “Size by market cap · color by change.” The existing visual-fidelity requirements call for a compact treemap of available verified aggregates and neutral placeholders for unavailable inputs. The current Wall component instead makes capitalization conditional on a known sector and requires every group to have a cap before drawing any weighted geometry or signed colors. A legitimate Unclassified bucket therefore suppresses otherwise complete known-sector data.

Repair the Wall `SectorTreemap` projection and its bounded server-side input contract. Separate capitalization availability, sector provenance and movement availability. Keep the existing market-cap-weighted change formula and rectangle partitioning where their inputs are valid. Do not change scoring weights, news interpretation, Rules, signal eligibility, proposal sizing, execution, fills, source permissions or historical data. The per-stock Screener heatmap, Screener filters and registry/history visibility outside this Wall card are not being redesigned.

## Assumptions under the active owner goal

The owner explicitly requested production that matches the mockups with real data and authorized minor details to be recorded as Assumptions. The following presentation choices implement that existing goal and require independent R2 validation; they are not claims of a separate owner approval:

- “Unclassified” remains an honest display bucket, never an inferred sector. Its area may use a complete verified market-cap aggregate even though its movement remains neutral and reads “Change unavailable.” Missing classification must not erase valid capitalization or disable other sectors.
- Weight the treemap by the supported, same-session capitalization of complete groups. If a current group has incomplete or invalid capitalization, keep it in a separate clearly unweighted neutral coverage list, outside the area-scaled rectangle container. Never give unknown cap a made-up area or silently drop its constituents.
- Retain stale, missing and out-of-session instruments in accessible dated coverage outside the current weighted denominator. Absence from the selected session does not establish delisting, a rename or duplicate identity.
- Keep the existing source prefix, “Unclassified,” “Change unavailable,” “Stale,” price/as-of labels and disclaimer. Proposed concise explanatory copy is “Size by verified market cap · color by weighted change,” followed by the actual session as-of and weighted-versus-current coverage. When coverage is partial, explicitly say that areas compare only the verified-cap subset, not the whole market. Exact implementation may use equivalent concise wording consistent with these semantics and the current design tokens.

## Acceptance criteria

### AC1 — One authoritative dated visual universe

Select one latest complete verified NGX/NGN session from existing authoritative session evidence, with its trade date, exact canonical source identity/body hash, row count and complete exact symbol identities. Do not anchor the chart to the largest arbitrary raw price date, the date on a label, a guessed current listing or the permanent registry alone.

Obtain the manifest, full same-session membership, current price/cap/change fields and applicable sector proof as one coherent bounded server-side snapshot. An existing suitable stored read may be reused; otherwise a narrow stable read RPC or equivalent transactionally coherent query may be added through a reviewed migration. Do not stitch independent paginated reads from different sessions. Enforce existing bounds, exact complete sets and unique market/symbol/currency identities; partial pagination, missing membership, conflicting identity, invalid source proof or future evidence cannot claim a verified current universe.

Every weighted constituent must be an exact member of that session and have a matching same-date verified quote. Preserve the existing trading-calendar freshness policy. Stale rows, missing prices and rows dated outside the selected session cannot contribute cap or movement to its weighted denominator. Never carry modern capitalization backward or join issuer identities by a fuzzy name.

Missing or incoherent session proof yields an honest unavailable/neutral chart with explicit source/as-of limitations. It cannot fall back to a mixed-date weighted chart. Existing dated coverage may remain readable, without being promoted into current weights.

### AC2 — Independent group availability

Use only existing verified issuer sector evidence and the approved taxonomy. Applicable classification must match the selected session/canonical identity and its existing provenance rules. Missing, conflicting or inapplicable classification remains Unclassified; no company-name heuristic, model tag, previous section or stale metadata may assign a sector.

Determine group cap independently of classification and movement. A cap aggregate is available only when every current constituent of that group has a supported finite positive same-session cap and the aggregate/denominator are within supported finite numeric bounds. Zero, null, negative, nonfinite or overflowing inputs are unavailable, never substitutes for one another.

An Unclassified group with complete valid cap is area-scaled with that real cap and remains neutral. A known sector with complete valid cap but a missing/nonfinite change is area-scaled but neutral with “Change unavailable.” A known sector's numeric movement and signed color require all of its current constituents to be fresh, same-session, correctly classified and have valid cap and change inputs. Do not discard a bad constituent and silently renormalize a partial sector return.

An incomplete group must not suppress unrelated complete groups. Its unweighted coverage entry shows why its area and/or movement is unavailable and retains symbols, dates and navigation. If no group can be weighted, retain an honest neutral/empty layout; no fake sizes, percentages or signed colors.

### AC3 — Truthful geometry, movement and denominator

For each weighted group, area share equals its cap divided by the sum of caps of all and only weighted groups from the selected session. A fully cap-covered Unclassified group belongs in this denominator. An unweighted or out-of-session group does not. Show actual weighted/current constituent coverage and the session date; when any current cap group is unavailable, label the denominator as partial verified-cap coverage.

For an eligible known sector, preserve `sum(cap × changePct) / sum(cap)` using its complete verified constituents. Do not substitute an arithmetic average, zero, a score, annualized performance or a previous session's movement. Green/red remain actual positive/negative price movement, with numeric sign and accessible text; zero remains neutral.

Use the existing compact Desktop/Main composition, responsive card sizing and navigation patterns. Partial/unweighted coverage stays readable at phone, tablet and desktop sizes without document-wide horizontal overflow. Geometry must not obscure the sector name, numeric/unavailable state or date; smaller tiles retain an accessible complete label and coverage detail. Keep genuine stock/Screener links and never claim that an unknown bucket is a verified sector.

### AC4 — No business or source side effects

All paths are private and require the existing active allowlist authorization. Keep `public_prices` off, existing per-user RLS and denied anon/authenticated Data API access. Any new read helper has fixed search path and narrow server-only execution; browser and AI roles receive no raw data/function grants. No account/user fields enter shared market projection.

This is stored-data reading and presentation only. No GET writes, classification updates, imports, new NGX requests, LLM calls, email, Realtime, new scheduler, paid feature, flag toggle or budget change. Do not delete or rewrite registry/price/classification/report/Rules/ledger rows, infer issuer continuity or change the permanent historical universe. Preserve source Stop controls, request allowances, normal imports, cached responses and the shared $3 WAT-day cap.

## Data changes and interfaces

No new persisted market data or backfill is intended. Prefer a small explicit heatmap snapshot DTO containing selected verified-session proof, current complete membership/dated projected values, and separately identified noncurrent coverage. Do not silently narrow the shared `PublicMarket`/job input universe or alter scoring readers to repair a Wall chart. A new read-only stored query, if required for snapshot coherence, is the only expected schema addition and requires the existing migration/RLS/role gates. Keep source bodies and private operational inventories out of browser props and public PR artifacts.

## Test plan

- Complete known sector plus legitimate current Unclassified group with real caps: known sector retains correct area/movement/color; unknown area is real-cap-scaled and neutral; no global fallback.
- Complete current manifest plus separately retained stale/historical symbol: the old row remains accessible and dated, contributes neither current cap nor movement, and does not disable current sectors. Do not infer delisting or mutate its registry/history.
- Current group with valid cap and missing change: correct area, neutral movement. Current group with one invalid/missing cap: entire group visibly unweighted, other complete sectors still weighted, partial denominator explicit. No within-group renormalization.
- Null, zero, negative, nonfinite, overflow, duplicate symbol, currency mismatch, mixed dates, partial pagination, missing/conflicting/future manifest and classification-proof mismatch: fail the applicable chart/group boundary honestly. Missing global proof cannot produce apparently verified weights.
- Geometry areas match the declared cap denominator within documented rendering precision; known-sector movement matches the unchanged weighted formula. Validate positive, negative and genuine zero changes; missing is never formatted as zero.
- Preserve accessible links, coverage details, source/as-of/stale labels, disclaimer and compact 390/1024/1440 layouts. Update the old intentional global-fallback tests to the explicit selective-coverage contract, replacing their assertions with meaningful independent unavailable-group and complete-group regressions rather than removing coverage.
- Verify the actual server projection/query contract, including a session changing during read and bounded complete membership. If a new RPC is added, use actual disposable PostgreSQL tests for snapshot consistency, RLS/role denial and no mutation. Tests must not use production writes, raw source downloads or invented production records.
- Around real authenticated Wall reads, privately compare relevant market/classification/history/source/budget/book fingerprints and request counts to prove no business writes or additional HTTP/model work. Attribute any ordinary scheduled background job by its exact recorded timestamp; do not ignore broad differences.

## Gates and release order

R2 must independently validate this draft against actual current AGENTS.md, DESIGN.md, source contracts and mockups and append APPROVED before R3. Reconcile the complete candidate and schema with the actual production-verified NBS predecessor before publication. Keep this repair separate from the source-verification allowance and the retained auto-refresh feature; either successor must reconcile the resulting actual merge.

Use fresh Graphify/Serena, exact-source meaningful tests, unchanged native full quality/build/PDF/secrets checks, independent read-only R4/R5 PASS on the same published head and completed exact-head automated review with no findings/unresolved threads. Premerge database tests use disposable databases only. Root owns expected-head squash, any exact reviewed read migration, READY exact merge/logs/Google/private access/RLS/advisors and actual rendered Wall verification. If production verification fails, use the established reviewed revert procedure without erasing historical data. Report PR URL, merge SHA, gates, actual verified coverage and honest unavailable groups; never promote mockup numbers.

## R1 navigation evidence

Used the existing exact-source Graphify CLI graph at the deployed Forecast workspace for `SectorTreemap marketCap weighted change verified session`, then inspected the identified component/market projection and the independent read-only audit. Connected Serena's manual was read; its active project is the old original checkout, so exact-source Graphify plus targeted direct reads were used without changing that project. No graph rebuild, provider tokens, source/production/browser action or application code change was required. Private audit quantities are deliberately omitted from this potential public specification.

## R2 independent review

APPROVED — independent requirements validation against the current target design, the supplied Desktop/Main composition, the existing `SectorTreemap`, its market reader and intentional fallback tests, and the read-only diagnosis. This approves the bounded R3 scope below; it is not a release verdict or a claim that the owner separately approved new wording.

The owner’s explicit active-goal instruction already authorizes minor mockup-consistent details recorded as Assumptions. The proposed coverage presentation stays within that authorization: real capitalization controls area, signed price movement controls eligible known-sector color, and unknown or unsupported evidence remains visibly unavailable. No scoring weight, financial allocation, source permission, paid feature, privacy boundary, data deletion or irreversible action is introduced. Keep those Assumptions explicit rather than describing them as a new owner decision.

The specification correctly separates three independent facts: current-session membership/provenance, cap availability and classification/change availability. A complete-cap Unclassified bucket may occupy its actual cap share while remaining neutral; a known bucket with missing change retains area but no numeric movement. An incomplete-cap bucket belongs outside the area-scaled container, with the partial verified-cap denominator stated. Neither case may suppress unrelated complete sectors, hide a constituent to improve a return, infer a sector, or mutate historical membership. Out-of-session and stale coverage remains dated and accessible and cannot contribute to the current area or return denominator. The existing complete-group cap-weighted formula remains unchanged.

AC1 is a global proof boundary, not a license to recover mixed snapshots in the component. The exact manifest, same-date quote membership and applicable canonical identity/sector evidence must be evaluated in one bounded database snapshot. If a new helper is necessary, implement it as a genuinely read-only `STABLE` stored read (or an equivalent proven coherent query), with no mutating callees; do not mark a table-dependent read `IMMUTABLE`. PostgreSQL documents the single calling-query snapshot used by `STABLE` functions in its [function-volatility guidance](https://www.postgresql.org/docs/current/xfunc-volatility.html). A missing or conflicting global proof yields unavailable current weights, while a nullable cap/change in an otherwise complete proved quote set is handled at its stated group boundary. Preserve existing numeric units and explicitly document/test the supported scalar and aggregate bounds so overflow or unsafe values never reach geometry or formatted movement.

Keep the new read confined to the authenticated Wall projection. Do not silently change the general registry/Screener/job universe, signal readers, classification projection or eligibility. Recheck the active allowlist before the page read. Any helper must retain fixed search path, server-only execution and denied `PUBLIC`/anon/authenticated/AI access, and return no account fields or raw source bodies. No read path may initialize state, resolve alerts, refresh sources, invoke a model or update business data. A new read migration, if used, must be CLI-created and pass actual disposable role/RLS/read-only and concurrent-session consistency tests, alongside the normal exact-head gates.

The test plan is sufficient and materially replaces the old global-neutral policy: it requires positive known-sector geometry beside a real-cap unknown bucket, neutral change-only failure, selective unweighted cap failure, retained stale/historical coverage, full proof rejection and exact declared denominator/formula checks. The actual reader/query contract and session-change race must be tested rather than only a hand-built component fixture. Include accessible coverage/link text and 390/1024/1440 layout checks; keep unrelated source, scoring, account and budget fingerprints unchanged around production reads. Publication remains held for the actual production-verified NBS predecessor and complete final-base/schema reconciliation. Fresh independent R4/R5, unchanged full CI/build/PDF/secrets, completed automated review, expected-head merge and production verification remain mandatory.

Navigation: queried the existing exact-source Graphify graph for `SectorTreemap`, market capitalization, weighted change and verified-session readers, then inspected the relevant component/reader and fallback-test symbols directly. Serena’s active project is the old original checkout, so no shared project switch was made; this review used the documented exact-source Graphify/direct-read fallback. Supabase/Postgres guidance was read for the read-only/role boundary. No implementation, database/source/provider/browser action, graph rebuild or paid call was performed by R2.


## R1 release-base amendment after the refresh rollback

Auto-refresh PR33 failed actual production acceptance and was reverted by fully reviewed PR34. Its production-verified squash is 0374179d1dd041028f1d210aef05588784f714c5, tree9ba29cc9aeab47c00f2df079e61648e3ce11dd54. All application files are byte-identical to the already verified NBS predecessor; only the rollback specification is added.

Release this unchanged heatmap scope independently against that actual verified rollback base. Do not reintroduce reverted auto-refresh code, its form wrappers/read receipts, v2 reference changes, or documentation claims that auto-refresh is live. Rebuild shared Wall/style/document/test changes as the heatmap-only difference from the actual base. Preserve the rollback audit file and all unchanged application and schema boundaries. The new heatmap reader's backendError remains distinguishable from semantically unavailable evidence; a later corrected auto-refresh release must integrate that status on its own verified base.

This is release coordination and dependency removal, not a new product choice. All AC1–AC4, snapshot/permission/concurrency/geometry tests, actual rendered verification and full normal gates remain unchanged. The CLI-created read-only migration and its prior disposable database proofs may be retained only if their exact bytes remain unchanged; final-base and affected-source tests and fresh Graphify are still required.

## R2 release-base amendment validation

APPROVED — independent R2 validation of the release-base amendment only.

Confirmed main points to `0374179d1dd041028f1d210aef05588784f714c5` and its published tree is `9ba29cc9aeab47c00f2df079e61648e3ce11dd54`. The prior independent rollback review proved all455 NBS predecessor application/reference blobs restored exactly, with only the rollback audit specification added. Root reports that rollback production verification passed; this amendment review performs no independent production action and does not replace that release evidence.

The change removes an obsolete dependency on the reverted refresh feature and delivers the already approved Wall correction on the actual stable base. AC1–AC4, taxonomy/cap/change separation, coherent authoritative read, exact denominator/formula, private authorization, no business/source side effects and every test/gate remain unchanged. It introduces no new product choice, paid service, weaker security, data deletion, request allowance or financial action. The retained auto-refresh/v2 objective remains open for a separate corrected release.

R3 must construct the heatmap-only overlay from the complete verified456-file rollback base, retain its audit specification and all37 unchanged migration files, and exclude every reverted refresh wrapper/provider/receipt/v2 file or live-refresh documentation claim. Preserve backendError versus honest semantically unavailable coverage as distinct reader outcomes; future refresh integration is a later release responsibility. Existing read-migration evidence is reusable only for byte-identical reviewed SQL against the reconciled actual schema; final-base checks, affected-source tests, applicable disposable coherence/role/read-only checks and fresh Graphify remain mandatory.

Independent R4/R5, full unchanged native quality/build/PDF/secrets, completed exact-head automated review, expected-head squash, exact reviewed MCP migration and real private Wall/coverage/unchanged-business-state verification remain required. This approval does not mark the heatmap implemented, merged or production-verified. Navigation used the verified rollback source’s Graphify SectorTreemap/marketCap/weighted-change/verified-session traversal and the existing read-only scope; only this specification was edited, with no application, production, source, provider or account operation.
