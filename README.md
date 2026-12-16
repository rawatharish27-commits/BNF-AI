# BNF-AI — Read-Only Market Structure, Scenario Intelligence & Multi-Asset Research Terminal

**BNF-AI** (`bnf-agent-terminal`) is a local-first, single-process, deterministic **NIFTY, BANKNIFTY F&O, and Cash Equity** research terminal built on **Node.js 22+ (TypeScript + Express + WebSocket + `node:sqlite` WAL)** and **Angel One SmartAPI**.

It strictly follows the specifications in the three architecture & development blueprints located in `public/assets/aistudio/`:
1. `BNF_AI_Master_Development_Blueprint_8dc3c1e0.pdf` (**Phases 0–15**, **Engines E27–E36**, **Scenarios A01–J12** & **6 Visual Observations**)
2. `BNF_Agent_Final_System_Architecture_and_Implementation_Plan_de6c3f57.pdf` (**Engines E00–E26**, **Implementation Priorities P1–P5**)
3. `BNF_AI_NIFTY_BANKNIFTY_FO_Analysis_Checklist_dc9bea13.pdf` (**Sections 1–14** analytical checklist)

> **Non-Negotiable System Boundaries**:
> - **Strictly Read-Only (`order_execution: false`)**: Zero order placement, order modification, or execution APIs exist anywhere in this codebase.
> - **Strict Stream Isolation**: `SPOT` index candles never inherit `FUTURES` volume, OI, bid/ask, or depth; `FUTURES` OI/depth/VWAP/POC are never mixed into `SPOT` or `EQUITY` overlays. Each chart layer (`SPOT`, `FUTURES`, `OPTIONS`, `EQUITY`) renders overlays computed exclusively from its own active candle series.
> - **Honest Evidence Taxonomy**: Every metric is tagged `OBSERVED`, `DERIVED`, `PROXY`, `HYPOTHESIS`, or `UNKNOWN`. Missing feeds (`GIFT_NIFTY`, `USDINR`, `FII_DII`, `BROKER_RHO`) or low-sample probabilities (`n < 10`) explicitly stay `UNKNOWN`.

---

## 1. How the System Was Developed & Core Requirements

### Core Requirements
- **Zero-Paid-Infra Local Execution**: Run cleanly on a standard Windows PC or Android phone (Termux) inside `<= 4 GB RAM` using built-in `node:sqlite` (WAL mode) and pure TypeScript math without Python/Docker/Redis overhead.
- **One-Click Auto-Connect**: Credentials stored in `.env` automatically hydrate into the server on boot, authenticate via Angel One SmartAPI (TOTP + PIN), download the official OpenAPIScripMaster token table, open WebSocket 2.0 streaming, backfill historical candles, and launch the browser dashboard.
- **No-Repaint / Zero-Lookahead Integrity**: Swings (`HH/HL/LH/LL`), liquidity sweeps (`SSL`/`BSL`), structure breaks (`BOS`/`CHoCH`), FVG/OB zones, and scenario outcomes never read future bars when scoring signals or historical benchmarks.
- **300+ Verified Scenario Matrix**: Multi-regime historical, live, and canonical benchmark scenarios continuously tested and persisted in SQLite (`scenario_cases` & `outcome_attributions`).

