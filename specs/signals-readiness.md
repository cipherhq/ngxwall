# PR3 — Real signals and Rules completion (R1 draft)

Status: approved scope, reconciled with the production-verified preceding release and repair at `813bc3ef0b0962e40bd428e2d87d6953d0e4d24a` (tree `bbfa606edfc64df0dbbd820dcf28f3eeb6e2d328`). Final same-head review, CI and release gates remain required. No source request, model call or production mutation is authorized before those gates.

## Scope

Finish existing Stage4 behavior against DESIGN.md and current Main/Desktop/Screener/Stock/Why/Rules layouts, using genuine stored source data. Existing scoring, corroboration, freshness, private sizing, personal/house immutable rules and security boundaries remain authoritative. Do not rebuild or reset shipped features. User permits clear empty states where verified data is genuinely absent; never turn missing inputs into mock numbers to fill a card.

## Assumptions and acceptance criteria

1. Audit the actual production stored inputs after PR1/2, not old screenshots. Trace every displayed missing value to its real dependency: current verified close, complete prior20 volume/return/value, dated fundamentals, two independent ticker-matched sources, source sector classification, or owner account configuration. Record actual counts privately for owner report, not in public PR artifacts. Production inspection is read-only until merge.
2. Preserve weights news40/momentum25/fundamentals20/volume10/liquidity5, no renormalization. Null components remain unavailable with explicit reasons; overall score/BUY/SELL/levels remain unavailable unless the approved policy is complete/fresh. Never silently mark a partially covered subtotal as /100. No guessed positive news or fundamentals. Latest actual sources and calculation as-of remain visible.
3. Connect real imported historical projections from PR1 to existing momentum/liquidity/volume components, without re-fetching prices, reading future rows or allowing sparse windows. Keep observed closing range distinct from a complete52-week intraday range. Verify no stale price/unknown calendar/zero-volume bypass.
4. Resolve recorded-sector gaps from actual official source evidence where available. The official daily equities summary has sector/subsector headings while current parser inherits sector from symbol metadata, which may be null. Parse only verified bounded source sections, map reviewed explicit official classifications to the fixed approved display taxonomy, preserve provenance/date, reject ambiguous sections. Never infer a company sector from its name or model output. Do not roll metadata backward from historical files or change historical account/rules/report records. Exact canonical issuer mapping and session proof remain required. This may use already cached official latest-session documents; no additional uncoordinated NGX request is permitted. If evidence is unavailable retain Unclassified and explain it.
5. Fundamentals remain sourced owner-entered snapshots unless a separately approved source scope is added through R1/R2. Validate exact issuer/currency/date/HTTPS provenance, positive P/E and valid zero dividend yield; history append-only with180-day freshness. Existing owner input and private controls must function and display the missing-input path clearly. Do not insert fabricated snapshots or researched example values. Missing fundamentals is an honest reason for incomplete scores, not grounds to weaken scoring.
6. Audit evidence grouping and publisher-independence metadata against existing rules. Require two genuine independent publisher groups tagged to the same ticker in the same verified event cluster. Preserve social/filing safeguards, horizon/confidence/future cutoff, deduplication and source links. Do not merge vaguely related headlines or edit real articles/tags to force corroboration. Macro sector tags do not by themselves establish trusted issuer exposure. Explain exclusions and inactive macro mappings clearly on Why.
7. Wall Top ideas renders genuine eligible rank order or a precise calm state listing missing prerequisites. Screener/Stock/Why show actual available components, evidence, coverage and calculation version, never mockup examples. Empty prices/fundamentals/evidence/backend failure remain distinguishable. All required notice/source/as-of labels and compact responsive design persist. Every link/control works with current filters and no read-side business writes.
8. Rules personal/house scopes work with existing default values, append-only revisions, expected-revision conflict handling, pause/drawdown constraints and private sizing. Owner never gains another user's personal state. No read-side default writes. Changing Rules cannot execute or rewrite a trade. Calculators require real explicit account inputs and preserve conservative rounding; no fictional equity defaults or position sizes in shared research.
9. No new LLM calls/import scheduling, paid features, Realtime, public cache, anonymous Data API grants or weakened limits. No history rewrite/delete. The $3 WAT ledger remains unchanged.

