# BNF-AI — Read-Only Market Research & Scenario Intelligence Terminal

A modular, SQLite-first (`node:sqlite` WAL), deterministic **NIFTY & BANKNIFTY F&O market-research, event-intelligence, and paper-simulation** platform built strictly according to:
- `BNF_AI_NIFTY_BANKNIFTY_FO_Analysis_Checklist_dc9bea13.pdf` (Sections 1–14)
- `BNF_Agent_Final_System_Architecture_and_Implementation_Plan_de6c3f57.pdf` (E00–E26, P1–P5)
- `BNF_AI_Master_Development_Blueprint_8dc3c1e0.pdf` (Phases 0–15, E27–E36, Scenarios A01–J12 & 6 Visual Observations)

> **Non-Negotiable Boundaries**:
> - **Read-Only Research Only**: Zero broker order-placement APIs, live execution, or trade-control UI (`order_execution: false`).
> - **Stream Isolation**: Spot Index, Futures Contract, and Options Contracts maintain separate IDs, schemas, OHLC bars, and provenance. Spot never inherits Futures volume, bid/ask, depth, or OI.
> - **Evidence Taxonomy**: `OBSERVED`, `DERIVED`, `PROXY`, `HYPOTHESIS`, and `UNKNOWN` remain strictly separated. Missing/stale data stays `UNKNOWN` and blocks dependent analytics instead of fabricating synthetic values.
> - **Priority Separation**: Original implementation priorities **P1–P5** (`P1 Data -> P2 OI/Greeks/IV -> P3 Structure/Liquidity -> P4 Order Flow -> P5 Intermarket/Volatility/Risk`) are separate from the 6-pillar research verdict display.

---

## Master Blueprint Implementation TODO Tracker

### Phase 0 & Phase 1 — Requirements Freeze & Repository Audit
- [x] `P0-01` Requirements traceability matrix mapping Checklist §1–14, E00–E26, E27–E36, Lifecycles (`docs/REQUIREMENTS_TRACEABILITY.md`)
- [x] `P0-02` Explicit `OPEN_DECISIONS.md` register covering all 14 uncalibrated numeric/source items (`docs/OPEN_DECISIONS.md`)
- [x] `P1-01` Baseline repository audit (`docs/BASELINE_AUDIT.md`) & additive `CHANGELOG.md` (`v2.7.0`)
- [x] `P1-02` Updated `README.md` with TypeScript/Node architecture & live Blueprint TODO tracker

### Phase 2 — Lightweight Foundation
- [x] `P2-01` Validated config loader with SHA-256 versioning (`loadConfig`, `config_versions` SQLite table)
- [x] `P2-02` Secret-redacted, bounded, rotating structured logs (`src/logger.ts`, `logs/bnf_terminal.log`)
- [x] `P2-03` SQLite WAL storage + additive Blueprint tables (`lifecycle_transitions`, `scenario_cases`, `outcome_attributions`)
- [x] `P2-04` Backup (`VACUUM INTO` + SHA-256 manifest), validated restore (`PRAGMA integrity_check` + `.bak`), `/health` & `/system/*`
- [x] `P2-05` Graceful shutdown (`SIGINT`/`SIGTERM` flushing SQLite WAL & closing SmartAPI WebSocket)
- [x] `P2-06` Bounded queue limits + disk/memory watermark monitoring exposed in `/system/resources`

### Phase 3–6 — Core Data Foundation (`E00–E03`)
- [x] `P3-01` `E00` Instrument Registry: Spot/Futures/Options identity isolation, expiry & rollover checks, wrong-contract rejection
- [x] `P4-01` `E01` Dedicated quarantine store (`quarantined_records` table/buffer) for malformed records + per-stream capability matrix
- [x] `P5-01` `E02` Data Quality Gate: independent quote/depth age, gaps, duplicates, out-of-order, invalid OHLC, skew, Spot contamination check, dependency blocking
- [x] `P6-01` `E03` Independent Spot & Futures bars including **`1m` and `4h`** alongside `3m/5m/15m/30m/1h/1D/1W`, with `FORMING | CONFIRMED_CLOSED` completeness flag, `source_event_ranges`, and late-arrival `BarRevisionEvent`

