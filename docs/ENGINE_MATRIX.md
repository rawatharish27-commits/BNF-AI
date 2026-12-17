# BNF-AI Engine Matrix — 27 Core (E00–E26) + 10 Implemented Extensions (E27–E36)

Runtime: Node.js + TypeScript modular monolith (`server.ts`, `src/*.ts`, `src/dashboard.html`, `node:sqlite` WAL).  
Execution Boundary: Read-only market research, event intelligence, deterministic replay, and paper simulation only. Zero broker order placement or trade execution routes exist.  
Readiness Contract: All 37 engines (`CORE_E00_E26` + `IMPLEMENTED_EXTENSION_E27_E36`) emit standardized 9-field readiness telemetry (`registration_state`, `execution_state`, `input_availability`, `input_freshness`, `dependencies`, `output_availability`, `error_or_blocker`, `last_successful_execution`, `source_and_config_version`) plus per-engine `execution_count` and `failure_count` and 3-cohort multi-asset coverage (`index`, `nifty_500`, `mcx_commodity`).

## Core Engines (E00–E26)

| ID | Engine | TypeScript Module(s) | Implementation / Boundary Notes |
|---|---|---|---|
| E00 | Instrument Registry | `src/engines_core.ts`, `src/universe_master.ts`, `src/mcx_commodities.ts`, `src/store.ts` | Isolated Spot, Futures, Options, 500 NIFTY 500 Equity, and 14 MCX Commodity identities/tokens/expiries; rejects wrong expiry & mismatched instruments |
| E01 | Ingestion & Normalization | `src/smartapi.ts`, `src/engines_core.ts`, `src/store.ts` | Records actual WS subscription mode (`WS_MODE_1`/`WS_MODE_2`/`WS_MODE_3`) and REST snapshots; 11 distinct tick counters; raw_tick_audit & tick_quality_ledger quarantine |
| E02 | Data Quality & Sync | `src/engines_core.ts`, `src/reconciliation.ts`, `src/store.ts` | Spot/Futures price reconciliation & skew audit (`VALID`/`UNKNOWN` basis), freshness & OOO sequence regression guard |
| E03 | Multi-Timeframe Bars | `src/store.ts`, `src/smartapi.ts` | Independent `1m`/`3m`/`5m`/`15m`/`30m`/`1h`/`4h`/`1D`/`1W` per instrument/asset class + Daily vs Intraday conflict flag (`DAILY BULLISH / INTRADAY BEARISH`) |
| E04 | Liquidity References | `src/engines_core.ts`, `src/store.ts` | `EQH`/`EQL`, `BSL`/`SSL`, `PDH`/`PDL` isolated per selected chart asset (`SPOT`/`FUTURES`/`OPTIONS`/`EQUITY`/`COMMODITY`) |
| E05 | Liquidity Distribution | `src/engines_core.ts`, `src/store.ts` | Mode 3 Futures/MCX depth concentration; Equity/Spot cleanly `NOT_SUPPORTED` / `depth_entitlement_claimed: false` |
| E06 | Sweep Research | `src/engines_core.ts`, `src/store.ts` | Linked to `liquidity_id` with `sweep_level` and `reclaimed_level`; breach/reclaim/rejection/failure states preserved |
| E07 | Market Structure | `src/engines_core.ts`, `src/store.ts` | External/internal pivots (`HH/HL/LH/LL`), `BOS`/`CHoCH`, protected swings; immutable event history |
| E08 | FVG / OB Lifecycle | `src/engines_core.ts`, `src/store.ts` | Separated `fvg_zones` / `ob_zones` (`upper > lower`), chronological fresh/tested/mitigated/invalidated states + opposing overlap conflict warnings |
| E09 | Displacement & Response | `src/store.ts` | ATR(20) expansion multiples (`displacement_range_multiple`) isolated to selected instrument threshold profile |
| E10 | Auction Context | `src/store.ts` | 20-bin `POC/VAH/VAL`, `HVN`/`LVN`, `RVOL`, IB range; `PROXY` disclosure where bar-close based |
| E11 | Order Flow | `src/engines_core.ts`, `src/store.ts` | CVD/footprint (`PROXY`/`DERIVED`), depth imbalance (`UNKNOWN` when absent) |
| E12 | Microstructure | `src/store.ts` | Spread, midpoint & top-of-book imbalance |
| E13 | Market Impact | `src/engines_core.ts`, `src/store.ts` | Descriptive delta/volume stats with `causal_claim: false` enforced |
| E14 | Volatility & Regime | `src/store.ts`, `src/regime_engine.ts` | ATR, realized volatility across all 9 TFs, IV-RV, India VIX |
| E15 | Futures Positioning | `src/store.ts` | OI, dOI, basis, near/next rollover spread (NSE & MCX) |
| E16 | Options Context & Risk | `src/store.ts`, `src/smartapi.ts` | Separate CE/PE strikes, PCR, max pain, observed Greeks (`missing_greeks_count` visible; missing `Rho` = `UNKNOWN`) |
| E17 | Cross-Market & Breadth | `src/store.ts`, `src/universe_master.ts`, `src/mcx_commodities.ts`, `src/external_feeds.ts` | NIFTY 500 market/sector breadth, MCX Gold/Silver & macro feeds (`causal_claim: false`, macro crude isolated from MCX CRUDEOIL) |
| E18 | Session & Event Context | `src/store.ts`, `src/mcx_commodities.ts` | `UTC+05:30` NSE equity/F&O hours + MCX IST sessions (`MORNING_IST`/`US_OVERLAP_IST`/`LATE_EVENING_IST`/`CLOSED`) + 2026 holidays |
| E19 | Behaviour Hypotheses | `src/engines_core.ts`, `src/store.ts` | Observable evidence vs hypothesis tagging |
| E20 | Evidence Governance | `src/evidence_modules.ts`, `src/evidence_policy.ts` | P1–P6 reusable evidence modules + 3-of-5 policy rules + Spot E5 exemption |
| E21 | Classification & Families | `src/decision_engine.ts`, `src/decision_governance.ts` | S01–S15 independent evaluators + legacy comparison + `CONFLICTED`/`NO_VALID_SIGNAL` support |
| E22 | Lifecycle & Alerts | `src/telegram_validator.ts`, `src/smartapi.ts`, `src/db.ts` | Category-separated `alert_ledger` (`RESEARCH_EVENT`, `PAPER_LIFECYCLE`, `SYSTEM_HEALTH`), identity dedupe, validator blocks |
| E23 | Candle Attribution | `src/engines_core.ts`, `src/store.ts` | 5-timestamp provenance + `source_candle_ids` |
| E24 | Dashboard & API | `server.ts`, `src/dashboard.html` | 18-section terminal + JSON API consuming canonical SQLite & store state; zero order execution routes |
| E25 | Replay & Version Compare | `src/replay_harness.ts`, `src/engines_core.ts` | SHA-256 deterministic causal replay + sensitivity checks |
| E26 | Storage, Audit & Ops | `src/db.ts`, `src/logger.ts`, `scripts/bnf-ops.mjs` | Configurable storage policy, additive `schema_migrations`, 5MB log rotation, SQLite backup/restore/compaction |

## Extension Engines (E27–E36)

| ID | Engine | TypeScript Module(s) | Implementation / Boundary Notes |
|---|---|---|---|
| E27–E36 | Scenario Registry, Relationships, Deterministic Matcher, Provisional Discovery, Competition, Regime Shift, Attribution, Calibration, No-Lookahead Auditor & Paper Eval | `src/scenario_engine.ts`, `src/scenario_evaluators.ts`, `src/paper_sim.ts` | 96 `A01–J12` + 6 `VIS` specs, `S01–S15`, `INDEX` / `NIFTY_500_EQUITY` / `MCX_COMMODITY` isolated calibration cohorts (`UNKNOWN` below min sample), Wilson 95% CI, train/val/test OOS separation |