## Tests and gates

Map each fix to actual regression tests. Include real cached source-shape parsing with synthetic boundaries/malicious/ambiguous headings, latest-versus-history isolation, complete/sparse price windows, genuine zero values, missing/expired fundamentals, corroboration/exclusion cases and personal/house role conflicts. Use disposable database only for premerge tests, fresh Graphify before independent read-only R4/R5 on same published SHA, required native CI/secrets and completed same-head automated review with all threads resolved. R2 must append APPROVED before R3. Squash after all gates, apply reviewed additive migrations if any, READY exact merge/clean logs/auth privacy/advisors and verify real Wall/Screener/Stock/Why/Rules. Never seed fake production data to force a passing visual check. Report PR/merge, actual qualified signal counts and honest remaining source prerequisites. If production verification fails stop affected new behavior and revert via reviewed PR preserving history.

## R2 review

APPROVED — independent R2 requirements validation for the bounded PR3 preparation.

Reviewed against current AGENTS.md, DESIGN.md, the approved Stage 4 specification and existing signal/model/execution guardrails. The draft preserves all five scoring weights, complete/fresh-input and no-renormalization rules, exact ticker/event publisher corroboration, inactive unverified macro mappings and positive-earnings owner-sourced fundamentals. Missing or expired inputs remain explicit; historical price coverage cannot fabricate annual intraday ranges, fundamentals or complete scores.

The classification scope is appropriately restricted to trusted latest-session official section evidence with exact issuer/session proof, explicit reviewed taxonomy mapping and dated provenance. Ambiguous or unavailable evidence remains Unclassified; cached data cannot justify guessed classifications, backward metadata changes, extra uncoordinated NGX requests or rewritten historical account/report/rules records. The Rules/sizing requirements preserve private personal versus owner-house scopes, immutable revisions, conflicts, explicit real account inputs and conservative calculations.

No new model call, fee assumption, paper proposal/approval/fill, backdated valuation, paid service or weaker authorization is authorized. Read paths remain free of business writes, and required notices/source/as-of distinctions remain visible. Regression, disposable role/privacy, independent same-head reviews, native CI/Codex and controlled production gates cover the proposed repair. No unresolved product decision is introduced by this preparation.

Before R3 starts, reconcile this draft against the actual production-verified PR1 and PR2 merge heads, as required by its opening status. Record the concrete wiring/classification changes and exact reviewed source mappings; any expansion beyond these existing policies returns to R1/R2. This approval does not release PR3 ahead of PR1/PR2 verification or authorize production mutation/source collection by the draft itself.

## R1 parallel preparation clarification

The owner explicitly requested parallel work while retaining the ordered separate releases. Isolated implementation and synthetic/disposable test preparation may proceed against the exact frozen, fully reviewed upstream candidate while production verification of earlier work continues. This does not constitute upstream production PASS, permission to publish a stale-base PR, or permission to merge/activate any later stage early.

Before this PR is published for final reviews, reconcile the complete working tree and schema with the actual production-verified preceding merge heads, requery the relevant real-input baseline privately, and record concrete fixes/assumptions. Revalidate source proof, user scopes, financial eligibility and read-only paths against those actual heads. Repeat affected tests and fresh Graphify; independent R4/R5, required native CI/secrets and completed automated review must evaluate the final published head. Production mutations, source downloads, LLM requests, account activation and merge remain prohibited until this PR's normal gates and release order permit them. No new fee, source scope, weaker guard, historical rewrite or paid service is authorized.

## R2 parallel preparation clarification — APPROVED

Independently reviewed the timing clarification against AGENTS.md, DESIGN.md and the existing approved scope. The owner's explicit request for parallel work permits isolated engineering preparation while the ordered release process remains intact. This amendment supersedes the earlier timing sentences in this draft only insofar as they would prohibit isolated code and synthetic/disposable test preparation before predecessor production verification. It does not mark a predecessor verified, complete the formal R3 milestone, authorize early PR publication or relax any review, merge or production gate.

Identify the exact frozen reviewed preparation base and record every preceding dependency that is still unverified. Before publishing the final PR, reconcile the entire tree and schema with all actual production-verified preceding merge heads and inspect the relevant genuine input baseline privately. Changed or reverted upstream behavior invalidates dependent preparation assumptions and requires reconciliation and affected tests before publication. A review or CI result on a preparatory SHA cannot substitute for the required fresh Graphify, independent R4/R5, native CI/secrets and completed automated review on the final published head.

