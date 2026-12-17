# BNF-AI Acceptance Gates (G0–G12) & Phase 19 Delivery Coverage Report

Generated: 2026-12-17  
Platform Version: `2.8.0` (Node.js v22+, TypeScript, Express 5, SQLite WAL)  
Execution Posture: **Read-Only Market Research, Deterministic Replay & Paper Simulation Only (Zero Broker Order Execution)**

---

## 1. Release Acceptance Gates (G0–G12)

| Gate | Requirement | Verification Evidence & Files | Status |
|---|---|---|---|
| **G0 Baseline** | Original files, config examples & SQLite backups recoverable | `data/backups/*.sqlite.manifest.json`, `docs/BASELINE_AUDIT.md`, additive migrations preserving existing records | **PASS** |
| **G1 Data integrity** | Instrument/timestamp/freshness isolation validated | `src/reconciliation.ts`, `src/engines_core.ts`, `tests/master_spec_regression.test.ts`, `tests/phase1_reconciliation.test.ts` | **PASS** |
| **G2 Price correctness** | Spot/Futures reconciliation separates prices & enforces skew/expiry `UNKNOWN` | `GET /reconciliation`, `reconcileUnderlyingPrices`, `buildDailyVsIntradayContext`, `tests/phase1_reconciliation.test.ts` | **PASS** |
| **G3 Tick reliability** | Valid/accepted/persisted/rejected/OOO counters reconcile & storage policy configurable | `GET /ticks/telemetry`, `GET /ticks/rejections`, `POST /storage-policy`, `tests/phase2_tick_integrity.test.ts` | **PASS** |
| **G4 NIFTY 500** | 500-member universe, breadth, sector weights & 950-token subscription coverage complete | `src/universe_master.ts`, `GET /universe/nifty500*`, `POST /universe/nifty500/import`, `tests/phase3_nifty500.test.ts` | **PASS** |
| **G5 MCX** | Supported contract registry, IST session phases & isolated analytics complete | `src/mcx_commodities.ts`, `GET /commodities*`, `POST /commodities/sync`, `tests/phase4_mcx_commodities.test.ts` | **PASS** |
| **G6 Engines** | All 37 engines (`E00–E26` + `E27–E36`) emit 9-field telemetry & execution/failure counts | `GET /engines`, `buildEngineReport()`, `multi_asset_coverage`, `tests/master_spec_regression.test.ts` | **PASS** |
| **G7 Adaptive decision** | `S01–S15` independence, P1–P6 provenance, 3-of-5 policy, no global conflict lock | `src/decision_engine.ts`, `src/evidence_policy.ts`, `tests/adaptive_engine.test.ts`, `tests/decision_governance.test.ts` | **PASS** |
| **G8 Telegram** | Pre-send validator blocks RELIANCE/INDUSINDBK contradictions, 0-lot, `SYSTEM_HEALTH` leakage & identity duplicates | `src/telegram_validator.ts`, `tests/phase7_8_telegram_paper.test.ts`, `tests/phase_f_alerts.test.ts` | **PASS** |
| **G9 Paper** | Separates signal/reference/fill prices, exit taxonomy & INR/points P&L | `src/paper_sim.ts`, `tests/phase7_8_telegram_paper.test.ts`, `tests/phase_g_replay_sim.test.ts` | **PASS** |
| **G10 Replay** | Deterministic SHA-256 causal replay, no-lookahead audit & cohort-isolated calibration | `src/replay_harness.ts`, `src/scenario_engine.ts`, `tests/phase_f_replay.test.ts`, `tests/phase_e_calibration.test.ts` | **PASS** |
| **G11 Dashboard** | 18 sections + Chart Workbench aligned with API, `safeStatus()` prevents `undefined -> PASS`, zero execution buttons | `src/dashboard.html`, `tests/phase13_15_db_api_ops.test.ts`, `tests/blueprint.test.ts` | **PASS** |
| **G12 Deployment** | Node >=22 check, lockfile, `.env` secret preservation, 5MB log rotation, SQLite backup/restore & 4 GB RAM target check | `scripts/bnf-ops.mjs`, `deployment/termux/*`, `deployment/windows/*`, `package-lock.json`, `tests/phase13_15_db_api_ops.test.ts` | **PASS** |

---

## 2. Phase 19 Required Delivery Package Map (Items 1–16)
1. **Updated source code**: `server.ts`, `src/*.ts`, `src/dashboard.html`, `scripts/bnf-ops.mjs`.
2. **Additive database migrations**: `src/db.ts` (`schema_migrations`: `2026-12-17-001-universe-mcx`, `2026-12-17-002-raw-timestamps`, plus 13 tables). Verify via `GET /db/migrations`.
3. **Updated configuration examples**: `config/nifty500_universe.example.json`, `config/mcx_contracts.example.json`, `config/research.smartapi.example.json`, `.env.example`, `config/research.json`.
4. **Updated data dictionary**: `docs/DATA_DICTIONARY.md`.
5. **Engine dependency & readiness matrix**: `docs/ENGINE_MATRIX.md` & `GET /engines`.
6. **NIFTY 500 universe & coverage report**: `GET /universe/nifty500`, `GET /universe/nifty500/breadth`, `GET /universe/nifty500/coverage`.
7. **MCX instrument & coverage report**: `GET /commodities`, `GET /commodities/coverage`, `GET /commodities/:symbol/analytics`.
8. **Tick-data integrity report**: `GET /ticks/telemetry`, `GET /ticks/rejections`, `GET /storage-policy`.
9. **Spot/Futures reconciliation report**: `GET /reconciliation`.
10. **Telegram regression report**: Covered by `tests/phase7_8_telegram_paper.test.ts` + `telegram_regression_ledger`.
11. **Screenshot regression report**: Dec 11 / Dec 3 / Dec 1 / Nov 26 fixtures in `tests/phase7_8_telegram_paper.test.ts`.
12. **Replay / no-lookahead report**: `node scripts/bnf-ops.mjs replay` and `GET /scenarios/replay`.
13. **Build & test report**: `npm run lint && npm run build && npm test` (20 test files, 99/99 subtests passing).
14. **Termux installation report**: Tested `bash -n deployment/termux/install.sh deployment/termux/run.sh`, Node `v22.24.0` check, `termux-setup-storage` non-blocking advisory, `termux-wake-lock` integration, Termux:Widget `~/.shortcuts/Start-BNF-AI.sh`.
15. **Windows installation report**: Hardened `deployment/windows/install.ps1`, `deployment/windows/run.ps1`, `START-BNF-AI.bat` invoking Node >=22 guard, `.env` preservation, `rotate-logs`, and `scripts/bnf-ops.mjs start --open`.
16. **Changelog & rollback instructions**: Recorded in `CHANGELOG.md` (`v2.8.0`).
