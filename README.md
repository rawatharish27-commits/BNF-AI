## Permanent one-click deployment (Termux)

Extract this project once into one stable folder. Keep using that same folder; do not
extract a new project for routine fixes. Put CSV inputs in `data/import/`.

From the project folder, run:

```bash
bash ONE-CLICK.sh
```

The launcher creates `.venv` only when missing, installs dependencies into that
environment, backs up the existing database before schema initialization, validates
`config/research.json`, initializes/verifies SQLite, runs tests and engine checks,
processes one unambiguous CSV if present, starts the local API, and opens the dashboard
when Termux:API is installed. With no CSV it starts using the existing database; it
never creates synthetic market data. It preserves `data/research.sqlite`, `data/import/`,
`exports/`, and `backups/`; it does not wipe or recreate them.

For setup and tests only (no pipeline run):

```bash
bash deployment/termux/install.sh
```

For a later run, use the same `bash ONE-CLICK.sh` command. Send the complete error
output if it fails; apply fixes to this same project directory. The project does not
self-update from a remote server because no source repository/deployment endpoint is
configured.

# BNF-AI · BNF Agent 2.6

A modular, local-first **market-data research and event-intelligence** application.
It implements the 27-engine architecture as independent, testable modules and a
shared research pipeline. An optional Angel One connection supplies read-only
market data; a separate rule-based SMC evaluator can send conditional futures
alerts. It never places broker orders, and options alerts remain blocked without
a trusted volatility/model input.

## Core invariants
- Spot, Futures and Options have distinct instrument identities and data streams.
- Spot never inherits Futures volume, bid/ask, depth or OI.
- Every datum retains event time, receive time, source and provenance.
- Evidence classes are `OBSERVED`, `DERIVED`, `PROXY`, `HYPOTHESIS`, `UNKNOWN`.
- Missing source fields stay unknown; no synthetic market values are generated.
- Events are append-only and reproducible against a config/code version.
- Participant identity or intent is never asserted from price/volume patterns.
- Research analytics are descriptive/historical; SMC alerts are conditional rule
  outputs, not guarantees or broker instructions.

## Install
Python 3.10+:
```bash
python -m venv .venv
# Windows: .venv\Scripts\Activate.ps1
# Termux/Linux: source .venv/bin/activate
pip install -e ".[api,test]"
pytest -q
```

## CSV input
Required: `timestamp,instrument,asset_class,open,high,low,close`
Optional: `receive_time,source,sequence,volume,bid,ask,bid_size,ask_size,trade_price,trade_size,trade_side,oi,expiry,strike,option_type,iv,delta,gamma,vega,theta`
`asset_class`: SPOT/FUTURES/OPTIONS. Use ISO-8601 timestamps. Optional data is used only when actually present.
For depth, use `--depth-jsonl path/to/depth.jsonl`; see `docs/DEPTH_JSONL.md`.

## Commands
```bash
bnf-agent validate path/to/data.csv
bnf-agent run path/to/data.csv --db data/research.sqlite
bnf-agent report --db data/research.sqlite
bnf-agent export --db data/research.sqlite --out exports
bnf-agent replay path/to/data.csv --db data/replay.sqlite
bnf-agent run path/to/data.csv --depth-jsonl path/to/depth.jsonl --db data/research.sqlite
bnf-agent verify --db data/research.sqlite
```

## Local API
```bash
uvicorn bnf_agent.api:app --host 127.0.0.1 --port 8765
```
Endpoints: `/health`, `/summary`, `/events`, `/instruments`, `/quality`, `/research`,
`/stream`, `/live`, `/market`, `/connection`, `/history`, `/history/research`,
and `/history/engines`.
The responsive dashboard is served at `/`. It reads engine outputs produced by the
existing research pipeline; the UI/API do not recalculate strategy logic.

## Desktop and phone dashboard

The same Python web app runs on Windows, macOS, Linux, and Android through Termux.
On a computer, install and start it from the project folder:

```bash
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
pip install -e ".[api,test]"
python -m uvicorn bnf_agent.api:app --host 127.0.0.1 --port 8765
```

Open `http://127.0.0.1:8765` in a desktop or mobile browser. On Android, use the
Termux one-click launcher above and open the same local URL on the phone. The
dashboard adapts to narrow and wide screens and refreshes its read-only status
automatically. To populate research panels, process your own normalized market CSV
with `bnf-agent run path/to/data.csv`; no synthetic market data is created.
The server binds to loopback by default so the dashboard is not exposed to the
local network unless you deliberately change the bind address.

