## 2.8.0 — Master Contract Phases 5–29 Full Implementation & Verification (2026-12-18)
- **Phase 5 (SQLite Immutable Ledgers, Retention & Recovery)**: Added `decision_ledger`, `evidence_ledger`, `signal_ledger`, `paper_ledger`, `calibration_store`, `getStorageStats`, `applyRetentionPolicy` (trimming high-volume raw/audit logs while preserving immutable ledgers), and `recoverFromCorruption`, plus `GET /storage/stats` and `POST /storage/retention` (`src/db.ts`, `server.ts`).
- **Phase 6 (Deterministic Candle Engine & Partial-Bar Lock)**: Added IST calendar-month `"1M"` resampling (`resampleBars`), duplicate/late-tick revision tracking (`buildDeterministicCandles`), `bar_status` (`CONFIRMED` / `PARTIAL`) enforcement, and excluded forming partial HTF bars from structure bias while preserving intraday 30m–1W HTF confirmation alignment (`src/store.ts`, `src/evidence_modules.ts`, `src/psychology_engines.ts`).
- **Phases 7–15 (Core Engines E00–E36, Psychology Layers, Evidence Modules P1–P6, Scenarios S01–S15)**: Unified 12-stage execution pipeline (`decision_trace`) and canonical `research_decision` contract across `runAdaptiveDecisionEngine`, with strict no-lookahead, `PROXY` honesty, and zero-coercion guarantees (`src/decision_engine.ts`, `src/psychology_engines.ts`).
- **Phase 17 (Independent Trade Plan Math Validator)**: Added `src/trade_plan.ts` (`buildValidatedTradePlan`, `validateTradePlanMath`) enforcing tick-size rounding (including TP1 outward tick guard against min-R:R undercut), directional SL/TP ordering, raw/actual risk reconciliation, lot-size alignment, and `MATH_REJECTED` hard blocking.
- **Phases 18–21 (Multi-Asset Paths, Candidate Selection Funnel, 8-Stage Signal Lifecycle, Telegram Gate)**: Added `src/candidate_selection.ts`, `GET /candidates/selection`, `GET /signals/ledger`, `POST /signals/:id/transition`, 6-field `dedupe_hash` duplicate suppression, and Telegram math/lifecycle/staleness validation gates (`src/telegram_validator.ts`).
- **Phases 22–24 (Paper Simulation, 11-Class Failure Attribution & 6-Arm OOS Comparison)**: Mapped failure attribution onto the 11-class contract taxonomy and extended `compareBaselineVsPsychologyReplay` with all 6 mandatory comparison arms (`BASELINE_NO_PSYCHOLOGY`, `CANDLE_PSYCHOLOGY_ONLY`, `BIG_PLAYER_ONLY`, `CHART_PSYCHOLOGY_ONLY`, `TRAP_PSYCHOLOGY_ONLY`, `ALL_FOUR_COMBINED`) with Wilson 95% CI, MAE/MFE, and profit factor (`src/replay_harness.ts`, `src/psychology_governance.ts`).
- **Phases 25–28 (17-Agent Central AI Supervisor, Dashboard UI & 8GB Telemetry)**: Implemented `CentralAiSupervisor` (17 agents, Level 1/2/3 governance, SQLite-persisted incidents/proposals/audit history, `production_mutation_blocked: true`, sandbox-gated human approval), wired `/supervisor/*` endpoints, updated `/src/dashboard.html` AI Supervisor, Candidate Selection, Signal Lifecycle, Trade Plan, and 6-Arm Research UI, and added `8192MB` Windows host RAM & SQLite storage metrics (`src/supervisor.ts`, `src/store.ts`, `server.ts`, `src/dashboard.html`).
- Added `tests/phase5_6_storage_candles.test.ts`, `tests/phase14_19_governance_tradeplan_selection.test.ts`, and `tests/phase20_25_lifecycle_supervisor_6arm.test.ts`, wired all 32 test files into `npm test`, and documented honest Phase 29 status classification in `docs/PHASE_ACCEPTANCE_REPORTS/PHASE_4_29_CONTRACT_VERIFICATION.md`.

