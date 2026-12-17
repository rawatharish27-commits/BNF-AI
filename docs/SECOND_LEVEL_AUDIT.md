# BNF-AI — Second-Level Source Code Audit & Defect Discovery Report (Phase 0)

**Generated:** 2026-12-17 (Phase 0 — Pre-Edit Discovery)  
**Target Package:** `bnf-agent-terminal@2.6.0`  
**Architecture Preserved:** Read-only research + market data telemetry + paper simulation (`order_execution: false`, zero broker order execution)

---

## 1. Phase 0 Baseline & Source Control Checkpoint

| Attribute | Observed Value |
|---|---|
| Git / Version Control | `NO_GIT_REPO` (no `.git` directory in `/app/applet`; clean pre-edit SQLite backup checkpoint created) |
| Package Name & Version | `bnf-agent-terminal@2.6.0` (`package.json`) |
| Package Scripts | `dev` (`tsx server.ts`), `build` (`tsc`), `start` (`node dist/server.js`), `lint` (`tsc --noEmit`), `test` (22 test suites via `tsx --test`), `ops` (`node scripts/bnf-ops.mjs`) |
| Pre-Edit Test Baseline | `npm test` -> **116 / 116 passed, 0 failed** (`49,351 ms`, covering `tests/*.test.ts` + `firestore.rules.test.ts`) |
| Untouched SQLite Backup | `phase0_baseline/bnf_research_2026-12-17T15-17-30-974Z.sqlite` (+ `.manifest.json`) created via `db.createBackup("phase0_baseline")` |
| Database Engine & State | SQLite WAL (`data/bnf_research.sqlite`), `db.ping()` -> `connected: true`, `last_error: null` |
| Applied Schema Migrations | `4` rows in `schema_migrations`: `2026-12-17-001-universe-mcx`, `2026-12-17-002-raw-timestamps`, `2026-12-17-003-engine-ledger-provenance`, `2026-12-17-004-purge-unexecuted-engine-ledger` |
| Baseline DB Row Counts | `raw_events: 25000`, `history_candles: 237636`, `research_events: 268`, `depth_events: 3000`, `active_signals: 0`, `lifecycle_transitions: 505`, `scenario_cases: 5000`, `outcome_attributions: 5000`, `regime_transitions: 106`, `bar_revisions: 500`, `instrument_universe_master: 500`, `mcx_contract_master: 40`, `raw_tick_audit: 5000`, `tick_quality_ledger: 2000`, `engine_execution_ledger: 1500` |

### Repository File Inventory (Pre-Edit)
- **Root**: `.env.example`, `.gitignore`, `CHANGELOG.md`, `ONE-CLICK.sh`, `README.md`, `START-BNF-AI.bat`, `bun.lock`, `eslint.config.mjs`, `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`, `metadata.json`, `package.json`, `security_spec.md`, `server.ts`, `tsconfig.json`
- **Source (`src/`)**: `dashboard.html`, `data_contract.ts`, `db.ts`, `decision_engine.ts`, `decision_governance.ts`, `engines_core.ts`, `evidence_modules.ts`, `evidence_policy.ts`, `external_feeds.ts`, `logger.ts`, `mcx_commodities.ts`, `paper_sim.ts`, `reconciliation.ts`, `regime_engine.ts`, `replay_harness.ts`, `scenario_engine.ts`, `scenario_evaluators.ts`, `smartapi.ts`, `store.ts`, `telegram_validator.ts`, `threshold_profiles.ts`, `types.ts`, `universe_master.ts`
- **Config (`config/`)**: `mcx_contracts.example.json`, `mcx_holidays_2026.json`, `nifty500_universe.example.json`, `nse_fo_holidays_2026.json`, `research.json`, `research.smartapi.example.json`, `smartapi_instruments.example.json`, `smartapi_instruments.json`, `smartapi_tokens.example.json`, `smartapi_tokens.json`, `underlying_map.example.json`
- **Scripts & Deployment**: `scripts/bnf-ops.mjs`, `deployment/termux/{install.sh,run.sh}`, `deployment/windows/{install.ps1,run.ps1}`
- **Tests (`tests/`)**: 21 test files (`adaptive_engine`, `blueprint`, `decision_governance`, `master_spec_fixes`, `master_spec_regression`, `phase13_15_db_api_ops`, `phase1_reconciliation`, `phase2_tick_integrity`, `phase3_nifty500`, `phase4_mcx_commodities`, `phase7_8_telegram_paper`, `phase_b_integrity`, `phase_c_options`, `phase_c_regressions`, `phase_d_alignment`, `phase_d_e`, `phase_e_calibration`, `phase_f_alerts`, `phase_f_replay`, `phase_g_replay_sim`, `scenario_coverage`) + `/firestore.rules.test.ts`

---

## 2. Finding Index by Domain (Parts C–K)

Severity scale:
- **P0**: Integrity / future-data leakage / security boundary / silent crash or corrupted decision logic.
- **P1**: Financial/statistical methodology defect, contract resolution bug, DB error swallowing, or misleading reporting.
- **P2**: Robustness, operational resilience, edge-case coverage, or UX honesty gap.
- **P3**: Minor documentation, cleanup, or platform limitation.

