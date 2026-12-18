# BNF-AI Scenario Catalogue (Phase 0 Deliverable)

Verified against `src/scenario_engine.ts` (`SCENARIO_CATALOGUE`) and `src/scenario_evaluators.ts` (`evaluateParallelScenarios`).

---

## 1. Adaptive Parallel Scenarios (`S01–S15` — `src/scenario_evaluators.ts`)

| ID | Name | Category | Direction | Notes / Eligibility |
|---|---|---|---|---|
| `S01` | `BULLISH_REVERSAL` | `REVERSAL` | `BULLISH` | SSL sweep/reclaim + bullish CHoCH/structure shift + P1–P6 policy |
| `S02` | `BEARISH_REVERSAL` | `REVERSAL` | `BEARISH` | BSL sweep/rejection + bearish CHoCH/structure shift + P1–P6 policy |
| `S03` | `BULLISH_CONTINUATION` | `CONTINUATION` | `BULLISH` | Bullish structure BOS/HH-HL continuation (never requires fresh sweep) |
| `S04` | `BEARISH_CONTINUATION` | `CONTINUATION` | `BEARISH` | Bearish structure BOS/LH-LL continuation (never requires fresh sweep) |
| `S05` | `RANGE_ROTATION` | `RANGE` | `BULLISH` / `BEARISH` / `NEUTRAL` | Range-bound rotation between VAL/VAH or range boundaries |
| `S06` | `RANGE_BREAKOUT` | `BREAKOUT` | `BULLISH` | Confirmed upside acceptance outside range/IB/VAH |
| `S07` | `RANGE_BREAKDOWN` | `BREAKOUT` | `BEARISH` | Confirmed downside acceptance outside range/IB/VAL |
| `S08` | `FAILED_BULLISH_BREAKOUT` | `BREAKOUT` | `BEARISH` | Upside breakout failure + reclaim back into range |
| `S09` | `FAILED_BEARISH_BREAKDOWN` | `BREAKOUT` | `BULLISH` | Downside breakdown failure + reclaim back into range |
| `S10` | `VOLATILITY_EXPANSION` | `VOLATILITY` | `NEUTRAL` | ATR / range expansion out of baseline volatility |
| `S11` | `VOLATILITY_COMPRESSION` | `VOLATILITY` | `NEUTRAL` | Narrowing ATR / compression regime |
| `S12` | `GAP_CONTINUATION` | `GAP` | `BULLISH` / `BEARISH` / `NEUTRAL` | Session opening gap with continuation follow-through |
| `S13` | `GAP_REVERSAL` | `GAP` | `BULLISH` / `BEARISH` / `NEUTRAL` | Session opening gap rejected with opposing shift |
| `S14` | `AUCTION_FAILURE` | `AUCTION` | `BEARISH` / `BULLISH` / `NEUTRAL` | Failed auction above IBH/VAH or below IBL/VAL |
| `S15` | `NO_CLEAR_SCENARIO` | `NONE` | `NEUTRAL` | Explicit abstention / `BLOCKED` / `NO_VALID_SIGNAL` fallback |

---

## 2. Deterministic Scenario Registry (`A01–J12` + `6 VIS_*` = `102` Specs — `src/scenario_engine.ts`)

### Family Counts
- `TREND` (`A01–A04`): 4
- `LIQUIDITY` (`B01–B10`): 10
- `REVERSAL` (`C01–C08` + `VIS_11DEC_BROAD`, `VIS_11DEC_LOWER`, `VIS_1DEC`): 11
- `CONTINUATION` (`D01–D09` + `VIS_11DEC_CONT`, `VIS_3DEC`): 11
- `RANGE_AUCTION` (`E01–E10`): 10
- `DISPLACEMENT` (`F01–F09`): 9
- `FLOW_POSITIONING` (`G01–G14`): 14
- `OPTIONS_VOLATILITY` (`H01–H10`): 10
- `INTERMARKET_SESSION` (`I01–I10`): 10
- `FAILURE_SPECIAL` (`J01–J12` + `VIS_26NOV`): 13

### Complete Catalogue