## 2.7.4 — Master Contract Phase 4: Data Quality, Latency & Session Freshness (2026-12-18)
- Implemented 3-stage latency calculations (`computeObservationLatency`): Network/Receive Delay = `ReceiveTime - EventTime`, Processing Delay = `ProcessTime - ReceiveTime`, and Persistence Delay = `PersistTime - ProcessTime`; enforced Contract rule returning `receive_delay_status: "UNKNOWN"` and `receive_delay_ms: null` whenever exchange event timestamp is missing or unparseable (NEVER coerced to zero).
- Implemented 14-point canonical observation validation engine (`validateMarketObservation`): evaluates instrument identity, allowed sources, event timestamp, receive timestamp, delay bounds, duplicates, sequence gaps, finite positive price, OHLC geometry consistency, volume validity, candle completeness, source mode, and contract expiry, returning structured `ObservationValidationReport` and fine-grained `quality_state` (`HEALTHY`, `DEGRADED`, `SUSPECT`, `INVALID`, `REJECTED`).
- Replaced arbitrary universal 10s freshness rule with asset-specific and timeframe-specific policies (`ASSET_FRESHNESS_POLICIES` and `TIMEFRAME_FRESHNESS_POLICIES`): SPOT (30s), FUTURES (20s), OPTIONS (120s), EQUITY (90s), and COMMODITY (60s).
- Implemented session-boundary and holiday-aware freshness evaluation (`getExchangeSessionState`, `evaluateSessionAwareFreshness`): distinguishes OPEN, PRE_OPEN, CLOSED_AFTER_HOURS, CLOSED_WEEKEND, and CLOSED_HOLIDAY across NSE/NFO and MCX (including MCX evening sessions until 23:30), evaluating closed-market quotes to `SESSION_CLOSED_VALID` / `HISTORICAL_RESEARCH` (HEALTHY) rather than false live stale alert conditions.
- Implemented cross-feed dependency matrix (`evaluateCrossFeedDependencies`, `store.getCrossFeedDependencies`): isolates stale unrelated feeds so independent feeds remain HEALTHY, while explicitly tracking dependent feeds and degrading overall decision quality on missing/stale required inputs.
- Exposed `GET /freshness/policies`, `GET /freshness/dependencies`, and `POST /observations/validate` in `server.ts` and added `tests/phase4_quality_freshness.test.ts` (6 tests); verified **163/163 tests PASS** across all 28 test files + `compile_applet` + `lint_applet` clean.

## 2.7.3 — Master Contract Phase 3: REST/WebSocket Ingestion Hardening (2026-12-18)
- Separated independent REST (`RestLifecycleMachine`) and WebSocket (`WsLifecycleMachine`) lifecycle machines plus explicit `auth_state`, `subscription_state`, auto-incrementing `connection_generation` (`WS-GEN-N`), and `SubscriptionConfirmationRecord` tracking (`src/types.ts`, `src/smartapi.ts`).
- Separated packet capture (`captureRawPacket`), binary SmartAPI v2 packet decoding (`decodePacket`, including sequence numbers at bytes 27–34), contract/timestamp validation, and Part C2 `MarketObservation` mapping (`buildMarketObservation`, `processIncomingWsFrame`).
- Added sequence gap tracking (`recordIngestionGap`, `IngestionGapRecord`), explicit backfill provenance tagging (`tagBackfillBars`), recovered interval completeness checks (`verifyRecoveredBackfillCompleteness`), and separated `REST_SNAPSHOT` vs `WEBSOCKET_LIVE` vs `HISTORICAL_BACKFILL` provenance.
- Enforced honest persistence accounting (`insertRawEvents` and `saveHistoryCandles` write summaries): `persisted_ticks` now increments strictly on confirmed SQLite row commits and `failed_writes` / `persistence_attempted` capture `DB_UNAVAILABLE` failures accurately (`src/db.ts`, `src/store.ts`, `src/smartapi.ts`).
- Enriched `GET /health`, `GET /ticks/telemetry`, and `GET /ingestion/state` (`server.ts`) and added `tests/phase3_ingestion_pipeline.test.ts` covering all 10 Contract Phase 3 acceptance cases; verified **157/157 tests PASS** across 27 test files + `compile_applet` + `lint_applet` clean.

