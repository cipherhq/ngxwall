# December 1 recovery checkpoint

Status: paused at the owner's request after a documentation checkpoint push. Do not merge this draft unchanged: its fixed execution window has expired.

## Completed and live

- PR 45 is merged at `0842411e711de687b2955db7db1df6e17c7e28b4`. Its production deployment is READY and the publication-aware daily collector is enabled.
- The owner confirmed the signed-in Wall opens normally.
- Publication settings were enabled at 2026-12-01 21:19:31 UTC. Four actual discovery receipts and the original one-time December 1 recovery authorization are registered.

## Implemented but not released

PR 46 code head `670259d51238a2e44130367b8355a1d3ef1bc58c` passed full CI run [46762810046](https://github.com/cipherhq/ngxwall/actions/runs/46762810046), independent correctness and security review, and completed automatic Codex review with no findings. There were 81 enabled SQL tests with zero failures or skips, plus focused runtime and cadence checks. All 45 deployed migrations remain unchanged.

Its new migration `20261201222116_dec1_evening_recovery_extension.sql` has SHA256 `66dce8c4b99490801463deaff1efaf9b81ea0aa6a5c67f0d356f008a7fcf1f9b`. It has NOT been applied to production. The approved specification hash is `cd45b597d5985e438041d5949857744f274cf5df098cfce554f45a6e7344a472`.

Those results apply to the reviewed code head. This later documentation checkpoint is not a new release approval.

## Actual data outcome

At 2026-12-02 02:12:59 UTC (December 1, 9:12 p.m. New York), December 1 price rows were still zero. The latest verified price date remained November 30, with 146 rows. Publication checks were zero, and the existing extra December 1 PDF allowance remained unused. Original source request counts were unchanged: three daily summary, three coverpage, seven primary disclosure, and one robots request. No December 2 source request was recorded.

A native browser-control call stalled for more than three hours despite a requested 15-second timeout. The conservative WAT-midnight engineering window expired while that call was blocked. Do not use browser control to run or verify this recovery; use service/database evidence and obtain only any genuinely missing live-access fact through an owner response.

## Remaining work, in order

1. Write and independently validate a bounded replacement engineering window for the already approved recovery. Keep December 1 as the target and distinguish it from the actual WAT request/policy day. Never reset spent counters, invent a positive listing, or add a PDF allowance. The previous owner approval is preserved; do not assume that an expired implementation can run without a reviewed amendment.
2. Implement the narrow date-bound admission changes and scheduled phases, with current-day robots and global source accounting. Preserve Stop/revision/CAS, one-flight, ten-second spacing, hard deadlines, lease fences, strict date parsing and atomic persistence.
3. Repeat full CI, exact-head correctness/security reviews, automatic review and all database/security release gates. Squash only the reviewed head, verify production READY and access/logs, apply only the exact reviewed migration, and activate the bounded operation.
4. Make the one actual official index check. Download only if its genuine exact December 1 listing is present, using the existing unused PDF allowance. Report success only after verifying the dated session, source hash and imported rows. Otherwise preserve the actual unavailable/failure outcome.
5. Verify the resulting forecast and both paper accounts end to end after fresh prices are available. No current forecast or paper-account success is established by this checkpoint.

## Older incomplete data repairs

- Historical closing-price targets October 30, November 5 and November 9, 2026 remain missing after their authorized failed attempts. Existing limits must not be reset.
- Sourced fundamentals still have documented evidence gaps, including GTCO dividend-yield completeness and Zenith capital/GDR precision. Primary acquisition budgets and retained receipts must be preserved; do not start additional filings requests without the applicable authorization.
- The today-first news prioritization fix is already released. Current news freshness was not reverified during this checkpoint.

All agent work stops after the checkpoint push. The existing deployed application schedules are not changed by this documentation commit.
