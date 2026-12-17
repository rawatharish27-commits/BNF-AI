# Phase 2–15 Engineering & Operational Verification Report

**Report Date:** 2026-12-17  
**Environment:** Linux container (`Node.js v22.24.0`, TypeScript, Express `5.3.0`, SQLite WAL)  
**Scope:** Phases 2 through 15 engineering remediation, negative/adversarial verification, no-lookahead verification, and API runtime smoke readiness.

---

## 1. Engineering Remediations Implemented & Verified

| Audit / Spec Area | Concrete Changes | Verification Evidence |
|---|---|---|
| **DB Error Visibility & Backup Security (`src/db.ts`)** | Added `lastError`, `lastErrorAt`, `writeErrorCount`, `recordDbError()`, `getErrorStats()`, exposed in `db.ping()` even on SQLite failure; hardened `restoreBackup(path, allowedRootDir)` with `fs.realpathSync` symlink confinement. | `Audit Regression 7` (`tests/audit_regressions.test.ts`), `tests/phase13_15_db_api_ops.test.ts` |
| **Runtime Engine Contract & Capabilities (`src/engines_core.ts`, `server.ts`)** | Implemented unified `executeEngineContract("E00".."E36")` (`RuntimeEngineContract` / `EngineExecutionContext` / `EngineExecutionResult`) + `buildSourceCapabilityRegister()` exposed on `GET /health` & `GET /system/capabilities`. | `Audit Regression 5`, `Audit Regression 9`, `tests/blueprint.test.ts`, `tests/master_spec_regression.test.ts` |
| **Server Security & Route Limits (`server.ts`, `src/external_feeds.ts`)** | Replaced global 64KB cap with path-aware JSON limit (`1mb` for `POST /universe/nifty500/import`, `64kb` elsewhere); hardened `requireDashboardRequest` (`isAllowedOrigin`, `sec-fetch-site: cross-site` guard, optional `BNF_API_TOKEN`, sliding-window rate limiter); hardened `resolveConfinedWorkspaceFile` via `realpathSync`. | `Audit Regression 9`, `tests/phase_d_e.test.ts` |
| **Contract, Expiry, Tick-Size & Risk Gates (`src/store.ts`, `src/mcx_commodities.ts`, `src/types.ts`)** | Added `resolveTickSizeForInstrument()`, `expiry_status` (`VALID`/`EXPIRED`/`MISSING_EXPIRY`/`UNVERIFIED`), `"EXPIRY_CONTRACT_EXPIRED"` eligibility block, 0-DTE `expiry_day_gamma_warning`, `correlated_exposure_warnings`, `decisionCache` key expiry/activeSignals busting, ATM + active expiry option selection (`resolveTargetInstrument`), MCX `normalizeMcxTickSize`, and `COMMODITY` suite routing. | `Audit Regression 1`, `Audit Regression 4`, `tests/phase1_reconciliation.test.ts`, `tests/phase4_mcx_commodities.test.ts` |
| **Evidence Honesty & Data Contracts (`src/evidence_modules.ts`, `src/evidence_policy.ts`)** | `evaluateP5DerivativesMicrostructure` handles `SPOT` (`NOT_SUPPORTED`), `EQUITY` (`NOT_SUPPORTED` without Mode 3 depth), and `COMMODITY` cleanly; `evaluateReusableEvidenceModules` invokes `assessScopedDataContract` when `dataContract` is omitted; `mtfRows` safely defaulted. | `Audit Regression 2`, `Audit Regression 3`, `tests/phase_d_alignment.test.ts` |
| **SmartAPI OHLC Validation, WS Lifecycle & Telegram Retry (`src/smartapi.ts`)** | Added `validateSmartApiOhlcQuote` & `validateSmartApiCandle` with quarantine + tick rejection recording; mapped `streamStatus.state` directly from `wsLifecycleMachine`; replaced silent `catch {}` blocks with redacted `logEvent` + `getSmartApiErrorStats()`; upgraded `sendTelegramAlert` with `AbortController` timeout, HTTP `429 retry_after`, up-to-3 retry queue, and non-poisoning `sentSignalIds`. | `Audit Regression 8`, `tests/phase2_tick_integrity.test.ts`, `tests/phase_f_alerts.test.ts` |
| **Dashboard Honesty UI (`src/dashboard.html`)** | Added `calibration_stage` + `embargo_bars` display, `NO_SAMPLE (--)` for 0-trade splits, `cost_model.provenance` (`MODEL_ESTIMATED`), unique-bar coverage label, and `FAILED`/`RETRYING` alert row highlighting. | `tests/phase13_15_db_api_ops.test.ts` |
| **No-Lookahead & Adversarial Tests (`tests/no_lookahead.test.ts`, `tests/audit_regressions.test.ts`)** | Added prefix-invariance tests for structure/zones/sweeps/paper simulation, adaptive replay determinism, walk-forward OOS test-split isolation, and 10 end-to-end negative/security/API suites. | `npx tsx --test tests/no_lookahead.test.ts tests/audit_regressions.test.ts` (13/13 pass) |

---

## 2. Verification Command Results

| Command | Result |
|---|---|
| `npm run build` (`tsc`) | PASS (exit 0) |
| `npm run lint` (`tsc --noEmit`) | PASS (exit 0) |
| `npm test` (23 `.test.ts` + `firestore.rules.test.ts`) | **129 / 129 PASS, 0 FAIL** (`duration_ms ~36.3s`) |
| `npx eslint firestore.rules` | PASS (exit 0) |
| Native Windows (`deployment/windows/*`) & Android Termux (`deployment/termux/*`) scripts | `NOT_RUNTIME_TESTED` in Linux container (verified via static inspection & `scripts/bnf-ops.mjs`) |