## 2.7.2 — Master Contract Phase 2: Data Source Registry & Instrument Master (2026-12-18)
- Implemented canonical Part C1 `InstrumentIdentity`, `InstrumentDuplicateFinding`, and `InstrumentMasterVersionRecord` contracts (`src/types.ts`, `src/data_contract.ts`).
- Added per-asset-class identity normalization & validation across all 5 classes (`SPOT`, `EQUITY`, `FUTURES`, `OPTIONS`, `COMMODITY`), token-to-symbol conflict checks, option strike & CE/PE suffix/master alignment checks, duplicate/conflict detection, and `COMMODITY` support in `validateInstrumentContract` and `ingestWithQuarantine` (`src/engines_core.ts`).
- Added immutable SQLite versioning (`instrument_master_versions`, `instrument_identity_snapshots`, migration `2026-12-18-006-instrument-master-versions`) and point-in-time `resolveHistoricalInstrumentIdentity` so master refreshes never overwrite prior historical mappings (`src/db.ts`, `src/store.ts`).
- Updated `src/smartapi.ts` and `src/mcx_commodities.ts` to populate full C1 metadata and register through `store.registerInstrumentMaster(...)`, plus added read-only `GET /instruments/versions` and `GET /instruments/resolve-historical` routes (`server.ts`).
- Added `tests/phase2_instrument_registry.test.ts` (7 acceptance tests) covering all 8 Contract Phase 2 cases; verified **155/155 tests PASS** across 26 test files + `tsc` + `tsc --noEmit` clean.

## 2.7.1 — Master Contract Phase 0/1 Audit & Expiry Regression Fix (2026-12-18)
- Completed Phase 0 requirements freeze & Phase 1 full repository source audit (`FILE_INVENTORY.csv`, `REQUIREMENTS_TRACEABILITY.md`, `ENGINE_CATALOGUE.md`, `SCENARIO_CATALOGUE.md`, `EXISTING_ARCHITECTURE.md`, `OPEN_QUESTIONS.md`, `SOURCE_DEPENDENCY_GRAPH.md`, `FUNCTION_CALL_GRAPH.md`, `DATABASE_ACCESS_MAP.md`, `API_FLOW_MAP.md`, `EXISTING_DEFECT_REGISTER.md`).
- **Fixed DEF-01 (`src/store.ts:7382`)**: Evaluated futures contract expiry (`EXPIRY_CONTRACT_EXPIRED` / `MISSING_EXPIRY`), 0-DTE gamma warning, and correlated exposure warnings on the empty-candle path of `compileTradeDecision`, restoring `tests/audit_regressions.test.ts` and full test suite to **150/150 PASS** across all 26 test files.
- Updated `docs/BASELINE_AUDIT.md` with verified 2026-12-18 baseline findings (including `./True` vs `data/bnf_research.sqlite` DB split and Phases 2–29 contract backlog).

## 2.6.0 — Comprehensive Audit Remediation & Governance Verification (2026-12-17)
- Added governance control suite (`docs/MASTER_REQUIREMENTS.md`, `docs/REQUIREMENTS_TRACEABILITY.csv`, `docs/IMPLEMENTATION_LEDGER.md`, phase acceptance reports, and `docs/FINAL_TECHNICAL_ACCEPTANCE_REPORT.md`).
- Hardened SQLite write-error visibility (`db.ping()` `write_error_count` / `last_error`), symlink-confined backup restoration (`db.restoreBackup`), and external feed resolution (`realpathSync`).
- Added unified `E00–E36` runtime execution contracts (`executeEngineContract`) and honest source capability register (`GET /system/capabilities` and `/health`).
- Hardened Express API security (`requireDashboardRequest` origin/fetch-site/rate-limit + `BNF_API_TOKEN` option) and path-aware JSON payload limits (`1mb` scoped to `/universe/nifty500/import`, `64kb` elsewhere).
- Enforced contract expiry gates (`EXPIRY_CONTRACT_EXPIRED`, `MISSING_EXPIRY`, 0-DTE gamma warning, correlated exposure warnings), contract-specific tick-size rounding, ATM + active expiry option resolution, MCX `COMMODITY` suite routing, and SmartAPI REST/historical OHLC geometry validation + Telegram `AbortController` timeout/`429 retry_after`/3-attempt retry queue.
- Added `tests/no_lookahead.test.ts` and `tests/audit_regressions.test.ts` (129/129 tests passing, `tsc` + `tsc --noEmit` + `eslint firestore.rules` clean).

# 2.1.0\n- Added configurable session/opening-range context and OB annotation heuristic.\n- Added structure-break observations, depth change tracking, sweep follow-up, options expiry aggregation, event attribution and lifecycle records.\n- Expanded tests to 12 passing cases.\n\n# 2.0.0\n- Initial modular 27-engine research architecture.\n