---

## 3. Part C — Calibration & Split Integrity Defects

### FND-C1: Double-Slicing & Full-Series Evaluation Leakage in Walk-Forward Calibration
- **Status**: `CONFIRMED` · **Severity**: `P0`
- **Location**: `src/threshold_profiles.ts:204-237` (`runWalkForwardThresholdCalibration`)
- **Current Behavior**:
  - Line 204 slices `bars` into `trainValCut = floor(0.55 * n)` and `valCut = floor(0.80 * n)`.
  - Lines 214–223 invoke `runChronologicalPaperSimulation(trainValBars)` inside the grid search. Because `runChronologicalPaperSimulation` unconditionally applies internal `0.50` / `0.75` split cuts on whatever slice it receives, the outer `trainValBars` (`[0..0.80n]`) is sliced again at `0.40n` / `0.60n`, so `bestValSim.splits.validation` evaluates `[0.40n..0.60n]` instead of the outer `[0.55n..0.80n]` validation window!
  - Line 237 then passes the **entire** `bars` array (`[0..n]`) back into `runChronologicalPaperSimulation`, re-slicing `[0..0.50n] / [0.50n..0.75n] / [0.75n..n]` instead of evaluating on disjoint outer `TRAIN` / `VALIDATION` / `TEST` boundaries.
- **Expected Behavior**: Single authoritative chronological partition (`TRAIN`, `VALIDATION`, `TEST`) with an explicit embargo gap (`horizonBars`) between splits, threshold optimization strictly on `TRAIN` + `VALIDATION` without ever inspecting `TEST`, and disjoint final evaluation on `TEST`.
- **Technical Root Cause**: Calling `runChronologicalPaperSimulation(trainValBars)` without explicit split-boundary/embargo parameters caused nested proportional slicing.
- **Reproducible Case**: Pass 400 bars to `runWalkForwardThresholdCalibration`; inspect `trainValBars` length (320) vs reported `train_trades + validation_trades + test_trades` — inner validation window spans bars `[160..240]` while final test window starts at `300`, leaving `[240..300]` overlapping or misattributed.
- **Proposed Fix**: Introduce explicit split boundary + embargo options on `runChronologicalPaperSimulation` (or run split-scoped evaluation over explicit `[trainStart..trainEnd]`, `[valStart..valEnd]`, `[testStart..testEnd]` with embargo = `horizonBars`), select thresholds strictly using `TRAIN`+`VALIDATION` metrics, and evaluate once out-of-sample on `TEST`.
- **Required Tests**: Verify `selected_displacement_mult` is invariant to arbitrary changes inside the `TEST` slice; verify disjoint split timestamps and embargo gap.

### FND-C2: Signal-Index Split Assignment Crosses Boundaries Without Embargo Gap
- **Status**: `CONFIRMED` · **Severity**: `P0`
- **Location**: `src/paper_sim.ts:320-321, 534-535`; `src/replay_harness.ts:273-274, 440-442`
- **Current Behavior**:
  - `split` is assigned solely via `sigIdx < trainCut ? "TRAIN" : sigIdx < valCut ? "VALIDATION" : "TEST"`.
  - Neither `fillIdx` (`sigIdx + 1`) nor `exitIdx` (up to `sigIdx + horizonBars`) is constrained against the next split start. A `TRAIN` signal near `trainCut - 1` resolves using `VALIDATION` candles; a `VALIDATION` signal near `valCut - 1` resolves using `TEST` candles.
- **Expected Behavior**: Enforce an embargo/purge buffer of `horizonBars` bars at `TRAIN -> VALIDATION` and `VALIDATION -> TEST` boundaries so a trade's entire lifetime `[sigIdx, exitIdx]` stays strictly inside its assigned split (or is excluded as an embargoed boundary trade and counted explicitly).
- **Technical Root Cause**: Split partitioning checks entry index `i` instead of holding window `[i, i + horizonBars]`.
- **Reproducible Case**: Place a signal at `i = trainCut - 1` with `horizonBars = 12` and a sharp move on bar `trainCut + 3`; the trade resolves inside `VALIDATION` prices while tagged `TRAIN`.
- **Proposed Fix**: Enforce embargo boundaries in `paper_sim.ts` and `replay_harness.ts`, clamping/excluding trades whose `[sigIdx, maxExitIdx]` crosses split boundaries, and exposing `split_embargo_bars` and `embargo_excluded_signals` telemetry.
- **Required Tests**: Verify zero cross-boundary fills/exits (`exit_time <= splitEndTs`) across `TRAIN`, `VALIDATION`, and `TEST` in both `runChronologicalPaperSimulation`, `runAdaptiveSignalsPaperSimulation`, and `runAdaptiveHistoricalReplay`.