| ID | Family | Direction | Name |
|---|---|---|---|
| `A01` | `TREND` | `BULLISH` | Strong Bullish Trend (HH/HL + HTF Alignment) |
| `A02` | `TREND` | `BEARISH` | Strong Bearish Trend (LH/LL + HTF Alignment) |
| `A03` | `TREND` | `NEUTRAL` | Trend Weakening / Momentum Divergence |
| `A04` | `TREND` | `NEUTRAL` | Trend Transition / Structural Equilibrium Shift |
| `B01` | `LIQUIDITY` | `BULLISH` | SSL Breach & Reclaim (Candidate Liquidity Sweep) |
| `B02` | `LIQUIDITY` | `BEARISH` | BSL Breach & Rejection (Candidate Liquidity Sweep) |
| `B03` | `LIQUIDITY` | `NEUTRAL` | Double-Sided Liquidity Pool (EQH + EQL) |
| `B04` | `LIQUIDITY` | `BEARISH` | SSL Breach & Continuation Down |
| `B05` | `LIQUIDITY` | `BULLISH` | BSL Breach & Continuation Up |
| `B06` | `LIQUIDITY` | `NEUTRAL` | Failed Reclaim / Failed Rejection After Sweep |
| `B07` | `LIQUIDITY` | `NEUTRAL` | Repeated Unresolved Level Tests (>=3 Touches) |
| `B08` | `LIQUIDITY` | `NEUTRAL` | Stacked Swing/Session/PDH/PDL Liquidity Cluster |
| `B09` | `LIQUIDITY` | `NEUTRAL` | Post-Sweep Exhaustion Hypothesis |
| `B10` | `LIQUIDITY` | `NEUTRAL` | Unresolved Post-Sweep Ambiguity (Awaiting Close) |
| `C01` | `REVERSAL` | `BULLISH` | Bullish Liquidity Reversal (SSL Sweep + Bull CHoCH + Bull Zone) |
| `C02` | `REVERSAL` | `BEARISH` | Bearish Liquidity Reversal (BSL Sweep + Bear CHoCH + Bear Zone) |
| `C03` | `REVERSAL` | `BULLISH` | Failed Breakdown Reversal (PDL / Range Low Reclaim) |
| `C04` | `REVERSAL` | `BEARISH` | Failed Breakout Reversal (PDH / Range High Rejection) |
| `C05` | `REVERSAL` | `NEUTRAL` | Balanced Range Boundary Reversal |
| `C06` | `REVERSAL` | `NEUTRAL` | Overextended Session Exhaustion Reversal |
| `C07` | `REVERSAL` | `CONFLICT` | Multi-Timeframe Reversal vs HTF Trend Conflict |
| `C08` | `REVERSAL` | `NEUTRAL` | Reversal Hypothesis Failure (Resumption Against CHoCH) |
| `D01` | `CONTINUATION` | `BULLISH` | Bullish OB/FVG Pullback Continuation |
| `D02` | `CONTINUATION` | `BEARISH` | Bearish OB/FVG Pullback Continuation |
| `D03` | `CONTINUATION` | `BULLISH` | Shallow Pullback Bullish Continuation (Above 50% EQ) |
| `D04` | `CONTINUATION` | `BEARISH` | Shallow Pullback Bearish Continuation (Below 50% EQ) |
| `D05` | `CONTINUATION` | `BULLISH` | Deep Discount Pullback into Bullish OB/FVG |
| `D06` | `CONTINUATION` | `BEARISH` | Deep Premium Pullback into Bearish OB/FVG |
| `D07` | `CONTINUATION` | `NEUTRAL` | Breakout–Retest Continuation Structure |
| `D08` | `CONTINUATION` | `NEUTRAL` | Post-Pause Trend Resumption |
| `D09` | `CONTINUATION` | `NEUTRAL` | Continuation Hypothesis Failure (Protected Swing Broken) |
| `E01` | `RANGE_AUCTION` | `NEUTRAL` | Balanced Auction / Equilibrium Rotation (VAL–VAH) |
| `E02` | `RANGE_AUCTION` | `NEUTRAL` | Volatility & Range Compression (Narrowing ATR) |
| `E03` | `RANGE_AUCTION` | `NEUTRAL` | Volatility Expansion Out of Compression |
| `E04` | `RANGE_AUCTION` | `BULLISH` | Auction Upside Breakout & Value Acceptance (>VAH) |
| `E05` | `RANGE_AUCTION` | `BEARISH` | Auction Downside Breakdown & Value Acceptance (<VAL) |
| `E06` | `RANGE_AUCTION` | `NEUTRAL` | False Breakout Outside Range Boundary |
| `E07` | `RANGE_AUCTION` | `NEUTRAL` | Full Value-Area Rotation (VAL <-> VAH) |
| `E08` | `RANGE_AUCTION` | `BEARISH` | Failed Auction High Above IBH / VAH |
| `E09` | `RANGE_AUCTION` | `BULLISH` | Failed Auction Low Below IBL / VAL |
| `E10` | `RANGE_AUCTION` | `NEUTRAL` | Balance-to-Imbalance Regime Transition |
| `F01` | `DISPLACEMENT` | `NEUTRAL` | Institutional Displacement Expansion (>1.5x ATR) + FVG |
| `F02` | `DISPLACEMENT` | `BULLISH` | Bullish Displacement + Bull FVG Creation |
| `F03` | `DISPLACEMENT` | `BEARISH` | Bearish Displacement + Bear FVG Creation |
| `F04` | `DISPLACEMENT` | `NEUTRAL` | Displacement Without Follow-Through |
| `F05` | `DISPLACEMENT` | `NEUTRAL` | Consecutive Same-Direction Displacement Bars |
| `F06` | `DISPLACEMENT` | `NEUTRAL` | FVG Partial vs Full Mitigation Lifecycle |
| `F07` | `DISPLACEMENT` | `NEUTRAL` | FVG / OB Zone Invalidation by Close |
| `F08` | `DISPLACEMENT` | `NEUTRAL` | Unmitigated FVG Expiry Window Reached |
| `F09` | `DISPLACEMENT` | `NEUTRAL` | Counter-Displacement Reversal (Inverse FVG) |
| `G01` | `FLOW_POSITIONING` | `NEUTRAL` | CVD Proxy Divergence vs Price Progress & OI Context |
| `G02` | `FLOW_POSITIONING` | `BULLISH` | Positive CVD Proxy + Price Progress Alignment |
| `G03` | `FLOW_POSITIONING` | `BEARISH` | Negative CVD Proxy + Price Progress Alignment |
| `G04` | `FLOW_POSITIONING` | `NEUTRAL` | Positive Delta Proxy Without Price Progress (Absorption-Like) |
| `G05` | `FLOW_POSITIONING` | `NEUTRAL` | Negative Delta Proxy Without Price Progress (Absorption-Like) |
| `G06` | `FLOW_POSITIONING` | `NEUTRAL` | Mode 3 Displayed Depth Imbalance (Bid vs Ask Skew) |
| `G07` | `FLOW_POSITIONING` | `NEUTRAL` | Displayed Liquidity Withdrawal Ahead of Touch |
| `G08` | `FLOW_POSITIONING` | `NEUTRAL` | Displayed Depth Replenishment & Persistence |
| `G09` | `FLOW_POSITIONING` | `BULLISH` | Futures Long Buildup Context (Price Up + OI Up) |
| `G10` | `FLOW_POSITIONING` | `BEARISH` | Futures Short Buildup Context (Price Down + OI Up) |
| `G11` | `FLOW_POSITIONING` | `BULLISH` | Futures Short Covering Context (Price Up + OI Down) |
| `G12` | `FLOW_POSITIONING` | `BEARISH` | Futures Long Unwinding Context (Price Down + OI Down) |
| `G13` | `FLOW_POSITIONING` | `NEUTRAL` | Spot–Futures Basis Expansion / Discount Divergence |
| `G14` | `FLOW_POSITIONING` | `NEUTRAL` | Calendar Spread & Near/Next Rollover Shift |
| `H01` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Options OI Wall + PCR + IV-RV Spread Regime |
| `H02` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Implied Volatility (IV) Expansion Regime |
| `H03` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Implied Volatility Compression / IV Crush Risk |
| `H04` | `OPTIONS_VOLATILITY` | `NEUTRAL` | IV–RV Spread Divergence Regime |
| `H05` | `OPTIONS_VOLATILITY` | `NEUTRAL` | CE / PE Strike OI Concentration Wall |
| `H06` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Max-OI Strike Migration & Unwinding |
| `H07` | `OPTIONS_VOLATILITY` | `NEUTRAL` | OI PCR vs Volume PCR Divergence |
| `H08` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Gamma Pin & Net ATM Delta Neutrality |
| `H09` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Expiry Proximity Gamma/Theta Acceleration |
| `H10` | `OPTIONS_VOLATILITY` | `NEUTRAL` | Missing Greeks Coverage (Strict UNKNOWN Gate) |
| `I01` | `INTERMARKET_SESSION` | `NEUTRAL` | BNF–NIFTY Relative Strength & India VIX Regime (Macro Unknowns Tagged) |
| `I02` | `INTERMARKET_SESSION` | `NEUTRAL` | BNF–NIFTY Relative Strength Leadership Divergence |
| `I03` | `INTERMARKET_SESSION` | `NEUTRAL` | BANKNIFTY Constituents Breadth (HDFC/ICICI/SBI/AXIS) |
| `I04` | `INTERMARKET_SESSION` | `BEARISH` | India VIX Elevated Volatility Stress (>18) |
| `I05` | `INTERMARKET_SESSION` | `NEUTRAL` | GIFT NIFTY Pre-Open Proxy (External Feed) |
| `I06` | `INTERMARKET_SESSION` | `NEUTRAL` | Overnight Session Gap Up / Gap Down Context |
| `I07` | `INTERMARKET_SESSION` | `NEUTRAL` | Opening Range (09:15–09:30) Breakout / Breakdown |
| `I08` | `INTERMARKET_SESSION` | `NEUTRAL` | IST Session Phase & NSE 2026 Holiday Boundary |
| `I09` | `INTERMARKET_SESSION` | `NEUTRAL` | Scheduled Event Calendar (RBI / Expiry / Policy) |
| `I10` | `INTERMARKET_SESSION` | `NEUTRAL` | Macro Context (USD/INR, DXY, US Yields, Crude, FII/DII) |
| `J01` | `FAILURE_SPECIAL` | `CONFLICT` | Multi-Timeframe Conflict (LTF CHoCH Opposing HTF Trend) |
| `J02` | `FAILURE_SPECIAL` | `CONFLICT` | Simultaneous Competing Directional Hypotheses |
| `J03` | `FAILURE_SPECIAL` | `NEUTRAL` | Unclear / Choppy Micro-Structure (Unresolved) |
| `J04` | `FAILURE_SPECIAL` | `NEUTRAL` | Shock Spike / Abnormal Range Anomaly (>3.5x ATR) |
| `J05` | `FAILURE_SPECIAL` | `NEUTRAL` | Feed Gap / Missing Bar Interval Detected |
| `J06` | `FAILURE_SPECIAL` | `NEUTRAL` | Stale Quote / Independent Depth Age Breach |
| `J07` | `FAILURE_SPECIAL` | `NEUTRAL` | Wrong / Expired Contract Rejected & Quarantined |
| `J08` | `FAILURE_SPECIAL` | `NEUTRAL` | Out-of-Order Timestamp / Skew Anomaly |
| `J09` | `FAILURE_SPECIAL` | `NEUTRAL` | Repaint / Lookahead Leakage Guard Triggered |
| `J10` | `FAILURE_SPECIAL` | `NEUTRAL` | Duplicate Event / Duplicate Alert Suppression |
| `J11` | `FAILURE_SPECIAL` | `NEUTRAL` | Scenario / Zone Expiry Transition |
| `J12` | `FAILURE_SPECIAL` | `NEUTRAL` | Intraday Multi-Regime Transition Tracking |
| `VIS_11DEC_BROAD` | `REVERSAL` | `NEUTRAL` | 11 Dec Broad View: Bearish CHoCH/BOS/SSL Phase & Later Bullish Recovery |
| `VIS_11DEC_LOWER` | `REVERSAL` | `BULLISH` | 11 Dec Lower Region: EQL/SSL/LL -> CHoCH Up, BOS Up, HL/HH & Bull OB Lifecycle |
| `VIS_11DEC_CONT` | `CONTINUATION` | `BULLISH` | 11 Dec Continuation: Bullish Continuation & Bull OB Separate from Upper BSL |
| `VIS_3DEC` | `CONTINUATION` | `BEARISH` | 3 Dec: SSL Sweep Followed by Later Bearish Continuation-Like Structure |
| `VIS_1DEC` | `REVERSAL` | `BEARISH` | 1 Dec: BSL Interaction Separate from Later Bearish CHoCH & Structure |
| `VIS_26NOV` | `FAILURE_SPECIAL` | `NEUTRAL` | 26 Nov: Multiple Structure & Regime Transitions in One Session |