This is sequencing approval only. Existing score weights, complete-session and source proof, two-publisher corroboration, sourced fundamentals, private scopes, immutable history, source/Stop/request allowances and the shared $3 WAT cap remain unchanged. No new source, product behavior, production write, model request, activation or paid service is approved. Missing inputs remain unavailable; synthetic fixtures cannot be promoted into production facts. The separate PR and postmerge verification order remains mandatory.

Navigation evidence: used the existing isolated Graphify graph read-only, with vocabulary-expanded traversal of signal/rules/forecast/paper/price/history/validation; the previously established MCP repository limitation required the local CLI fallback. No application code, production data or source request was changed by this requirements review.

## R1 concrete classification and history wiring appendix

Preparation base: reviewed PR26 candidate `8fee9d7a56dc9ef569763edf2cc7bbc724a6605e`, tree `3c4c4686a3ae58896704ac52d3424f54c615a412`. Final publication remains blocked on actual preceding production-verified merge reconciliation and private baseline inspection.

Scoring history will use a bounded service-role-only stored RPC joining the price rows to complete-session manifests and the explicitly trading calendar. The current quote must also match a manifest-backed row; a raw CSV/current observation cannot turn verified prior history into an eligible score. No weight, date policy, window size, completeness check, corroboration or source scope changes.

The classification parser will recognize these exact case-sensitive source parent/subheading pairs, after whitespace normalization only. The parent is a standalone official section heading; the subsection is taken only from the `S/N <subheading> MARKET CAP(Nm) PRICE %CHANGE TRADES VOLUME` table header. The official spelling `MORTGAGE CARRIERS, BROKERS AND SERVICES` is normalized only for whitespace, never semantically guessed. The alternative without a space after the comma is an explicit source spelling below.

| Exact source parent | Exact source subheading | Approved display sector |
|---|---|---|
| FINANCIAL SERVICES | BANKING | Banking |
| FINANCIAL SERVICES | MICRO-FINANCE BANKS | Banking |
| FINANCIAL SERVICES | OTHER FINANCIAL INSTITUTIONS | Financial services |
| FINANCIAL SERVICES | MORTGAGE CARRIERS, BROKERS AND SERVICES | Financial services |
| FINANCIAL SERVICES | MORTGAGE CARRIERS,BROKERS AND SERVICES | Financial services |
| FINANCIAL SERVICES | INSURANCE CARRIERS, BROKERS AND SERVICES | Insurance |
| ICT | TELECOMMUNICATIONS SERVICES | Telecom |
| CONSTRUCTION/REAL ESTATE | REAL ESTATE DEVELOPMENT | Real estate |
| CONSTRUCTION/REAL ESTATE | REAL ESTATE INVESTMENT TRUSTS (REITS) | Real estate |
| AGRICULTURE | CROP PRODUCTION; LIVESTOCK/ANIMAL SPECIALTIES | Agriculture |
| CONSUMER GOODS | BEVERAGES--BREWERS/DISTILLERS; FOOD PRODUCTS; FOOD PRODUCTS--DIVERSIFIED; HOUSEHOLD DURABLES; PERSONAL/HOUSEHOLD PRODUCTS | Consumer goods |
| INDUSTRIAL GOODS | BUILDING MATERIALS; ELECTRONIC AND ELECTRICAL PRODUCTS; PACKAGING/CONTAINERS | Industrial goods |
| HEALTHCARE | HEALTHCARE PROVIDERS; MEDICAL SUPPLIES; PHARMACEUTICALS | Healthcare |
| OIL AND GAS | EXPLORATION AND PRODUCTION; ENERGY EQUIPMENT AND SERVICES; INTEGRATED OIL AND GAS SERVICES; PETROLEUM AND PETROLEUM PRODUCTS | Oil & gas |

Each semicolon-separated entry is one exact accepted subsection, not a wildcard. Natural resources (including metals/mining/paper), unrelated ICT, Conglomerates, Services, power and heavy construction stay Unclassified. Unknown source parents/subsections never inherit the preceding section or existing metadata. The Macro news sector is never an issuer classification.

