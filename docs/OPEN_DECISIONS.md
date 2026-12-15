# Open decisions — deliberately not fabricated
Source field map; exact instrument universe; active futures expiry/rollover source;
exchange session/holiday calendar; EQH/EQL tolerance/minimum touches/age;
swing pivot and internal/external structure rules; BOS/CHoCH semantics;
sweep breach/reclaim/expiry semantics; OB origin/mitigation rules; FVG minimum gap;
displacement normalization; auction profile allocation and acceptance/rejection;
trade-side classification source; depth levels and freshness; market impact windows;
OI cadence; basis skew; options universe and Greeks model; cross-market constituent map;
hypothesis contradiction policy; lifecycle timeouts; retention/resource limits;
evaluation horizon and minimum sample size.

All such settings default to null or NOT_CONFIGURED. No fabricated feed, session calendar,
threshold, accuracy or profitability claims.


## User-supplied files now supported by pipeline
- `session_holidays_file`: JSON array of ISO `YYYY-MM-DD` dates. The system does not
  ship or invent exchange holidays.
- `event_calendar_file`: JSON array of objects with `timestamp`, `title`, and `source`.
  Nearby events are attached as calendar metadata; they are not treated as causal signals.
- `classification_labels_file`: JSON array of manually reviewed cases with `family`,
  `source_event_ids`, `observed_at`, and optional `evidence_bundle`. Every event ID
  must exist in the current run. Labels are archival only, not predictions.

## Blueprint Section 12 — Open Decisions Register (AI Must Not Invent)
1. **Source capability/entitlements**: Verify SmartAPI fields, historical depth/footprint entitlements (`UNSUPPORTED` in live WS; bar-close proxy only).
2. **Swing/pivot confirmation**: Starter `swing_lookback = 3` requires delayed confirmation; zero-repaint enforced by E35.
3. **EQH/EQL tolerance**: Starter `equal_level_tolerance = 0.0005` (`0.05%`), `equal_level_min_touches = 2` — requires multi-month parameter study.
4. **Sweep/reclaim/rejection**: Price/time close rules and `UNRESOLVED` expiry windows remain configurable research variants.
5. **FVG/OB lifecycle**: `CREATED -> ACTIVE -> TESTED -> PARTIAL_MITIGATION -> FULL_MITIGATION -> INVALIDATED -> EXPIRED` (`fvg_min_gap`, `ob_minimum_body`) thresholds require multi-session fixture approval.
6. **Displacement thresholds**: Starter `1.5x ATR(20)` requires regime-specific normalization study across low/high VIX states.
7. **Auction acceptance/rejection**: Bar-close 20-bin proxy only (`PROXY`); true tick volume-at-price requires L3 tick feed.
8. **Aggressor-side classification**: SmartAPI WebSocket does not supply aggressor side; CVD/delta labeled `PROXY` / `UNKNOWN`.
9. **OI interpretation**: Descriptive context (`LONG_BUILDUP`, `SHORT_BUILDUP`, `SHORT_COVERING`, `LONG_UNWINDING`) only; never infers institutional identity.
10. **Greeks source/formula**: `OBSERVED` only from Angel One Option Greeks API; missing strikes/Rho remain `UNKNOWN` (never Black-Scholes fabricated).
11. **Outcome horizon**: Scenario `outcome_window` (`12` bars starter default) and E30 holdout baseline promotion thresholds require sensitivity testing.
12. **Fill/cost model**: Paper simulation separates `signal_price`, `reference_entry_price`, and `simulated_fill_price` with explicit spread, fee, slippage, latency, and bar-open gap assumptions.
13. **Retention/resource budget**: Bounded SQLite tables (`15k` raw, `5k` research events, `3k` depth), `compact` (`WAL checkpoint + VACUUM`), and log rotation tuned for Windows & Android Termux benchmarks.
14. **Calendar/macro sources**: NSE F&O 2026 holidays wired; 10 NSE constituent equities resolved dynamically from SmartAPI master using `STARTER_WEIGHT_APPROX` weights; `GIFT NIFTY`, `USD/INR`, `DXY`, `US Yields`, `Crude`, `FII/DII`, `RBI` events require approved user-supplied feeds (`UNKNOWN` otherwise).
15. **Portable Benchmark Library**: 15 inbuilt market-condition scenarios (`SYNTHETIC_BENCHMARK`) seeded into `/data/inbuilt_scenario_pack.json` and SQLite `market_condition_library` for offline verification; never presented as live exchange data.