Use **Connect Angel One** in the dashboard to enter SmartAPI key, client code, PIN,
and TOTP seed. After explicit consent, the app stores these only in the local
`credentials.env` file with owner-only permissions (excluded from Git), downloads
Angel One's official instrument master, and verifies the read-only REST/WebSocket
connection before starting the existing live research pipeline. The selected ATM
and option strike range are applied when subscriptions are generated. Use rotated
credentials; never paste credentials into chat or commit them. The form requires
the `api` extra, which includes WebSocket support.

The Angel One banner reflects the local WebSocket and live-analysis status files.
Live collection also requires the user's local credentials, token subscriptions, and
explicit instrument metadata; the dashboard does not log in or invent these values.
When the market is closed, use **Sync history** to fetch 30 calendar days of official
BANKNIFTY Spot five-minute candles. The candles are processed by the existing research
pipeline and displayed separately from live ticks.
See `docs/SMARTAPI_WEBSOCKET_STREAM.md` for the local setup and connection check.

## Deployment
- Windows: `deployment/windows/install.ps1`, then `run.ps1`, `status.ps1`, `backup.ps1`.
- Termux: `bash deployment/termux/install.sh`, then `run.sh`, `health.sh`, `backup.sh`.
- 4 GB RAM suitability is not claimed until measured on the actual device.

## Important open configuration decisions
The PDF specification leaves market-specific numeric thresholds, session calendar,
source field mapping, contract universe, expiry policy, pivot definitions, FVG/OB
rules, auction method, quote freshness, OI cadence and outcome horizon unresolved.
These are explicit config values or `NOT_CONFIGURED`, not guessed defaults.

## v2.2 additions\nStrict JSONL displayed-depth ingestion, best displayed bid/ask and spread, per-price level additions/removals/quantity deltas, append-only depth storage, configuration version ledger, raw/depth/event integrity hashes, and `verify` command.\n\n## v2.1 additions
Configurable session status/holidays/opening range, OB heuristic (explicitly
method-labelled), structure close-through-pivot observations, depth snapshot
change records, fixed-window sweep follow-up, options expiry aggregation,
coverage report, source-row attribution and append-only research event lifecycle.


### Separate asset-class files

The primary CSV may contain Futures or a mixed stream. To keep asset classes distinct, pass separate Spot and Options files when available:

```bash
bnf-agent run data/import/BANKNIFTY_FUTURES_5m.csv \
  --spot-csv data/import/BANKNIFTY_SPOT_5m.csv \
  --options-csv data/import/BANKNIFTY_OPTIONS_5m.csv \
  --db data/research.sqlite --config config/research.json
```

`validate` and `replay` accept the same `--spot-csv` and `--options-csv` arguments. Cross-market basis is calculated only from distinct Futures and Spot rows with a matching `underlying` and configured timestamp-skew limit. Options summaries use only the Options stream. Missing streams remain unavailable; they are not synthesized.

The `replay` command runs the same input pipeline twice and reports whether the generated event fingerprints match. This is a determinism check, not a historical market prediction or live trading feature.

## v2.3 single-launch operation (Termux)

1. Keep this project folder in place. Do not extract a second copy over it.
2. Put normalized source CSV files in `data/import/` (required columns: `timestamp,instrument,asset_class,open,high,low,close`).
3. Run `bash ONE-CLICK.sh` once. It installs/updates the local environment, runs the test suite, starts the read-only local API/dashboard, and processes a selected CSV when available.
4. Open `http://127.0.0.1:8765` in the phone browser. Engine readiness is at `/engines`.

The launcher preserves `data/research.sqlite`, `data/import/`, `config/research.json`, and exports. Re-running the same normalized input is idempotent for raw rows, research events, lifecycle entries, depth records, and config versions. Logs are stored in `logs/`.

### Honest engine status

The `/engines` endpoint reports all 27 architecture slots as `PASS`, `PARTIAL`, `NOT_CONFIGURED`, `NOT_RUN`, or `FAILED`. `PASS` means the corresponding code path/module ran or is available; it does not imply profitable predictions or institutional participant identification. Depth, options, Spot/Futures basis, and futures order-flow require their actual source fields/streams. Classification remains `NOT_CONFIGURED`. The bundled starter thresholds in `config/research.json` are explicit provisional defaults and should be calibrated against the user's data before relying on research outputs.