### Phased Engineering Plan (Phases 0–15)
| Phase | Focus Area | Key Engines / Modules | Status |
| :--- | :--- | :--- | :---: |
| **Phase 0–1** | Requirements freeze, open decisions (`OD-01..OD-14`), audit baseline | `docs/REQUIREMENTS_TRACEABILITY.md`, `docs/OPEN_DECISIONS.md` | `[x]` |
| **Phase 2** | SHA-256 versioned config, SQLite WAL schema, rotating redacted logs, backup/restore | `src/db.ts`, `src/logger.ts`, `src/store.ts` | `[x]` |
| **Phase 3–6** | Instrument registry, quarantine store, data quality gate, multi-TF bar builder (`1m`–`1W`) | `E00`, `E01`, `E02`, `E03` (`src/engines_core.ts`, `src/smartapi.ts`) | `[x]` |
| **Phase 7** | Liquidity pools (`EQH`/`EQL`), Mode 3 depth resiliency, 7-stage sweep lifecycle, protected swings/BOS/CHoCH, FVG/OB lifecycle, ATR displacement, Auction POC/VAH/VAL/IBH/IBL | `E04`–`E10` (`src/engines_core.ts`) | `[x]` |
| **Phase 8** | Order flow/CVD proxy, bid-ask microstructure, non-causal market impact, ATR/RV/IV-RV/VIX/Expected Move, Futures OI/basis/spread, Options risk/Greeks/PCR, Cross-market RS & NSE calendar | `E11`–`E18` (`src/store.ts`, `src/engines_core.ts`) | `[x]` |
| **Phase 9–10** | Participant behaviour hypotheses, Evidence Taxonomy, 4 Research Families, Telegram Alert Ledger, 5-timestamp candle attribution, Read-Only API & UI, Deterministic Dual-Run Replay & signed exports | `E19`–`E26` (`server.ts`, `src/dashboard.html`) | `[x]` |
| **Phase 11–13** | 102-Definition Scenario Registry (`A01–J12` + 6 Visual), Event Relationships, Scenario Matcher, Provisional Discovery + holdout check, Competing Hypotheses, Regime Transitions, `E33` Outcomes, `E34` Wilson 95% CI calibration, `E35` No-Lookahead Auditor, `300+` DB scenario matrix | `E27`–`E36` (`src/scenario_engine.ts`, `src/db.ts`) | `[x]` |
| **Phase 14–15** | Chronological paper simulation (`CLOSE_CONFIRMATION`, `RETEST_ZONE`, `ZONE_RESPONSE`) + Windows & Termux one-click scripts + automated test suite | `src/paper_sim.ts`, `scripts/bnf-ops.mjs`, `tests/blueprint.test.ts` | `[x]` |

---

## 2. How the System Works & End-to-End Architecture

```
                         .env / credentials.env / SQLite kv_state
                                          │
                                          ▼ (auto-hydrated at boot)
┌──────────────────────────────────────────────────────────────────────────────┐
│  SmartAPI Connector (src/smartapi.ts)                                        │
│  ├─ Auth: API Key + Client Code + PIN + RFC-6238 TOTP                        │
│  ├─ Master: OpenAPIScripMaster (Spot, Near/Next Futures, ATM±10 CE/PE, EQ)   │
│  ├─ Live Stream: WebSocket 2.0 (Mode 3 SnapQuote) + 1.5s REST Fallback       │
│  └─ Historical Backfill: 1m / 3m / 5m / 1D candles (Spot, Fut, Opt, Stocks)  │
└───────────────┬──────────────────────────────────────────┬───────────────────┘
                │                                          │
                ▼                                          ▼
┌───────────────────────────────┐        ┌─────────────────────────────────────┐
│ In-Memory Store (src/store.ts)│◄──────►│ SQLite WAL (data/bnf_research.sqlite)│
│ - Active tick buffers         │        │ - raw_events, history_candles        │
│ - MTF bars (1m..1W resampled) │        │ - depth_events, research_events      │
│ - Chart Overlays per Asset    │        │ - scenario_cases (300+ tested)       │
│ - P1–P6 Trade Signal Compiler │        │ - outcome_attributions, audit_logs   │
└───────────────┬───────────────┘        └─────────────────────────────────────┘
                │
    ┌───────────┴─────────────────────────────────────────┐
    ▼                                                     ▼
┌─────────────────────────────────────────┐   ┌────────────────────────────────┐
│ Analytical Engines (E00–E36)            │   │ Express Read-Only Server (:3000)│
│ - Core (E00–E26): src/engines_core.ts   │   │ - GET /analytics?asset=...     │
│ - Scenario (E27–E36): scenario_engine.ts│   │ - GET /decision, /decisions    │
│ - Paper Sim: src/paper_sim.ts           │   │ - POST /scenarios/run-batch    │
│                                         │   │ - src/dashboard.html (Canvas)  │
└─────────────────────────────────────────┘   └────────────────────────────────┘
```

