# BNF-AI Requirements Traceability Matrix (Phase 0 Freeze)

Source-of-truth baseline:
1. `BNF_AI_NIFTY_BANKNIFTY_FO_Analysis_Checklist_dc9bea13.pdf` (Sections 1–14)
2. `BNF_Agent_Final_System_Architecture_and_Implementation_Plan_de6c3f57.pdf` (E00–E26, P1–P5)
3. `BNF_AI_Master_Development_Blueprint_8dc3c1e0.pdf` (Phases 0–15, E27–E36 extensions, 10 Scenario Families, 6 Screenshot Observations)

## Non-Negotiable Product & Data-Truth Boundaries
- **Execution Boundary**: Read-only market research, event intelligence, scenario classification, deterministic replay, and paper simulation only. Zero broker order placement, execution endpoints, or trade-control buttons.
- **Stream Separation**: Spot Index, Futures Contract, and Options Contracts keep isolated IDs, schemas, OHLC bars, stores, and provenance. Spot never inherits Futures depth, volume, or OI.
- **Evidence Taxonomy**: Every claim/output must carry `OBSERVED`, `DERIVED`, `PROXY`, `HYPOTHESIS`, or `UNKNOWN`.
- **Priority Separation**: Original implementation priorities **P1–P5** (Data Foundation -> OI/Greeks/IV -> Structure/Liquidity -> Order Flow -> Intermarket/Volatility/Risk) are strictly distinguished from the dashboard's 6-pillar strategy consensus labels.

---

## Traceability Matrix: Checklist Sections 1–14