This is a local research and dashboard system with an optional read-only broker
market-data connection. It can send conditional futures alerts but never places
orders; options model alerts stay blocked until trusted IV data is available.
The auction profile is a bar-close proxy, not tick-level volume-at-price;
displayed depth cannot reveal hidden liquidity; participant identity/intent is
not inferred.


## Safe in-place update and one-click startup

The project is local-first and read-only with respect to brokerage execution. The
one-click launcher runs tests, checks the 27-engine registry, starts the local
FastAPI dashboard, and optionally processes a selected CSV. It does not delete
`data/research.sqlite`, files under `data/import/`, or the user's
`config/research.json`.

For an in-place update, extract the ZIP over the existing `BNF_AGENT_FINAL`
folder while excluding `BNF_AGENT_FINAL/data/*` and
`BNF_AGENT_FINAL/config/research.json`. Keep a separate backup before updating.

Engine statuses are evidence-based: PASS, PARTIAL, NOT_CONFIGURED, NOT_RUN,
or FAILED. A module being present does not establish that its required market
data exists. Missing depth, quote, options, or Spot inputs remain visibly
partial/not configured.


## 2.3.3 operational notes
- The dashboard presents engine-by-engine status, reasons, and input coverage.
- The launcher auto-detects a single companion `*SPOT*.csv`, `*OPTIONS*.csv`,
  or `*DEPTH*.jsonl` in `data/import`; ambiguous multiple matches are not chosen.
- Explicit paths can be supplied with `BNF_SPOT_CSV`, `BNF_OPTIONS_CSV`, and
  `BNF_DEPTH_JSONL` environment variables.
- Starter liquidity/structure/auction settings are review-required, not calibrated.
- Classification currently archives manually supplied labels; automated
  classification is not implemented.
- Broker integration is read-only market data. Conditional futures alerts are
  not broker orders; the application does not place, modify, or cancel orders.

## Angel One SmartAPI (read-only market-data connector)

This build includes a read-only SmartAPI FULL-quote snapshot client. It can collect LTP/OHLC, volume, OI and the returned best-five depth snapshot for configured exchange tokens. It does not implement order placement, modification or cancellation. FULL quote supports up to 50 tokens per request; keep polling within the broker's published rate limits. For continuous low-latency streaming, use the official WebSocket Streaming 2.0 contract; this snapshot client is not a WebSocket substitute.

Configure token metadata in a private copy of `config/smartapi_instruments.example.json`. Keys use `EXCHANGE:TOKEN`; metadata must explicitly declare `asset_class`, `underlying`, and derivative `expiry`/option fields. Do not infer instrument type from a symbol name. Set credentials/network metadata as environment variables (never commit them): `ANGEL_API_KEY`, `ANGEL_JWT_TOKEN`, `ANGEL_CLIENT_LOCAL_IP`, `ANGEL_CLIENT_PUBLIC_IP`, `ANGEL_MAC_ADDRESS`. The client does not request or store passwords, PINs, TOTP seeds or API secrets in config files.

The pipeline supports `underlying_map_file` for explicit Spot/Futures mapping and `classification_mode: AUTO_RULES_RETROSPECTIVE` for two-candle historical labels. These are descriptive historical annotations, not forward predictions or trade recommendations.

`config/nse_fo_holidays_2026.json` contains the NSE F&O 2026 holiday dates from NSE F&O circular Ref. 212/2025. It is segment-specific; do not apply it to NSE Cash without checking the cash-segment calendar.


## Android home-screen shortcut and SmartAPI read-only setup
See `docs/TERMUX_WIDGET_AND_SMARTAPI_SETUP.md`. The one-click launcher registers a
Termux:Widget shortcut when possible. Live broker data requires the user's local
SmartAPI session credentials and verified exchange-token mapping. The current
SmartAPI connector is REST FULL Quote snapshots; it is not continuous WebSocket
streaming. No order execution endpoints are implemented.


Final scope: see `docs/FINAL_SCOPE_AND_SETUP.md`. Telegram is restricted to operational health notifications only. No market-direction alerts or broker order execution are included.


For the consolidated v2.5.0 scope, read `docs/FINAL_SCOPE_AND_SETUP.md` and `docs/SMARTAPI_WEBSOCKET_STREAM.md`.


v2.6.0: `credentials.env.example` template, official SmartAPI WebSocket packet layouts, best-five depth decoding, and SQLite live tick persistence. See `docs/FINAL_SCOPE_AND_SETUP.md`.