### Engine Verification Summary (`E00–E36`)
All **37 engines (`E00–E36`)** are registered in `src/engines_core.ts`, wired through `src/store.ts`, and surfaced via `GET /engines`:
- **Data Foundation (`E00–E03`)**: Instrument validation, quarantine isolation for invalid OHLC/negatives/wrong asset class, Data Quality Gate (`HEALTHY | DEGRADED | BLOCKED`), and multi-timeframe candle builder (`1m, 3m, 5m, 15m, 30m, 1h, 4h, 1D, 1W`) with `FORMING` vs `CONFIRMED_CLOSED` tracking.
- **Price, Structure & Auction (`E04–E10`)**: Liquidity levels (`EQH`/`EQL`), Mode 3 displayed depth resiliency, 7-stage sweep lifecycle, delayed-confirmation swings (`HH/HL/LH/LL`) + `BOS`/`CHoCH` breaks with broken swing reference coordinates, separated FVG & OB zone lifecycles, ATR displacement, and auction volume profile (`POC/VAH/VAL`, `Developing POC`, `IBH/IBL`, `ORH/ORL`, IST `09:15`-reset `VWAP`).
- **Flow, Options & Context (`E11–E18`)**: Order flow & `PROXY` CVD, bid-ask spread microstructure, non-causal market impact, `ATR`/`RV`/`India VIX`/Expected Move, Futures OI regimes, Angel One observed Options Greeks (Delta/Gamma/Theta/Vega/IV; `Rho = UNKNOWN`), PCR/IV skew/strike migration, and NSE 2026 holiday calendar.
- **Research Intelligence (`E19–E36`)**: Participant hypotheses, Evidence Taxonomy, 4 Research Families, Telegram Alert Ledger (duplicate suppression + pause toggle), 5-timestamp attribution, read-only UI, dual-run deterministic replay (`E25`), signed SHA-256 export bundles (`E26`), 102-definition Scenario Registry (`E27`), Event Relationships (`E28`), Scenario Matcher (`E29`), Provisional Discovery (`E30`), Competing Hypotheses (`E31`), Regime Transitions (`E32`), Outcome Attribution (`E33`), Wilson 95% CI Probability Calibration (`E34`), No-Lookahead Auditor (`E35`), and Scenario Workspace (`E36`).

### Chart Alignment Guarantee
When switching between `SPOT`, `FUTURES`, `OPTIONS`, or any constituent `EQUITY` stock (or timeframe `1m`–`1W`), `GET /analytics?underlying=...&tf=...&asset=...&instrument=...` computes a dedicated **`chart_overlays`** object strictly from the **active chart's exact candle array**:
- **`HH / HL / LH / LL`**: Pinned directly on each confirmed swing candle's timestamp X-coordinate and high/low wick Y-coordinate (`Date.parse()` bar index alignment).
- **`BOS / CHoCH` Breaks**: Rendered as exact horizontal structural rays from the broken swing pivot (`reference_time`) to the breaking bar (`time`) at the `reference` price level.
- **`FVG / OB` Zones**: Anchored from `origin_time` bar X to `invalidated_time` bar X (or current right edge if active/tested), clipped inside the price plot rect.
- **`VWAP` & `POC/VAH/VAL`**: Computed using **IST `09:15` daily session resets** for volume-bearing instruments (`FUTURES`, `OPTIONS`, `EQUITY`) and explicitly isolated/hidden on volume-less `SPOT` index charts.
- **`IBH/IBL` (`09:15–10:15 IST`) & `ORH/ORL` (`09:15–09:30 IST`)**: Anchored from session start time with label collision staggering and bottom IST timestamp ticks.