Assumptions and source boundaries:

- Repeated page/date/board headers and standalone subtotal lines cannot be mistaken for parent section headings. A page/board boundary resets classification context; the next classified row requires a new explicit parent and subsection. Unknown standalone uppercase section text clears the parent context. Unknown table header clears the subsection context. Excluded mutual-fund sections clear context and never yield equity classifications.
- Parse classifications only alongside the already strict full dated equities summary: validated date/type, post-close print date, exact canonical company-to-symbol identity, complete verified universe and matching report totals. Company names are used for exact identity only, never to infer sector.
- Persist append-only classification evidence with symbol/name, exact parent/subheading, mapped sector (or null), report trade date, exact canonical summary URL, summary body SHA-256 and mapping version. Require equality with the existing verified session identity set, row count and cached body hash. Browser roles cannot read or mutate raw evidence.
- Current projection uses only the latest verified session and matching canonical current instrument identity. Historical backfill never applies classification updates to current metadata. Older source dates are rejected rather than rolling current classifications backward; no historical prices/accounts/reports/rules are rewritten.
- Any operational replay is an explicit owner/server job over an existing cached verified body, never a page-read side effect or extra source request. No cached body or private production counts are committed. Synthetic source-shaped fixtures exercise all boundaries.
- A missing, changed, ambiguous or unmapped section remains Unclassified; it does not retain a stale inferred classification. Exact evidence provenance is available to Stock/Why, including an explicit Unclassified reason. All existing private authorization and no-Data-API grants remain in force.

R2 must independently approve this exact appendix before classification implementation starts. RPC history preparation and its tests may proceed independently.

## R2 concrete classification appendix review — REVISION REQUIRED

Independent requirements review against AGENTS.md, DESIGN.md, the approved scope and the existing private source-preparation note found one exact-mapping gap. The reviewed cached official source extraction ends INDUSTRIAL GOODS, then explicitly starts NATURAL RESOURCES followed by the CHEMICALS subsection. Consequently the appendix's INDUSTRIAL GOODS → CHEMICALS pair is unsupported. Remove CHEMICALS from that accepted Industrial goods row; the actual NATURAL RESOURCES → CHEMICALS pair must remain Unclassified under the existing scope. Do not broaden taxonomy or reassign that issuer from its name. This is an engineering source-evidence correction, not a new owner product decision.

The other enumerated parent/subsection pairs match the cached source headings and approved fixed display taxonomy. The explicit comma-spacing variant is confined to the same meaning and parent; it cannot bypass exact subsection/context checks. Unknown parents/subsections, page/board resets, mutual-fund exclusion, exact dated universe/body-hash proof, append-only private provenance and latest-only canonical projection are appropriately bounded. The explicit cached apply remains owner/server controlled with no GET writes or new collection. Scoring history preparation independently retains manifest/calendar proof for current and historical observations and does not relax weights or eligibility.

Classification implementation remains held pending R1's correction and independent R2 approval. Ordered release, upstream reconciliation, disposable testing and final same-head gates remain unchanged. Navigation uses the previously traversed local Graphify graph as the documented fallback for the MCP repository limitation; this review only inspected existing local source evidence and requirements, with no code change, production access, source HTTP, model call or paid operation.

## R1 exact mapping correction

Removed CHEMICALS from the accepted INDUSTRIAL GOODS subsection list. The actual NATURAL RESOURCES → CHEMICALS source pair remains Unclassified, together with every other natural-resources subsection. No classification code has been implemented pending independent R2 approval of the corrected appendix.

## R2 corrected concrete classification appendix — APPROVED

Independently verified R1's correction: the INDUSTRIAL GOODS accepted row now contains only BUILDING MATERIALS, ELECTRONIC AND ELECTRICAL PRODUCTS and PACKAGING/CONTAINERS; NATURAL RESOURCES → CHEMICALS explicitly remains Unclassified. This resolves the sole gap recorded above. The exact corrected mapping appendix is APPROVED for isolated implementation and synthetic/disposable tests within the already approved scope.