### Phase 7 — Price, Liquidity & Auction (`E04–E10`)
- [x] `P7-01` `E04` Separate `LiquidityLevel` objects (`ACTIVE | INTERACTED | CONSUMED | EXPIRED | INVALID`) distinct from Sweep events
- [x] `P7-02` `E05` Displayed depth concentration + replenishment, withdrawal, persistence & recovery tracking (strictly disabled if depth missing)
- [x] `P7-03` `E06` 7-stage Sweep lifecycle (`CANDIDATE -> BREACH_OBSERVED -> RECLAIM_OR_REJECTION -> RESOLVED | FAILED | EXPIRED | UNRESOLVED`)
- [x] `P7-04` `E07` Confirmed pivot HH/HL/LH/LL, BOS/CHoCH & protected swing tracking (delayed confirmation, zero lookahead)
- [x] `P7-05` `E08` Separate FVG and OB lifecycle objects with source candle IDs and persisted `lifecycle_transitions`
- [x] `P7-06` `E09` Displacement (`>1.5x ATR20` starter default) & price progression vs activity/volatility
- [x] `P7-07` `E10` Auction Context with POC/VAH/VAL/HVN/LVN, **Developing POC**, **Initial Balance (IB 09:15–10:15 IST)** & **Failed Auction** hypothesis (`PROXY` labeled)

### Phase 8 — Flow, Positioning & Context (`E11–E18`)
- [x] `P8-01` `E11` Futures Order Flow with explicit trade-side method (`SOURCE_PROVIDED | DERIVED | PROXY | UNKNOWN`)
- [x] `P8-02` `E12` Microstructure (spread, bid/ask quote imbalance, depth availability check)
- [x] `P8-03` `E13` Descriptive Market Impact records (`activity vs price progression` per window, explicitly non-causal)
- [x] `P8-04` `E14` Volatility & Regime (`ATR`, `RV`, `IV-RV`, `India VIX`, **Options-implied Expected Move** when ATM IV available else `UNKNOWN`)
- [x] `P8-05` `E15` Futures OI, ΔOI, price+OI regime, basis & calendar spread (zero participant identity claims)
- [x] `P8-06` `E16` + Checklist §10 Options Risk metrics (`Strike Distance / Breakeven`, `IV Crush Risk`, `Expiry Proximity`, `Gamma/Delta Exposure`, `Theta Decay`, `Spread`)
- [x] `P8-07` `E17` & `E18` Synchronized BANKNIFTY–NIFTY RS, IST session & NSE 2026 holidays (unconfigured macro feeds marked `UNKNOWN`)

### Phase 9–10 — Behaviour, Evidence, Core Families & Operations (`E19–E26`)
- [x] `P9-01` `E19` Explicit Behaviour Hypotheses (`urgency`, `hesitation`, `absorption-like`, `failed-progression`, `trapped-position`) separated from observable facts
- [x] `P9-02` `E20` Evidence Taxonomy (`OBSERVED / DERIVED / PROXY / HYPOTHESIS / UNKNOWN`) & contradiction bundles
- [x] `P10-01` `E21` 4 independent Research Families (`Bullish/Bearish Reversal & Continuation` + `TIMEFRAME_CONFLICT` / `UNRESOLVED`)
- [x] `P10-02` `E22` Full Alert Ledger & Lifecycle (`PENDING | SENT | FAILED | RETRYING | SUPPRESSED_DUPLICATE`) + operator **Pause Alerts** toggle
- [x] `P10-03` `E23` Explicit Candle/Event Attribution records linking labels to source candle IDs + all 5 timestamps (`event`, `receive`, `detection`, `recording`, `confirmation`)
- [x] `P10-04` `E24` Read-only API & HTML Terminal (`order_execution: false`)
- [x] `P10-05` `E25` Deterministic dual-run replay + **Version Comparison** (`cfgA vs cfgB` on identical dataset)
- [x] `P10-06` `E26` Exportable replay dataset bundles with SHA-256 manifest & checksum

