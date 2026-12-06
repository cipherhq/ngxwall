# Data flow and ownership
Scheduled server jobs → permitted source → date, symbol, units and completeness validation → verified Supabase session → deterministic signals → Wall and Screener → bounded evidence snapshot → AI interpretation → validated Forecast → paper proposals → decisions → subsequent fills → outcome measurement.

Use app/ for routes, components/ for shared views, lib/ for business logic, supabase/ for database policy and schedules, scripts/ for repeatable checks, tests/ for regression cases. Keep those boundaries without moving functioning code for cosmetic reasons.

Use GitHub for branch state and CI, Supabase for measured outcomes and Vercel for release identity and errors. Use source APIs directly from scheduled server code. Developer MCP connections must not be a runtime dependency. A browser or an open Codex session must not be needed for collection.