### FND-C3: Binary Calibration State Collapses Validation Tiers Into `"CALIBRATED"` vs `"UNKNOWN"`
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:372, 421, 602`; `src/replay_harness.ts:476, 556`; `src/threshold_profiles.ts:241-259`; `src/scenario_evaluators.ts:69`
- **Current Behavior**:
  - `paper_sim.ts` emits `calibration_status: trades.length >= 10 ? "CALIBRATED" : "UNKNOWN"` even if `validation` or `test` splits have 0 or 1 trade!
  - `replay_harness.ts:476` sets scenario `calibration_status = total >= 10 && testCount >= 2 ? "CALIBRATED" : "UNKNOWN"` without verifying `validation` samples.
  - No structured distinction exists between sample sufficiency, validation completion, OOS evaluation, provisional calibration, and full OOS evidence.
- **Expected Behavior**:
  - Preserve existing `"CALIBRATED" | "UNKNOWN"` compatibility field where external contracts expect it, while adding an explicit `calibration_stage` taxonomy (`UNKNOWN`, `INSUFFICIENT_SAMPLE`, `SAMPLE_THRESHOLD_MET`, `VALIDATION_COMPLETE`, `OOS_EVALUATED`, `PROVISIONALLY_CALIBRATED`, `SUFFICIENT_OOS_EVIDENCE`) and refusing `"CALIBRATED"` unless `sample_size >= minRequired`, `validation_trades >= 2`, and `test_trades >= 2`.
- **Proposed Fix**: Add `CalibrationStage` taxonomy to `src/types.ts` and emit both `calibration_stage` + hardened `calibration_status` across `paper_sim.ts`, `replay_harness.ts`, `threshold_profiles.ts`, `scenario_engine.ts`, and `dashboard.html`.
- **Required Tests**: Verify 10+ total trades with 0 `VALIDATION` or 0 `TEST` trades stays `calibration_status: "UNKNOWN"` and `calibration_stage: "INSUFFICIENT_SAMPLE"`.

---

## 4. Part D — Paper & Adaptive Simulation Methodology Defects

### FND-D1: Range-Only SMA Used as `atr` / `atr20` Instead of True Range
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:226-227`; `src/replay_harness.ts:145-148`; `src/evidence_modules.ts:242-243`; `src/mcx_commodities.ts:805-806`; `src/scenario_engine.ts:2761-2762`; `src/store.ts:5544-5547, 9534-9535, 9728-9729`
- **Current Behavior**: These modules compute `(high - low)` mean and label it `atr` / `atr20`, ignoring overnight/intraday gaps (`|high - prevClose|`, `|low - prevClose|`), whereas `src/regime_engine.ts:46-63` and `src/store.ts:4608-4614` compute true range.
- **Expected Behavior**: Compute canonical True Range `max(H - L, |H - prevC|, |L - prevC|)` consistently via a shared causal helper across all simulation, evidence, scenario, MCX, equity, and analytics paths.
- **Reproducible Case**: Construct gap bars where `high - low = 10` on every bar after a `+200` point gap open; current `paper_sim.ts` reports `atr20 = 10` instead of true range `~20`.
- **Proposed Fix**: Export a shared `computeTrueRangeAtr(bars, period, endIdx)` helper and replace range-only ATR approximations across all listed files.
- **Required Tests**: Gap-open bar series verifies `atr20` includes `|high - prevClose|` / `|low - prevClose|` and stays causal.

### FND-D2: Hardcoded `2R` Target Selection Ignoring Structural Candidate Targets
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:288-309, 513-529`
- **Current Behavior**: Computes `opposingLiquidityRef`, `nextStructuralRef`, `htfTargetRef`, and `twoRTarget` — then unconditionally sets `selectedTarget = targetRef` (`2R`) with `target_selection_reason: "DEFAULT_2R_RISK_TARGET"`, discarding structural targets without documenting rejection reasons.
- **Expected Behavior**: Evaluate candidate targets causally (respecting direction, minimum R:R >= 1.5, and structural proximity); select the nearest valid structural target when it satisfies minimum R:R, fall back to `2R` only with explicit rejection reasons for every skipped structural candidate, and record `candidate_targets` / `rejected_targets` on each trade.
- **Required Tests**: Unit test with opposing liquidity at `2.2R` and `0.8R`; assert `2.2R` structural target is selected when valid, while `0.8R` is explicitly rejected (`BELOW_MIN_RR`) when `2R` fallback is used.

### FND-D3: Missing Snapshot Integrity Validation & Rejection Accounting in `runAdaptiveSignalsPaperSimulation`
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:482-498`
- **Current Behavior**: Only skips `snap.index >= sortedBars.length - 1` or `null` signals. Accepts negative `snap.index`, duplicate `snap.index`, decreasing `snap.index`, timestamp mismatches against `sortedBars[snap.index]`, instrument mismatches, or invalid/zero/NaN `snap.atr20` silently without rejection telemetry.
- **Expected Behavior**: Validate every snapshot strictly (bounds, monotonicity, timestamp/instrument match, finite positive `atr20`) and expose `rejected_snapshots_count` and `snapshot_rejections` breakdown.
- **Required Tests**: Pass duplicate index, negative index, timestamp mismatch, and `NaN` `atr20` snapshots; assert all invalid snapshots are rejected with explicit reasons.