## v2.2.0
- Added strict JSONL displayed-depth ingestion to the main pipeline and CLI.
- Added best displayed prices/spread and per-price level state deltas.
- Added append-only depth snapshot storage, configuration version ledger, SHA-256 integrity checks, and `verify` command.
- Fixed SQLite report retrieval for the research_events table and added backwards-compatible schema upgrades.
- Added depth parser, analytics, and ledger tests.


## 2.2.1 — pipeline correctness patch
- Cross-market basis now receives distinct Futures and Spot streams; it no longer compares a stream with itself.
- Added optional `--spot-csv` and `--options-csv` inputs to validate/run/replay commands.
- Futures execution/microstructure and Options context consume their respective asset-class streams.
- Duplicate research event IDs are filtered before lifecycle transitions, preventing repeated WATCH transitions for the same case.
- `replay` now executes the pipeline twice and reports whether the event fingerprints match.
- Asia/Kolkata session conversion uses a fixed UTC+05:30 offset, avoiding a system `tzdata` dependency on Termux.
- Raw storage now includes rows supplied through separate Spot and Options CSV inputs.
- Automatic research-family classification remains explicitly NOT_CONFIGURED; no labels are inferred.

## 2.3.1 — merged in-place build
- Restored configured timestamp-skew validation and config version/hash in API quality.
- Kept multi-stream Spot/Futures/Options ingestion and deterministic event de-duplication.
- Kept idempotent raw/depth/lifecycle persistence and backfilled hashes for legacy rows.
- Added read-only `/verify` API endpoint and hardened API resource closing.
- One-click launcher uses absolute database/config paths, optional stream inputs, skips pip self-upgrade, and checks API readiness.

## 2.3.2 — evidence-based engine readiness
- Corrected false PASS states for empty bid/ask, OI, trade, depth, options and Spot inputs.
- Engine report now carries source and field coverage alongside each engine status.
- Added regression tests for missing quote/OI/depth/Spot data.
- Fixed the one-click launcher final status line so it no longer fails on a quoted PID path.
\n## 2.3.3 — starter configuration for four pending engines
- Added explicit, review-required starter thresholds for liquidity references,
  swing structure and bar-close auction profile.
- One-click startup fills only missing/null configuration keys and preserves
  all existing non-null user values.
- Classification is configured for manual research-label archiving only;
  automatic family inference remains disabled and is reported PARTIAL.
- Starter thresholds are not represented as instrument-calibrated values.

## 2.3.3 operational completion pass
- Replaced the raw JSON-only dashboard engine section with a readable 27-engine status table,
  reason strings, status counts, and source coverage.
- Added deterministic companion input discovery for one Spot, Options, and depth file.
- Aligned API package version metadata.

## Pending integrations — user-supplied metadata
- Wired source-labelled event calendar metadata into the research pipeline.
- Wired user-supplied ISO session holiday lists; no holiday dates are fabricated.
- Wired historical manual classification labels with source-event ID validation.
- Automatic pattern classification and exchange calendar synchronization remain out of scope until a validated rulebook/source is supplied.


## v2.3.6 — SmartAPI read-only data integration and research completion
- Added Angel One SmartAPI FULL quote snapshot client for broker-returned quote/OI/best-five depth fields.
- Added metadata-enforced instrument mapping and depth JSONL export.
- Added explicit Spot/Futures underlying enrichment.
- Added retrospective two-candle historical pattern labels (not forecasts).
- Added NSE F&O 2026 holiday calendar sourced from circular Ref. 212/2025.
- Added tests for metadata mapping, depth normalization, and historical labels.
- Existing `config/research.json` and `data/` are intentionally excluded from update archives.
- Limitation: this release does not yet implement SmartAPI WebSocket Streaming 2.0; REST snapshots are not tick-by-tick streaming.

## v2.6.1 (additive)
- Added `bnf_agent/smartapi/auth.py`: PIN+TOTP login, token refresh, profile check, session cache, end-to-end REST+WebSocket check.
- WebSocket collector and snapshot command now obtain/refresh the session automatically; CLI `smartapi-login`, `smartapi-connect`.
- ONE-CLICK runs the live check and starts the stream with either manual tokens or PIN+TOTP. No other behaviour changed.

## v2.6.2 (additive)
- `smartapi-setup`: auto-generates token list + instrument map from the official Angel One master.
- `live-run`: WebSocket ticks -> sampled rows -> all engines -> DB/exports/dashboard; `/live` endpoint.
- Stream: optional per-group subscription mode, `on_tick` callback, optional raw tick log switch (defaults unchanged).