---

## 3. How the 300+ Scenarios Are Created, Tested & Persisted

1. **Canonical Catalogue (`E27`, `102` Definitions)**: `96` structured definitions across Families `A`–`J` (`A01–A04` Trend, `B01–B10` Liquidity, `C01–C08` Reversal, `D01–D09` Continuation, `E01–E10` Range/Auction, `F01–F09` Displacement, `G01–G14` Flow/Positioning, `H01–H10` Options/Volatility, `I01–I10` Intermarket/Session, `J01–J12` Failure/Special) plus `6` visual chart patterns (`VIS_19NOV`, `VIS_20NOV`, `VIS_26NOV`, `VIS_03DEC`, `VIS_11DEC_FUT`, `VIS_12DEC_SPOT`).
2. **Inbuilt Benchmark Pack (`15` 80-Bar Regimes) + `12` Canonical Test Fixtures**: Every family has deterministic 80-bar OHLCV fixtures (cleanly tagged `SYNTHETIC_BENCHMARK` so they are never confused with live exchange ticks).
3. **Chronological Multi-Window Matrix Verification (`runComprehensiveScenarioMatrix`)**:
   - Evaluates **all available Historical + Live observed series** (`BANKNIFTY` & `NIFTY` `5m`/`15m` Spot & Futures + synced Options + Cash Constituent Stocks) **plus** the 15 inbuilt benchmarks (`5m` + NIFTY `15m` variants) and 12 canonical fixtures across **6 chronological sliding prefix windows per series**.
   - Every prefix window (`bars[0..idx]`) runs `E02` Quality Gate, `E04` Liquidity (`EQH/EQL`), `E06` Sweeps, `E07` Protected Swings/BOS/CHoCH, `E08` FVG/OB, `E29/E31` Scenario Matcher/Competition, and `E33` strict post-window 12-bar forward outcome attribution (`bars[idx+1..idx+12]`) computing MFE, MAE, and forward return without touching future bars.
   - Automatically persists **350+ unique scenario cases** (`scenario_cases` table, capped at 5,000 rows) and **outcome attributions** (`outcome_attributions` table) into `data/bnf_research.sqlite`, computes `E34` Wilson 95% confidence intervals, and verifies `E35` No-Lookahead invariants (`CHRONOLOGICAL_BAR_ORDER`, `PIVOT_CONFIRMATION_DELAY`, `LIFECYCLE_NO_BACKDATING`, `NO_REPAINT_PREFIX_INVARIANCE`, `NO_FUTURE_CANDLE_ACCESS`).
   - Run anytime via UI button **"Run 300+ Scenario Test Suite"**, `POST /scenarios/run-batch`, or `npm run ops -- scenarios`.

---

## 4. Signal Logic, Conditions & Mathematical Formulas

### A. Index Futures 6-Pillar Decision Engine (`compileTradeDecision` in `src/store.ts`)
Evaluated on **near-month Futures `5m` bars** with **MTF (`15m` / `1h` / `1D`) confirmation**. A **confirmed `BUY` or `SELL` signal** requires:
1. Directional bias consistency (e.g., `Bullish >= 3` pillars, `Bearish == 0`, OR `netScore >= 2` with HTF aligned).
2. **Minimum `4 / 6` confirmed pillars (`P1..P6`)**, otherwise verdict stays `WAIT`:

