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
To save Angel One credentials once on this device, copy
`credentials.env.example` to `credentials.env` and fill the key/client code plus
either PIN/TOTP or JWT/feed-token pair. The Python API and SmartAPI commands read
this file automatically; credentials do not need to be re-entered on each start.
The file is local-only, ignored by Git, and must never be shared.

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
Endpoints: `/health`, `/summary`, `/events`, `/signals`, `/instruments`, `/quality`,
`/research`, `/stream`, `/live`, `/market`, `/connection`, `/history`, `/market-data`,
`/market-data/ticks`, `/market-data/greeks`, and `POST /market-data/greeks/refresh`,
`/history/research`, `/history/engines`, and the same-origin
`POST /services/start` action.
The responsive dashboard is served at `/`. It reads engine outputs produced by the
existing research pipeline; the UI/API do not recalculate strategy logic.

## BANKNIFTY data coverage and strategy dashboard

The **Data lab** is source-labelled and shows tick updates received from Angel One,
sampled price/OHLC, derivative volume, OI, displayed bid/ask depth, price momentum
and Angel One option Delta. Values are never copied between asset classes:

| Stream | Configured coverage | Fields available | Important limitation |
|---|---|---|---|
| Spot | BANKNIFTY index | Received LTP updates, sampled OHLC; 30-day 5-minute history on request | Index feed is LTP-only: no Spot volume, OI, bid/ask or order-book depth |
| Futures | Nearest listed expiry | Received Snap Quote updates, sampled OHLC, cumulative-volume increments, OI, best bid/ask and five displayed depth levels; 30-day 5-minute history on request | Historical requests are made for configured contracts; availability depends on Angel One entitlements |
| Options | Nearest expiry, CE/PE over the configured ATM strike range (default 10 strikes each side) | Received Snap Quote updates, per-contract premium OHLC, volume increments, OI, best bid/ask and five displayed depth levels; 30-day 5-minute history on request | Only configured contracts are requested/streamed; unsupported or unavailable history is reported per contract |
| Option Greeks | Nearest configured expiry, on explicit dashboard request | Angel One supplied Delta, Gamma, Theta, Vega and IV when returned | A current broker snapshot only; no local model is used, and this does not enable option alerts |

The default 10-strike range subscribes to 1 Spot + 1 Future + up to 42 Options
(44 instruments total). The collector retains received raw tick packets in
`data/live/ticks.jsonl` and the `live_ticks` SQLite table, and writes 10-second
sampled OHLC rows and derivative depth snapshots to `data/live/rows-<date>.csv` and
`data/live/depth-<date>.jsonl`. The dashboard keeps the latest bounded sample window
per contract and labels sample age; old rows remain viewable but are marked stale.
Historical candles are a separate source/timeframe and are never blended with live
tick samples. `/market-data/ticks` and the Data lab show the most recent raw updates.

Volume is the sampled difference in the broker's cumulative daily volume; the first
sample's day baseline may be absent. OI is the broker-reported snapshot; OI change is
not inferred from Angel One's documented dummy WebSocket percentage field. Five-level
derivative depth is displayed-book data, not executed order flow, hidden liquidity,
or a guarantee of available size. Spot charts intentionally show volume/OI/depth as
unavailable. The 3-minute live (5-minute historical) price-change chart is a derived
descriptive indicator, not a trade signal. Delta is displayed only from Angel One's
Option Greeks API after **Refresh Angel One Greeks**; it is not fabricated from
option premiums. If a feed, subscription, data field, or historical source is absent,
the dashboard shows an unavailable state rather than a proxy value.

The core futures setup remains: 15-minute structure/CHoCH after a liquidity sweep,
5-minute directional displacement, then a 3-minute zone retest/rejection/breakout.
It requires fresh Futures bars, actual Futures tick-size metadata and structural
targets. Spot is a distinct context stream; Options premium, OI, depth and broker
Greeks are separate analysis inputs and do not silently substitute for Futures
structure. Existing options alerts remain blocked unless the strategy's model-stop
and volatility requirements are independently satisfied.

## Desktop and mobile live workflow

The responsive terminal runs locally on Windows, macOS, Linux, and Android/Termux.
Install the project once, start the local dashboard, then use its **Start all services**
button to verify Angel One, refresh the BANKNIFTY instrument map, start WebSocket
market-data collection and the research engines, and enable Telegram delivery when
both Telegram settings are present.

### Windows

Copy and edit the local credentials file once, then double-click `START-BNF-AI.bat`.
The launcher creates the Python environment if needed, installs dependencies, starts the
local dashboard, and automatically calls **Start all services** when credentials are
configured. The dashboard and feed workers keep running after the launcher finishes.

```powershell
if (-not (Test-Path .\credentials.env) -and -not (Test-Path .\.env)) { Copy-Item .\credentials.env.example .\credentials.env }
# Edit credentials.env (or .env) in a local editor; never commit or share it.
.\START-BNF-AI.bat
```

### macOS or Linux

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[api,test]"
if [ ! -f credentials.env ]; then cp credentials.env.example credentials.env; fi
# Edit credentials.env locally, then restrict access: chmod 600 credentials.env
python -m uvicorn bnf_agent.api:app --host 127.0.0.1 --port 8765
```

### Android phone or tablet

Install Termux and its optional Termux:API add-on, keep the project in one stable
folder, then run:

```bash
if [ ! -f credentials.env ]; then cp credentials.env.example credentials.env; fi
nano credentials.env
chmod 600 credentials.env
bash ONE-CLICK.sh
```

The launcher installs the declared dependencies, checks the database, starts the
local dashboard, and starts the read-only collector when local Angel One settings
and instrument files are ready. If Termux:API is available it opens the dashboard;
otherwise browse to `http://127.0.0.1:8765` on that same device.

