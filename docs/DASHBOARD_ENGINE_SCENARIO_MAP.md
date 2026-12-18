# Engine, Scenario & Four Research Families UI Mapping

## 1. Engine Pipeline (E00–E36 -> UI Observatory & Workspaces)
- **Foundation (E00–E03):** Data Quality Centre, Data Source Manager, Instrument Registry (`05`, `07`).
- **Structure & Liquidity (E04–E14):** Chart Studio overlays, Market Structure Lab, Liquidity Intelligence, Auction & Volume Profile (`02`).
- **Derivatives & Order Flow (E15–E19):** Futures & Positioning, Options Intelligence, Greeks & Volatility, Order Flow Research (`02`).
- **Families, Governance & Replay (E20–E26):** Four Research Families, Scenario Intelligence, Replay Studio, Paper Research Lab, Version Comparison, Database & Storage (`03`, `04`, `07`).
- **Scenario Competition, Relationships & Validation (E27–E36):** Scenario Catalogue (102 scenarios), Evidence Explorer, Relationship Graph (`E28`), Competing Hypotheses & Provisional Discovery (`E30`), Regime Transitions (`E32`), Outcome Attribution (`E33`), Probability Calibration (`E34`), No-Lookahead Auditor (`E35`).

## 2. Four Research Families (`four-families` & Command Center Row 3)
1. **Bullish Reversal**
2. **Bearish Reversal**
3. **Bullish Continuation**
4. **Bearish Continuation**
All four evaluate independently via `/scenarios -> four_families` + `/analytics -> decision.pillars` + `/adaptive-decision` without forced bias or suppressing opposing hypotheses.

## 3. Canonical Scenario Catalogue (`scenario-catalogue` & `scenario-intel`)
- **Families A–J (96 scenarios):** Trend (`A01–A04`), Liquidity (`B01–B10`), Reversal (`C01–C08`), Continuation (`D01–D09`), Range/Auction (`E01–E10`), Displacement (`F01–F09`), Flow/Positioning (`G01–G14`), Options/Volatility (`H01–H10`), Intermarket/Session (`I01–I10`), Failure/System (`J01–J12`).
- **Visual Observations (6 scenarios):** `VIS_01`–`VIS_06`.
- **Adaptive Decision Engine (`S01–S15`):** Ranked competition & policy eligibility on `scenario-intel`.
