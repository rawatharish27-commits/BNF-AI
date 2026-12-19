# BNF-AI 2.6.0 | Implementation and verification plan

19 December 2026 · Read-only research terminal · Review of the supplied ZIP

**First decision** — Keep research available. Mark affected historical results unverified and suppress dependent sizing, performance endorsements and research alerts until their checks pass. Do not add execution APIs, autonomous changes or new AI models during these repairs.

## Evidence and limits

The archive has 191 regular files. The companion inventory identifies every file by path and SHA-256. Automated inspection covered all files, with targeted source tracing and synthetic experiments on high-impact paths. This is not proof that every statement or every runtime combination is correct. The original archive is unchanged. No live broker, Telegram delivery, remote model, physical Windows or Android run was certified.

The supplied lock failed clean installation. A disposable npm install with lifecycle scripts disabled allowed type checking, compilation and two test runs on Node 24.24.0. Both passed 180/180 via Node with the TSX import hook. The standard TSX launcher encountered a local pipe permission error. The companion probe is separate from that suite. It reports observations and does not automatically declare success.

**Observed** means reproduced with the submitted implementation. **Source** means traced in code, without claiming production incidence. **Risk** identifies measurements or maintenance work still needed. P0 blocks trust in affected results, P1 blocks a verified release and P2 follows correctness work. File locations refer to this archive.

## Recommended delivery order

1. **Baseline and containment — 00, 01, 04.** Freeze the exact source, preserve existing ledgers and label old metrics LEGACY_UNVERIFIED. Add separate flags for affected outputs. An unavailable result must never appear as zero, healthy or approved. Keep the operator in control.
2. **Block incorrect outputs — 02, 03, 09, 10, 21.** Start with the supplied failing examples. Disable unsupported outcomes immediately. Finish the shared execution model before regenerating any performance report.
3. **Make the data trustworthy — 05, 06, 07, 11, 08.** Resolve one instrument and session before processing a bar. Add cursor-aware rendering only after the time contract is explicit. Until then hide unverified replay overlays.
4. **Protect stored history — 14, 12, 13, 15.** Prove recovery before schema changes. Introduce additive tables or columns, read legacy data as incomplete and compare old and new projections on a copy. Use a new result version. Never overwrite old evidence.
5. **Rebuild evaluation — 16, 17, 18, 19, 20.** Establish as-of correctness before fitting or selecting configurations. Recompute from source records with known provenance. Record unavailable inputs separately. Do not carry old calibration approvals forward.
6. **Operational release — 22, 23.** Benchmark first. Extract modules incrementally. Run shadow comparisons with alerts disabled. Investigate every changed output using its input record before enabling that component.

## Contracts to implement once

- **Market context** contains exchange, instrument ID, asset class, contract/expiry, timeframe, session ID, timezone, as-of instant, data revision and calendar version. Cross-instrument references need a separate labeled context.
- **Bar** contains start, end, availability, finality, source, revision, OHLC, volume semantics and optional time-stamped OI and quotes. An absent field stays unknown. A decision at T may use only completed inputs available by T. Store exchange time separately from receipt time.
- **Risk** uses integer currency units or controlled decimal rounding. For linear per-lot costs, maximum lots equal floor of budget divided by the sum of buffered loss per lot and fees per lot, then reduced for liquidity and notional limits. Apply the contract’s own point-to-currency conversion exactly once. Recompute fees at the proposed size for nonlinear costs. Estimated risk is not a guarantee against gaps.
- **Execution** records signal time, fill time, raw entry/exit, simulated entry/exit, realized costs by leg, quantity, reason, split and score eligibility. Raw directional P&L less actual costs must reconcile to net. Never subtract a cost already included in an executed price.
- **Research run** records input digest, dataset range, decision and outcome times, config, code version, assumptions, fold boundaries, exclusions, per-scenario counts and test evidence. Changes to any material input create a new fingerprint. Preserve repeated execution attempts separately.

## What the additional probes established

| Fixture | Result in submitted code |
|---|---|
| One lot, 10 units, 10 points of risk per unit and 40 charges | Allowed 100, estimated loss 140, status VALIDATED |
| Requested risk zero | Allowed 5, quantity zero, charges 40, status VALIDATED |
| Clean trade | Horizon close, gross −2, net −5, reported costs 4.5 |
| Same trade with a foreign instrument at index 32 | Row quarantined, yet exit became INVALIDATED and net −58.5 |
| Same trade with impossible OHLC at index 32 | Row quarantined, yet exit became TARGET and net +182.5 |
| Five-minute-only history requested as three-minute | Six relabeled rows, including a timestamp moved backwards |
| Futures storage round trip | Input OI 1,000,000, bid 51,998 and ask 52,001 absent after reload |
| All 17 requests rejected | Poll time set, no core error, previous candle retained |

