# 2.1.0\n- Added configurable session/opening-range context and OB annotation heuristic.\n- Added structure-break observations, depth change tracking, sweep follow-up, options expiry aggregation, event attribution and lifecycle records.\n- Expanded tests to 12 passing cases.\n\n# 2.0.0\n- Initial modular 27-engine research architecture.\n

## v2.2.0
- Added strict JSONL displayed-depth ingestion to the main pipeline and CLI.
- Added best displayed prices/spread and per-price level state deltas.
- Added append-only depth snapshot storage, configuration version ledger, SHA-256 integrity checks, and `verify` command.
- Fixed SQLite report retrieval for the research_events table and added backwards-compatible schema upgrades.
- Added depth parser, analytics, and ledger tests.


## 2.2.1 — pipeline correctness patch
- Cross-market basis now receives distinct Futures and Spot streams; it no longer compares a stream with itself.
- Added optional `--spot-csv` and `--options-csv` inputs to validate/run/replay commands.
- Futures execution/microstructure and Options context consume their respective asset-class streams.
- Duplicate research event IDs are filtered before lifecycle transitions, preventing repeated WATCH transitions for the same case.
- `replay` now executes the pipeline twice and reports whether the event fingerprints match.
- Asia/Kolkata session conversion uses a fixed UTC+05:30 offset, avoiding a system `tzdata` dependency on Termux.
- Raw storage now includes rows supplied through separate Spot and Options CSV inputs.
- Automatic research-family classification remains explicitly NOT_CONFIGURED; no labels are inferred.

## 2.3.1 — merged in-place build
- Restored configured timestamp-skew validation and config version/hash in API quality.
- Kept multi-stream Spot/Futures/Options ingestion and deterministic event de-duplication.
- Kept idempotent raw/depth/lifecycle persistence and backfilled hashes for legacy rows.
- Added read-only `/verify` API endpoint and hardened API resource closing.
- One-click launcher uses absolute database/config paths, optional stream inputs, skips pip self-upgrade, and checks API readiness.

## 2.3.2 — evidence-based engine readiness
- Corrected false PASS states for empty bid/ask, OI, trade, depth, options and Spot inputs.
- Engine report now carries source and field coverage alongside each engine status.
- Added regression tests for missing quote/OI/depth/Spot data.
- Fixed the one-click launcher final status line so it no longer fails on a quoted PID path.
\n## 2.3.3 — starter configuration for four pending engines
- Added explicit, review-required starter thresholds for liquidity references,
  swing structure and bar-close auction profile.
- One-click startup fills only missing/null configuration keys and preserves
  all existing non-null user values.
- Classification is configured for manual research-label archiving only;
  automatic family inference remains disabled and is reported PARTIAL.
- Starter thresholds are not represented as instrument-calibrated values.

## 2.3.3 operational completion pass
- Replaced the raw JSON-only dashboard engine section with a readable 27-engine status table,
  reason strings, status counts, and source coverage.
- Added deterministic companion input discovery for one Spot, Options, and depth file.
- Aligned API package version metadata.

## Pending integrations — user-supplied metadata
- Wired source-labelled event calendar metadata into the research pipeline.
- Wired user-supplied ISO session holiday lists; no holiday dates are fabricated.
- Wired historical manual classification labels with source-event ID validation.
- Automatic pattern classification and exchange calendar synchronization remain out of scope until a validated rulebook/source is supplied.


## v2.3.6 — SmartAPI read-only data integration and research completion
- Added Angel One SmartAPI FULL quote snapshot client for broker-returned quote/OI/best-five depth fields.
- Added metadata-enforced instrument mapping and depth JSONL export.
- Added explicit Spot/Futures underlying enrichment.
- Added retrospective two-candle historical pattern labels (not forecasts).
- Added NSE F&O 2026 holiday calendar sourced from circular Ref. 212/2025.
- Added tests for metadata mapping, depth normalization, and historical labels.
- Existing `config/research.json` and `data/` are intentionally excluded from update archives.
- Limitation: this release does not yet implement SmartAPI WebSocket Streaming 2.0; REST snapshots are not tick-by-tick streaming.

## v2.6.1 (additive)
- Added `bnf_agent/smartapi/auth.py`: PIN+TOTP login, token refresh, profile check, session cache, end-to-end REST+WebSocket check.
- WebSocket collector and snapshot command now obtain/refresh the session automatically; CLI `smartapi-login`, `smartapi-connect`.
- ONE-CLICK runs the live check and starts the stream with either manual tokens or PIN+TOTP. No other behaviour changed.

## v2.6.2 (additive)
- `smartapi-setup`: auto-generates token list + instrument map from the official Angel One master.
- `live-run`: WebSocket ticks -> sampled rows -> all engines -> DB/exports/dashboard; `/live` endpoint.
- Stream: optional per-group subscription mode, `on_tick` callback, optional raw tick log switch (defaults unchanged).
