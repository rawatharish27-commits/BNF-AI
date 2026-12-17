# BNF-AI Master Requirements Specification (`MASTER_REQUIREMENTS.md`)

**Status:** FROZEN BASELINE (`v2.9.0` / Blueprint Aligned)  
**Product Boundary:** Strictly read-only market research, event intelligence, deterministic replay, and paper simulation (`order_execution: false`). Zero broker order placement, modification, cancellation, or live trade-control UI is permitted.

---

## 1. Source of Truth Documents
1. `public/assets/aistudio/BNF_AI_Master_Development_Blueprint_8dc3c1e0.pdf` (Phases 0–15, E00–E26 Core, E27–E36 Extensions, Scenario Families A–J, 15 Regression Guards)
2. `public/assets/aistudio/BNF_Agent_Final_System_Architecture_and_Implementation_Plan_de6c3f57.pdf` (E00–E26 Engine Responsibilities, P1–P5 Build Priorities, Local SQLite Architecture)
3. `public/assets/aistudio/BNF_AI_NIFTY_BANKNIFTY_FO_Analysis_Checklist_dc9bea13.pdf` (Sections 1–14 F&O Analysis Checklist)

---

## 2. Architectural Distinctions (Non-Negotiable)
1. **Core vs Extension Engines**:
   - `E00–E26`: Core data foundation, market structure, flow, positioning, intermarket, behaviour, evidence governance, 4-family classification, lifecycle, replay, dashboard, and storage/ops engines.
   - `E27–E36`: Scenario intelligence, relationship graph, deterministic matcher, provisional discovery (`PROVISIONAL` only, never auto-promoted), competition, regime transitions, outcome attribution, probability calibration, no-lookahead auditor, and scenario dashboard.
2. **Four Core Research Families vs Ten Scenario Families (`A–J`)**:
   - **4 Research Families**: `Bullish Reversal`, `Bearish Reversal`, `Bullish Continuation`, `Bearish Continuation`.
   - **10 Scenario Families (`A–J`)**: `A` Trend (`A01–A04`), `B` Liquidity (`B01–B10`), `C` Reversal (`C01–C08`), `D` Continuation (`D01–D09`), `E` Range/Auction (`E01–E10`), `F` Displacement (`F01–F09`), `G` Flow/Positioning (`G01–G14`), `H` Options/Volatility (`H01–H10`), `I` Intermarket/Session (`I01–I10`), `J` Failure/Special (`J01–J12`) + `VIS_01–VIS_06` visual observations.
3. **Original P1–P5 Build Priorities** (Distinct from Strategy Evidence Pillars):
   - `P1`: Live Spot + Futures + Options data foundation
   - `P2`: OI + Greeks + IV
   - `P3`: Market structure + liquidity
   - `P4`: Order flow + footprint + delta
   - `P5`: Intermarket + volatility + risk
4. **No-Invention & Honesty Boundaries**:
   - Never fabricate market data, provider fields, institutional identities, hidden liquidity, aggressor side, Greeks (`Rho`), or profitability claims.
   - Never collapse `UNKNOWN` into `0` or `false`, never treat `PROXY` as `OBSERVED`, never equate evidence completeness with outcome probability.
   - Never claim LIVE status when SmartAPI WebSocket credentials/ticks are unconfigured or stale.

---

## 3. Master Requirements Catalog (`REQ-DATA` .. `REQ-OPS`)

