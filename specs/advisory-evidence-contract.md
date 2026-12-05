# Evidence-grounded short- and long-term research

The owner wants both short-term trades and long-term investment analysis. The AI should reason from supplied evidence; application code continues to compute all amounts, sizing, risk limits, approvals and fills. This is research and dummy-money simulation, not a broker or real trade.

## Confirmed blocker

The forecast runner currently requires a complete fundamental, at least two independently eligible ticker-matched news items and a score of 70 before any `buyNow` action. The database reservation validator independently requires at least two cited articles and a score of 70. Those older gates are stricter than the configured signal threshold and the owner's available-data policy. Restoring prices alone will not make price-based ideas appear. The current claim schema can cite news but cannot cite verified price evidence as a source, so removing gates without changing evidence validation would permit unsupported assertions.

## Acceptance

- In the existing Forecast and stock research experience, distinguish short-term opportunities from long-term investment research, and state the evidence date and the reasoning and risks for each. Do not create a new page.
- Short-term ideas may use verified, sufficiently fresh price, volume and liquidity signals at the configured threshold without requiring fundamentals or two independent news sources. News affects scores only when the existing corroboration policy qualifies it; single-source reporting can be described as single-source evidence, not corroborated fact.
- Long-term research should consider available dated company financials and filings. Explicitly show missing evidence and avoid representing a price-only signal as a fully researched long-term investment.
- Extend the frozen evidence contract so a real, exact-date verified NGX summary and the relevant code-computed price/signal facts can support and cite a price-based explanation. Validate provenance and dates independently in the database and application. Never invent a news citation or let the model invent prices, financial facts, quantities or trade instructions.
- Preserve existing valid historical reports and append-only history, exact symbol and action validation, untrusted-text handling, privacy, source/request limits, model reservation and the $3 per WAT day cap. Show a clear data-gap state when evidence cannot support an idea.
- Test price-only qualifying and nonqualifying cases, stale data, unsupported source IDs and numbers, missing long-term financials, conflicting/single-source news, historic report compatibility and account isolation. Demonstrate the end-to-end output against a current verified session without a paid test call unless covered by an ordinary authorized schedule.
