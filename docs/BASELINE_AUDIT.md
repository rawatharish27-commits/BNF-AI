# BNF-AI Repository Baseline Audit (Phase 1)

Audit Date: 2026-12-15  
Runtime: Node.js (`node:sqlite` WAL mode), TypeScript 7, Express 5, `ws` WebSocket client.  
Execution Boundary Verification: Verified NO broker order-placement API, trade execution endpoint, or live-order button exists anywhere in `server.ts`, `src/smartapi.ts`, `src/store.ts`, or `src/dashboard.html`.

## Repository Inventory
- `server.ts`: Express read-only research API + local connection/history/greeks/risk configuration routes + static dashboard server (`GET /`).
- `src/types.ts`: Domain interfaces for `ResearchConfig`, `RawRow`, `InstrumentMeta`, `DepthSnapshot`, `SignalRecord`, `CompiledDecision`, and Blueprint contract extensions.
- `src/db.ts`: SQLite WAL database (`data/bnf_research.sqlite`) storing `raw_events`, `history_candles`, `research_events`, `depth_events`, `active_signals`, `config_versions`, `kv_state`, plus additive append-only Blueprint tables (`lifecycle_transitions`, `scenario_cases`, `outcome_attributions`, `audit_logs`).
- `src/smartapi.ts`: Angel One SmartAPI read-only authenticator (PIN + TOTP), WebSocket 2.0 collector (Spot LTP, Futures Mode 3 Depth/OI, Options strikes), Option Greeks REST client, and 7-TF historical sync worker.
- `src/store.ts`: Stateful market research store implementing E00–E26 core analytics, 17-chart mathematical bias calculations, and `compileTradeDecision`.
- `src/dashboard.html`: Single-file read-only dark market terminal UI consuming `/decision`, `/decisions`, `/analytics`, `/candles`, `/engines`, `/signals`, `/research`, `/health`, and Blueprint `/scenarios` endpoints.

## Gaps Identified Before Blueprint Implementation & Minimal Additive Plan
1. **P2 Hardening**: Needed centralized secret-redacted structured logger (`src/logger.ts`), SQLite `PRAGMA integrity_check` + validated backup/restore endpoints & ops CLI (`scripts/bnf-ops.mjs`), graceful shutdown hooks (`SIGINT`/`SIGTERM`), and measured resource telemetry (`/system/resources`).
2. **E00–E26 Contracts & Lifecycle Transitions**: Needed explicit append-only `lifecycle_transitions` persistence, explicit Zone 7-stage lifecycle (`CREATED/ACTIVE/TESTED/PARTIAL_MITIGATION/FULL_MITIGATION/INVALIDATED/EXPIRED`), Sweep 7-stage lifecycle, `HEALTHY/DEGRADED/INVALID/UNKNOWN` quality gating, and formal engine contracts registry (`src/engines_core.ts`).
3. **E27–E36 Extensions**: Needed canonical Scenario Registry (all 10 families `A01..J12` + 6 screenshot-derived visual observations), Event Relationship Engine (`E28`), Deterministic Matcher (`E29`), Provisional Discovery (`E30`), Competing Hypotheses (`E31`), Regime Transition Tracker (`E32`), Append-Only Outcome Attribution (`E33`), Probability Calibration returning `UNKNOWN` on insufficient samples (`E34`), and No-Lookahead Auditor (`E35`) in `src/scenario_engine.ts`.
4. **Phase 14 Paper Simulation**: Needed `src/paper_sim.ts` separating `signal_price`, `reference_entry_price`, and `simulated_fill_price` with configurable variants, explicit cost/slippage/latency/gap assumptions, and chronological `train / validation / test` out-of-sample evaluation.
5. **Phase 9 Test Suite**: Needed automated acceptance & regression tests (`tests/blueprint.test.ts`) covering all 10 test layers and all 8 mandatory regression cases.

## Open Risks & Unresolved Items
- Intermarket feeds (`GIFT NIFTY`, `USD/INR`, `DXY`, `US Yields`, `Crude Oil`), BANKNIFTY/NIFTY individual constituents, FII/DII daily cash/derivatives flows, and RBI event calendar are NOT supplied by Angel One SmartAPI and remain explicitly `UNKNOWN` / `OPEN_DECISION` per `docs/OPEN_DECISIONS.md`.
- Numeric starter thresholds in `config/research.json` (`threshold_profile: STARTER_DEFAULTS_REVIEW_REQUIRED`) are non-calibrated starter defaults and remain open decisions until out-of-sample validated on long multi-month histories.