## v2.7.0 — Master Development Blueprint Alignment (Phases 0–15, E27–E36)
- Added Phase 0 `docs/REQUIREMENTS_TRACEABILITY.md`, Phase 1 `docs/BASELINE_AUDIT.md`, and Blueprint §12 Open Decisions matrix in `docs/OPEN_DECISIONS.md`.
- Added Phase 2/15 foundation: secret-redacted structured logger (`src/logger.ts`), SQLite integrity check / validated timestamped backup & restore (`src/db.ts`), graceful shutdown, resource telemetry (`/system/resources`), and one-command ops CLI (`scripts/bnf-ops.mjs`).
- Added formal E00–E26 contract registry, append-only `lifecycle_transitions` ledger, `HEALTHY/DEGRADED/INVALID/UNKNOWN` quality gating, and Zone/Sweep/ResearchCase standard state machines (`src/engines_core.ts`).
- Added E27–E36 Scenario Intelligence extensions (`src/scenario_engine.ts`): canonical 10-family catalogue (`A01–J12`) + 6 screenshot visual observations, Event Relationship Engine (`E28`), Deterministic Matcher (`E29`), Provisional Discovery (`E30`), Competing Hypotheses (`E31`), Regime Transition Tracker (`E32`), Append-Only Outcome Attribution (`E33`), Probability Calibration returning `UNKNOWN` on small samples (`E34`), No-Lookahead Auditor (`E35`), and read-only Scenario Intelligence UI tab (`E36`).
- Added Phase 14 Paper Simulation & Chronological Out-of-Sample Evaluation (`src/paper_sim.ts`) separating `signal_price`, `reference_entry_price`, and `simulated_fill_price` with explicit spread/fees/slippage/latency assumptions.
- Added automated test & regression suite (`tests/blueprint.test.ts`) verifying all 10 test layers, all 8 mandatory regression cases, replay determinism, and measured resource usage.

## v2.7.1 — Full Blueprint Completion & Audit Reconciliation
- **Blueprint §6 Full `RawRow` Contract & SQLite Migrations**: Persisted and hydrated `event_id`, `raw_ref`, `sequence`, `timezone`, `method`, `quality`, `schema_version` on `raw_events` plus `regime_tag` on `outcome_attributions` and new SQLite tables (`regime_transitions`, `bar_revisions`, `provisional_discoveries`, `audit_logs`) with `db.compact()`, `POST /system/compact`, and `node scripts/bnf-ops.mjs compact`.
- **Blueprint §6 Lifecycle & Engine Fidelity**: Added deduped transitions for `QUALITY`, `LIQUIDITY`, `SWEEP`, and `RESEARCH_CASE` alongside `FEED` (`STARTING->CONNECTED->DEGRADED->DISCONNECTED->RECOVERING`), `ZONE`, and `ALERT` (`RETRYING`); wired `fvg_min_gap` and `ob_minimum_body` into E08 `evaluateZoneLifecycles`; populated `sweep_resolutions`, `structure_labels`, and `options_expiry_summary` in `/research`; added non-fatal SmartAPI `1m` (`ONE_MINUTE`) historical bootstrap.
- **E27–E36 & Paper Simulation Completion**: Generated `SYNTHETIC` test fixtures covering all 96 approved definitions (`A01–J12`) and 6 `VIS_*` observations (`GET /scenarios/fixtures`); filtered `INVALID`/future events in `E28`; added baseline & false-discovery review in `E30`; emitted explicit `UNRESOLVED` outcome labels in `E33` and train/val/test split hit rates in `E34`; added `FUTURE_CANDLE_ACCESS` & `OUTCOME_LEAKAGE` checks in `E35`; modeled bar-open target gap-throughs (`gap_events_count`) in `paper_sim.ts`; wired all remaining `ScenarioMatcherInput` fields.
- **Dashboard & Documentation Alignment**: Separated Core (`27`) vs Proposed Extension (`10`) counts and filters, clarified Strategy Gates `P1–P6` vs Blueprint Priorities `P1–P5`, added E11 Order-Flow Extras, E33 Outcomes, Invalidated History, E34 Calibration, E28 Relationships, E01 Quarantine, §12 Open Decisions, 3-variant comparison, and SQLite compaction controls to `src/dashboard.html`; updated `docs/ENGINE_MATRIX.md` and `docs/*` to reflect the TypeScript architecture.

