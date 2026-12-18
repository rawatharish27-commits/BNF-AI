# BNF-AI 7-Workspace / 52-Page Navigation Map

## 01 · Command Center (5 Views) — `ws-command-center`
1. `executive-overview` (`#command-center/executive-overview`) — Row 1 5 Market Pulse cards (NIFTY 50, BANKNIFTY, INDIA VIX, FUT Near, GIFT NIFTY), Row 2 67/33 Chart Workbench + Research/System State rail, Row 3 Four Families / Scenario Competition / Evidence Coverage / Engine Execution, Row 4 Breadth / Options / Futures / Psychology, Bottom Event Stream.
2. `market-pulse` (`#command-center/market-pulse`) — Live vs historical cross-asset quote matrix.
3. `global-context` (`#command-center/global-context`) — GIFT NIFTY, macro feeds (`USD/INR`, `DXY`, `US10Y`, `CRUDE`, `FII/DII`) & BNF/NIFTY RS.
4. `research-readiness` (`#command-center/research-readiness`) — P1–P5 implementation priorities, 37 engine count, source capability matrix.
5. `system-readiness` (`#command-center/system-readiness`) — Service health matrix, WebSocket state, RSS/CPU, Telegram/LLM readiness.

## 02 · Market Intelligence (10 Views) — `ws-market-intelligence`
6. `market-monitor` — DB series inventory + live quote table.
7. `chart-studio` — Full multi-timeframe candlestick/volume workbench (`1m..1W`), SMC overlays, replay playback & hover tooltip.
8. `structure-lab` — Swings (`HH/HL/LH/LL`), protected pivots, BOS/CHoCH, separated FVG & OB lifecycles, Dealing Range.
9. `liquidity-intel` — `EQH`/`EQL` clusters, `BSL`/`SSL` sweep lifecycles.
10. `futures-positioning` — Near/Next futures, spot-futures basis chart & reconciliation, OI & OI regime, calendar spread.
11. `options-intel` — Spot-anchored ATM strike, full CE/PE Option Chain, OI/Vol PCR, Max Pain, strike migration.
12. `greeks-volatility` — Angel One observed Delta/Gamma/Theta/Vega/IV (Rho explicitly `UNKNOWN`), user-triggered refresh POST, IV skew, RV, ATR.
13. `orderflow-research` — Mode 3 5-level Bid/Ask DOM (`OBSERVED`), resiliency, strictly disclosed `PROXY` CVD & footprint.
14. `auction-profile` — POC, Developing POC, VAH/VAL, HVN/LVN histogram, Initial Balance, RVOL, Auction state.
15. `mtf-analysis` — Independent `1M`–`1m` trend matrix, alignment score & HTF/LTF conflict notes.

## 03 · Research Intelligence (9 Views) — `ws-research-intelligence`
16. `engine-observatory` — All 37 engines `E00–E36` with registration vs execution separation, dependencies & error details.
17. `four-families` — Bullish/Bearish Reversal & Continuation eligibility, P1–P6 pillars & Adaptive reconciliation.
18. `scenario-intel` — Adaptive ranked scenarios `S01–S15`, active canonical `A01–J12` candidates, batch verification POST.
19. `scenario-catalogue` — Searchable 102 scenario registry (`A01–J12` + `VIS_01–06`) & watermarked synthetic fixtures.
20. `competing-hypotheses` — Coexisting bull/bear hypotheses + provisional pattern human approval queue.
21. `psychology-intel` — Candle/Big-Player/Chart/Trap engines + baseline vs psychology empirical comparison.
22. `evidence-explorer` — Taxonomy counts (`OBSERVED/DERIVED/PROXY/HYPOTHESIS/UNKNOWN`), persisted ledger & `OD-01..OD-14`.
23. `relationship-graph` — E28 causal event chains (`Sweep -> CHoCH -> Zone`).
24. `regime-transitions` — E32 market regime shifts across trend & volatility.

## 04 · Research Validation (7 Views) — `ws-research-validation`
25. `replay-studio` — E25 SHA-256 deterministic replay verification & signed bundle export POST.
26. `paper-research` — Cost-adjusted chronological simulation (`CLOSE_CONFIRMATION`, `NEXT_BAR_OPEN`, `MIDPOINT_LIMIT`) & run save POST.
27. `outcome-attribution` — E33 post-event MFE/MAE forward outcomes.
28. `probability-calibration` — E34 cohort-isolated Wilson 95% CI with `NO SAMPLE (<10)` guard.
29. `no-lookahead-auditor` — E35 prefix-invariance leakage verification.
30. `historical-performance` — Persisted strategy runs, tracked signal ledger & synthetic benchmark suite.
31. `version-comparison` — Side-by-side E25 baseline vs alternate threshold profile diff.

## 05 · Market Universe (7 Views) — `ws-market-universe`
32. `nifty500-universe` — 500 constituents search, sector filter, token coverage & queued 25-stock batch evaluation POST.
33. `sector-intel` — Sector participation with explicit weight provenance disclosure.
34. `market-breadth` — Universe & constituent Advancing/Declining ratio & constituent sync POST.
35. `mcx-commodities` — 14 MCX contracts (Bullion/Energy/Metals), session calendar, lot/tick specs & contract analytics drill-down.
36. `intermarket-feeds` — GIFT NIFTY / Upstox refresh / macro adapters (unconfigured feeds stay `UNKNOWN`).
37. `calendar-sessions` — NSE F&O + MCX holiday calendars & official refresh POST.
38. `instrument-registry` — Active asset::instrument series & master version history.

## 06 · Automation & Supervision (7 Views) — `ws-automation-supervision`
39. `ai-supervisor` — Autonomous diagnosis POST & 6 safe bounded self-heal controls.
40. `agent-observatory` — All 17 supervisor agents `AG01–AG17` status & permission levels.
41. `diagnostics` — Cross-feed dependency checks, psychology validators & freshness policies.
42. `incident-centre` — Open incidents, supervisor findings & quarantined malformed packets.
43. `proposal-review` — `LEVEL_3_PROPOSE_ONLY` sandbox-test & human approve/reject controls.
44. `telegram-delivery` — Pause/resume toggle, manual Summary/Health dispatch & validator ledger.
45. `audit-trail` — Immutable engine, config, supervisor & SQLite ledger audit history.

## 07 · Platform Control (7 Views) — `ws-platform-control`
46. `data-source-manager` — SmartAPI WS/REST controls (`Start`/`Stop` services, scoped historical sync) & capabilities.
47. `data-quality-centre` — Tick telemetry, rejected ticks ledger, ingestion gaps & bar completeness.
48. `service-monitor` — Service health matrix, RSS/CPU/load & bounded in-memory queues.
49. `database-storage` — SQLite WAL stats, migrations, Backup/Compact/Retention controls.
50. `configuration-centre` — Angel One/Telegram/LLM setup wizards, `/llm/discover`, Research Config & Firebase Cloud Workspace Sync.
51. `security-access` — Read-only verification, encrypted key masking & optional bearer token session binding.
52. `system-logs` — Structured log stream with `INFO`/`WARN`/`ERROR`/`AUDIT` filtering.