## Corrections and interpretation

The original psychology comparison retains a subset of baseline trades with the same outcome calculation. Its loss count cannot increase along that path. The clamp and nonnegative gate provide no evidence of improvement. Compare rates, exposure and paired outcomes. A best experimental arm can be reported separately as long as it is clearly distinguished from an overall winner.

The neutral S10 issue concerns outcome attribution. It does not by itself prove that the original signal read future prices. The calendar experiment demonstrates absent year coverage. It does not certify an official 2027 exchange schedule. The 30/60-minute test establishes the current grid, and provider alignment still requires verification. Candle storage loss refers to the history table path, not every possible raw event store.

## Work items and acceptance tests

### BNF-00 · P1 · Observed

`package.json, package-lock.json, scripts/bnf-ops.mjs 281–286`

Clean npm ci failed on missing dependency entries. The launcher falls back to a mutable install.

**Change**  Choose npm as the tested path, repair the lock in an isolated branch, pin the tested runtime, document Bun support separately and surface installation failures.

**Acceptance**  Two fresh installs leave the lock unchanged. Build, type check and run every test file. Do not silently regenerate the release lock.

### BNF-01 · P0 · Source

`src/supervisor.ts 99–124,262–269,307–314,482–631 and src/types.ts 3619`

Two proposal creators pass literal true. The resulting PASSED status is accepted unless FAILED. The later generic checks do not prove that a proposed change was tested.

**Change**  Introduce NOT_RUN, RUNNING, PASSED, FAILED and STALE. Require a recorded test run tied to the exact proposed change and baseline before approval. Preserve human approval and proposal-only behavior.

**Acceptance**  New, imported, changed and untested proposals cannot be approved. A test of the existing code alone cannot certify the proposed change. Invalidate legacy passes without evidence.

### BNF-02 · P0 · Observed

`src/trade_plan.ts 161–173,292–310 and src/decision_engine.ts 525–549`

A synthetic 100 budget accepted 140 estimated loss including 40 fees. Zero percent became 0.05%, returning VALIDATED with zero units and 40 estimated charges.

**Change**  Compute affordable whole lots including charges. Independently recompute total risk from source inputs in the validator. Separate no-size from validated sizing. Zero disables sizing. Reject invalid inputs.

**Acceptance**  Test both directions, exact budget, one minor currency unit over, zero, missing metadata, nonfinite inputs, charge changes and zero liquidity. No sized plan exceeds budget. Zero lots incur zero fees.

### BNF-03 · P0 · Observed

`src/paper_sim.ts 914–955,1004,1063,1117–1137,423–515`

Quarantined rows can determine exits after a valid fill. A foreign row caused a stop and an impossible high/low caused a target.

**Change**  Validate each bar before consuming it. A bad row encountered before resolution makes the outcome unscorable. Preserve time and log why. Do not skip through a gap or let later errors undo a completed exit.

**Acceptance**  Use the supplied fixture. No gain or loss from either bad path. Add invalid signal, fill, interior and final bar cases plus bad data after an already completed exit. Cover both simulators.

### BNF-04 · P0 · Observed

`public/ui/core.js 319–389 and public/ui/app.js 164,369`

All 17 requests failed yet lastPollAt advanced, coreError stayed null and old data remained.

**Change**  Track attempted, successful and exchange times separately per dataset. Mark failed panels stale. Block dependent research outputs on the server when their own data is stale. Preserve independent healthy panels.

**Acceptance**  Test complete outage, one failed endpoint, invalid JSON, recovery and slow requests. Old numbers must show age and instrument. A browser outage alone cannot imply an upstream feed failure.

### BNF-05 · P0 · Source

`public/ui/core.js 332–381, server.ts 287–301,458–472, src/store.ts 8601–8612,9780–9848`

Chart, psychology and decision requests use different selectors. With 1–9 futures bars replay chooses futures data but assigns a spot instrument to adaptive replay.

**Change**  Resolve a single instrument, asset, expiry, timeframe, as-of and revision. Echo it on responses. Reject unsupported contexts. Ignore late responses from a previous selection. Use one replay selection condition.