## v2.7.2 — Master Development & Correction Specification Alignment
- **Engine Readiness Reconciliation**: Reconciled all 37 engines (`27` Core `E00–E26` + `10` Implemented Extensions `E27–E36`) with standardized 9-field readiness telemetry (`IMPLEMENTED_EXTENSION_E27_E36`, zero `"*"` or `"Proposed"` drift) and `execution_counts`.
- **Canonical Adaptive Engine & 3-of-5 Evidence Policy**: Added `src/evidence_policy.ts` (`S01–S15` 3-of-5 evidence rules with Spot `E5` exemption), marked `S10`/`S11` `regime_only`, upgraded P1–P6 with `contradictory_evidence`/`evaluation_timestamp`/`evidence_timestamp`/`provenance`, made `adaptive_decision` canonical in `/decision` with `legacy_decision` isolated, and downgraded opposing-scenario constituent equity signals to `WATCH`.
- **Structure, Liquidity, Sweeps & Freshness**: Added `zone_freshness`, `upper > lower` zone invariant, `detectOverlappingOpposingZones()` (`CONFLICTING_OPPOSING_ZONE`), sweep-to-liquidity linking (`liquidity_id`, `touches`, non-empty `event` and `level`), per-instrument `quotes` freshness & `UNAVAILABLE` slots, separated `quote_age_seconds`/`depth_age_seconds`, and per-timeframe `freshness` + `htf_conflict_with_ltf`.
- **Telegram Validator & Event-Identity Dedupe**: Created `src/telegram_validator.ts` (`validateTelegramAlertPayload` + `buildEventIdentitySignalId`), removed 15-minute bucket duplicate re-sends, enforced `BLOCKED_VALIDATOR` auditing (including `/alerts/send-summary`), and tagged `alert_category` (`RESEARCH_EVENT`, `PAPER_LIFECYCLE`, `SYSTEM_HEALTH`).
- **Paper Simulation & Tracker Hardening**: Added idempotent `processed_lifecycle_events`, strict `TRAILED_STOP_HIT` classification (never `TARGET_HIT`), slippage/gap exit audit fields (`expected_stop_price`, `slippage_points`, `exit_reason`, `exit_quote_time`, `exit_quote_price`), separated `research_reference_price` vs `simulated_fill_price`, and persisted INR + points P&L accounting.
- **Replay, Dashboard & SmartAPI Resilience**: Prevented vacuous replay PASS on 0 bars (`audit_status: "INCOMPLETE"`), computed `max_pain_strike` & accurate `evidence_summary.unknown`, fixed Futures/Greeks/OrderFlow/MTF/Monitor/Liquidity/Signals/Replay UI field bindings in `src/dashboard.html`, added WebSocket auto-session-refresh before reconnect in `src/smartapi.ts`, and added comprehensive T01–T15 verification in `tests/master_spec_regression.test.ts`.

## v2.8.0 — Multi-Asset Integration (NIFTY 500 & MCX), Reconciliation & Operations Hardening
- **Phase 1 — Spot/Futures Isolation & Central Reconciliation**: Isolated `getIndexAnalytics()` strictly per selected asset/instrument (`SPOT`, `FUTURES`, `OPTIONS`, `EQUITY`, `COMMODITY`), added `src/reconciliation.ts` + `GET /reconciliation` tracking Spot LTP, Futures LTP, expiry, timestamp skew, valid/UNKNOWN basis, and explicit `DAILY BULLISH / INTRADAY BEARISH` conflict labeling.
- **Phase 2 — Tick Integrity & Storage Policy**: Added 11-counter tick telemetry (`GET /ticks/telemetry`), actual WS subscription mode provenance (`WS_MODE_1`/`WS_MODE_2`/`WS_MODE_3`), strict OOO/duplicate/skew rejection (`GET /ticks/rejections`), and configurable persistence intervals (`GET/POST /storage-policy`).
- **Phase 3 — NIFTY 500 Complete Universe & Breadth**: Added `src/universe_master.ts` managing all 500 active NIFTY 500 members (`PROXY` disclosure by default, `POST /universe/nifty500/import` for official NSE weights), market & sector breadth (`GET /universe/nifty500*`), 950-token subscription tiering, and strict `depth_entitlement_claimed: false`.
- **Phase 4 — MCX Commodity Market Integration**: Added `src/mcx_commodities.ts` supporting 14 MCX Bullion/Energy/Base Metals/Other contracts with multiplier/lot/tick specs, IST trading session phases (`MORNING_IST`/`US_OVERLAP_IST`/`LATE_EVENING_IST`/`CLOSED`), isolated contract analytics (`GET /commodities*`), and `causal_claim: false` cross-market metrics keeping external Brent/WTI isolated from MCX CRUDEOIL. Fixed `config/research.json` template pointer bug so full 500 stocks and 14 MCX contracts load out of the box.
- **Phase 12–15 — 18-Section Dashboard, Additive Migrations, Test Suite & Ops**: Expanded `src/dashboard.html` to 18 sections + Chart Workbench with `safeStatus()` guards preventing `undefined -> PASS`, added 13 additive SQLite tables + `schema_migrations` (`GET /db/migrations`), updated `package.json` `test` script to run all 20 suites including `tests/master_spec_regression.test.ts` and Phases 1–15 regression tests, added `package-lock.json`, and hardened `scripts/bnf-ops.mjs` + `deployment/termux/*` + `deployment/windows/*` (5 MB log rotation, Node >=22 check, storage permissions, graceful `SIGTERM`/`SIGKILL` stop, `/health` probe, and 4 GB RAM target telemetry).

