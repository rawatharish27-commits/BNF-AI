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
| REQ-02 | 2 Futures (price/basis, OI/dOI, price+OI regimes, VWAP, POC/VAH/VAL/HVN/LVN, calendar spread, spread/depth) | SOURCE_REQUIREMENT | E05, E10, E12, E15, E17 | `raw_events`, `depth_events`, `futures_flow` | `/analytics`, Futures & Flow View | `tests/blueprint.test.ts` (Integration, Regression) |
| REQ-03 | 3 Options Chain (CE/PE OI/vol, OI PCR, Vol PCR, ATM/ITM/OTM, OI walls, strike migration/unwinding) | SOURCE_REQUIREMENT | E00, E16 | `raw_events`, `options` | `/analytics`, `/market-data`, Options Chain View | `tests/blueprint.test.ts` (Integration) |
| REQ-04 | 4 Greeks/IV (Delta, Gamma, Theta, Vega, Rho*, IV, IV skew, ATM IV, RV; *Rho if supplied by source else UNKNOWN) | SOURCE_REQUIREMENT | E14, E16 | `greeksSnapshot`, `options` | `/market-data/greeks`, Options & Volatility Views | `tests/blueprint.test.ts` (Regression: missing Greeks stay UNKNOWN/UNAVAILABLE) |
| REQ-05 | 5 Order Flow (bid/ask traded vol/delta, CVD, footprint*, absorption*, imbalance, depth; *marked PROXY/UNKNOWN where L3/aggressor absent) | SOURCE_REQUIREMENT | E05, E11, E12, E13, E19 | `raw_events`, `depth_events` | `/analytics`, Futures Flow & Depth | `tests/blueprint.test.ts` (Regression: CVD stays PROXY, missing depth disables) |
| REQ-06 | 6 Volume/Auction (Volume profile, POC/VAH/VAL, developing POC, HVN/LVN, Initial Balance, auction balance/imbalance) | SOURCE_REQUIREMENT | E10 | `auction`, `volume_profile` | `/analytics`, `/research`, Volume Profile Chart | `tests/blueprint.test.ts` (Unit) |
| REQ-07 | 7 Volatility (ATR, RV, IV/RV spread, expansion/compression, expected move, India VIX, gap/range expansion, skew) | SOURCE_REQUIREMENT | E09, E14 | `volatility` | `/analytics`, Cross-Market & Volatility View | `tests/blueprint.test.ts` (Unit) |
| REQ-08 | 8 Multi-Timeframe (1W, 1D, 4H/1h, 30m, 15m, 5m, 3m, 1m*) | SOURCE_REQUIREMENT | E03 | `history_candles`, `mtfHistory` | `/candles`, `/decisions`, MTF Matrix | `tests/blueprint.test.ts` (E03 Bar Completeness) |
| REQ-09 | 9 Intermarket (NIFTY, BANKNIFTY, RS spread, India VIX; Constituents/GIFT NIFTY/USDINR/DXY/Crude/FII marked UNKNOWN until licensed feed added) | SOURCE_REQUIREMENT / OPEN_DECISION | E17, E18 | `cross_market`, `OPEN_DECISIONS.md` | `/analytics`, Cross-Market View | `tests/blueprint.test.ts` (Data-Truth Boundary) |
| REQ-10 | 10 Options Risk (Spread/liquidity, theta, IV crush, Gamma/Delta, expiry, breakeven, slippage/costs) | SOURCE_REQUIREMENT | E16, E22 | `riskSettings`, `options` | `/risk-settings`, `/signals`, Options View | `tests/blueprint.test.ts` (Paper Sim Cost Model) |
| REQ-11 | 11 Validation (Evidence, confirmations, contradictions, quality gates, no-trade, risk/quality, paper eval) | SOURCE_REQUIREMENT | E02, E20, E21, E34, E35 | `quality_issues`, `scenario_cases`, `paper_eval` | `/quality`, `/scenarios`, `/scenarios/paper-eval` | `tests/blueprint.test.ts` (Data Quality & No-Lookahead) |
| REQ-12 | 12–14 Schema/Limits/Priority (Typed timestamped records, source/freshness/missing flags, original P1–P5) | SOURCE_REQUIREMENT | E00–E03, E23, E26 | `raw_events`, `lifecycle_transitions` | `/health`, `/verify`, `/scenarios` | `tests/blueprint.test.ts` (All Layers) |

