# Testing recommendations with simulated money
Start the shared and owner simulations with ₦1,000,000 each. Code enforces risk, sizing, fees, eligibility and fills. Only the shared account may auto-approve. The owner chooses whether to approve personal proposals. Verify that pending and rejected orders cannot fill and repeated jobs cannot duplicate a fill. Trace the proposal, decision, next eligible session price, cash and position changes.

Measure net returns, drawdown, win rate, average gain and loss, and outcomes by horizon. Compare against the NGX All-Share Index and a rules-only baseline over identical dates with comparable cash flows and realistic costs. Report missing benchmark or dividend coverage. Keep model cost separate. Never place real orders.
