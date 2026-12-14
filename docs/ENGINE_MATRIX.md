# 27-engine implementation matrix — v2.1

| ID | Engine | Implementation/status |
|---|---|---|
| E00 | Instrument registry/contract manager | Registry, expiry validation, explicit rollover record |
| E01 | Ingestion/normalization | CSV parser, typed adapters, ISO timestamps, parse quarantine |
| E02 | Quality/synchronization | OHLC, duplicates, out-of-order, skew, crossed quote, negative quantities, coverage |
| E03 | Multi-timeframe bars | Independent 1m/5m/15m per stream |
| E04 | Liquidity references | Configurable EQH/EQL clusters, PDH/PDL; opening range separate |
| E05 | Liquidity distribution/resiliency | Depth snapshot and displayed quantity changes; hidden liquidity unknown |
| E06 | Sweep/interaction research | Breach/close-back records and configured fixed-window historical follow-up |
| E07 | Market structure | Confirmed pivots, HH/HL/LH/LL, retrospective close-through-pivot observations |
| E08 | FVG/OB/zone lifecycle | Configurable FVG and last-opposite-candle OB heuristic; test/mitigation states |
| E09 | Displacement/price response | Configurable rolling range expansion |
| E10 | Auction context | Bar-close volume allocation proxy; not true tick-level volume-at-price; zero-volume-only input is marked PARTIAL |
| E11 | Futures orderflow/execution | Supplied trade price/size and source-provided side only |
| E12 | Microstructure | Futures spread, midpoint, displayed size imbalance |
| E13 | Market impact | Fixed-window descriptive excursions; causality not established |
| E14 | Volatility/regime | Rolling range mean and standard deviation |
| E15 | Futures positioning | Supplied OI, volume and OI change by contract/expiry |
| E16 | Options context | Contract summaries, expiry/type aggregation, supplied IV/Greeks only |
| E17 | Cross-market | Explicit-underlying, max-skew basis join; requires mapping |
| E18 | Session/event context | Configurable session status, holidays and opening range; calendar not bundled |
| E19 | Participant behaviour | Observable-fact organizer; refuses unsupported identity/intent attribution |
| E20 | Evidence governance | Evidence taxonomy, unknowns and contradiction detection |
| E21 | Research classification | Four archival research family labels; no forward recommendation |
| E22 | Lifecycle/alerts | Append-only lifecycle state machine and delivery dedup/retry ledger |
| E23 | Candle/event attribution | Source-row provenance; recording time remains assigned by storage |
| E24 | Dashboard/operator interface | Read-only FastAPI endpoints; install optional API extra |
| E25 | Replay/analytics | Deterministic content hashes, coverage and CSV/JSON export |
| E26 | Storage/audit/configuration | SQLite append-only tables, config fingerprint and exports |

## Method limits
OB detection uses an explicit configurable last-opposite-candle heuristic, not a universal institutional order-block definition. Auction profile allocates bar volume to close-price bins and is labelled PROXY. Depth changes describe displayed quantity only. Market impact is descriptive, not causal. Session calendars and thresholds remain user-configured.

## Optional operational integrations
- `alerts/telegram_health.py` sends only allow-listed application/data-health/backup messages, using environment variables. It rejects arbitrary research-event messages.
- `app/event_calendar.py` reads a user-supplied, source-labelled calendar file. No calendar data is bundled or fabricated.
- `dashboard/page.py` provides a lightweight read-only browser dashboard over the API.