---

## Engine Catalogue Traceability (E00–E26 Core + E27–E36 Extensions)

| ID | Engine | Tag | Responsibility & Contract |
|---|---|---|---|
| E00–E03 | Data Foundation (P1) | ARCHITECTURE_DETAIL | `E00` Instrument Registry (expiry/rollover/isolation), `E01` Ingestion/Normalization, `E02` Data Quality/Sync (`HEALTHY/DEGRADED/INVALID/UNKNOWN`), `E03` Independent MTF Bars |
| E04–E10 | Price, Liquidity & Auction (P3) | ARCHITECTURE_DETAIL | `E04` Liquidity Refs (`EQH/EQL`, `BSL/SSL`, `PDH/PDL`, `OR`), `E05` Liquidity Depth, `E06` Sweep Research lifecycle, `E07` Market Structure (`BOS/CHoCH`), `E08` FVG/OB Lifecycle, `E09` Displacement, `E10` Auction Profile (`PROXY`) |
| E11–E18 | Flow, Positioning & Context (P2/P4/P5) | ARCHITECTURE_DETAIL | `E11` Order Flow (method-labeled), `E12` Microstructure, `E13` Market Impact (descriptive only), `E14` Volatility/Regime, `E15` Futures Positioning, `E16` Options Context, `E17` Cross-Market, `E18` Session/Event |
| E19–E26 | Behaviour, Families & Operations | ARCHITECTURE_DETAIL | `E19` Behaviour Hypotheses, `E20` Evidence Governance, `E21` 4 Research Families, `E22` Append-Only Lifecycle & Alerts, `E23` Candle Attribution, `E24` Read-Only API/UI, `E25` Deterministic Replay, `E26` SQLite Audit/Backup/Redacted Logs |
| E27–E32 | Scenario Intelligence Extensions | PROPOSED_EXTENSION | `E27` Scenario Registry (10 families + 6 screenshot obs), `E28` Event Relationship Engine, `E29` Deterministic Matcher, `E30` Provisional Discovery, `E31` Scenario Competition, `E32` Regime Transitions |
| E33–E36 | Outcome, Calibration & Audit Extensions | PROPOSED_EXTENSION | `E33` Append-Only Outcome Attribution, `E34` Probability Calibration (`UNKNOWN` if small sample), `E35` No-Lookahead Auditor, `E36` Scenario Dashboard & Paper Eval |

---

## Standard Lifecycle State Machines (Blueprint §6)
- **Feed**: `STARTING -> CONNECTED -> DEGRADED -> DISCONNECTED -> RECOVERING`
- **Quality**: `HEALTHY / DEGRADED / INVALID / UNKNOWN`
- **Liquidity**: `ACTIVE / INTERACTED / CONSUMED / EXPIRED / INVALID`
- **Sweep**: `CANDIDATE / BREACH_OBSERVED / RECLAIM_OR_REJECTION / RESOLVED / FAILED / EXPIRED / UNRESOLVED`
- **Zone (FVG/OB)**: `CREATED / ACTIVE / TESTED / PARTIAL_MITIGATION / FULL_MITIGATION / INVALIDATED / EXPIRED`
- **Research Case**: `WATCH / OBSERVED / CONFIRMED-AS-RESEARCH / INVALIDATED / EXPIRED / DATA_WARNING`
- **Alert**: `PENDING / SENT / FAILED / RETRYING / SUPPRESSED_DUPLICATE`
