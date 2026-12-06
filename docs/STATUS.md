# Last checked December 6, 2026
Production query: select trade_date, count(*) from market_eod_prices group by 1 order by 1 desc limit 4;

Latest stored session was December 2 with 147 rows. December 3 and 4 need verification and recovery. Weekend discovery shipped in #73. Forecast #74 is a draft, not deployed. Neither free provider has passed authenticated reconciliation. No five-session reliability claim.

Refresh with AGENTS.md section 4 SQL evidence and deployment identity after each milestone. Record the company-relevant news denominator separately from all tags. Do not infer a current fill from historical trades.