### Rollback Instructions (v2.8.0)
1. **Restore SQLite safely (pre-migration or pre-update snapshot)**:
   - List snapshots in `data/backups/` (each has a `.manifest.json` SHA-256 checksum).
   - Run: `node scripts/bnf-ops.mjs stop && node scripts/bnf-ops.mjs restore data/backups/<snapshot>.sqlite` (automatically creates a `.pre-restore-*.bak` copy of the current DB before replacing it).
2. **Undo additive Phase 13 migration tables manually (if keeping current DB rows)**:
   - Existing core tables (`raw_events`, `history_candles`, `scenario_cases`, `outcome_attributions`, `lifecycle_transitions`, `active_signals`, `market_condition_library`) were never altered destructively.
   - To remove only the new v2.8.0 tables without losing historical research rows: open `data/bnf_research.sqlite` and drop `instrument_universe_master`, `nifty500_membership_history`, `sector_index_weights`, `mcx_contract_master`, `commodity_session_metadata`, `raw_tick_audit`, `tick_quality_ledger`, `subscription_coverage`, `cross_asset_sync_audit`, `feed_entitlement_status`, `engine_execution_ledger`, `telegram_regression_ledger`, and `schema_migrations`.
3. **Code rollback**:
   - Check out the prior baseline commit/branch in Git and run `npm ci && npm run build`.

## v2.8.1 — Master Execution Spec Completion & Full Persistence Pass
- **Granular WebSocket Lifecycle State Machine (`WsLifecycleMachine`)**: Enforces all 13 lifecycle states (`DISCONNECTED → CONNECTING → AUTHENTICATED → SUBSCRIBING → SUBSCRIBED → FIRST_VALID_TICK → LIVE_CONFIRMED`, plus `AUTH_FAILED`, `SUBSCRIPTION_FAILED`, `STALE`, `RECONNECTING`, `DEGRADED`, `UNKNOWN`). Blocks premature promotion before auth + subscription + first valid mapped WS tick with valid exchange timestamp, and guarantees REST snapshots can never promote state to `LIVE_CONFIRMED`.
- **Full Persistence & Startup Reload for All 8 Ledger Tables**: Added complete CRUD + startup hydration in `src/db.ts` and `src/store.ts` for `nifty500_membership_history`, `sector_index_weights`, `commodity_session_metadata`, `subscription_coverage`, `cross_asset_sync_audit`, `feed_entitlement_status`, `engine_execution_ledger`, and `telegram_regression_ledger` (exposed via `GET /db/ledgers` and included in `db.ping().counts`).
- **Scalable Queued NIFTY 500 Evaluator**: Removed the 10-stock bottleneck with cursor-based bounded batch evaluation (`runNifty500QueuedBatch`) across all 500 members, `GET /universe/nifty500/batch-status`, `POST /universe/nifty500/evaluate-batch`, `GET /stocks?scope=all|evaluated|starter`, and automatic background queue progression.
- **Security Host Binding & Gates G0–G15 Documentation**: Added `BNF_HOST` / `HOST` / `BNF_LOOPBACK_ONLY=1` configurability in `server.ts` & `.env.example`, updated `docs/ACCEPTANCE_AND_COVERAGE_REPORT.md` to cover all Gates G0–G15 and 24 deliverables, and added automated verification tests.