### FND-D4: Incomplete OHLCV Bar Validation & Silent Row Dropping
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:191-194, 460`; `src/replay_harness.ts:251-255`
- **Current Behavior**: Filters only `Number.isFinite(b.close)`, allowing negative/zero prices, `high < low`, `open/close` outside `[low, high]`, duplicate timestamps, and unparseable timestamps without quarantine diagnostics.
- **Expected Behavior**: Validate finite positive prices, `low <= min(open, close) <= max(open, close) <= high`, finite timestamps, and deduplicate/quarantine invalid or duplicate-timestamp bars, reporting `quarantined_bars_count` and `quarantine_reasons`.
- **Required Tests**: Inject negative close, `high < low`, inverted close > high, unparseable timestamp, and duplicate timestamps; verify clean quarantine and zero NaN propagation.

### FND-D5: Future-Price Leakage in Nominal Cost Scaling + Missing Versioned Cost Model / Unit Separation
- **Status**: `CONFIRMED` · **Severity**: `P0`
- **Location**: `src/paper_sim.ts:196-201, 461-465`; `src/replay_harness.ts:257-261`
- **Current Behavior**: Uses `sorted[sorted.length - 1].close` (the **final future close** of the entire series!) to compute `defaultSpread`, `defaultFee`, and `defaultSlippage` for every earlier historical trade. Additionally lacks cost model version/provenance (`MODEL_ESTIMATED` vs `BROKER_OBSERVED`), mixes points without INR/pct conversions or lot context, and lacks volatility/expiry/illiquidity sensitivity profiles.
- **Expected Behavior**: Compute per-trade spread/fee/slippage causally using **that trade's entry/fill bar close** (`fillOpen` / `refEntry`) and bar ATR (or explicit user overrides), never `sorted[last].close`. Expose `cost_model` metadata (`version`, `unit_basis: "POINTS"`, `lot_size`, `provenance: "MODEL_ESTIMATED"`, plus optional INR/pct and illiquidity/expiry stress profiles).
- **Reproducible Case**: Append an extreme future price spike at the final bar of a series; earlier historical trades change `spread_cost`/`fee_cost`/`net_points` even though those trades occurred hours/days earlier.
- **Proposed Fix**: Remove `sorted[sorted.length - 1].close` entirely from cost sizing; compute per-trade causal costs from `refEntry` + local ATR + explicit slippage/fee parameters, and return structured `cost_model` metadata.
- **Required Tests**: Prefix invariance test verifying earlier trades' `spread_cost`, `fee_cost`, `slippage_cost`, and `net_points` remain bit-for-bit identical when future bars double in price.

### FND-D6: False-Positive & Outcome Breakdown Clarity
- **Status**: `CONFIRMED` · **Severity**: `P2`
- **Location**: `src/paper_sim.ts:356, 571`
- **Current Behavior**: Emits only `false_positives = invalidated.length` without separating `TARGET`, `INVALIDATED`, `HORIZON_CLOSE`, `GAP_EXIT`, or clearly defining `win_rate_pct` denominator vs excluded `UNRESOLVED`/`UNKNOWN` trades.
- **Expected Behavior**: Include explicit `outcome_breakdown` (`target_hits`, `invalidated`, `horizon_close`, `gap_exits`, `unresolved_excluded`, `denominator_trades`).

### FND-D7: Overstated `coveragePct` & Missing Funnel Denominators
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:357, 572`
- **Current Behavior**: `coveragePct = (trades.length * horizonBars * 100) / totalBars` multiplies total trades by full `horizonBars`, ignoring early `TARGET`/`INVALIDATED`/`GAP_EXIT` exits and potentially exceeding `100%` or misreporting bars actually held.
- **Expected Behavior**: Compute actual `unique_bars_in_position` across `[fillIdx..exitIdx]` for `coverage_pct`, plus `coverage_funnel` (`total_bars`, `eligible_bars`, `signals_detected`, `signals_accepted`, `signals_rejected`, `unique_bars_covered`).

### FND-D8: Zero-Trade Splits Emit `0` Expectancy / Drawdown Instead of `null` & `"NO_SAMPLE"`
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/paper_sim.ts:45-47`; `src/replay_harness.ts:116-117`
- **Current Behavior**: Empty `TRAIN`, `VALIDATION`, or `TEST` splits return `expectancy_pts: 0` and `max_drawdown_pts: 0`, indistinguishable from break-even live performance.
- **Expected Behavior**: Return `expectancy_pts: null`, `max_drawdown_pts: null`, `win_rate_pct: null`, and `split_status: "NO_SAMPLE"` whenever `trades === 0` (keeping numeric `0` only if explicit non-split legacy summary fields strictly require it, or cleanly typed nullable `number | null` across split stats).

---

## 5. Part E — Contract & Instrument Resolution Defects

### FND-E1: Options Branch Picks Arbitrary First `mtfHistory`/`instrumentMap` Key
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/store.ts:3904-3912` (`resolveTargetInstrument`)
- **Current Behavior**: Selects the first key containing `-CE-` or `-PE-` in object iteration order without checking active expiry (`>= todayIst`), nearest expiry match, underlying match, or ATM proximity.
- **Expected Behavior**: Filter option contracts matching `underlying`, valid active expiry (`>= todayIst`), nearest expiry preference, and nearest ATM strike (plus liquidity/available bars preference), returning explicit resolution diagnostics (`UNKNOWN` if expired/unmatched).