### Start services and configure alerts

1. Open `http://127.0.0.1:8765` on the same computer or phone running the app.
2. Select **Connect & start all**. On first setup, enter the SmartAPI key and client
   code, then choose either **PIN + TOTP** or a current **JWT + feed-token** pair.
3. Optionally enter both the Telegram bot token and chat ID. The dashboard stores
   settings locally in `credentials.env` with owner-only permissions; secrets are
   never returned by its status API. Alternatively, prefill the local
   `credentials.env` file before launch. The API/CLI load saved settings automatically.
   Never commit or share the populated file.
4. Accept the local-storage/connection consent. The app validates Angel One access,
   downloads its official instrument master, creates the BANKNIFTY subscription
   map, checks REST/WebSocket access, and starts the live research worker.
5. After setup, **Start all services** reuses the saved local settings. The service
   desk shows Angel One, market/stream, SMC, and Telegram readiness. **Settings**
   opens the credential form for updates.
6. During exchange hours the live worker evaluates the configured completed-candle
   SMC sequence. Telegram messages are sent only for a valid setup and only when
   Telegram is configured. No setup means no signal. Options alerts remain blocked
   until trusted IV/model-stop inputs are available; no broker orders are placed.
7. **Sync history** fetches official BANKNIFTY Spot, configured Futures, and
   configured Options candles. Spot candles feed the existing research pipeline;
   derivative candles are kept source-labelled in the Data lab. Failed or
   unavailable derivative contracts are reported rather than silently substituted.

The futures alert sequence is strict: 15-minute CHoCH after a liquidity sweep,
5-minute directional displacement, then a 3-minute order-block/FVG retest,
rejection, and breakout. Stops use the sweep extreme plus the configured 3-minute
ATR buffer and official tick size; structural targets must pass the reward/risk
checks. Alerts are suppressed for stale/missing data, invalid targets, duplicate
setups, or a closed market. Depth is only a displayed-book proxy. Local risk
settings cap planned risk at 0.5%; quantity sizing stays disabled until capital,
cost, slippage, and official lot-size inputs are available. Telegram delivery
requires both Telegram settings and a valid qualifying signal.

The API binds to loopback (`127.0.0.1`) by default, so data and credentials stay on
the device. Open the dashboard on the same phone/computer running the service;
install and configure separately on each device; settings are local and
are not synchronized. Live operation depends on working network access, valid Angel
One credentials/subscriptions, an open exchange session, and Telegram credentials.
The dashboard reports outages and missing inputs instead of inventing prices or
promising uninterrupted service. See `docs/SMARTAPI_WEBSOCKET_STREAM.md` for
connector details.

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

This build includes a read-only SmartAPI WebSocket Streaming 2.0 collector and a REST FULL-quote snapshot client. The live configuration streams the Spot index in LTP mode and derivatives in Snap Quote mode, including provider-supplied OI and five-level depth. An explicit, on-demand REST Option Greeks request supplies the dashboard Delta chart. No order placement, modification or cancellation endpoints are implemented.

Configure token metadata in a private copy of `config/smartapi_instruments.example.json`. Keys use `EXCHANGE:TOKEN`; metadata must explicitly declare `asset_class`, `underlying`, and derivative `expiry`/option fields. Do not infer instrument type from a symbol name. Set credentials/network metadata as environment variables (never commit them): `ANGEL_API_KEY`, `ANGEL_JWT_TOKEN`, `ANGEL_CLIENT_LOCAL_IP`, `ANGEL_CLIENT_PUBLIC_IP`, `ANGEL_MAC_ADDRESS`. The client does not request or store passwords, PINs, TOTP seeds or API secrets in config files.

The pipeline supports `underlying_map_file` for explicit Spot/Futures mapping and `classification_mode: AUTO_RULES_RETROSPECTIVE` for two-candle historical labels. These are descriptive historical annotations, not forward predictions or trade recommendations.

`config/nse_fo_holidays_2026.json` contains the NSE F&O 2026 holiday dates from NSE F&O circular Ref. 212/2025. It is segment-specific; do not apply it to NSE Cash without checking the cash-segment calendar.


## Android home-screen shortcut and SmartAPI read-only setup
See `docs/TERMUX_WIDGET_AND_SMARTAPI_SETUP.md`. The one-click launcher registers a
Termux:Widget shortcut when possible. Live broker data requires the user's local
SmartAPI session credentials and verified exchange-token mapping. The connector uses
WebSocket Streaming 2.0 for the configured live feeds, REST historical candles for
Spot, and an explicit on-demand REST Greeks request. No order execution endpoints
are implemented.


Final scope: see `docs/FINAL_SCOPE_AND_SETUP.md`. Telegram can deliver conditional
futures alerts when the configured SMC sequence is confirmed; it does not place
broker orders.


For the consolidated v2.5.0 scope, read `docs/FINAL_SCOPE_AND_SETUP.md` and `docs/SMARTAPI_WEBSOCKET_STREAM.md`.


v2.6.0: `credentials.env.example` template, official SmartAPI WebSocket packet layouts, best-five depth decoding, and SQLite live tick persistence. See `docs/FINAL_SCOPE_AND_SETUP.md`.
