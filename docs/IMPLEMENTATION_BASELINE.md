# BNF-AI Implementation Baseline (Task 0.1)

Generated: 2026-12-17  
Runtime: Node.js `v22.24.0` + TypeScript (`ES2022` / `NodeNext`) + Express `5.3.0` + `ws` + `node:sqlite` (WAL) + Firebase Cloud Firestore (`asia-southeast1`)  
Boundary: Strictly read-only research, historical/live evidence analysis, deterministic replay, and paper simulation (`order_execution: false`; zero broker order execution APIs).

---

## 1. Repository Module & Entrypoint Inventory

| Path | Role & Responsibility |
|---|---|
| `server.ts` | Express 5 HTTP server bound on `0.0.0.0:3000`, static dashboard serving, REST API routes, `/firebase-applet-config.json`, `/instrument-freshness`, background worker orchestration, graceful WAL checkpoint shutdown. |
| `src/dashboard.html` | 18-section dark terminal dashboard with Canvas candlestick/overlay rendering, strict `safeStatus()` guards, Cloud Sync (Firebase Google Auth & Firestore workspace/snapshot sync), zero execution controls. |
| `src/types.ts` | Core shared TypeScript contracts for Spot, Futures, Options, Equities, MCX Commodities, 37 engines, scenarios (`S01–S15`, `A01–J12`, `VIS`), reconciliation, freshness, telemetry, replay, and paper simulation. |
| `src/db.ts` | `ResearchDatabase` wrapping `node:sqlite` WAL (`data/bnf_research.sqlite`), additive schema migrations (`schema_migrations`), backup/restore/compaction, and persistence for ticks, history, scenarios, alerts, backtests, and multi-asset tables. |
| `src/store.ts` | Central in-memory + SQLite-backed research store (`store`), per-instrument freshness (`getInstrumentFreshness`), reconciliation hooks, NIFTY 500 & MCX state, signal lifecycle, decision compiler (`compileTradeDecision`, `compileOptionsTradeDecision`, `compileEquityDecisions`), and startup hydration. |
| `src/smartapi.ts` | Angel One SmartAPI REST client (read-only: login/TOTP/refresh, full quotes, historical candles, option Greeks, OpenAPIScripMaster), binary WebSocket v2 packet decoder (Modes 1/2/3), exchange timestamp integrity validator, OOO/duplicate tick guard, Telegram alert dispatcher. |
| `src/engines_core.ts` | Core market structure & evidence primitives (`CODE_VERSION`, `evaluateStructureWithProtectedSwings`, BOS/CHoCH, protected swings, FVG/OB lifecycle, liquidity sweeps, `evaluateQualityGate`, descriptive impact). |
| `src/reconciliation.ts` | Strict Spot vs Futures cross-asset price reconciliation, skew budget checks, `basis_classification` (`LIVE_BASIS`, `HISTORICAL_BASIS`, `STALE_BASIS`, `INVALID_BASIS`, `UNKNOWN_BASIS`), bar structure alignment (`evaluateStructureWithProtectedSwings`), and conflict flags. |
| `src/data_contract.ts` | Scoped per-instrument data quality contract (`assessScopedDataContract`) ensuring zero cross-instrument leakage and strict `HISTORICAL_RESEARCH` vs `LIVE_FRESH` vs `UNKNOWN` classification. |
| `src/evidence_modules.ts` | Reusable P1–P6 structural evidence modules (`E1–E6` alignment, liquidity sweep, structure shift, FVG/OB response, depth/flow, MTF context) producing explicit `CONFIRMED` / `FAILED` / `CONTRADICTED` / `UNKNOWN` / `NOT_SUPPORTED` states. |
| `src/evidence_policy.ts` | Scenario evidence policy evaluator (`evaluateScenarioEvidencePolicy`) enforcing `3-of-5` thresholds without lowering thresholds on `UNKNOWN`/`MISSING` modules (`NOT_SUPPORTED` only excluded, e.g., `E5` on `SPOT`), plus itemized group breakdown. |
| `src/regime_engine.ts` | Multi-timeframe market regime classification (`TRENDING_UP`, `TRENDING_DOWN`, `RANGE_BOUND`, volatility/gap/breakout regimes) with transition audit logging. |
| `src/scenario_engine.ts` | Scenario registry (`96` specs `A01–J12` + `6` `VIS` patterns), relationship graph, deterministic matcher, provisional pattern discovery (`review_status`), attribution, and synthetic fixtures. |
| `src/scenario_evaluators.ts` | Independent evaluators for adaptive scenarios `S01–S15`. |
| `src/decision_engine.ts` | Adaptive decision engine unifying regime, P1–P6 evidence modules, scenario ranking, conflict detection, and signal eligibility gating. |
| `src/decision_governance.ts` | Legacy vs Adaptive decision arbitration, threshold gating, `CONFLICTED` / `NO_VALID_SIGNAL` governance, and audit explainability. |
| `src/threshold_profiles.ts` | Instrument-cohort threshold profiles (`INDEX`, `NIFTY_500_EQUITY`, `MCX_COMMODITY`) and walk-forward Wilson 95% CI calibration helpers. |
| `src/universe_master.ts` | Full 500-member NIFTY 500 constituent master, normalization, sector aggregation, proxy weight disclosure, and SQLite persistence. |
| `src/mcx_commodities.ts` | 14 MCX commodity contract specifications (`GOLD`, `SILVER`, `CRUDEOIL`, `NATURALGAS`, `COPPER`, etc.), IST session phases (`MORNING_IST`, `US_OVERLAP_IST`, `LATE_EVENING_IST`, `CLOSED`), multipliers, lot/tick rules, and token resolution. |
| `src/external_feeds.ts` | Strict non-fabricating adapters for GIFT NIFTY, USDINR/DXY/US10Y/Crude/FII_DII macro feeds, and verified event calendar (`UNKNOWN` when unconfigured/stale). |
| `src/telegram_validator.ts` | Pre-send Telegram validator blocking contradictory direction claims (without generic `WARNING`/`CONFLICT` bypasses), unconfigured/stale alerts, missing sizing, and duplicate signal IDs. |
| `src/paper_sim.ts` | Causal chronological paper simulator (`runChronologicalPaperSimulation`, `runAdaptiveSignalsPaperSimulation`) with no-backfill rule, spread/fees/slippage/latency, gap handling, and conservative SL-first tie-breaking. |
| `src/replay_harness.ts` | Deterministic SHA-256 dual-pass causal historical replay (`runAdaptiveHistoricalReplay`), lookahead violation counter, per-regime/per-scenario metrics, sensitivity matrix, and benchmark comparison (`BUY_AND_HOLD`, `SHORT_AND_HOLD`, `FLAT_CASH`). |
| `src/logger.ts` | Structured file + memory logger with secret redaction and 5MB log rotation. |
| `scripts/bnf-ops.mjs` | Cross-platform ops & verification CLI (Node >=22 check, non-destructive `.env` creation, log rotation, DB permissions & integrity, 4GB RAM budget check). |
| `firebase-applet-config.json` / `firebase-blueprint.json` / `firestore.rules` | Cloud Firestore provisioning (`asia-southeast1`), strict PII-split schema, and hardened Eight-Pillar security rules deployed via `DeployRules`. |