**Acceptance**  Switch spot to futures while requests are pending. Test 0,1,9,10 futures bars, expired and custom contracts. No panel or cache entry can silently switch assets.

### BNF-06 · P0 · Observed

`src/store.ts 4423–4468 and src/smartapi.ts 3600–3626`

When native three-minute data is absent the fallback can turn five-minute candles into purported three-minute data. A five-minute bar at 03:50 UTC appeared at 03:48.

**Change**  Allow only a native series or aggregation of verified finer observations with matching boundaries and complete coverage. Mark other intervals unavailable.

**Acceptance**  Five-minute input alone yields no three-minute history. Six complete one-minute bars yield two correctly aligned three-minute candles. Missing source minutes stay visible as gaps.

### BNF-07 · P0 · Observed

`src/store.ts 506–530,572–599,8610 and src/smartapi.ts 2368,3217`

Default calendar loaded 15 dates and returned OPEN for 26 Jan 2027 at 11:30 IST. Some callers omit configured overrides.

**Change**  Resolve one exchange-specific calendar by session date and config version. Validate coverage, exceptional sessions and malformed files. Return UNKNOWN for uncovered years. Verify published dates independently before enabling a year.

**Acceptance**  Use synthetic schedules for holidays, shortened sessions, weekends, missing year and overrides. All consumers agree. Preserve MCX evening-session behavior.

### BNF-08 · P0 · Source

`public/ui/chart.js 12–17,38–43,111–172 and public/ui/app.js 175–188`

Replay truncates candles but reads full analytics. A zone created outside the visible timestamp map can be drawn at index zero, including a future zone.

**Change**  Recompute overlays using only observations available at the cursor. Hide unsupported layers until ready. Distinguish a prior visible zone from a future zone. Freeze the replay dataset.

**Acceptance**  Append a future extreme and a later invalidation. Earlier candles, lines, zones and decisions must remain unchanged. Compare overlay data and a browser screenshot.

### BNF-09 · P0 · Source

`src/replay_harness.ts 429–461,544–571 and src/scenario_evaluators.ts 817–820`

Neutral S10 takes the better future direction. Other neutral paths assign synthetic ATR payouts. Regime scoring treats neutral events as range-bound.

**Change**  Separate event classification from executable simulated returns. Define an outcome per scenario shared across reports. Return null P&L for neutral predictions without an explicit strategy fixed at decision time.

**Acceptance**  Use mirrored up/down expansion paths. S10 can detect expansion on both, earns no directional points and agrees across scenario and regime reports. Preserve legitimate directional S05 cases.

### BNF-10 · P0 · Observed

`src/paper_sim.ts 413–515,698–731,1135–1166 and src/replay_harness.ts 819,959–966`

Clean horizon trade gross −2, net −5, itemized costs 4.5. Horizon exit starts at raw close, other exits embed different costs. Psychology uses signal close.

**Change**  Use one fill model with separate raw and executed prices. Record actual leg costs once. Define target, stop, gap, ambiguous, horizon and missing-open policies. Keep event studies separate from simulated fills.

**Acceptance**  For each long and short exit prove raw gross minus all realized costs equals net within one rounding unit. Include overnight gaps and no next bar. Avoid double-charging exits.

### BNF-11 · P1 · Observed

`src/store.ts 1438–1492,1872–1876 and src/smartapi.ts 2046`

09:15 IST mapped to 09:00 and 08:30 for 30 and 60 minutes. Intraday buckets use Unix epoch boundaries.

**Change**  Confirm provider timestamp convention with recorded fixtures. Align derived intervals to the actual session when required. Distinguish bar start, close and available-at time.

**Acceptance**  Compare native and derived boundaries on regular and special sessions. Never expose a full bar at its start. Verify late ticks and partial final intervals.

### BNF-12 · P1 · Observed

`src/db.ts 120–134,1152–1275 and src/store.ts 4509–4567`

Futures open interest and bid/ask disappeared after a database round trip. The live flush assigns historical source labels to merged rows.

**Change**  Version the candle schema. Retain asset, contract, provenance, finality, revision and required analytical inputs or immutable references to them. Track quote time separately. Preserve unknown legacy fields as null.

**Acceptance**  Compare pre/post restart values and derived evidence. Missing fields cannot become measured zero. Spot must remain isolated. Test all four archived database schemas on copies.

### BNF-13 · P1 · Source

`src/store.ts 4509–4568 and src/db.ts 1152–1215`