### FND-E2: Missing Expiry Silently Treated as Active (`expired: false`) in Futures Resolution
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/store.ts:3851-3860` (`resolveNearFuturesContract`); `src/mcx_commodities.ts:690-732`
- **Current Behavior**: When `customInstrument` has no `meta` or missing/unparseable `expiry`, `resolveNearFuturesContract` returns `expired: false`, allowing unverified contracts to masquerade as valid active futures.
- **Expected Behavior**: Return explicit `expiry_status: "VALID" | "EXPIRED" | "MISSING_EXPIRY" | "UNVERIFIED"`, treating missing/unparseable expiry honestly as unverified/non-tradable for live-eligible signals while preserving historical research labeling.

### FND-E3: Arbitrary Bar-Count Thresholds & Unvalidated Expiry Selection in Paper Sim & Replay
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/store.ts:9184-9190, 9210-9220, 10340-10343`
- **Current Behavior**:
  - `getPaperSimulation` uses `futBars.length >= 30 ? futBars : spotBars` and picks `instrumentMap` via `.find(...)` without calling `resolveNearFuturesContract`.
  - `runReplayAndAudit` uses `futBars.length >= 10 ? futBars : spotBars` without expiry check.
  - `runStrategyAndSave` picks `.find(m => m.instrument === resolvedInst || (m.asset_class === assetClass && m.underlying === underlying && m.expiry))` which can match an expired contract!
- **Expected Behavior**: Route all Futures selection and expiry lookup through `resolveNearFuturesContract` cleanly, excluding expired live contracts while preserving deterministic historical archive fallback when explicitly requested.

### FND-E4: Hardcoded Default Equity (`RELIANCE-EQ`) and Blind First-Contract MCX Fallback
- **Status**: `CONFIRMED` · **Severity**: `P2`
- **Location**: `src/store.ts:3913-3920`
- **Current Behavior**: `EQUITY` defaults to `RELIANCE-EQ`/`HDFCBANK-EQ`; `COMMODITY` picks first live or hardcoded `MCX-GOLD-FUT` even when expired or unconfigured.
- **Expected Behavior**: Prefer first active instrument with verified metadata and historical/live data, respecting `is_expired` on MCX contracts and surfacing explicit `resolution_status` when unavailable.

### FND-E5: `runFullStrategySuiteAndSave` Broken MCX Filter & Wrong Asset-Class/Underlying Parameters
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/store.ts:10481-10495`
- **Current Behavior**:
  - Filters `k.startsWith("MCX:") || k.endsWith("-MCX")`, missing actual MCX instrument identifiers (`MCX-GOLD-FUT-...` / `MCX-CRUDEOIL-FUT-...`).
  - Passes `asset_class: "EQUITY"` and `underlying: "BANKNIFTY"` when saving MCX commodity backtest runs!
- **Expected Behavior**: Match `k.startsWith("MCX-") || k.startsWith("MCX:") || k.endsWith("-MCX")`, pass `asset_class: "COMMODITY"`, and set commodity-isolated metadata (`underlying` preserved as commodity or `"COMMODITY"` without blending into BANKNIFTY/equity cohorts).

---

## 6. Part F — Market Data, Ingestion, Policy & Signal Engine Defects

### FND-F1: Silent REST Quote / Backfill Error Swallowing in `smartapi.ts`
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/smartapi.ts:1434` (`pollRestQuoteSnapshot`), `1699`, `1709`, `2602`
- **Current Behavior**: Empty `catch {}` blocks drop REST quote errors, Greeks/historical catch blocks, and background cycle errors without incrementing error telemetry or updating `connectionStatus` / `streamStatus`.
- **Expected Behavior**: Log structured redacted errors via `logEvent` and update explicit diagnostic failure counters/timestamps without crashing workers.

### FND-F2: Missing OHLC Geometry & Price Positivity Validation on Broker Historical Candles & Quotes
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/smartapi.ts:1388-1404` (`fetchFullQuotes`), historical candle parser (~lines `2050-2130`)
- **Current Behavior**: `fetchFullQuotes` passes `open/high/low/close` via `Number(...)` without filtering `NaN` or `<= 0`; historical candle normalization checks `Number.isFinite` on OHLC but does NOT enforce `high >= Math.max(open, close) >= Math.min(open, close) >= low` or positive prices (`> 0`).
- **Expected Behavior**: Enforce strict OHLC geometry and positive price validation on broker REST responses, rejecting/quarantining malformed bars with explicit telemetry instead of injecting corrupted OHLC into `mtfHistory` / SQLite.

### FND-F3: WebSocket `message` Handler Directly Mutates `streamStatus.state = "CONNECTED"` Before Verification
- **Status**: `CONFIRMED` · **Severity**: `P2`
- **Location**: `src/smartapi.ts` (`ws.on("message")`) & `src/store.ts:2004, 2430, 7205, 7645, 7766, 8162, 9991`
- **Current Behavior**: `streamStatus.state` is set to `"CONNECTED"` directly on packet receipt while `wsLifecycleMachine` tracks `ACTIVE_STREAMING`, `SUBSCRIBED`, `DEGRADED_STALE`, etc.; multiple `store.ts` paths check `this.streamStatus.state === "CONNECTED"` without verifying `ws_lifecycle_state` is not `DISCONNECTED`/`STOPPED`.
- **Expected Behavior**: Keep `wsLifecycleMachine` authoritative so stale/degraded states propagate consistently to `streamStatus.ws_lifecycle_state` and `evaluateSignalEligibility` checks.

### FND-F4: Evidence Module Permissive Fallback Contract & NSE Cash Equity / MCX P5 Penalization
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/evidence_modules.ts:589, 850-868`; `src/evidence_policy.ts:62`
- **Current Behavior**:
  - `evaluateReusableEvidenceModules` (`850-868`) synthesizes a fallback `ScopedDataContract` with `ohlc_valid: true`, `timestamps_monotonic: true`, `overall_status: "VALID"` even when caller omits `dataContract`!
  - `evaluateP5DerivativesMicrostructure` (`589`) treats only `SPOT` as `NOT_SUPPORTED`, leaving `EQUITY` (NSE cash equity lacks OI/PCR) and `COMMODITY` (MCX lacks option chain) penalized as `UNKNOWN` in downstream module scoring.
  - `src/evidence_policy.ts:62` (`S01.policy_note`) retains stale comment text referencing automatic threshold reduction.
