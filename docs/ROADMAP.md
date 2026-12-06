# Delivery order
1. Start from current main. Reproduce each failure with production data and record the expected result.
2. Verify the free feeds against the exchange. Restore automatic closes and late recovery. Verify the latest Wall date, number of stocks, movers and dated fallback. No routine CSV entry.
3. Trace one real candidate from prices and news through Screener, Why and Forecast. Check both high and low scores and reconcile missing inputs. Repair only observed gaps.
4. Follow both paper accounts across a session boundary. Verify all five AGENTS.md checks for five consecutive trading days.
5. Then evaluate richer fundamentals, separate horizon scores, benchmark reporting and material alerts. Do not start optional enhancements while a core check fails.

For each change record the failure, acceptance query, result, decision and remaining gaps in the PR. Test the current merge candidate against main, resolve conflicts, check CI and required review, squash, then run section 8. A green build alone does not close a milestone.
