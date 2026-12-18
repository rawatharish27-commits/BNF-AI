# Phase 0 & Phase 1 Acceptance Report — Requirements Freeze, Traceability & Baseline

**Date:** 2026-12-17  
**Scope:** Requirements Freeze (`REQ-DATA`..`REQ-OPS`) + Repository Baseline & Audit Reconciliation (`SECOND_LEVEL_AUDIT.md`)

---

## 1. Requirements & Architecture Freeze Verification
- **Control Documents Created**:
  - `docs/MASTER_REQUIREMENTS.md`
  - `docs/REQUIREMENTS_TRACEABILITY.md` & `docs/REQUIREMENTS_TRACEABILITY.csv`
  - `docs/FILE_INVENTORY.csv` (complete 141-file inventory with line/byte counts)
  - `docs/SCENARIO_CATALOGUE.md` (`S01–S15` + `102` deterministic `A01–J12` & `VIS_*` specs)
  - `docs/SOURCE_DEPENDENCY_GRAPH.md` & `docs/FUNCTION_CALL_GRAPH.md`
  - `docs/DATABASE_ACCESS_MAP.md` (48 SQLite tables + Firestore collections) & `docs/API_FLOW_MAP.md` (108 Express routes)
  - `docs/IMPLEMENTATION_LEDGER.md`
  - `docs/OPEN_DECISIONS.md`
- **Checklist Coverage**: All 14 F&O checklist sections mapped to engines, contracts, persistence, APIs, UI, and tests (`REQ-MKT-01`..`REQ-MKT-11`).
- **Engine Distinction**: `E00–E26` (`CORE_E00_E26`) cleanly separated from `E27–E36` (`IMPLEMENTED_EXTENSION_E27_E36`), with original `P1–P5` build priorities preserved alongside `S01–S15` adaptive scenarios and 4 core research families.

## 2. Repository Audit Reconciliation Findings (Pre-Remediation Gaps Identified)
Inspection of `src/` and `server.ts` against `docs/SECOND_LEVEL_AUDIT.md` and the Target Engineering Specification identified that while Parts C & D (`calibration_stage`, `computeTrueRangeAtr`, causal cost model, `quarantined_bars_count`, structural targets) were already implemented, the following gaps remained active in the codebase:
1. **Engine Contract Dispatch (`E00–E36`)**: Missing unified `executeEngineContract()` dispatch function matching the common contract (`engine_id`, `engine_version`, `execute()`, `quality_requirements`, `failure_policy`, `provenance`, `metrics`).
2. **Contract & Instrument Resolution (FND-E1..E5)**: `resolveTargetInstrument()` picked arbitrary first option key / hardcoded equity / blind first MCX contract; `resolveNearFuturesContract()` lacked explicit `expiry_status` (`VALID`/`EXPIRED`/`MISSING_EXPIRY`/`UNVERIFIED`); `runFullStrategySuiteAndSave()` misfiltered MCX instruments and tagged them as `EQUITY`/`BANKNIFTY`.
3. **SmartAPI & Evidence Integrity (FND-F1..F4)**: Empty `catch {}` blocks in `smartapi.ts`, missing OHLC geometry validation on broker historical/quote candles, `streamStatus.state` mutation outside `wsLifecycleMachine`, synthetic `ohlc_valid: true` fallback in `evaluateReusableEvidenceModules`, and missing `NOT_SUPPORTED` derivatives classification for `EQUITY`/`COMMODITY` in `P5`.
4. **Risk, Tick Size & Expiry Gates (FND-H1..H3)**: Hardcoded `0.05` tick rounding in trade plans, missing `EXPIRY_CONTRACT_EXPIRED` / `EXPIRY_DAY_GAMMA_WARNING` & correlated exposure checks, and unconditional `/ 100` MCX `tick_size` division.
5. **Database & API Security Hardening (FND-I1..I4)**: Silent DB write catches without `writeErrorCount`/`lastErrorAt`, permissive `requireDashboardRequest` allowing any `http(s)://` Origin, global `64kb` JSON limit blocking 1MB `/universe/nifty500/import`, and lexical-only `restoreBackup` / `resolveConfinedWorkspaceFile` path checks.
6. **Telegram Reliability & Dashboard Honesty (FND-J1..J2)**: Missing `AbortController` timeout, `429 retry_after`, and bounded retry queue in `sendTelegramAlert`; dashboard missing `calibration_stage`, `NO_SAMPLE` (`--`) for 0-trade splits, `cost_model.provenance`, and prominent retry/failure states.
7. **Regression Coverage (FND-G1 + Spec §5)**: Missing dedicated `tests/no_lookahead.test.ts` and `tests/audit_regressions.test.ts` verifying all 15 mandatory negative/conflict regression cases.

All 7 gap areas above are addressed in the subsequent implementation phases and verified in `PHASE_2_15_ENGINEERING_VERIFICATION.md`.