| Pillar | What It Measures | Bullish (`+1`) Condition | Bearish (`-1`) Condition |
| :--- | :--- | :--- | :--- |
| **P1: HTF MTF Trend (`15m/1h/1D`)** | Multi-timeframe trend count | `bullish_mtf > bearish_mtf` | `bearish_mtf > bullish_mtf` |
| **P2: SMC Structure & Zone (`5m`)** | Delayed swings (`HH/HL/LH/LL`), `BOS`/`CHoCH`, Liquidity sweeps (`SSL`/`BSL`) | Net SMC score `>= +2` or recent `BULLISH_BOS/CHOCH` | Net SMC score `<= -2` or recent `BEARISH_BOS/CHOCH` |
| **P3: Futures Flow (`VWAP + CVD`)** | Session-reset VWAP + bar-direction CVD proxy slope | `LTP > VWAP` and `ΔCVD_5 > 0` | `LTP < VWAP` and `ΔCVD_5 < 0` |
| **P4: Futures OI Regime** | Price delta & Open Interest delta | `LONG_BUILDUP` (`P↑ OI↑`) or `SHORT_COVERING` (`P↑ OI↓`) | `SHORT_BUILDUP` (`P↓ OI↑`) or `LONG_UNWINDING` (`P↓ OI↓`) |
| **P5: Options Chain Sentiment (`PCR`)** | Spot-referenced Options Put-Call OI Ratio | `OI PCR >= 1.15` | `OI PCR <= 0.85` |
| **P6: Mode 3 Order-Book / Breadth** | Futures L2 Bid/Ask depth imbalance + Banking breadth | `Depth Imbalance > +10%` or positive constituent breadth | `Depth Imbalance < -10%` or negative constituent breadth |

- **Options CE/PE Selection (`compileOptionsTradeDecision`)**: Picks ATM/ITM strike with premium `>= ₹20`, selecting `|Delta| ≈ 0.52` (or nearest liquid strike when Greeks await refresh), buying `CE` on Futures `BUY` and buying `PE` on Futures `SELL`.
- **Top-10 Cash Equities (`compileEquityDecisions`)**: Scans `HDFCBANK`, `ICICIBANK`, `SBIN`, `KOTAKBANK`, `AXISBANK`, `INDUSINDBK`, `RELIANCE`, `INFY`, `TCS`, `LT` on `5m` + `1D` for `BUY`/`SELL` structure + momentum alignment.

### B. Exact Mathematical Formulas (Entry, Stop Loss, Trailing SL, Targets & Sizing)
All levels are snapped to the NSE tick size (`0.05` pts):
$$\text{roundToTick}(x) = \text{round}\!\left(\frac{x}{0.05}\right) \times 0.05$$

1. **ATR (20-bar range volatility)**:
   $$\text{ATR}_{20} = \frac{1}{N}\sum_{i=t-19}^{t} (\text{High}_i - \text{Low}_i)$$
2. **Structure-Anchored Stop Loss (`SL`) & Risk Points (`R`)** (Index Futures):
   - **Bullish**: Structural low anchor $L_{\text{anchor}} = \min(\text{Low}_{[t-11..t]},\ \text{ProtectedLow})$
     $$\text{StopGap} = \max\Big(\max(20,\ 0.8\cdot\text{ATR}_{20}),\ (\text{Entry} - L_{\text{anchor}}) + 0.15\cdot\text{ATR}_{20}\Big)$$
     If clamped by index risk cap $\text{MaxRisk}$ (`160` pts for BANKNIFTY, `75` pts for NIFTY):
     $$R = \text{roundToTick}\big(\min(\text{MaxRisk},\ \max(\text{MinRisk},\ \text{StopGap}))\big), \quad \text{SL} = \text{Entry} - R$$
   - **Bearish**: Symmetric above structural high anchor $H_{\text{anchor}} = \max(\text{High}_{[t-11..t]},\ \text{ProtectedHigh})$:
     $$\text{SL} = \text{Entry} + R$$
   - **Options Buying**: Premium risk bounded strictly within $R \in [10,\ 75]$ using $18\%$ of option LTP:
     $$R_{\text{opt}} = \text{roundToTick}\big(\min(75,\ \max(10,\ 0.18 \cdot \text{LTP}_{\text{opt}}))\big), \quad \text{SL}_{\text{opt}} = \max(1,\ \text{LTP}_{\text{opt}} - R_{\text{opt}})$$
   - **Cash Equity**: Bounded between $0.35\%$ and $1.40\%$ of stock price centered around $1.4 \times \text{ATR}_{14}$ (`min ₹0.50`).