---

## 2. Database Schema & Persistence Inventory (`node:sqlite`)

All tables reside in `data/bnf_research.sqlite` (WAL mode, `0600` permissions) with additive migrations tracked in `schema_migrations`:
- Core stream & bar tables: `raw_events`, `history_candles`, `depth_events`, `bar_revisions`
- Research & signal tables: `research_events`, `active_signals`, `lifecycle_transitions`, `scenario_cases`, `outcome_attributions`, `provisional_discoveries`, `regime_transitions`
- Governance, audit & simulation: `config_versions`, `kv_state`, `audit_logs`, `quarantined_records`, `backtest_runs`, `market_condition_library`
- Alerting & integrity: `alert_ledger`, `alert_dedupe`, `telegram_regression_ledger`
- Multi-asset & tick telemetry migrations (`2026-12-17-001-universe-mcx`, `2026-12-17-002-raw-timestamps`): `instrument_universe_master`, `nifty500_membership_history`, `sector_index_weights`, `mcx_contract_master`, `commodity_session_metadata`, `raw_tick_audit`, `tick_quality_ledger`, `subscription_coverage`, `cross_asset_sync_audit`, `feed_entitlement_status`, `engine_execution_ledger`, `schema_migrations`

Cloud Firestore (optional signed-in cloud workspace/snapshot sync):
- `/users/{userId}` (`UserProfile`, no PII)
- `/users/{userId}/private/info` (`UserPrivateInfo`, isolated email)
- `/users/{userId}/workspaces/{workspaceId}` (`ResearchWorkspace`)
- `/users/{userId}/snapshots/{snapshotId}` (`ResearchSnapshot`)