Flush ignores failed write counts, advances its count and refreshes memory. Only eight option targets are selected by point count.

**Change**  Separate in-memory processing from durable success. Track attempted, committed, failed and excluded instruments. Use bounded retries and publish the actual persistence coverage.

**Acceptance**  Inject a write failure and restart. No false durable success. Repeated retries do not duplicate rows. Nine option series must expose any excluded series.

### BNF-14 · P1 · Source

`src/db.ts 1958–2007,4307–4359`

Restore overwrites the current database before final checks and does not automatically restore the preserved copy on this failure path.

**Change**  Quiesce writers. Use a consistent SQLite snapshot and staged validation, schema migration, same-volume replacement, verified reopen and rollback with a recovery journal. Handle WAL and sidecars through SQLite.

**Acceptance**  On disposable copies interrupt before and after replacement. Verify the prior data and schema recover, including on Windows. Never rehearse on the only database.

### BNF-15 · P1 · Source

`src/store.ts 9735–9769,11708–11721 and src/db.ts 3631–3655,4100`

Replay keys omit content and settings. INSERT OR IGNORE can keep obsolete results. Paper ledger writes at most 25 trades per call and pairs signal time with fill price.

**Change**  Separate unique execution ID from deterministic input fingerprint. Include data revision, costs, engine, calendar and config. Store signal and fill times. Persist all trades or declare a bounded preview.

**Acceptance**  Two equal-length datasets differing by one value stay distinct. Identical reruns are idempotent. Reconcile a 30-trade report to ledger and distinguish delayed fills.

### BNF-16 · P1 · Source

`src/store.ts 9839–9884 and src/replay_harness.ts 169–207,755–789`

The top-level audit omits adaptive results. Prefix causality is set true. Filtering a latest higher-timeframe snapshot cannot reconstruct prior history.

**Change**  Use closed higher-timeframe bars available at each decision. Make missing availability unknown. Report separate deterministic, temporal, data quality and sample checks. Require evidence for each PASS.

**Acceptance**  Append or alter future data, keeping the evaluated prefix fixed. Earlier outputs remain identical. A failed adaptive check prevents an overall pass. An absent check is incomplete.

### BNF-17 · P1 · Source

`src/replay_harness.ts 404–517,1191–1200`

False negatives are restricted to five scenarios. FPR omits true negatives. Detection delay is constant. Evidence divided by 100 is scored as a probability.

**Change**  Define an independent eligible event set and matching window for each scenario. Count TP, FP, TN and FN. Use FP/(FP+TN), TP/(TP+FN), first detection minus onset and null for undefined ratios. Only score calibrated probabilities.

**Acceptance**  TP 80, FP 20, TN 180, FN 20 gives precision 0.8, recall 0.8, FPR 0.1. Delays 0,2,4 average 2. Cover no eligible events, overlaps and insufficient future data.

### BNF-18 · P1 · Source

`src/replay_harness.ts 260–305,690–752 and src/paper_sim.ts 837–838`

Benchmark uses the entire post-warmup span and rounded aggregate expectancy times sample size, although presented as out-of-sample.

**Change**  Report train, validation and held-out periods separately. Sum actual test trades, use identical eligible dates and cost rules for baselines and show exposure. Separate the 200-bar default preview from full research runs.

**Acceptance**  A large training-only gain cannot improve held-out returns. Match totals to a hand-computed ledger. Empty test set reports insufficient evidence.

### BNF-19 · P1 · Source

`src/replay_harness.ts 801–820,1010–1078,1140–1186 and src/store.ts 11697–11705`

Psychology approval counts detections instead of retained trades. Reduction is clamped and its nonnegative check is redundant. Winner excludes baseline. Latest 140 bars are reused.

**Change**  Keep the baseline eligible. Compare paired opportunities, coverage, net costs, retained trades and uncertainty. Select on validation only. Require independent confirmation. Keep authority disabled by default.

**Acceptance**  Baseline can win. Two retained trades cannot authorize a change. A lower loss count from filtering alone proves nothing. Insufficient data returns UNKNOWN.

### BNF-20 · P1 · Source

`src/threshold_profiles.ts 230–328 and src/store.ts 8737–8746`

One chronological split is called walk-forward validated. Ten total and two trades each in validation and test can qualify without a performance requirement.

**Change**  Label existing output single holdout. Add multiple forward folds and embargo overlapping outcomes. Predefine acceptance criteria, sample rationale and uncertainty before observing test results.