- **Expected Behavior**: Do not synthesize `ohlc_valid: true` fallback when `dataContract` is omitted — actually call `assessScopedDataContract` on supplied `bars`; classify `EQUITY` and `COMMODITY` options/OI subfields accurately (`NOT_SUPPORTED` where exchange asset lacks option chain); update `S01.policy_note` to reflect fixed 3-of-5 policy.

---

## 7. Part G — Replay & Lookahead Audit Findings

### FND-G1: `runReplayAndAudit` Uses Hardcoded `.slice(-200)` & Lacks Full Adaptive Replay Integration in `bnf-ops.mjs`
- **Status**: `DESIGN_LIMITATION` / `CONFIRMED` · **Severity**: `P2`
- **Location**: `src/store.ts:8723, 9213-9228`; `scripts/bnf-ops.mjs:525-561`
- **Current Behavior**: `runReplayAndAudit` truncates input to `.slice(-200)` bars, reducing effective post-warmup bars to `~170` (`~85` Train / `~42` Val / `~43` Test), frequently producing small OOS counts; `scripts/bnf-ops.mjs replay` tests synthetic 120 bars without exercising `runAdaptiveHistoricalReplay`.
- **Expected Behavior**: Allow deeper configurable replay window (up to available capped bars e.g. 500–600) when available, keep `runAdaptiveHistoricalReplay` strictly causal across `bars`, `ltfBars`, and `mtfRows`, and add dedicated adversarial lookahead regression tests (`tests/no_lookahead.test.ts`).

---

## 8. Part H — Risk, Sizing, Tick/Lot Rounding, Expiry & Cost Defects

### FND-H1: Hardcoded `tickSize = 0.05` Across All Trade Plan Rounding
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/store.ts:1351-1353` (`roundToTick`), called at `7438, 7473-7512, 8361-8366, 9933-9970`
- **Current Behavior**: Every SL/target/ATR buffer calculation in `compileTradeDecision`, `compileOptionsTradeDecision`, and `analyzeSingleEquityStock` calls `roundToTick(price)` with default `0.05`, ignoring contract `tick_size` from `instrumentMap` / `mcxContracts` (e.g., MCX `GOLD`/`CRUDEOIL` `tick_size = 1`, `NATURALGAS` `tick_size = 0.1`, `COTTONCNDY` `tick_size = 20`).
- **Expected Behavior**: Resolve `tick_size` from contract metadata (falling back to asset-class default `0.05` only if absent) and normalize floating-point output cleanly (`toFixed` / `round2`) to eliminate IEEE-754 drift (`52000.15000000001`).

### FND-H2: Missing Expiry Proximity Risk Gate & Correlated Exposure Guard
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/store.ts:7200-8083, 8229-8496, 9971-9996`
- **Current Behavior**:
  - `compileTradeDecision` and `compileOptionsTradeDecision` compute DTE / expiry metadata in some places, but do NOT flag/penalize `EXPIRY_DAY` (`DTE === 0`) / expired contracts in eligibility/risk posture or block signals on expired contracts in `compileTradeDecision`.
  - No correlated exposure guard prevents simultaneous redundant exposure across `BANKNIFTY` Spot/Futures/Options and `BANKNIFTY` heavy constituent stocks (`HDFCBANK-EQ`, `ICICIBANK-EQ`, etc.) in `activeSignals` / `evaluateSignalEligibility`.
- **Expected Behavior**: Enforce explicit expiry risk gates (`EXPIRY_CONTRACT_EXPIRED` blocks eligibility; `EXPIRY_DAY_GAMMA_WARNING` / `EXPIRY_ROLLOVER_WINDOW` flags same-day expiry risk) and add a deterministic correlated exposure guard reporting concurrent same-underlying/same-direction open signals cleanly without breaking existing eligibility tests.

