# BNF-AI Dashboard Open Questions (`DASHBOARD_OPEN_QUESTIONS.md`)

Per the **FINAL AUTHORITY RULE** of the BNF-AI Dashboard Strict UI Implementation Contract:
> *"If an implementation detail is not specified, do not invent a new product feature or redesign. Record the uncertainty in DASHBOARD_OPEN_QUESTIONS.md and ask for approval. Do not proceed beyond an unresolved design decision by making your own assumption."*

Please confirm/approve the following items before modifying `src/dashboard.html`:

---

## OQ-01: Conflict Between Strict UI Spec and Existing Test Suite (`tests/*.test.ts`)
- **Finding:** Existing tests (`tests/blueprint.test.ts`, `tests/phase13_15_db_api_ops.test.ts`, `tests/master_spec_fixes.test.ts`) read `src/dashboard.html` directly and assert:
  - Old color hex codes (`#0B1018`, `#151E2B`, `#E8EDF5`, `#18C58B`, `#F05261`, `#E8B84A`, `#42A5F5`) instead of the new strict palette (`#0B1220`, `#111D2B`, `#172638`, `#E8B940`, `#F1F5F9`, `#94A3B8`, `#22C55E`, `#EF4444`).
  - Old 18–21 `data-tab="..."` / `id="ws-..."` sections (`system-overview`, `monitor`, `liquidity`, `futures`, `options`, `greeks`, `orderflow`, `auction`, `evidence`, `replay`, `paper`, `health`, `nifty500`, `sector-breadth`, `commodities`) instead of the new strict 9 pages (`Overview`, `Market Structure`, `Engine Monitor`, `Scenario Lab`, `Psychology Lab`, `Research Tracker`, `Data Sources`, `System Logs`, `Settings`).
- **Question:** How should this be resolved?
  1. **(Recommended)** Replace `src/dashboard.html` with the strict 9-page dashboard and update the outdated HTML-assertion tests in `tests/` to verify the new 9-page spec and palette (keeping all backend logic tests intact); **OR**
  2. Serve the new strict dashboard at `/` (`src/dashboard_v2.html` or `src/dashboard.html` with legacy tests untouched — which requires changing `server.ts` route mapping or failing `npm test`).

## OQ-02: Missing Visual Reference Image
- **Finding:** The prompt noted that image generation failed with a technical error, so no visual reference image was attached, while the contract states *"The approved dashboard specification and visual reference are the source of truth."*
- **Question:** Should implementation proceed using ONLY the text wireframe, positioning table, fixed tokens, and 9-page specification in the master brief as the sole visual authority?

## OQ-03: Header 6 Links vs. Sidebar 9 Pages
- **Finding:** Section 3A specifies 6 middle navigation links in the Header (`Overview`, `Market Structure`, `Engines`, `Scenarios`, `Research`, `Data Sources`), while Section 5 specifies 9 pages (`Overview`, `Market Structure`, `Engine Monitor`, `Scenario Lab`, `Psychology Lab`, `Research Tracker`, `Data Sources`, `System Logs`, `Settings`).
- **Question:** Please confirm that:
  - The **Header** middle bar displays those exact 6 links (`Overview`, `Market Structure`, `Engines` → Engine Monitor, `Scenarios` → Scenario Lab, `Research` → Research Tracker, `Data Sources`) and the right side includes the `Settings` icon/button.
  - The **Sidebar** (220 px expanded / 72 px collapsed) displays all **9 pages** (`Overview`, `Market Structure`, `Engine Monitor`, `Scenario Lab`, `Psychology Lab`, `Research Tracker`, `Data Sources`, `System Logs`, `Settings`).

## OQ-04: Disposition of Existing Specialized Research Views (NIFTY 500, MCX Commodities, Options/Greeks, AI Supervisor)
- **Finding:** The current `src/dashboard.html` contains dedicated pages for `Options Chain`, `Greeks & IV`, `Order Flow`, `Auction Profile`, `Futures & OI`, `NIFTY 500 Universe`, `Sector & Breadth`, `Commodity Market (MCX)`, and `AI Supervisor (17 Agents)`. Strict Rule 2 says: *"Do not add, remove, rename or merge dashboard sections without explicit approval."*
- **Question:** Should those extra views be completely removed from the UI (keeping strictly the 9 specified pages only), or should any of them (e.g., NIFTY 500 / MCX / Supervisor / Options) be housed as sub-tabs inside `Market Structure`, `Data Sources`, or `Engine Monitor`?

## OQ-05: Scenario Engine A–J vs. Adaptive S01–S15 Mapping
- **Finding:** The spec asks for *"A–J scenario matrix"* with ID, Name, Current status, Supporting evidence, Conflicting evidence, Confidence/sample coverage, and Invalidation conditions. In `/scenarios`, the 102 `A01`–`J12` registry entries only carry static catalogue definitions (`invalidation_conditions`, `status: "APPROVED"`), while runtime detections appear in `active_candidates[]` (A–J) and `adaptive_decision.ranked_scenarios[]` (`S01`–`S15`).
- **Question:** On the Overview Scenario Engine table (50% width), should we render:
  - Active/detected A–J candidates first followed by A–J family rows (showing `INACTIVE` / `UNKNOWN` for unmatched rows), with a family filter (`A`–`J`)? Or summarize by the 10 families `A`–`J` on Overview and show the full 102-row `A01`–`J12` + `S01`–`S15` tables inside `Scenario Lab`?

## OQ-06: Historical Replay Selector Behaviour Without Backend Changes
- **Finding:** The main chart toolbar specifies a *"Historical replay selector"*, and the brief states *"Backend, strategy engine, database aur market-data logic ko is task mein touch na karne diya jaye."*
- **Question:** Should the Historical Replay Selector allow selecting between (a) stored historical series from `/history/catalog` + `/candles`, and (b) scrubbing a client-side bar cutoff slider over loaded `/candles` data (plus `/library/conditions` synthetic benchmark archive clearly badged `SYNTHETIC` in `Scenario Lab`), without adding new backend endpoints?

## OQ-07: Desktop & Mobile Screenshot Verification Environment
- **Finding:** Neither Chromium nor Playwright is pre-installed in this execution container (`which chromium playwright` returned none).
- **Question:** May we install Playwright/Chromium temporarily or use an available headless browser to capture the mandatory 1536×1024 and 390×844 screenshots, or should visual acceptance screenshots be verified in the user's browser environment?
