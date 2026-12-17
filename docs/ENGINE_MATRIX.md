# BNF-AI Engine Matrix — 27 Core (E00–E26) + 10 Implemented Extensions (E27–E36)

Runtime: Node.js + TypeScript modular monolith (`server.ts`, `src/*.ts`, `src/dashboard.html`, `node:sqlite` WAL).
Execution Boundary: Read-only market research, event intelligence, deterministic replay, and paper simulation only. Zero broker order placement or trade execution routes exist.
Readiness Contract (v2.7.2): All 37 engines (`CORE_E00_E26` + `IMPLEMENTED_EXTENSION_E27_E36`) emit standardized 9-field readiness telemetry (`registration_state`, `execution_state`, `input_availability`, `input_freshness`, `dependencies`, `output_availability`, `error_or_blocker`, `last_successful_execution`, `source_and_config_version`) plus `execution_counts`.

## Core Engines (E00–E26)

| ID | Engine | TypeScript Module(s) | Implementation / Boundary Notes |
|---|---|---|---|
| E00 | Instrument Registry | `src/engines_core.ts`, `src/store.ts` | Isolated Spot, Futures, Options identities/tokens/expiry/strike/CE-PE; rollover tracking; rejects ambiguous symbols & wrong expiry |
| E01 | Ingestion & Normalization | `src/smartapi.ts`, `src/engines_core.ts`, `src/store.ts` | Separate typed Spot, Futures, Options & Mode 3 Depth adapters; full §6 metadata (`event_id`, `raw_ref`, `sequence`, `timezone`, `method`, `quality`, `schema_version`); quarantine store + capability matrix |
| E02 | Data Quality & Sync | `src/engines_core.ts`, `src/store.ts` | Checks freshness, gaps, duplicates, out-of-order, invalid OHLC, cross-stream skew; tracks quote & depth age independently; `HEALTHY/DEGRADED/INVALID/UNKNOWN` gates |
| E03 | Multi-Timeframe Bars | `src/store.ts`, `src/engines_core.ts`, `src/smartapi.ts` | Independent Spot & Futures `1m`/`3m`/`5m`/`15m`/`30m`/`1h`/`4h`/`1D`/`1W` bars; completeness & forming-bar audit; late-arrival `bar_revisions` ledger |
| E04 | Liquidity References | `src/engines_core.ts`, `src/store.ts` | Configurable `EQH`/`EQL` clusters, `BSL`/`SSL` levels, `PDH`/`PDL`, opening range & `ACTIVE/INTERACTED/CONSUMED/EXPIRED/INVALID` state |
| E05 | Liquidity Distribution | `src/engines_core.ts`, `src/store.ts` | Mode 3 displayed 5-level bid/ask concentration, withdrawal, replenishment & persistence; missing depth explicitly disables (`DISABLED_MISSING_DEPTH`), never zero-filled |
| E06 | Sweep Research | `src/engines_core.ts`, `src/store.ts` | 7-stage sweep lifecycle (`CANDIDATE -> BREACH_OBSERVED -> RECLAIM_OR_REJECTION -> RESOLVED/FAILED/EXPIRED/UNRESOLVED`); never assumes sweep alone reverses trend |
| E07 | Market Structure | `src/engines_core.ts`, `src/store.ts` | External & internal pivots (`HH/HL/LH/LL`), `BOS` vs `CHoCH`, protected highs/lows tracking; no-lookahead pivot delay |
| E08 | FVG / OB Lifecycle | `src/engines_core.ts`, `src/store.ts` | Strictly separated `FVG` and `OB` objects honoring `fvg_min_gap` and `ob_minimum_body`; 7-stage lifecycle (`CREATED/ACTIVE/TESTED/PARTIAL_MITIGATION/FULL_MITIGATION/INVALIDATED/EXPIRED`) + `source_candle_ids` |
| E09 | Displacement & Response | `src/store.ts` | Bar range vs configurable `displacement_range_multiple * ATR(20)` descriptor |
| E10 | Auction Context | `src/store.ts` | 20-bin bar-close volume profile (`POC/VAH/VAL`), developing POC, `HVN`/`LVN`, `RVOL`, Initial Balance (`09:15–10:15 IST`), failed-auction hypothesis; labeled `PROXY` |
| E11 | Order Flow | `src/engines_core.ts`, `src/store.ts` | Futures trade/bar CVD & footprint bins explicitly labeled `PROXY`/`UNKNOWN` (`trade_side_method`), stacked displayed-depth imbalance, proxy divergence |
| E12 | Microstructure | `src/store.ts` | Bid-ask spread, midpoint & displayed quote imbalance over live Mode 3 ticks |
| E13 | Market Impact | `src/engines_core.ts`, `src/store.ts` | Fixed-window descriptive price delta vs volume; `causal_claim: false` always enforced |
| E14 | Volatility & Regime | `src/store.ts` | `ATR(20)`, 5-bar expansion/compression, annualized realized vol (all 9 TFs), `IV-RV` spread, daily expected move, India VIX |
| E15 | Futures Positioning | `src/store.ts` | Futures `OI`, `dOI`, volume, Spot–Futures basis, calendar spread/rollover; descriptive regimes only (never infers participant identity) |
| E16 | Options Context & Risk | `src/store.ts`, `src/smartapi.ts` | Separate CE/PE contracts, OI/Vol PCR, `ATM/ITM/OTM` moneyness, strike migration, expiry summary, observed Angel One Greeks (`Delta/Gamma/Theta/Vega/IV`); missing strikes/`Rho` stay `UNKNOWN` |
| E17 | Cross-Market | `src/store.ts`, `src/external_feeds.ts` | Synchronized BANKNIFTY vs NIFTY relative strength; independent external adapters for `GIFT NIFTY`, macro feeds (`USD/INR`, `DXY`, `US_YIELDS`, `CRUDE`, `FII_DII`), and `event_calendar` (strictly `UNKNOWN` until configured) |
| E18 | Session & Event Context | `src/store.ts`, `src/external_feeds.ts`, `server.ts` | Fixed `UTC+05:30` IST session boundaries, NSE F&O 2026 holiday calendar, user-supplied `event_calendar_file` / external event adapter provenance |
| E19 | Behaviour Hypotheses | `src/engines_core.ts`, `src/store.ts` | Separates observable evidence from `URGENCY`, `HESITATION`, `ABSORPTION_LIKE`, `TRAPPED_POSITION`, `FAILED_PROGRESSION` hypotheses |
| E20 | Evidence Governance | `src/engines_core.ts`, `src/scenario_engine.ts`, `src/decision_governance.ts` | Separates `OBSERVED`, `DERIVED`, `PROXY`, `HYPOTHESIS`, `UNKNOWN`; keeps completeness independent of ranking score and calibrated probability |
| E21 | Classification & Families | `src/engines_core.ts`, `src/store.ts`, `src/decision_engine.ts` | Four independent research families (`BULLISH_REVERSAL`, `BEARISH_REVERSAL`, `BULLISH_CONTINUATION`, `BEARISH_CONTINUATION`) + `TIMEFRAME_CONFLICT` & `UNRESOLVED`; S01–S15 independent scenario evaluation |
| E22 | Lifecycle & Alerts | `src/store.ts`, `src/smartapi.ts`, `src/db.ts` | Append-only state machines across all 7 Blueprint objects (`FEED`, `QUALITY`, `LIQUIDITY`, `SWEEP`, `ZONE`, `RESEARCH_CASE`, `ALERT` incl. `RETRYING` & `SUPPRESSED_DUPLICATE`) + pause toggle |
| E23 | Candle Attribution | `src/engines_core.ts`, `src/store.ts` | Links derived labels to `source_candle_ids`, `raw_ref`, and all 5 Blueprint timestamps (`event`, `receive`, `detection`, `recording`, `confirmation`) |
| E24 | Read-Only Dashboard & API | `server.ts`, `src/dashboard.html` | Read-only Express API + lightweight dark terminal dashboard consuming stored research & analytics events |
| E25 | Replay & Version Compare | `src/engines_core.ts`, `src/replay_harness.ts`, `src/store.ts` | Dual-run SHA-256 deterministic causal replay, HTF timestamp filtering, sensitivity & benchmark comparison (`GET /scenarios/replay`) |
| E26 | Storage, Audit & Ops | `src/db.ts`, `src/logger.ts`, `scripts/bnf-ops.mjs` | Bounded SQLite WAL persistence, schema migrations, secret-redacted structured logs, SHA-256 verified backup/restore/compaction (`compact`), signed replay exports, graceful shutdown |

