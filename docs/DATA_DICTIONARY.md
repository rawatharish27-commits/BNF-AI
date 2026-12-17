# BNF-AI Data Dictionary & Evidence Contract

## 1. Evidence Provenance Classifications
- `OBSERVED`: Directly emitted by a validated broker/feed source without client synthesis.
- `DERIVED`: Deterministic calculation strictly from `OBSERVED` bars/ticks (e.g., ATR, BOS/CHoCH, basis, RSI, volatility).
- `PROXY`: Disclosed approximation when direct exchange source is unavailable (e.g., bundled NIFTY 500 sector-normalized index weights, bar-close volume profile / Lee-Ready order-flow proxy).
- `HYPOTHESIS`: Research interpretation (e.g., cross-market correlations, absorption-like behavior). Never carries `causal_claim: true`.
- `SYNTHETIC`: Generated scenario verification fixtures (`GET /scenarios/fixtures`). Strictly excluded from live/historical probability calibration.
- `UNKNOWN` / `NOT_SUPPORTED`: Missing, stale, skewed, or asset-unsupported fields (e.g., SPOT volume/OI, missing Option Greeks/`Rho`, equity depth when Mode 2 active). Never coerced to `0` or rendered as `PASS`.

## 2. Five-Timestamp & Sequence Provenance Contract
Every normalized tick (`raw_events`, `raw_tick_audit`) and lifecycle transition (`lifecycle_transitions`) tracks:
1. `event_time` / `exchange_time`: Exchange-reported timestamp (`INVALID`/`UNKNOWN` if skewed or 0 — never forged from local clock).
2. `receive_time`: Local UTC ISO timestamp when packet arrived.
3. `detection_time`: Timestamp when structure/scenario detector evaluated the bar/event.
4. `recording_time`: SQLite persistence timestamp.
5. `confirmation_time`: Timestamp when lookback/close confirmation completed (enforcing zero lookahead).
Plus `exchange_sequence`, `local_sequence`, `method` (`WS_MODE_1` | `WS_MODE_2` | `WS_MODE_3` | `REST`), `quality` (`HEALTHY` | `DEGRADED` | `INVALID` | `UNKNOWN`), `timezone` (`Asia/Kolkata`), and `raw_ref`.

## 3. Asset Class Contracts
- **SPOT (`NSE`)**: Index LTP & OHLC only (`volume: null`, `oi: null`, depth `NOT_SUPPORTED`).
- **FUTURES (`NFO`)**: Contract identity includes expiry (`BANKNIFTY-FUT-30DEC2026`). Supports OHLC, volume, OI, Mode 3 displayed 5-level depth, near/next rollover spread, and Spot-Futures basis (forced `UNKNOWN` on stale, mismatched, or skewed quotes).
- **OPTIONS (`NFO`)**: Contract identity keyed by `underlying + expiry + strike + CE/PE`. Tracks CE/PE OI, volume, PCR, max pain, observed Angel One Greeks (`Delta`, `Gamma`, `Theta`, `Vega`, `IV`), and missing Greeks numerator/denominator (`missing_greeks_count`). `Rho` stays `UNKNOWN` unless supplied.
- **EQUITY (`NSE` / `NIFTY_500`)**: Versioned `instrument_universe_master` (500 active members), `nifty500_membership_history`, `sector_index_weights`. Live Mode 2 quote updates LTP/OHLC/volume; depth explicitly stays `depth_available: false` (`depth_entitlement_claimed: false`).
- **COMMODITY (`MCX`)**: `mcx_contract_master` (Bullion, Energy, Base Metals, Other) with `exchange`, `symbol`, `base_commodity`, `token`, `commodity_category`, `expiry`, `contract_multiplier`, `lot_size`, `tick_size`, `price_unit`, `trading_session`, `session_phase` (`MORNING_IST` | `US_OVERLAP_IST` | `LATE_EVENING_IST` | `CLOSED`), and `settlement_meta`. External Brent/WTI crude macro feed stays strictly isolated from MCX CRUDEOIL.

## 4. Additive SQLite Schema Additions (Phase 13)
`schema_migrations`, `instrument_universe_master`, `nifty500_membership_history`, `sector_index_weights`, `mcx_contract_master`, `commodity_session_metadata`, `raw_tick_audit`, `tick_quality_ledger`, `subscription_coverage`, `cross_asset_sync_audit`, `feed_entitlement_status`, `engine_execution_ledger`, `telegram_regression_ledger`.