**Acceptance**  A consistently losing qualifying sample cannot receive a performance endorsement. Verify no target interval crosses folds and held-out prices cannot alter selected parameters.

### BNF-21 · P1 · Source

`src/store.ts 8259,8684,12088,12182 and src/trade_plan.ts 19–32`

Fixed fallback lot sizes and inferred ticks can silently enter sizing without dated contract evidence.

**Change**  Require instrument-master lot size, tick, contract multiplier and effective dates for validated sizing. Missing metadata permits unsized research only.

**Acceptance**  Replay an expiry change and a lot revision using synthetic metadata. No fixed fallback may produce a verified quantity or currency return.

### BNF-22 · P2 · Risk

`server.ts 1079–1082, src/replay_harness.ts 154–156,275–276 and src/db.ts 1944–1948`

Synchronous replay, repeated prefix copies and whole-file backup reads may delay ingestion. No production latency measurement was made.

**Change**  Measure event-loop delay, queue age, dropped ticks, memory and API p95 on target hardware before changing architecture. Move measured heavy work to bounded workers or jobs. Stream backup hashing.

**Acceptance**  Replay captured ticks during concurrent dashboard polling, replay and backup. Compare output digest and resource use with the idle baseline. Respect the documented 4 GB target.

### BNF-23 · P2 · Risk

`src/store.ts, src/smartapi.ts, src/db.ts, tests/dashboard_7ws_52pages.test.ts and docs/DEFECT_REGISTER.md`

Large modules concentrate state. Static route checks and historical verification labels cannot establish current runtime behavior.

**Change**  Extract pure calendar, bar selection, sizing, execution and metrics modules one at a time behind tested interfaces. Generate current evidence reports from CI.

**Acceptance**  Each extraction preserves approved fixtures and read-only behavior. Test browser interactions across all workspaces. Require a real failure before marking a regression fixed.

## Verification before release

- Run clean installation, type checking, build, the complete existing suite and all added tests on a disposable checkout. Discover test files automatically and compare with the explicit npm script. Never accept skipped tests as passed.
- Compare results with independently hand-calculated fixtures. For causality tests hold the input start, parameters and decision cutoff fixed while appending future bars. Include revised bars, an unclosed higher timeframe, duplicates, late ticks, gap opens, ambiguous stop/target hits, expiry switches and partial sessions.
- Test reconnect after sequence gaps, duplicate subscription events, cumulative volume reset and replayed ticks in SmartAPI using recorded or synthetic data. Compare raw, accepted, quarantined and persisted counts. Confirm spot has no futures-only fields. Check a missing external feed degrades only dependent results.
- Stub Telegram for timeout, duplicate, pause, retry and restart. Verify no research alert for invalid data or failed sizing. Exercise LLM disabled, malformed response, offline and timeout paths. Provider text must not modify facts, approve proposals or grant authority. Keep Firestore optional and verify sync conflicts on an isolated emulator if enabled.
- Test the Windows and Termux launchers, update, interrupted installation, paths with spaces, shutdown and restart on actual targets. Verify feature support on every advertised Node version. Keep backups, credentials and legacy dashboard copies outside release archives. Check data retention and logs on low storage.
- A release record must identify the build, environment, test counts, skipped checks, dataset digest, migration version, operator, known limitations and rollback rehearsal. Require no unresolved P0 or P1 for affected features. If verification fails, disable that feature and restore the last compatible build and database pair. Do not discard newer records.

## Copy this instruction into your AI coding assistant

> Work on one numbered item from this plan only. Open the listed code, its callers, types, database path, UI consumers and tests. State the invariant and show the failing test against the original revision before editing. Use synthetic data in an isolated workspace. Preserve read-only operation and human approval. Do not change production credentials, send alerts, weaken existing assertions, fabricate data, relabel old results or introduce unrelated refactors. If an old assertion encodes the bug, explain the conflict and replace it with an independent expected value. Implement the smallest coherent fix. Run focused tests, type checking, build and the full suite. Return the diff, observed before/after outputs, commands, test counts, unresolved assumptions, migration and rollback instructions. Mark the item unverified if any required check was not run. Stop after this item.

## Independent review prompt

> Review the patch as a separate reviewer. Derive expected results from the stated contract without using the implementation helper as the oracle. Find every caller that can bypass the new invariant. Add one counterexample each for a boundary, missing data and stale state. Verify persistence and UI behavior. Report evidence for each acceptance condition and explicitly identify any untested platform or integration. Do not approve from a green test count alone.
