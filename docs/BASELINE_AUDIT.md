# BNF-AI Repository Baseline & Multi-Asset Audit

Audit Date: 2026-12-17  
Version: `2.6.0` (package) / `v2.8.2` (release notes)  
Runtime: Node.js v22+ (`node:sqlite` WAL mode), TypeScript 7, Express 5, `ws` WebSocket client (`0.0.0.0:3000`).  
Execution Boundary: Strictly read-only market research, deterministic replay, and paper simulation. Zero broker order placement, modification, cancellation, or live trade execution routes exist anywhere in `server.ts`, `src/*.ts`, `scripts/*.mjs`, or `src/dashboard.html`.

## Verified Migration & Baseline Snapshot
- Pre-edit SQLite backup created under `data/backups/bnf_research_2026-12-17T14-10-07-594Z.sqlite` with SHA-256 manifest.
- Active schema migrations (`schema_migrations`):
  - `2026-12-17-001-universe-mcx`: NIFTY 500 universe, MCX contract master, tick audit tables.
  - `2026-12-17-002-raw-timestamps`: 5-timestamp Blueprint provenance columns on `raw_events`.
  - `2026-12-17-003-engine-ledger-provenance`: Invocation `payload_json` on `engine_execution_ledger`.
  - `2026-12-17-004-purge-unexecuted-engine-ledger`: Purges legacy pre-v2.8.2 zero-count fake engine ledger rows.
- Build & Automated Verification (`2026-12-17` legacy record): `tsc --noEmit` PASS (`0` errors), `tsc` build PASS (`0` errors), `npm test` claimed `116/116` tests across 22 suites.
- **Phase 0/1 Master Contract Re-Audit (`2026-12-18`)**:
  - **Initial Pre-Fix Baseline**: `npm test` across all 26 files (150 tests) resulted in **149 PASS, 1 FAIL** (`tests/audit_regressions.test.ts:65-89`, `Audit Regression 1` — `compileTradeDecision` returned early at `src/store.ts:7382` with `NO_MARKET_DATA` before evaluating expired near-futures `EXPIRY_CONTRACT_EXPIRED`, 0-DTE gamma, and correlated exposure warnings).
  - **Post-Phase 1 Fix (`src/store.ts:7382`)**: Contract expiry, missing expiry, 0-DTE gamma warning, and correlated exposure warnings now evaluate on the empty-candle path; all **150/150** tests across all 26 suites PASS.
  - **Active Infrastructure Findings Logged for Phases 2–29**: Split SQLite databases (`./True` holding 15,937 `history_candles` vs `./data/bnf_research.sqlite` holding 0 candles & 74 alerts), missing `"1M"` Monthly timeframe, missing Phase 16 12-stage decision trace & Phase 17 Math Re-Validator, 13-vs-11 `FailureCategory` mismatch, 2-arm vs 6-arm psychology replay, missing 17-agent Central AI Supervisor + Local LLM layer, and unprofiled 8 GB Windows runtime budget.

## Feature & Architecture Status Classification
| Domain / Feature | Status | Verification Proof & Notes |
|---|---|---|
| Core & Adaptive Multi-Scenario Engines (E00–E36, S01–S15) | `IMPLEMENTED` | 37 engines (`CORE_E00_E26` + `IMPLEMENTED_EXTENSION_E27_E36`); execution counts track real invocations/cache hits/retries without startup dummy dumps |
| Spot / Futures / Custom Instrument Isolation & Rollover | `IMPLEMENTED` | `src/store.ts` `resolveNearFuturesContract()` + `getIndexAnalytics()`, `src/reconciliation.ts`, `GET /reconciliation`, strict `UNKNOWN` on stale/skew/expired basis |
| Tick Integrity, Mode 1/2/3 Metadata & Storage Policy | `IMPLEMENTED` | `src/smartapi.ts`, 11 counters in `/ticks/telemetry`, `/ticks/rejections`, null-seq duplicate rejection, 13-state `WsLifecycleMachine`, reconnect/resubscribe counters |
| NIFTY 500 Constituent Universe & Breadth | `IMPLEMENTED` | `src/universe_master.ts` (500 active members, explicit `OFFICIAL`/`PROXY`/`UNKNOWN` weight provenance & sum validation, `POST /universe/nifty500/import`, 950-token WS tiering, `depth_entitlement_claimed: false`) |
| MCX Commodity Market Calendar, Sessions & Expiry | `IMPLEMENTED` | `config/mcx_holidays_2026.json` + `src/mcx_commodities.ts` (14 MCX contracts, holiday & morning/evening split sessions, `UNKNOWN` on missing/stale calendar, `EXPIRED` blocking, `causal_claim: false`) |
| Adaptive 3-of-5 Policy & Conflict Governance | `IMPLEMENTED` | `src/evidence_modules.ts`, `src/evidence_policy.ts` (no silent reduction from missing/unknown groups), `src/decision_engine.ts`, `src/decision_governance.ts` |
| Telegram Pre-Send Validator & Identity Dedupe | `IMPLEMENTED` | `src/telegram_validator.ts`, blocks direction contradictions, 0-lot alerts, `SYSTEM_HEALTH` leakage |
| Paper Simulation & Walk-Forward Calibration | `IMPLEMENTED` | `src/paper_sim.ts`, cohort-isolated (`INDEX`, `NIFTY_500_EQUITY`, `MCX_COMMODITY`), OOS Wilson CI + Laplace |
| Dashboard 18-Section Honesty & Reconciliation UI | `IMPLEMENTED` | `src/dashboard.html` (18 sections + Chart Workbench, `safeStatus()`, asset/expiry/policy/executed-engine/weight-warning/MCX-calendar indicators, zero execution controls) |
| SQLite Additive Schema, Migrations & DB Portability | `IMPLEMENTED` | `src/db.ts` (`schema_migrations` 001–004, `ResearchDatabase` with `BNF_DB_PATH` & fresh/legacy upgrade tests preserving `null`/`UNKNOWN`) |
| Termux / Windows Deployment Automation | `PARTIAL` | `scripts/bnf-ops.mjs` & storage/log rotation tested in container (`tests/phase13_15_db_api_ops.test.ts`); live Termux Android & native Windows host execution NOT runnable inside container |
| Live SmartAPI / Broker / Telegram Credentials | `NOT_CONFIGURED` | Supplied by user locally via `.env` or UI; live Angel One WS & live Telegram dispatch cannot be verified without user credentials |
| Official NSE Weight File / Paid Macro Feeds | `NOT_CONFIGURED` | Default bundled NIFTY 500 weights explicitly disclosed `PROXY`; unconfigured external feeds explicitly report `UNKNOWN` |

## Recoverable Baseline & Backup Manifests
- Existing SQLite snapshots preserved under `data/backups/` (`*.sqlite.manifest.json` with SHA-256 checksums).
- Starter template configuration preserved in `config/*.example.json`; `config/research.json` points `mcx_holidays_file` to `config/mcx_holidays_2026.json` and keeps `nifty500_universe_file: null` and `mcx_contracts_file: null` so full bundled 500-stock & 14-commodity catalogs hydrate automatically until overridden by user files.