All preceding source-boundary, dated universe/hash, append-only provenance, latest-only projection, private authorization and explicit cached-apply safeguards remain mandatory. This approval authorizes no production write, additional source request, model request, new taxonomy, changed score/execution policy or early release. Actual preceding production-verified head and private input-baseline reconciliation, affected tests and all final same-head gates still precede publication and ordered merge. This follow-up only read the corrected local specification and appended this verdict.

## R3 isolated prepared implementation notes

The prepared candidate adds a service-only manifest-backed signal-history projection and verifies the current quote against it. The bounded date range is anchored at WAT midnight. All existing score weights, source/event corroboration, sourced fundamentals, Rules and private sizing policy remain unchanged.

Classification follows the corrected R2-approved exact appendix. It stores immutable per-session source headings and applies a latest-only current projection with canonical identity, full universe, dated URL and cached-body hash checks. The latest observed session must also match, preventing an older verified backfill from applying over newer price metadata. Lock ordering follows instrument, price and manifest persistence order. The explicit owner replay is on the existing Import prices page and reads only the existing cache. The normal daily adapter runs the same cache command after successful immutable price persistence; failure cannot misreport that price success as a failed import. No read-side write, extra source request or model call is added.

Sector source date/link/mapping version or explicit unavailable/Unclassified reason appears in the existing Stock/Why shared input summary. All browser database roles remain closed. Disposable actual-role tests cover stale/conflicting source proof, changed cache, fake canonical identities, unsupported mappings, immutability, unchanged raw prices and role denial. Final upstream reconciliation, private real-input baseline, final Graphify/R4/R5/native CI/build and release verification remain pending with the release owner.


## R1 operational completeness assumption

A completed historical backfill can still contain explicitly unresolved official-source sessions. Completion of that bounded operation does not establish a complete prior-twenty-session scoring window, fifty-session average or annual range. Every required dated session must independently meet the existing manifest/calendar checks; unresolved dates remain unavailable and may use the approved CSV fallback. No retry allowance or completeness guard is expanded by this PR.


## R3 reconciliation against verified preceding releases

The complete candidate was reconciled with preceding release/repair commit `813bc3ef0b0962e40bd428e2d87d6953d0e4d24a`, tree `bbfa606edfc64df0dbbd820dcf28f3eeb6e2d328`. All upstream source, PDF runtime, recovery controls, tests and documentation changes are preserved; both RUNBOOK additions are retained. No prior source allowance or source control is reset. The two new migrations were regenerated through the Supabase CLI after the upstream repair migration; the final ordered replay and guards use their actual new filenames.

A new read-only database baseline confirms that missing fundamentals and limited independently tagged ticker evidence are genuine dependencies. Existing incomplete historical windows remain unavailable rather than being bridged or renormalized. The latest verified cached official summary is available for the explicit post-merge sector replay. Private inventory counts are recorded only in the release handoff, not this specification or the PR.

Assumptions remain unchanged: existing healthy macro sources and the accepted explicit unavailable state for a stopped source are inherited from the preceding repair. This PR does not reactivate any source, retry a spent allowance, fetch a document, call a model, fabricate fundamentals or force corroboration. Unknown numeric, mixed-case or malformed section headings clear classification context, and a subtotal closes row admission until another exact subsection header; neither can inherit a preceding sector. These are strict parser boundaries under the approved exact mapping, not new taxonomy choices.


The existing PDF asset tracing now also covers the new cached-sector owner action on Import prices. The existing compiled runtime guard retains every preceding source/runtime check and additionally checks that owner page's traced-only PDF dependencies. This is additive packaging validation, with no authentication or source-policy bypass.


## R3 correction for independent R4 alert finding

Actual post-persistence classification exceptions now use the existing in-app alert interface. A narrow worker RPC deduplicates by verified report date/body hash/mapping version, with constant bounded text describing an unconfirmed sector update after price success. Valid Unclassified results and no-op returns are not failures. A shared transactional lock serializes failure recording with verified apply; complete latest success resolves only relevant classification notices through its date and preserves unrelated alerts/history. Committed success with a lost response does not produce a false active warning. These are write-command paths only, never page reads. The original scoring/source/Rules policies are unchanged. New actual-role tests force both lock acquisition orders and cover retry deduplication, scoped recovery, response loss, source identity refusal and unchanged prices. Fresh same-head R4/R5 remain required; this paragraph does not claim a review PASS.