| Req ID | Group | Classification | Requirement Summary | Primary Engine(s) |
|---|---|---|---|---|
| `REQ-DATA-01` | `REQ-DATA` | `SOURCE_REQUIREMENT` | Strict separation of Spot, Futures, Options, Equity, and Commodity streams; Spot never inherits Futures depth/volume/OI. | `E00`, `E01` |
| `REQ-DATA-02` | `REQ-DATA` | `SOURCE_REQUIREMENT` | Unique instrument registry with exchange, token, underlying, active expiry, strike, CE/PE, lot/tick size, and rollover isolation. | `E00` |
| `REQ-DATA-03` | `REQ-DATA` | `ARCHITECTURE_DETAIL` | Normalized record schema preserving `event_id`, `source`, `raw_ref`, `instrument_id`, `event_time`, `receive_time`, `sequence`, `timezone`, `method`, `quality`, `schema_version`. | `E01` |
| `REQ-DATA-04` | `REQ-DATA` | `SOURCE_REQUIREMENT` | Central quality & sync gate (`HEALTHY / DEGRADED / INVALID / UNKNOWN`) detecting stale quote/depth/OI, duplicates, OOO, gaps, invalid OHLC, skew, wrong expiry, and incomplete candles. | `E02` |
| `REQ-DATA-05` | `REQ-DATA` | `ARCHITECTURE_DETAIL` | Source capability register documenting provider entitlements, depth levels, trade-side method, OI/Greeks/macro/calendar availability; missing capabilities stay `UNKNOWN`/`NOT_IMPLEMENTED`. | `E00`, `E01`, `E24` |
| `REQ-MKT-01` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §1 Market Structure: HH/HL/LH/LL, internal/external BOS/CHoCH, swings, EQH/EQL, BSL/SSL, FVG/OB, premium/discount, PDH/PDL, OR, gaps. | `E04`, `E06`, `E07`, `E08`, `E09` |
| `REQ-MKT-02` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §2 Futures: price, basis, OI, dOI, price+OI regimes, VWAP, profile, near/next rollover spread, L1–L5 spread/depth. | `E05`, `E10`, `E12`, `E15`, `E17` |
| `REQ-MKT-03` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §3 Options Chain: CE/PE OI, change OI, volume, OI/Vol PCR, ATM/ITM/OTM moneyness, OI walls, unwinding, strike migration. | `E00`, `E16` |
| `REQ-MKT-04` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §4 Greeks & IV: Delta, Gamma, Theta, Vega, Rho (`UNKNOWN` when unprovided), IV, IV percentile/skew, ATM IV vs RV. | `E14`, `E16` |
| `REQ-MKT-05` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §5 Order Flow: bid/ask volume, delta/CVD (`PROXY`/`DERIVED`), footprint (`PROXY`), absorption hypotheses, imbalance, depth withdrawal/replenishment. | `E05`, `E11`, `E12`, `E13`, `E19` |
| `REQ-MKT-06` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §6 Volume & Auction: 20-bin profile, POC/VAH/VAL, developing POC, RVOL, HVN/LVN, Initial Balance, balance/imbalance/failed auction (`PROXY`). | `E10` |
| `REQ-MKT-07` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §7 Volatility: True Range ATR, RV, IV/RV spread, expansion/compression, expected move, India VIX, gap/range expansion, skew. | `E09`, `E14` |
| `REQ-MKT-08` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §8 Multi-Timeframe: independent 1m, 3m, 5m, 15m, 30m, 1h, 4h, 1D, 1W bars with completeness, session boundaries, revision logs, and HTF/LTF conflict markers. | `E03` |
| `REQ-MKT-09` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §9 Intermarket: NIFTY/BANKNIFTY RS, NIFTY 500 breadth/sector weights, MCX commodities, GIFT NIFTY/USDINR/DXY/US10Y/Crude/FII-DII/RBI calendar (`UNKNOWN` when unconfigured). | `E17`, `E18` |
| `REQ-MKT-10` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §10 Options Risk: bid-ask spread/liquidity, theta/DTE expiry proximity gate, IV crush, Gamma/Delta risk, cost-adjusted breakeven, tick-size rounding, correlated exposure guard. | `E16`, `E22` |
| `REQ-MKT-11` | `REQ-MKT` | `SOURCE_REQUIREMENT` | Checklist §11–14 Validation, Schema, Limitations & P1–P5 Priority: typed §6 records, quality gates, NO-TRADE governance, explicit limitations, P1–P5 build order. | `E02`, `E20`, `E21`, `E26` |
| `REQ-ENG-01` | `REQ-ENG` | `ARCHITECTURE_DETAIL` | Formal common engine contract for all 37 engines (`E00–E36`): `engine_id`, `engine_version`, `input_schema`, `dependencies`, `execute()`, `output_schema`, `quality_requirements`, `failure_policy`, `provenance`, `metrics`. | `E00–E36` |
| `REQ-ENG-02` | `REQ-ENG` | `ARCHITECTURE_DETAIL` | Engine execution ledger records real invocations, cache hits, retries, and failures; engines are `EXECUTED` only after real calculation runs. | `E00–E36`, `E26` |
| `REQ-SCN-01` | `REQ-SCN` | `PROPOSED_EXTENSION` | Canonical 10-family scenario registry (`A01–J12`, 96 measurable definitions) + `VIS_01–VIS_06` visual research observations with prerequisites, triggers, confirmations, contradictions, invalidation, expiry, and horizon. | `E27` |
| `REQ-SCN-02` | `REQ-SCN` | `PROPOSED_EXTENSION` | Event relationship engine (`E28`), deterministic matcher (`E29`), provisional novel pattern discovery (`E30`, never auto-promoted), and multi-hypothesis competition (`E31`) + regime transitions (`E32`). | `E28–E32` |
| `REQ-FAM-01` | `REQ-FAM` | `SOURCE_REQUIREMENT` | Four independent research families: Bullish Reversal, Bearish Reversal, Bullish Continuation, Bearish Continuation; no single event forces confirmation. | `E21` |
| `REQ-EVID-01` | `REQ-EVID` | `SOURCE_REQUIREMENT` | Evidence taxonomy (`OBSERVED`, `DERIVED`, `PROXY`, `HYPOTHESIS`, `UNKNOWN`), 5-timestamp chronology, source candle/event attribution, and independent-group correlation checks. | `E19`, `E20`, `E23` |
| `REQ-DEC-01` | `REQ-DEC` | `SOURCE_REQUIREMENT` | Decision governance: P1–P6 evidence modules, strict 3-of-5 independent groups (`NOT_SUPPORTED` excluded cleanly, `UNKNOWN`/`MISSING` never lower threshold), `CONFLICTED` / `NO_VALID_SIGNAL` states. | `E20`, `E21` |
| `REQ-LIFE-01` | `REQ-LIFE` | `SOURCE_REQUIREMENT` | Append-only lifecycle (`WATCH -> OBSERVED/RECLAIMED -> CONFIRMED-AS-RESEARCH -> INVALIDATED/EXPIRED` + `DATA_WARNING`) and Telegram validator + deduplicated retry-aware alert delivery (`PENDING/SENT/FAILED/RETRYING/SUPPRESSED_DUPLICATE/BLOCKED_VALIDATOR`). | `E22` |
| `REQ-REPLAY-01` | `REQ-REPLAY` | `SOURCE_REQUIREMENT` | Deterministic SHA-256 dual-pass replay, version comparison, and automated No-Lookahead Auditor (`E35`) enforcing zero future bar/HTF leakage and prefix invariance. | `E25`, `E35` |
| `REQ-SIM-01` | `REQ-SIM` | `SOURCE_REQUIREMENT` | Causal chronological paper simulator separating `signal_price`, `reference_entry_price`, `simulated_fill_price`; True Range ATR; causal structural targets; spread/fees/slippage/latency/gaps; conservative SL-first collision; 3 execution variants. | `E36` |
| `REQ-CAL-01` | `REQ-CAL` | `PROPOSED_EXTENSION` | Append-only outcome attribution (`E33`) and cohort-isolated walk-forward calibration (`E34`) with embargoed Train/Validation/Test splits, Wilson 95% CI, Laplace smoothing, `NO_SAMPLE` on 0-trade splits, and `calibration_stage` taxonomy. | `E33`, `E34` |
| `REQ-UI-01` | `REQ-UI` | `SOURCE_REQUIREMENT` | 18-view read-only terminal dashboard consuming backend APIs (zero client analytics fabrication), displaying source, freshness, instrument/expiry, timeframe, quality state, method/proxy labels, calculation version, and honest calibration/alert states. | `E24`, `E36` |
| `REQ-OPS-01` | `REQ-OPS` | `SOURCE_REQUIREMENT` | SQLite WAL persistence, additive migrations, explicit DB error tracking, backup/restore with symlink confinement & integrity check, secret redaction, origin/auth/rate-limit API hardening, bounded queues, log rotation, resource telemetry, and Windows/Termux ops CLI. | `E26` |