### FND-H3: `mcx_commodities.ts` Master Import Blindly Divides `tick_size` by 100
- **Status**: `CONFIRMED` · **Severity**: `P2`
- **Location**: `src/mcx_commodities.ts:187, 229`
- **Current Behavior**: `Number(near.row.tick_size) / 100` assumes `tick_size` in OpenAPIScripMaster is always paise (`100` -> `1`), which breaks if a master entry specifies `0.05` or `1` directly (`0.05 / 100 = 0.0005`!).
- **Expected Behavior**: Check `rawTick >= 10 ? rawTick / 100 : rawTick` against known spec bounds or validate reasonableness before applying `/ 100`.

---

## 9. Part I — Database Error Handling & API / Security Hardening Defects

### FND-I1: Silent SQLite Exception Swallowing in `src/db.ts`
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/db.ts` (`catch { // non-fatal ... }` across `appendRawEvent`, `saveResearchEvent`, `saveLifecycleTransition`, `saveBacktestRun`, `saveScenarioCases`, etc.)
- **Current Behavior**: Write errors in `db.ts` are silently swallowed without updating `this.lastError`, incrementing a failure counter, or logging via `logger.ts`. Caller/API receives silent success while SQLite persistence failed.
- **Expected Behavior**: Track `writeErrorCount`, `lastError`, and `lastErrorAt` on `db`, log redacted SQLite errors, and surface DB health accurately via `db.ping()` and `/health`.

### FND-I2: Weak `requireDashboardRequest` Auth / Origin Gate in `server.ts`
- **Status**: `CONFIRMED` · **Severity**: `P0`
- **Location**: `server.ts:59-74`
- **Current Behavior**: `requireDashboardRequest` accepts ANY request missing an `Origin` header (`if (!origin) { next(); return; }`) AND accepts ANY `http://` or `https://` Origin unconditionally! Combined with `app.set("trust proxy", true)` (`server.ts:48`), sensitive endpoints (`/credentials`, `/connection/start`, `/services/start`, `/system/restore`, `/system/backup`, `/exports/bundle`, `/config`) are exposed to CSRF/cross-origin requests and external unauthenticated callers if exposed beyond localhost.
- **Expected Behavior**:
  - Restrict `Origin` checking to same-host / loopback / configured `APP_URL` origins (blocking arbitrary cross-origin browser requests).
  - Support optional `BNF_API_TOKEN` bearer/header authentication AND preserve seamless same-origin dashboard UX + local `127.0.0.1` loopback test harness compatibility for `server.ts` integration tests while rejecting forged external `Origin` headers.
  - Add per-IP/route lightweight in-memory rate limiting on mutating/heavy endpoints (`/connection/*`, `/history/sync`, `/system/*`, `/strategy/*`, `/universe/nifty500/import`).

### FND-I3: Global 64KB JSON Body Limit Breaks 1MB `/universe/nifty500/import` Route
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `server.ts:49, 416`
- **Current Behavior**: `app.use(express.json({ limit: "64kb" }))` on line 49 runs globally before `POST /api/universe/nifty500/import` (`express.json({ limit: "1mb" })` on line 416). Any NIFTY 500 JSON import > 64KB fails with HTTP `413 Payload Too Large` before reaching the route!
- **Expected Behavior**: Apply route-specific `express.json({ limit: "1mb" })` BEFORE the global 64KB middleware (or skip global JSON parsing for `/api/universe/nifty500/import`).

### FND-I4: Backup/Restore Path Confinement Symlink Hardening
- **Status**: `CONFIRMED` · **Severity**: `P2`
- **Location**: `server.ts` (`/api/system/restore`), `src/db.ts` (`restoreBackup`)
- **Current Behavior**: Check whether `restoreBackup` validates `fs.realpathSync` symlink targets inside `DATA_DIR` / `backups` (lexical `path.resolve` alone can be bypassed by symlinks).
- **Expected Behavior**: Resolve symlinks (`fs.realpathSync`) on existing parent/target files in `restoreBackup` and `resolveConfinedWorkspaceFile` (`external_feeds.ts`) to prevent symlink escapes.

---

## 10. Part J — Telegram Delivery & Dashboard Honesty Defects

### FND-J1: Telegram Delivery Missing Timeout, `429 retry_after`, Queue/Retry State & False `sentSignalIds` Suppression
- **Status**: `CONFIRMED` · **Severity**: `P1`
- **Location**: `src/smartapi.ts:1605-1673, 1805-1903`; `src/db.ts` (`alert_ledger`)
- **Current Behavior**:
  - `sendTelegramAlert` uses raw `fetch` with no `AbortController` timeout (hung TLS socket can stall `runLiveAnalysisCycle` indefinitely because `liveAnalysisInFlight` stays `true`).
  - Only performs one fixed `400ms` retry; does not inspect HTTP `429` JSON `parameters.retry_after`.
  - Lines `1805-1903` add `sigId` to `store.sentSignalIds` even when `sendTelegramAlert` returns `"FAILED"`, preventing automatic retry on the next cycle while recording failure without retry-queue visibility.
- **Expected Behavior**: Add `AbortController` timeout (`10s`), honor `429 retry_after` (capped safely), keep failed deliveries in a bounded in-memory/SQLite retry queue (max 3 attempts with exponential backoff) without permanently marking `sentSignalIds` as delivered on transient failure, and expose delivery retry/failure counts in `getAlertsLedger()`.

### FND-J2: Dashboard UI Precision & Honesty Gaps
- **Status**: `CONFIRMED` · **Severity**: `P2`
- **Location**: `src/dashboard.html:4352-4361, 4526-4648`
- **Current Behavior**:
  - Page 10 (`#scen-walkforward-box`, line 4356) colors `wf.profile.calibration_source` green whenever `wf.calibrated` is true without displaying `calibration_stage`, embargo info, or noting that calibration status depends on minimum per-split OOS sample thresholds.
  - Page 12 (`#rep-per-scenario-body`, line 4554) and Page 13 (`#strat-metrics-strip`, `#strat-splits-list`, lines 4608–4624) show `0 pts` / `0` when a split has 0 trades instead of `NO_SAMPLE` / `--`, omit `cost_model` provenance (`MODEL_ESTIMATED`), and omit `coverage_funnel` / unique-bar coverage details.
  - Page 11 (`#ev-alerts-list`) does not highlight `FAILED` / `RETRY_PENDING` Telegram delivery details prominently.
- **Expected Behavior**: Render `calibration_stage`, `NO_SAMPLE` (`--`) for 0-trade splits, explicit `cost_model.provenance`, unique-bar `coverage_pct`, and failed/queued Telegram alert states honestly without fabricating percentages.

---

## 11. Part K — Performance, Resource Bounds & Platform Scripts

### FND-K1: Memory/Queue Watermarks & Cross-Platform Deployment Boundary
- **Status**: `CONFIRMED` (`DESIGN_LIMITATION` for mobile execution claims) · **Severity**: `P2`
- **Location**: `src/store.ts:2543, 4067, 4827`, `deployment/termux/*`, `deployment/windows/*`, `scripts/bnf-ops.mjs`
- **Current Behavior**: Linux runtime executes and is verified locally; Windows PowerShell/Batch and Android Termux scripts cannot be runtime-executed inside the Linux container and must only be claimed via static verification / `NOT_RUNTIME_TESTED` unless tested on target OS.
- **Expected Behavior**: Keep bounded queues (`MAX_RAW_EVENTS = 15000`, `mtfHistory` bar cap, `liveSeries` cap, SQLite WAL bounds) and document Linux vs Termux/Windows runtime verification honestly in the final report.

---

## 12. Sequential Remediation & Verification Plan

| Phase | Scope | Target Files | Verification Gate |
|---|---|---|---|
| **Phase 1** | Split Integrity, Embargo & Calibration Taxonomy (C1–C3) | `src/types.ts`, `src/paper_sim.ts`, `src/threshold_profiles.ts`, `src/replay_harness.ts`, `src/scenario_evaluators.ts`, `src/scenario_engine.ts`, `src/decision_governance.ts` | `tsc --noEmit` + targeted calibration/split tests |
| **Phase 2 & 3** | Simulation Methodology (D1–D8): True Range ATR, Target Selection, Snapshot/Bar Quarantine, Causal Cost Model, Breakdown, Coverage, `NO_SAMPLE` | `src/engines_core.ts`, `src/paper_sim.ts`, `src/replay_harness.ts`, `src/evidence_modules.ts`, `src/mcx_commodities.ts`, `src/scenario_engine.ts`, `src/store.ts` | `tsc --noEmit` + `paper_sim` / `replay` tests |
| **Phase 4 & 5** | SmartAPI OHLC/Failure Surfacing (F1–F3) & Contract/Instrument Resolution (E1–E5) | `src/smartapi.ts`, `src/store.ts`, `src/mcx_commodities.ts` | `tsc --noEmit` + options/MCX/reconciliation tests |
| **Phase 6 & 7** | Evidence Modules/Policy (F4) & No-Lookahead Verification (G1) | `src/evidence_modules.ts`, `src/evidence_policy.ts`, `src/store.ts`, `tests/no_lookahead.test.ts` | `tsc --noEmit` + `no_lookahead` + `master_spec` tests |
| **Phase 8** | Risk, Tick/Lot Rounding, Expiry Gate & Correlated Exposure Guard (H1–H3) | `src/store.ts`, `src/mcx_commodities.ts`, `src/types.ts` | `tsc --noEmit` + risk/sizing tests |
| **Phase 9** | DB Error Tracking & API Security/Body Limit/Path Hardening (I1–I4) | `src/db.ts`, `server.ts`, `src/external_feeds.ts` | `tsc --noEmit` + DB/API/security tests |
| **Phase 10** | Telegram Timeout/429/Retry Queue & Dashboard Honesty (J1–J2) | `src/smartapi.ts`, `src/store.ts`, `src/dashboard.html` | `tsc --noEmit` + alert/UI tests |
| **Phase 11 & 12** | Part M Comprehensive Regression Suite, Acceptance Gates 1–7, `FINAL_TECHNICAL_ACCEPTANCE_REPORT.md`, `CHANGELOG.md` | `tests/audit_regressions.test.ts`, `docs/FINAL_TECHNICAL_ACCEPTANCE_REPORT.md`, `CHANGELOG.md` | Full `npm run build`, `npm test`, `compile_applet` + `lint_applet`, live server checks |