3. **Targets (`T1`, `T2`, `T3`) at Fixed R-Multiples (`1:1.5`, `1:2.0`, `1:2.5`)**:
   - Bullish: $T_1 = \text{Entry} + 1.5R,\quad T_2 = \text{Entry} + 2.0R,\quad T_3 = \text{Entry} + 2.5R$
   - Bearish: $T_1 = \text{Entry} - 1.5R,\quad T_2 = \text{Entry} - 2.0R,\quad T_3 = \text{Entry} - 2.5R$
4. **Dynamic Trailing Stop Loss (Signal Lifecycle Tracker)**:
   - On `TARGET_1_HIT`: Trail SL to **Break-Even** ($\text{Entry}$).
   - On `TARGET_2_HIT`: Trail SL to **$T_1$** (locks `+1.5R` profit).
   - Otherwise trails behind current favorable price using $R_{\text{trail}} = \max(\text{Risk}_{\text{init}} \times 0.75,\ \text{ATR})$.
5. **Risk-Constrained Lot Sizing (`sizeFuturesLots`)** (0.5% Capital Risk Rule):
   $$\text{RiskBudget} = \text{Capital} \times 0.005$$
   $$\text{LossPerLot} = |\text{Entry} - \text{SL}| \times \text{LotSize} + (\text{SlippagePerUnit} \times \text{LotSize}) + \text{CostPerLot}$$
   $$\text{Lots} = \left\lfloor \frac{\text{RiskBudget}}{\text{LossPerLot}} \right\rfloor$$
6. **Wilson Score 95% Calibration Interval (`E34`, requires `n >= 10`)**:
   $$p = \frac{\text{Wins}}{n},\quad z = 1.96,\quad \text{CI}_{95\%} = \frac{p + \frac{z^2}{2n} \pm z\sqrt{\frac{p(1-p)}{n} + \frac{z^2}{4n^2}}}{1 + \frac{z^2}{n}}$$
   When `n < 10`, calibration returns `UNKNOWN` to prevent overfit win-rate percentages.
7. **Options-Implied Daily & Expiry Expected Move (`E14` / `E16`)**:
   $$\text{EM}_{\text{daily}} = \text{Spot} \times \left(\frac{\text{ATM IV}}{100}\right) \times \sqrt{\frac{1}{252}},\qquad \text{EM}_{\text{expiry}} = \text{Spot} \times \left(\frac{\text{ATM IV}}{100}\right) \times \sqrt{\frac{\max(1,\ \text{DTE})}{252}}$$

---

## 5. Live Market Data Flow, Required Inputs & Usage Map

### What Credentials Are Required
Configure `.env` (copied from `.env.example`) once:
```env
ANGEL_API_KEY=your_smartapi_market_api_key
ANGEL_CLIENT_CODE=your_angel_client_id
ANGEL_PIN=your_4_digit_mpin
ANGEL_TOTP_SECRET=your_base32_totp_secret
BNF_TELEGRAM_BOT_TOKEN=optional_bot_token
BNF_TELEGRAM_CHAT_ID=optional_chat_id
```

