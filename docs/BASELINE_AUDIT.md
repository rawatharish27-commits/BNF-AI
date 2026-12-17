# BNF-AI Repository Baseline & Multi-Asset Audit

Audit Date: 2026-12-17  
Runtime: Node.js v22+ (`node:sqlite` WAL mode), TypeScript 7, Express 5, `ws` WebSocket client (`0.0.0.0:3000`).  
Execution Boundary: Strictly read-only market research, deterministic replay, and paper simulation. Zero broker order placement, modification, cancellation, or live trade execution routes exist anywhere in `server.ts`, `src/*.ts`, `scripts/*.mjs`, or `src/dashboard.html`.

## Feature & Architecture Status Classification
| Domain / Feature | Status | Verification Proof & Notes |
|---|---|---|
| Core & Adaptive Multi-Scenario Engines (E00–E36, S01–S15) | `IMPLEMENTED` | 37 engines (`CORE_E00_E26` + `IMPLEMENTED_EXTENSION_E27_E36`), 9-field readiness + execution/failure counts |
| Spot / Futures / Custom Instrument Isolation | `IMPLEMENTED` | `src/store.ts` `getIndexAnalytics`, `src/reconciliation.ts`, `GET /reconciliation`, strict `UNKNOWN` on stale/skew/expired basis |
| Tick Integrity, Mode 1/2/3 Metadata & Storage Policy | `IMPLEMENTED` | `src/smartapi.ts`, 11 counters in `/ticks/telemetry`, `/ticks/rejections`, configurable `POST /storage-policy` |
| NIFTY 500 Constituent Universe & Breadth | `IMPLEMENTED` | `src/universe_master.ts` (500 active members, `PROXY` weight disclosure + `OFFICIAL` import via `/universe/nifty500/import`, 950-token WS tiering, `depth_entitlement_claimed: false`) |
| MCX Commodity Market Integration | `IMPLEMENTED` | `src/mcx_commodities.ts` (14 MCX Bullion/Energy/Base Metals/Other specs, IST session phases, isolated ATR/VWAP/spread analytics, `causal_claim: false`) |
| Adaptive 3-of-5 Policy & Conflict Governance | `IMPLEMENTED` | `src/evidence_modules.ts`, `src/evidence_policy.ts`, `src/decision_engine.ts`, `src/decision_governance.ts` |
| Telegram Pre-Send Validator & Identity Dedupe | `IMPLEMENTED` | `src/telegram_validator.ts`, blocks direction contradictions, 0-lot alerts, `SYSTEM_HEALTH` leakage |
| Paper Simulation & Walk-Forward Calibration | `IMPLEMENTED` | `src/paper_sim.ts`, cohort-isolated (`INDEX`, `NIFTY_500_EQUITY`, `MCX_COMMODITY`), OOS Wilson CI + Laplace |
| Dashboard 18-Section Reconciliation UI | `IMPLEMENTED` | `src/dashboard.html` (18 sections + Chart Workbench, `safeStatus()` guard preventing `undefined -> PASS`, zero execution controls) |
| SQLite Additive Schema & Migrations | `IMPLEMENTED` | `src/db.ts` (`schema_migrations`, 13 additive tables preserving all pre-existing research records) |
| Termux & Windows Deployment Automation | `IMPLEMENTED` | `scripts/bnf-ops.mjs`, `deployment/termux/*`, `deployment/windows/*`, `ONE-CLICK.sh`, `START-BNF-AI.bat`, `package-lock.json` |
| Live SmartAPI / External Broker Credentials | `NOT_CONFIGURED` | Supplied by user locally via `.env` or UI; unit tests cannot substitute for live broker session test |
| Official NSE Weight File / Macro Paid Feeds | `NOT_CONFIGURED` | Default bundled NIFTY 500 weights explicitly disclosed `PROXY`; unconfigured external feeds explicitly report `UNKNOWN` |

## Recoverable Baseline & Backup Manifests
- Existing SQLite snapshots preserved under `data/backups/` (`*.sqlite.manifest.json` with SHA-256 checksums).
- Starter template configuration preserved in `config/*.example.json`; `config/research.json` sets `nifty500_universe_file: null` and `mcx_contracts_file: null` so full bundled 500-stock & 14-commodity catalogs hydrate automatically until overridden by user files.