### Phase 11–13 — Scenario Intelligence (`E27–E36`)
- [x] `P11-01` `E27` Complete canonical **10-Family Scenario Registry (`A01–A04`, `B01–B10`, `C01–C08`, `D01–D09`, `E01–E10`, `F01–F09`, `G01–G14`, `H01–H10`, `I01–I10`, `J01–J12` = 96 definitions)** + **6 Screenshot Visual Observations** + test fixtures per family
- [x] `P12-01` `E28` Event Relationship Engine (`dt_seconds`, `bars_apart`, `price_distance`, chronological validation)
- [x] `P12-02` `E29` Deterministic Scenario Matcher (`supporting`, `contradictory`, `missing`, invalidation refs)
- [x] `P12-03` `E30` Provisional Pattern Discovery + holdout validation check (strictly `PROVISIONAL` until reviewed/validated)
- [x] `P12-04` `E31` Scenario Competition preserving simultaneous hypotheses side-by-side
- [x] `P12-05` `E32` Regime Transitions append-only tracker (supports multiple transitions per session)
- [x] `P13-01` `E33` Outcome Attribution (`MFE / MAE / forward return`) append-only without rewriting original evidence
- [x] `P13-02` `E34` Probability Calibration with 95% Wilson interval (returns `UNKNOWN` if sample `< 10`)
- [x] `P13-03` `E35` No-Lookahead Auditor (pivot delay, chronology, no-backdating, prefix invariance)
- [x] `P13-04` `E36` Scenario Dashboard showing full `E00–E36` telemetry, quarantine, capability matrix, E13/E19, alerts, version compare & replay bundles

### Phase 14 & Phase 15 — Paper Simulation, Packaging & Verification
- [x] `P14-01` Chronological Paper Simulation (`CLOSE_CONFIRMATION`, `RETEST_ZONE`, `ZONE_RESPONSE`) separating `signal_price`, `reference_entry_price`, `simulated_fill_price` with spread/fees/slippage/latency & Train/Validation/Test splits
- [x] `P15-01` Cross-platform one-command ops & launchers (`scripts/bnf-ops.mjs` `install/start/stop/status/backup/restore/update/cleanup/replay/benchmark`, `ONE-CLICK.sh`, `deployment/termux/*`, `deployment/windows/*`, `START-BNF-AI.bat`)
- [x] `P15-02` Expanded automated acceptance & regression tests (`tests/blueprint.test.ts`, 16/16 passing) verifying every new requirement + synthetic demo labeling (`SYNTHETIC`) + measured resource benchmarks

---

## Quick Start (Node.js 22+ & TypeScript)

```bash
# Install dependencies & verify environment
npm install

# Start read-only research terminal (port 3000)
npm run dev

# Run full Blueprint acceptance & regression suite
npm test

# Operations CLI (status | backup | restore <path> | replay | benchmark | cleanup)
npm run ops -- status
npm run ops -- benchmark
```

- **Windows**: Double-click `START-BNF-AI.bat` or run `powershell -ExecutionPolicy Bypass -File .\deployment\windows\run.ps1`
- **Android Termux / Linux**: Run `bash ONE-CLICK.sh` or `bash deployment/termux/run.sh`

## Key Read-Only API Endpoints
- `GET /health`, `GET /quality`, `GET /engines`, `GET /summary`, `GET /verify`
- `GET /decision`, `GET /decisions`, `GET /analytics`, `GET /candles`, `GET /research`, `GET /signals`
- `GET /scenarios`, `GET /scenarios/paper-eval`, `GET /scenarios/replay` (`?compare=1`)
- `GET /system/resources`, `GET /system/logs`, `POST /system/backup`, `POST /system/restore`, `POST /alerts/pause`, `POST /exports/bundle`

> No broker order placement, modification, or live execution endpoint exists anywhere in this application.
