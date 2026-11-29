# Visual fidelity evidence

The repair follows `visual-fidelity.md`, with no backend, schema, authentication, source ingestion, execution or model-budget changes.

| Criteria | Implementation and evidence |
|---|---|
| AC1 | Reference tokens, Inter / Space Grotesk, 188px rail, blue `wall` wordmark, compact headers, market pills/search, mobile tabs and account disclosure. Shared CSS is isolated in `app/visual-system.css`. |
| AC2 | Wall grid retains goal/brief, sectors/waiting, ideas/news order. The private goal retains its chart frame without invented points. Sector rectangles use recorded capitalization only when complete; missing classification/caps yield neutral groups. Full price/date/stale coverage remains accessible. |
| AC3 | News cards preserve tagging/provenance/holdings filters. Screener advanced filters use a keyboard-native disclosure; table/heatmap selection preserves query filters. Tables scroll locally. |
| AC4 | Stock identity/score, actual period-filtered close observations, plan, evidence and paper controls remain. Missing history retains the chart frame. Why uses the existing measured score/evidence/sizing components. |
| AC5 | Forecast lead, sections and empty section frames retain stored immutable data; schedule/provenance disclosures preserve detail. Paper retains race, balances, private decisions, positions and activity; unavailable values stay unavailable. |
| AC6 | Shared presentation carries to Portfolio, Rules, Users and sign-in. Existing authorization, exact monetary display, revision checks and forms remain covered by regression tests. Disclosure controls and scroll regions are keyboard reachable. |
| AC7 | Opt-in `VISUAL_RENDER=1 node --test tests/visual-fidelity.test.mjs` renders the seven real page types in populated and missing states with isolated synthetic dependencies. It performs no production mutations/provider/import calls. Browser captures cover 1440×1180, 1024×1180 and 390×844, with DOM-confirmed width, loaded Inter, and no document-wide overflow. Owner references were rendered as static markup with executable scripts removed and compared side by side. |

Local evidence files are deliberately excluded from the public repository. The capture manifest records screen, state, expected/actual width, height, font loading and overflow. Populated fixtures include classified sectors, multiple ideas, five enriched news stories and waiting proposals; separate unavailable states cover unclassified prices and missing weights. Reference sample values are never copied into application data.

Remaining intentional differences from reference illustrations: real source coverage and text determine card height; missing macro feeds, history, prices, goals, forecasts or eligible proposals show unavailable states. No projected goal/index line, sample return, source count, issuer classification, scenario probability, dated event or filled trade is invented. Accessible disclosures retain operational, financial and provenance detail alongside the compact reference composition. No unavailable watchlist control is added. A five-story fixture verifies that the Wall shows the latest two enriched previews with a complete-feed link, while News retains all five. The companion ideas table retains its natural compact height. Supporting summaries expand locally while required tagging, why, source links and times remain visible.

Validation: typecheck, lint, existing Node/Python regression tests, focused visual fixtures, migration RLS guard and changed-file secret scan. Local native Turbopack is restricted by the sandbox's loopback-port policy; a supplementary webpack production build validates compilation. Required CI retains `npm run build` and traced PDF runtime verification unchanged. Database role/privacy tests use the existing disposable database; production checks are read-only.

Graphify MCP has no index for this repository, so local Graphify supplies navigation and a refreshed AST graph for independent correctness/security review. No paid indexing or external extraction service is used.