### Multi-Asset Fetch Coverage & How Each Feed Is Used
| Asset Class | Instruments Fetched | Live Mode | Historical Sync | Used Where in BNF-AI |
| :--- | :--- | :--- | :--- | :--- |
| **SPOT** | `NIFTY-SPOT` (`99926000`), `BANKNIFTY-SPOT` (`99926009`), `INDIA-VIX` (`99926017`) | WebSocket 2.0 + REST | `1m`, `3m`, `5m` (+resampled `15m/30m/1h/4h`), `1D` (`1W`) | Primary Index structure, ATM strike reference, Basis spread denominator, VIX volatility gate |
| **FUTURES** | Near-Month & Next-Month `BANKNIFTY-FUT`, `NIFTY-FUT` | WebSocket 2.0 Mode 3 (LTP, Vol, OI, L2 Best-5 Bid/Ask) | `1m`, `5m`, `1D` + auto calendar resampling | Primary SMC Signal Engine (`P1..P6`), OI Regime, Session VWAP, POC/VAH/VAL, Depth Resiliency, Calendar Spread |
| **OPTIONS** | ATM ± 10 strikes (`CE` & `PE`) for active `BANKNIFTY` & `NIFTY` expiries | WebSocket 2.0 + REST + `optionGreek` endpoint | `5m` / `1m` ATM±4 strikes + Greeks snapshots | OI PCR, Vol PCR, Max OI walls, Strike Migration, IV Skew, Expected Move, CE/PE Buying Plans |
| **CASH EQUITIES** | Top-10 heavyweight index constituents (`HDFCBANK-EQ`, `ICICIBANK-EQ`, `SBIN-EQ`, `KOTAKBANK-EQ`, `AXISBANK-EQ`, `INDUSINDBK-EQ`, `RELIANCE-EQ`, `INFY-EQ`, `TCS-EQ`, `LT-EQ`) | WebSocket 2.0 + REST | `5m` & `1D` OHLCV | Constituent Breadth (`E17`), index confirmation, standalone stock `BUY/SELL` trade plans |

- **Automatic Background Multi-Asset Backfill**: On connection, once Spot + Futures + WebSocket start live, any missing Options (`ATM±2`) & Constituent Cash Equity historical series are automatically downloaded in the background and evaluated through the scenario suite.

---

## 6. Reliability, Trust, Tech Stack, Cost & Accuracy Boundaries

### How Reliability, Accuracy & Trust Are Built
1. **Strict Anti-Repaint & Zero Lookahead**: `swing_lookback = 3` requires 3 confirmed closed bars on both sides before a pivot locks; `E35` audits prefix invariance across historical vs live bar appends.
2. **Quarantine Instead of Silent Corruption**: Negative quantities, `low > min(open, close)` OHLC bugs, or futures-fields injected into `SPOT` are rejected into `quarantined_records` rather than distorting indicators.
3. **Realistic Cost & Execution Modeling (`src/paper_sim.ts`)**: Paper backtests distinguish `signal_price`, `reference_entry_price` (next-bar open), and `simulated_fill_price` after `spread`, `slippage`, and `₹20/lot` commission across out-of-sample `Train (50%) / Validation (25%) / Test (25%)` splits.
4. **Cryptographic Traceability**: Every config edit records a SHA-256 `config_hash` in `config_versions`; backups use atomic SQLite `VACUUM INTO` + SHA-256 manifests; alert dispatches deduplicate via `alert_ledger`.

### Technical Stack & Tools
- **Runtime**: Node.js `>= 22` (built-in `node:sqlite`, `node:crypto`, `node:http`) — zero native C++ build toolchains (`node-gyp`) needed on Windows or Android Termux.
- **Language & Server**: TypeScript 5/7 (`tsx`), Express 5, `ws` (WebSocket 2.0 client), HTML5 Canvas UI (`src/dashboard.html`, zero external CDN runtime dependencies).

### Cost-Effectiveness
- **₹0 Software & Infrastructure Cost**: Runs 100% locally on existing Windows laptops or Android phones (Node.js RSS ~80–160 MB; full SQLite database < 50 MB).
- **₹0 Market Data Fees**: Uses Angel One SmartAPI Market Feeds & Historical API free tier with built-in request throttling and rate-limit safety.