### Rollback Instructions (v2.8.1)
1. **Restore SQLite snapshot**: Run `node scripts/bnf-ops.mjs stop && node scripts/bnf-ops.mjs restore data/backups/<snapshot>.sqlite`.
2. **Revert code cleanly**: `git checkout v2.8.0 && npm ci && npm run build` (additive ledger rows in SQLite remain backward-compatible with v2.8.0).

## v2.8.2 — 12-Phase Integrity, Honesty & Audit Hardening Pass
- **Phase 1 — Strict 3-of-5 Evidence Policy (`src/evidence_policy.ts`, `src/scenario_evaluators.ts`)**: Removed silent effective-threshold lowering (`groupsApplicable <= 3 -> 2`); omitted/unknown evidence groups stay `MISSING`/`UNKNOWN` unless explicitly marked `NOT_SUPPORTED`, preserving `effective_threshold` and blocking insufficient/contradicted setups.
- **Phase 2 & 3 — Spot/Futures Isolation, Contract Rollover & Reconciliation (`src/store.ts`, `src/reconciliation.ts`)**: Added `resolveNearFuturesContract()` expiry-date sorting and expired-contract blocking, explicit Spot vs Futures chart/decision selection provenance (`selected_asset`, `selection_reason`), forming-day missing-previous-daily-bar checks, and intraday Spot/Futures divergence guards (`INTRADAY_SPOT_FUTURES_SKEW_EXCEEDED`).
- **Phase 4 — NIFTY 500 Weight Provenance & Validation (`src/universe_master.ts`, `src/db.ts`, `src/store.ts`)**: Explicit `OFFICIAL` / `PROXY` / `UNKNOWN` provenance classification, sum-deviation & non-positive weight validation warnings, and strict prohibition against treating `PROXY` sector weights as official NSE weights.
- **Phase 5 — MCX Holiday Calendar, Session Phases & Expiry Validation (`config/mcx_holidays_2026.json`, `src/mcx_commodities.ts`)**: Configured official 2026 MCX full-day/partial holidays and `valid_from`/`valid_until` bounds; missing/stale calendar degrades cleanly to `session_phase = "UNKNOWN"` (`is_tradable_session = false`); expired contracts (`EXPIRED`) are blocked from active tradability and mark `quote_freshness = "UNAVAILABLE"` / `feed_quality = "INVALID"`.
- **Phase 6 — Real Engine Execution Ledger (`src/store.ts`, `src/db.ts`, `src/smartapi.ts`, `server.ts`)**: Removed startup dump of unexecuted zero-count engine rows; added migration `2026-12-17-004-purge-unexecuted-engine-ledger`, separated cache hits & retries from fresh invocations, surfaced `registered_engines_count`, `executed_engines_count`, `unexecuted_engines_count`, and `failed_engines_count`, and preserved `null` `last_successful_execution` for unexecuted engines.
- **Phase 7 — SmartAPI Tick & Lifecycle Hardening (`src/smartapi.ts`, `src/types.ts`)**: Enforced null-sequence duplicate tick rejection when timestamp, price, volume, and OI match; added `reconnect_attempts` and `resubscribe_count` telemetry to `WsLifecycleMachine`; prevented premature `CONNECTED_LIVE`/`LIVE_ANALYSING` status before valid mapped WS ticks; added error handling in REST snapshot polling.
- **Phase 8 — SQLite DB Portability & Migration Verification (`src/db.ts`, `tests/phase13_15_db_api_ops.test.ts`)**: Exported `ResearchDatabase` with `BNF_DB_PATH`/custom path support, atomic migration transactions with error capture (`getLastError()`), verified fresh initialization, legacy pre-migration upgrade without data loss, and `null`/`UNKNOWN` preservation across SQLite round-trips.
- **Phase 9 — Dashboard Honesty Indicators (`src/dashboard.html`)**: Surfaced explicit selected asset & Futures expiry, 3-of-5 policy counts (`passed/required`, missing, contradicted), WS lifecycle vs REST poll timestamps, registered vs executed vs unexecuted engine counts, NIFTY 500 weight provenance/warnings, and MCX calendar/session/expired-contract badges.
- **Phase 10–12 — Full Verification**: Verified with `npm run lint` (`tsc --noEmit` exit `0`), `npm run build` (`tsc` exit `0`), and `npm test` across all test files (`116/116` tests passing, `0` failed) plus live local server probe on port `3000`.
