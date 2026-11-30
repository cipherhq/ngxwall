# ngxwall mockups

Reference designs for all stages (sample data only, not real prices or recommendations).
Source canvas: https://claude.ai/artifact/1hBRQ1ugceWHE7SJRUYN1y

Files are Claude Design component files: plain HTML with inline styles inside <x-dc>.
Read them as layout and style references; ignore support.js and the DCLogic script.

| File | Screen | Stages |
| --- | --- | --- |
| Main.dc.html | Wall (home), phone | 1, 2, 4, 5, 6 |
| Desktop.dc.html | Wall, desktop with left nav | 7 |
| News.dc.html | News, merged story cards | 3 |
| Screener.dc.html | Screener table and filters | 2 |
| Stock.dc.html | Stock page, chart with news pins and plan | 2, 4 |
| Why.dc.html | Why this call: score, evidence, sizing math | 4, 5 |
| Forecast.dc.html | Forecast report | 5 |
| Paper.dc.html | Two paper accounts and the race | 5, 6 |
| SignIn.dc.html | Sign in, invite only (Google) | 1 |

Not mocked (follow the same style): Portfolio, Rules, owner Users screen, alerts list.

v2 (2026-11-30): Main and Desktop add a "Live · updated X ago" indicator, a Refresh button and an in-app alert banner. New SignIn screen. The app is private: every page requires login.

Style tokens: background #0B0F14, surface #151B23, raised #1F2733, border #222A35,
text #E6EDF3, secondary #C9D1D9, muted #8B949E, accent #58A6FF (buttons #1F6FEB),
gain #3FB950, loss #F85149, watch #E3B341, AI account #A371F7.
Fonts: Inter (body), Space Grotesk (headings, big numbers). Tabular numbers.
Phone frame 390 wide, bottom nav: Wall, News, Screener, Forecast, Paper.
Green and red only for price moves. Every screen shows the not-financial-advice line.