| Req ID | Checklist Section | Tag | Engine(s) | Schema / Store | API / UI | Test Coverage |
|---|---|---|---|---|---|---|
| REQ-01 | 1 Market Structure (HH/HL/LH/LL, BOS/CHoCH, swings, sweeps, EQH/EQL, displacement, FVG, OB, premium/discount, PDH/PDL, OR, gap) | SOURCE_REQUIREMENT | E04, E06, E07, E08, E09 | `research_events`, `structure` | `/analytics`, `/research`, Price & Structure Charts | `tests/blueprint.test.ts` (Unit, Regression) |
| REQ-02 | 2 Futures (price/basis, OI/dOI, price+OI regimes, VWAP, POC/VAH/VAL/HVN/LVN, calendar spread near/next, spread/depth) | SOURCE_REQUIREMENT | E05, E10, E12, E15, E17 | `raw_events`, `depth_events`, `futures_flow` | `/analytics`, `/history/sync?scope=FUTURES`, Futures & Flow View | `tests/blueprint.test.ts` (Integration, Regression) |
| REQ-03 | 3 Options Chain (CE/PE OI/vol, OI PCR, Vol PCR, ATM/ITM/OTM, OI walls, strike migration/unwinding, ATM±2 historical candles) | SOURCE_REQUIREMENT | E00, E16 | `raw_events`, `history_candles`, `options` | `/analytics`, `/market-data/greeks`, `/history/sync?scope=OPTIONS`, Options & Greeks View | `tests/blueprint.test.ts` (Integration) |
| REQ-04 | 4 Greeks/IV (Delta, Gamma, Theta, Vega, Rho*, IV, IV skew, ATM IV, RV; *Rho if supplied by source else UNKNOWN) | SOURCE_REQUIREMENT | E14, E16 | `greeksSnapshot`, `options` | `/market-data/greeks`, Options & Volatility Views | `tests/blueprint.test.ts` (Regression: missing Greeks stay UNKNOWN/UNAVAILABLE) |
| REQ-05 | 5 Order Flow (bid/ask traded vol/delta, CVD, footprint*, absorption*, imbalance, depth additions/cancellations; *marked PROXY/UNKNOWN where L3/aggressor absent) | SOURCE_REQUIREMENT | E05, E11, E12, E13, E19 | `raw_events`, `depth_events` | `/analytics`, Futures Flow & Depth | `tests/blueprint.test.ts` (Regression: CVD stays PROXY, E05 multi-level depth diffs) |
| REQ-06 | 6 Volume/Auction (Volume profile, POC/VAH/VAL, developing POC series, HVN/LVN, Initial Balance, auction balance/imbalance) | SOURCE_REQUIREMENT | E10 | `auction`, `volume_profile` | `/analytics`, `/research`, Volume Profile & Developing POC | `tests/blueprint.test.ts` (Unit) |
| REQ-07 | 7 Volatility (ATR, RV, IV/RV spread, expansion/compression, expected move, India VIX, gap/range expansion, skew) | SOURCE_REQUIREMENT | E09, E14 | `volatility` | `/analytics`, Cross-Market & Volatility View | `tests/blueprint.test.ts` (Unit) |
| REQ-08 | 8 Multi-Timeframe (1W, 1D, 4H/1h, 30m, 15m, 5m, 3m, 1m across Spot, Near/Next Futures, ATM±2 Options, 10 NSE Equities) | SOURCE_REQUIREMENT | E03 | `history_candles`, `mtfHistory`, `bar_revisions` | `/candles`, `/history/catalog`, `/decisions`, MTF Matrix | `tests/blueprint.test.ts` (E03 Bar Completeness & EQUITY Isolation) |
| REQ-09 | 9 Intermarket (NIFTY, BANKNIFTY, RS spread, India VIX, 10 NSE Constituent Equities w/ STARTER_WEIGHT_APPROX; GIFT NIFTY/USDINR/DXY/Crude/FII marked UNKNOWN) | SOURCE_REQUIREMENT / OPEN_DECISION | E17, E18 | `cross_market`, `OPEN_DECISIONS.md` | `/stocks`, `/stocks/sync`, `/analytics`, Stocks & Intermarket View | `tests/blueprint.test.ts` (Constituent Breadth & Data-Truth Boundary) |
| REQ-10 | 10 Options Risk (Spread/liquidity, theta, IV crush, Gamma/Delta, expiry, cost-adjusted breakeven, slippage/costs) | SOURCE_REQUIREMENT | E16, E22 | `riskSettings`, `options`, `options_risk` | `/risk-settings`, `/signals`, `/scenarios`, Options View | `tests/blueprint.test.ts` (Paper Sim Cost & Gap Model) |
| REQ-11 | 11 Validation (Evidence, confirmations, contradictions, quality gates, no-trade, risk/quality, saved paper backtests & portable benchmark library) | SOURCE_REQUIREMENT | E02, E20, E21, E34, E35 | `quality_issues`, `scenario_cases`, `outcome_attributions`, `backtest_runs`, `market_condition_library` | `/quality`, `/strategy/run`, `/strategy/runs`, `/library/conditions`, `/scenarios/provisional/review` | `tests/blueprint.test.ts` (Strategy DB, Benchmark Pack & No-Lookahead) |
| REQ-12 | 12–14 Schema/Limits/Priority (Typed timestamped §6 records, editable versioned config, source/freshness/missing flags, original P1–P5) | SOURCE_REQUIREMENT | E00–E03, E23, E26 | `raw_events`, `lifecycle_transitions`, `regime_transitions`, `provisional_discoveries`, `audit_logs`, `kv_state` | `/health`, `/config`, `/verify`, `/scenarios`, `/system/compact` | `tests/blueprint.test.ts` (All Layers) |

---

## Engine Catalogue Traceability (E00–E26 Core + E27–E36 Extensions)

