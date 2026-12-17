# BNF-AI Repository Baseline Audit (Phase 1)

Audit Date: 2026-12-15  
Runtime: Node.js (`node:sqlite` WAL mode), TypeScript 7, Express 5, `ws` WebSocket client.  
Execution Boundary Verification: Verified NO broker order-placement API, trade execution endpoint, or live-order button exists anywhere in `server.ts`, `src/smartapi.ts`, `src/store.ts`, or `src/dashboard.html`.

## Repository Inventory
- `server.ts`: Express read-only research API + local connection/history/greeks/risk configuration routes + static dashboard server (`GET /`).
- `src/types.ts`: Domain interfaces for `ResearchConfig`, `RawRow`, `InstrumentMeta`, `DepthSnapshot`, `SignalRecord`, `CompiledDecision`, and Blueprint contract extensions.
- `src/db.ts`: SQLite WAL database (`data/bnf_research.sqlite`) storing `raw_events` (with full Blueprint §6 metadata columns), `history_candles`, `research_events`, `depth_events`, `quarantined_records`, `active_signals`, `alert_ledger`, `config_versions`, `kv_state`, plus append-only Blueprint tables (`lifecycle_transitions`, `scenario_cases`, `outcome_attributions`, `regime_transitions`, `bar_revisions`, `provisional_discoveries`, `audit_logs`) and `db.compact()` WAL checkpoint + vacuum support.
- `src/smartapi.ts`: Angel One SmartAPI read-only authenticator (PIN + TOTP), WebSocket 2.0 collector (Spot LTP, Futures Mode 3 Depth/OI, Options strikes) with §6 sequence/method/quality metadata and `FEED`/`ALERT` lifecycle transitions (`RETRYING`), Option Greeks REST client, and Spot/Futures multi-timeframe historical sync worker (`1m`, `5m`, `15m`, `30m`, `1h`, `1D`, `1W`).
- `src/store.ts`: Stateful market research store implementing E00–E26 core analytics, 17-chart mathematical bias calculations, `compileTradeDecision`, and full E27–E36 scenario matching/attribution/calibration wiring.
- `src/dashboard.html`: Single-file read-only dark market terminal UI consuming `/decision`, `/decisions`, `/analytics`, `/candles`, `/engines`, `/signals`, `/research`, `/health`, `/system/*`, and Blueprint `/scenarios*` endpoints.

## Gaps Identified Before Blueprint Implementation & Completed Reconciliation
1. **P2 Hardening**: Added centralized secret-redacted structured logger (`src/logger.ts`), SQLite `PRAGMA integrity_check` + WAL `compact()` + validated backup/restore endpoints & ops CLI (`scripts/bnf-ops.mjs`), graceful shutdown hooks (`SIGINT`/`SIGTERM`), `audit_logs` ledger, and measured resource telemetry (`/system/resources`).
2. **E00–E26 Contracts & Lifecycle Transitions**: Added explicit append-only `lifecycle_transitions` persistence across all 7 Blueprint object types (`FEED`, `QUALITY`, `LIQUIDITY`, `SWEEP`, `ZONE`, `RESEARCH_CASE`, `ALERT`), explicit Zone 7-stage lifecycle (`CREATED/ACTIVE/TESTED/PARTIAL_MITIGATION/FULL_MITIGATION/INVALIDATED/EXPIRED` honoring `fvg_min_gap` & `ob_minimum_body`), Sweep 7-stage lifecycle, `HEALTHY/DEGRADED/INVALID/UNKNOWN` quality gating, and formal engine contracts registry (`src/engines_core.ts`).
3. **E27–E36 Extensions**: Added canonical Scenario Registry (all 10 families `A01..J12` + 6 screenshot-derived visual observations + `GET /scenarios/fixtures` tagged `SYNTHETIC`), Event Relationship Engine (`E28` rejecting `INVALID`/future events), Deterministic Matcher (`E29`), Provisional Discovery (`E30` with baseline/false-discovery review, remaining `PROVISIONAL`), Competing Hypotheses (`E31`), Regime Transition Tracker (`E32` persisted), Append-Only Outcome Attribution (`E33` with `UNRESOLVED` & `regime_tag`), Probability Calibration returning `UNKNOWN` on insufficient samples + train/val/test split rates (`E34`), and No-Lookahead Auditor including `FUTURE_CANDLE_ACCESS` & `OUTCOME_LEAKAGE` (`E35`) in `src/scenario_engine.ts`.
4. **Phase 14 Paper Simulation**: Added `src/paper_sim.ts` separating `signal_price`, `reference_entry_price`, and `simulated_fill_price` with configurable variants (`?compare=1`), explicit cost/slippage/latency/bar-open gap modeling (`gap_events_count`), and chronological `train / validation / test` out-of-sample evaluation.
5. **Phase 9 Test Suite**: Added automated acceptance & regression tests (`tests/blueprint.test.ts`) covering all 10 test layers, all 8 mandatory regression cases, §6 metadata persistence, `E08` zone thresholds, all 7 lifecycle streams, `E35` leakage detection, paper gap fills, and boundary verification.

## Open Risks & Unresolved Items
- Intermarket feeds (`GIFT NIFTY`, `USD/INR`, `DXY`, `US Yields`, `Crude Oil`), BANKNIFTY/NIFTY individual constituents, FII/DII daily cash/derivatives flows, and RBI event calendar are NOT supplied by Angel One SmartAPI and remain explicitly `UNKNOWN` / `OPEN_DECISION` per `docs/OPEN_DECISIONS.md`.
- Numeric starter thresholds in `config/research.json` (`threshold_profile: STARTER_DEFAULTS_REVIEW_REQUIRED`) are non-calibrated starter defaults and remain open decisions until out-of-sample validated on long multi-month histories.

## v2.7.2 Reconciliation Updates
- Standardized 9-field engine readiness telemetry & `execution_counts` across all 37 implemented engines (`CORE_E00_E26` + `IMPLEMENTED_EXTENSION_E27_E36`).
- Unified `/decision` canonically under the multi-scenario adaptive engine (`3-of-5` evidence policy across `S01–S15`, `S10`/`S11` marked `regime_only`, P1–P6 provenance/contradictions, legacy decision isolated).
- Added pre-send Telegram validator (`src/telegram_validator.ts`), category-separated `alert_ledger` (`RESEARCH_EVENT`, `PAPER_LIFECYCLE`, `SYSTEM_HEALTH`), and event-identity dedupe removing `bucket15` duplicate alerts.
- Hardened paper tracker (`T11–T15`) with idempotent `processed_lifecycle_events`, strict `TRAILED_STOP_HIT` exit taxonomy, slippage/gap evidence (`expected_stop_price`, `slippage_points`, `exit_reason`), and INR + points accounting.
- Hardened non-vacuous replay verification (`INCOMPLETE` on 0 bars) and aligned Overview, Monitor, Structure, Liquidity, Evidence, Signals, and Replay dashboard renderers with backend payloads.