---

## 3. HTTP API Surface (`server.ts`)

- **UI & Config**: `GET /`, `GET /index.html`, `GET /firebase-applet-config.json`, `GET /health`, `GET /verify`, `GET /market`, `GET /config`, `POST /config`, `GET /risk-settings`, `POST /risk-settings`, `GET /storage-policy`, `POST /storage-policy`
- **Market Data & Freshness**: `GET /stream`, `GET /live`, `GET /connection`, `POST /connection/start`, `POST /services/start`, `POST /services/stop`, `GET /market-data`, `GET /market-data/greeks`, `POST /market-data/greeks/refresh`, `GET /instrument-freshness`, `GET /reconciliation`, `GET /ticks`, `GET /ticks/telemetry`, `GET /ticks/rejections`, `GET /candles`, `GET /instruments`
- **History & Quality**: `GET /history`, `GET /history/research`, `GET /history/engines`, `GET /history/catalog`, `POST /history/sync`, `GET /quality`, `GET /summary`, `GET /events`
- **Decisions & Scenarios**: `GET /decision`, `GET /decisions`, `GET /adaptive-decision`, `GET /thresholds/calibrate`, `GET /analytics`, `GET /engines`, `GET /research`, `GET /scenarios`, `POST /scenarios/run-batch`, `GET /scenarios/paper-eval`, `GET /scenarios/replay`, `GET /scenarios/fixtures`, `POST /scenarios/provisional/review`
- **Multi-Asset & External Feeds**: `GET /stocks`, `POST /stocks/sync`, `GET /universe/nifty500`, `GET /universe/nifty500/breadth`, `GET /universe/nifty500/coverage`, `POST /universe/nifty500/import`, `GET /commodities`, `GET /commodities/coverage`, `GET /commodities/:symbol/analytics`, `POST /commodities/sync`, `GET /external-feeds`, `POST /external-feeds/ingest`, `POST /external-feeds/clear`
- **Alerts, Strategy, Library, Exports & System**: `GET /signals`, `POST /alerts/send-summary`, `POST /alerts/send-health`, `POST /alerts/pause`, `GET /alerts/ledger`, `GET /strategy/runs`, `POST /strategy/run`, `POST /strategy/run-suite`, `GET /library/conditions`, `GET /library/conditions/:id`, `POST /library/seed`, `POST /exports/bundle`, `GET /exports/list`, `GET /db/migrations`, `GET /system/resources`, `GET /system/logs`, `POST /system/compact`, `POST /system/backup`, `POST /system/restore`

---

## 4. Dashboard Workspaces (18 Tabs in `src/dashboard.html`)

1. `system-overview` · 2. `monitor` · 3. `structure` · 4. `liquidity` · 5. `futures` · 6. `options` · 7. `greeks` · 8. `orderflow` · 9. `auction` · 10. `scenarios` · 11. `evidence` · 12. `replay` · 13. `paper` · 14. `health` · 15. `settings` (includes Cloud Sync & Workspace Backup) · 16. `nifty500` · 17. `sector-breadth` · 18. `commodities`

---

## 5. Engines & Test Suites

- **37 Engines**: Core `E00–E26` + Extension `E27–E36`, emitting standardized 9-field telemetry and 3-cohort multi-asset coverage.
- **Automated Test Suites (`tests/*.test.ts` + `firestore.rules.test.ts`)**: Cover blueprint contracts, master spec regressions, reconciliation, tick integrity, NIFTY 500 breadth, MCX commodities, Telegram/paper simulation, SQLite migrations & ops, adaptive engine, scenario coverage, decision governance, calibration, replay determinism, security rules, and master spec fixes.