## Implemented Scenario-Intelligence Extensions (E27–E36)

| ID | Engine | TypeScript Module(s) | Implementation / Boundary Notes |
|---|---|---|---|
| E27 | Scenario Registry | `src/scenario_engine.ts`, `server.ts` | Canonical 96 measurable IDs across 10 families (`A01–J12`) + 6 screenshot `VIS_*` visual reconciliations; synthetic fixtures (`GET /scenarios/fixtures`) explicitly tagged `SYNTHETIC` |
| E28 | Event Relationship Engine | `src/scenario_engine.ts` | Chronology, interval, bar distance & % separation over quality-passed events (rejects `INVALID` and future-dated events) |
| E29 | Deterministic Matcher | `src/scenario_engine.ts` | Matches versioned definitions only; enforces prerequisite order; preserves `WATCH`/`CANDIDATE`/`UNRESOLVED` & external `UNKNOWN` gates |
| E30 | Provisional Discovery | `src/scenario_engine.ts`, `src/db.ts` | Flags recurring multi-event sequences as `PROVISIONAL` only; computes holdout vs baseline frequency & false-discovery review; strictly blocks automated promotion |
| E31 | Scenario Competition | `src/scenario_engine.ts`, `src/decision_engine.ts` | Preserves simultaneous competing hypotheses with independent supporting/contradictory/missing evidence |
| E32 | Regime Transition Tracker | `src/scenario_engine.ts`, `src/db.ts` | Persists append-only trend/range/volatility/session regime shifts (`regime_transitions` SQLite table) |
| E33 | Outcome Attribution | `src/scenario_engine.ts`, `src/db.ts` | Append-only `outcome_attributions` with explicit `UNRESOLVED` for incomplete horizons, `MFE`/`MAE`, `forward_return_pts`, `regime_tag`, scenario-isolated |
| E34 | Probability Calibration | `src/scenario_engine.ts` | Excludes `UNRESOLVED` & `SYNTHETIC_BENCHMARK`; scenario-isolated calibration returning `UNKNOWN` if `sample_size < 10`; Wilson 95% CI & `train/validation/test` split rates |
| E35 | No-Lookahead Auditor | `src/scenario_engine.ts`, `src/replay_harness.ts`, `src/store.ts` | Audits pivot lookback delay, close-vs-extremes consistency (`REPAINT_CHECK`), backdated transitions, HTF future filtering, `FUTURE_CANDLE_ACCESS`, and `OUTCOME_LEAKAGE` |
| E36 | Scenario UI & Paper Eval | `src/dashboard.html`, `src/paper_sim.ts` | Read-only Scenario Intelligence tab + chronological paper sim (`signal_price`, `reference_entry_price`, `simulated_fill_price`, cost/latency sensitivity, benchmark comparison) |