| ID | Engine | Tag | Responsibility & Contract |
|---|---|---|---|
| E00–E03 | Data Foundation (P1) | ARCHITECTURE_DETAIL | `E00` Instrument Registry (expiry/rollover/isolation), `E01` Ingestion/Normalization, `E02` Data Quality/Sync (`HEALTHY/DEGRADED/INVALID/UNKNOWN`), `E03` Independent MTF Bars |
| E04–E10 | Price, Liquidity & Auction (P3) | ARCHITECTURE_DETAIL | `E04` Liquidity Refs (`EQH/EQL`, `BSL/SSL`, `PDH/PDL`, `OR`), `E05` Liquidity Depth, `E06` Sweep Research lifecycle, `E07` Market Structure (`BOS/CHoCH`), `E08` FVG/OB Lifecycle, `E09` Displacement, `E10` Auction Profile (`PROXY`) |
| E11–E18 | Flow, Positioning & Context (P2/P4/P5) | ARCHITECTURE_DETAIL | `E11` Order Flow (method-labeled), `E12` Microstructure, `E13` Market Impact (descriptive only), `E14` Volatility/Regime, `E15` Futures Positioning, `E16` Options Context, `E17` Cross-Market, `E18` Session/Event |
| E19–E26 | Behaviour, Families & Operations | ARCHITECTURE_DETAIL | `E19` Behaviour Hypotheses, `E20` Evidence Governance, `E21` 4 Research Families, `E22` Append-Only Lifecycle & Alerts, `E23` Candle Attribution, `E24` Read-Only API/UI, `E25` Deterministic Replay, `E26` SQLite Audit/Backup/Redacted Logs |
| E27–E32 | Scenario Intelligence Extensions | IMPLEMENTED_EXTENSION | `E27` Scenario Registry (96 measurable IDs across 10 families + 6 `VIS_*` reconciliations), `E28` Event Relationship Engine, `E29` Deterministic Matcher, `E30` Provisional Discovery (never auto-promoted), `E31` Scenario Competition, `E32` Regime Transitions |
| E33–E36 | Outcome, Calibration & Audit Extensions | IMPLEMENTED_EXTENSION | `E33` Append-Only Outcome Attribution (scenario-isolated), `E34` Probability Calibration (`UNKNOWN` if small sample), `E35` No-Lookahead Auditor (incl. HTF causal filtering), `E36` Scenario Dashboard & Paper Eval (sensitivity + benchmarks) |

---

## Standard Lifecycle State Machines (Blueprint §6)
- **Feed**: `STARTING -> CONNECTED -> DEGRADED -> DISCONNECTED -> RECOVERING`
- **Quality**: `HEALTHY / DEGRADED / INVALID / UNKNOWN`
- **Liquidity**: `ACTIVE / INTERACTED / CONSUMED / EXPIRED / INVALID`
- **Sweep**: `CANDIDATE / BREACH_OBSERVED / RECLAIM_OR_REJECTION / RESOLVED / FAILED / EXPIRED / UNRESOLVED`
- **Zone (FVG/OB)**: `CREATED / ACTIVE / TESTED / PARTIAL_MITIGATION / FULL_MITIGATION / INVALIDATED / EXPIRED`
- **Research Case**: `WATCH / OBSERVED / CONFIRMED-AS-RESEARCH / INVALIDATED / EXPIRED / DATA_WARNING`
- **Alert**: `PENDING / SENT / FAILED / RETRYING / SUPPRESSED_DUPLICATE / BLOCKED_VALIDATOR` (categorized as `RESEARCH_EVENT`, `PAPER_LIFECYCLE`, or `SYSTEM_HEALTH`)

## Canonical Engine & Validator Policies (v2.7.2)
- `src/evidence_policy.ts`: Explicit 3-of-5 evidence rules per `S01–S15` (`SPOT` exempt from missing `E5` order flow/depth).
- `src/telegram_validator.ts`: Pre-send guard blocking zero-lot/unsized signals, directional contradictions (`BUY` vs bearish structure / `SELL` vs bullish structure), unacknowledged competing scenario conflicts, missing option expiry/token/spread checks, invalidated zone claims, and `UNKNOWN%` / false `LIVE` leakage.
- `tests/master_spec_regression.test.ts`: Automated verification of Phases 1–18 including T01–T15 regression scenarios.