### Realistic System Accuracy Expectations
- **Scenario Detection & Audit Determinism**: **100%** deterministic (`E25` dual-run hash match + `E35` zero lookahead violations across 350+ tested scenarios).
- **Empirical Signal Win Rate / Accuracy**: Market outcomes vary by regime (`EXPANSION` vs `COMPRESSION` vs `CONFLICT`) and require `>= 10` resolved observations per scenario before `E34` reports calibrated win-rate bands with a 95% Wilson confidence interval. With structured `1:1.5` to `1:2.5` R:R targets and strict `4/6` MTF confluence gating, **BNF-AI is designed around positive mathematical expectancy rather than unrealistic high win-rate promises**.

---

## 7. Deployment Guides (Windows & Android Termux)

### Option A: Windows 10 / 11 (One-Click Auto-Start)
**Prerequisites**: Install [Node.js LTS (>= 22)](https://nodejs.org/) and Git (optional).
1. Extract or clone the repository to a local folder (e.g., `C:\BNF-AI`).
2. Copy `.env.example` to `.env` (or double-click `START-BNF-AI.bat` once to auto-create `.env`) and enter your Angel One details (`ANGEL_API_KEY`, `ANGEL_CLIENT_CODE`, `ANGEL_PIN`, `ANGEL_TOTP_SECRET`).
3. **One-Click Launch**: Double-click **`START-BNF-AI.bat`** in the project root (or run `powershell -ExecutionPolicy Bypass -File .\deployment\windows\run.ps1`).
   - Automatically installs dependencies if `node_modules` is missing.
   - Starts the backend server on `http://127.0.0.1:3000`.
   - Reads `.env`, auto-connects Angel One SmartAPI, starts tick-by-tick WebSocket 2.0, syncs historical Spot/Futures/Options/Stocks, and opens the dashboard in your default browser automatically.

### Option B: Android Phone via Termux (+ Home Screen Widget)
**Prerequisites**: Install **Termux** (from F-Droid / GitHub, *not* outdated Play Store build) and **Termux:Widget** (optional, for 1-tap home-screen icon).
1. Open Termux and install Node.js LTS & Git:
   ```bash
   pkg update && pkg upgrade -y
   pkg install -y nodejs-lts git termux-api
   ```
2. Navigate to the project folder and run the installer:
   ```bash
   cd ~/BNF-AI
   bash deployment/termux/install.sh
   ```
   This installs dependencies, creates starter `.env` if absent, and installs `~/.shortcuts/Start-BNF-AI.sh` for Termux:Widget.
3. Add your Angel One SmartAPI keys into `.env`:
   ```bash
   nano ~/BNF-AI/.env
   ```
4. **One-Tap Start**:
   - Either tap **`Start-BNF-AI.sh`** from the **Termux:Widget** on your Android home screen, **or** run:
     ```bash
     bash deployment/termux/run.sh
     ```
   - Acquires `termux-wake-lock` (if available), starts port `3000`, auto-connects `.env` SmartAPI tick stream + historical backfill, and opens `http://127.0.0.1:3000` in Android's browser via `termux-open-url`.

### Operations CLI & Verification Commands
```bash
npm run dev                  # Start research server on http://127.0.0.1:3000 (auto-connects .env)
npm test                     # Run full Blueprint acceptance & regression suite
npm run ops -- status        # Check SQLite integrity, disk & RSS memory footprint
npm run ops -- scenarios     # Run & persist 300+ scenario matrix verification in SQLite
npm run ops -- fetch-all ALL # Sync historical Spot, Futures, Options & Cash Equities
npm run ops -- backtest      # Run & save Phase 14 strategy suite across assets
npm run ops -- backup        # Create atomic VACUUM INTO backup with SHA-256 manifest
npm run ops -- replay        # Run E25 deterministic replay & E35 no-lookahead audit
npm run ops -- benchmark     # Measure 500-bar engine throughput & RSS usage
```