---

## 4. Mandatory 15 Scenario Regression Guards (Blueprint §5)
1. SSL breach followed by continuation must NOT auto-classify as bullish reversal.
2. BSL breach/reclaim without bearish CHoCH remains candidate/unresolved.
3. LTF bullish CHoCH vs HTF bearish structure preserved as timeframe conflict.
4. OB lifecycle transitions chronologically (`CREATED -> ACTIVE -> TESTED -> PARTIAL/FULL_MITIGATION -> INVALIDATED/EXPIRED`).
5. Positive delta proxy without price progress stays `PROXY`/`HYPOTHESIS`, never institutional absorption fact.
6. Missing depth keeps depth-dependent outputs `DISABLED`/`UNKNOWN` (never `0`).
7. Missing Greeks/Rho stay `UNKNOWN` (never Black-Scholes fabricated).
8. Simultaneous competing scenarios preserve both hypotheses and evidence separately.
9. Late events create append-only revisions without rewriting confirmed history.
10. Wrong/expired contract expiry rejects active Options/Futures scenario eligibility.
11. Stale quote blocks new valid active scenario/signal confirmation.
12. Duplicate events do not create duplicate evidence or duplicate Telegram alerts.
13. Incomplete candles do not trigger final confirmed structure transitions.
14. Identical dataset + config produces deterministic SHA-256 replay hashes.
15. Novel discovered patterns remain `PROVISIONAL` until holdout validation and explicit operator review.
