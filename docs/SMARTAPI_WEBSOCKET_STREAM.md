# Angel One SmartAPI WebSocket 2.0 — read-only collector

Official contract reference: https://smartapi.angelone.in/docs/MarketData

The collector implements the documented `wss://smartapisocket.angelone.in/smart-stream`
endpoint, request headers, subscribe request, heartbeat and binary packet layouts:
LTP=51 bytes, Quote=123 bytes, Snap Quote=379 bytes. It parses best-five buy/sell
levels and provider-supplied OI. Each received raw packet is retained in
`data/live/ticks.jsonl` and SQLite; Futures and Options best-five snapshots are saved
separately from their 10-second sampled OHLC rows. These are broker-delivered updates,
not a guarantee of every exchange trade or a complete order-by-order feed. The provider explicitly labels OI
change percent as dummy/garbage; the application intentionally discards it. Spot is
subscribed in LTP mode and has no index volume, OI, bid/ask or depth.

## Credentials
Copy `credentials.env.example` to `credentials.env` and fill values locally; `.env`
is also accepted when `credentials.env` is absent. If both exist, `credentials.env`
takes precedence. The file must contain supported `KEY=value` lines only. The Python API/CLI load it
automatically, and the startup launcher sets file permissions to owner-only where supported. Never upload it,
commit it, or paste it into chat. The real `credentials.env` is not packaged.

Required WebSocket values:
ANGEL_API_KEY, ANGEL_JWT_TOKEN, ANGEL_CLIENT_CODE, ANGEL_FEED_TOKEN.
REST FULL Quote also needs ANGEL_CLIENT_LOCAL_IP, ANGEL_CLIENT_PUBLIC_IP,
ANGEL_MAC_ADDRESS.

## Token subscription
Create `config/smartapi_tokens.json` using the documented exchangeType values and verified
symbol tokens from the official instrument master. Do not guess tokens. The official
subscription quota is 1000 token-mode subscriptions per WebSocket session; one token in
three modes counts as three subscriptions. The collector defaults to Snap Quote mode 3.

## Storage and health
Every decoded packet is appended to `data/live_ticks.jsonl` and to the `live_ticks`
SQLite table. Connection state is written to `data/stream_status.json` and exposed at
`/stream`. Reconnect uses bounded backoff. Session expiry or network loss is visible in
the status file/log; credentials are never printed.

## Run
`bash ONE-CLICK.sh` loads `credentials.env`, starts local dashboard, and starts the
read-only collector only when all required credentials and a non-empty token list exist.
Press Ctrl+C in the stream process only if started manually; the launcher starts it in
the background. Stop the background collector with `kill "$(cat data/stream.pid)"`.

No order placement, modification, cancellation or automated execution endpoint exists.
No trade-entry or directional recommendation is emitted.

## Live REST + WebSocket connection (auto login)
Add to `credentials.env` (local only): `ANGEL_API_KEY`, `ANGEL_CLIENT_CODE`, `ANGEL_PIN`,
`ANGEL_TOTP_SECRET`. The app then logs in by itself (REST `loginByPassword`), caches the session in
`data/smartapi_session.json` (owner-only), and reuses/refreshes/re-logs-in on expiry, including on
every WebSocket reconnect. Pasting `ANGEL_JWT_TOKEN` + `ANGEL_FEED_TOKEN` manually still works.
`ANGEL_CLIENT_LOCAL_IP` / `ANGEL_MAC_ADDRESS` are auto-detected if blank; `ANGEL_CLIENT_PUBLIC_IP`
falls back to the local IP, so set it explicitly if Angel One rejects the request.

Commands:
- `python -m bnf_agent.cli smartapi-login`    login and cache session
- `python -m bnf_agent.cli smartapi-connect`  login, REST profile + FULL quote, WebSocket handshake/tick (exit 0 = ready)
- `bash ONE-CLICK.sh` runs the check, then starts the collector; result in `logs/smartapi-connect.json`.

## LIVE mode (stream -> engines -> dashboard)
The local dashboard also provides a **Connect Angel One** form. It can save
SmartAPI credentials privately, generate BANKNIFTY subscriptions from the official
instrument master using the selected ATM/range, verify read-only access, and start
`live-run`. Install the `api` extra (`pip install -e ".[api]"`) for its HTTP,
WebSocket, and dashboard dependencies.

When the market is closed or no live ticks are arriving, use **Sync history** to fetch
30 calendar days of official BANKNIFTY Spot five-minute candles through SmartAPI's
read-only historical endpoint. The candles are saved locally, run through the same BNF
research pipeline, and displayed with a historical-data label; this does not create live
ticks or order activity. The Data lab keeps historical Spot, Futures and Options candles separate from live
samples. Historical requests use only configured derivative contracts and report
contracts that Angel One does not return.

The Data lab's **Refresh Angel One Greeks** action uses the read-only Option Greeks
endpoint for the configured nearest BANKNIFTY expiry. It is an explicit broker request;
returned Delta/IV/Gamma/Theta/Vega remain a timestamped snapshot and are not calculated
locally or wired into the options alert gate.

1. `python -m bnf_agent.cli sync-instrument-master`
2. `python -m bnf_agent.cli smartapi-setup` — builds `config/smartapi_tokens.json` and
   `config/smartapi_instruments.json` from the official master: BANKNIFTY index (Spot, LTP mode),
   nearest future, and nearest-expiry CE/PE for 10 strikes either side of ATM (ATM from a REST quote;
   or pass `--atm 55000`). Re-run when the expiry rolls.
3. `bash ONE-CLICK.sh` (starts `live-run` automatically when the instrument map exists), or manually
   `python -m bnf_agent.cli live-run`.

Ticks are collapsed into 10-second OHLC rows (volume = increment of day volume), saved to
`data/live/rows-<date>.csv`, run through all engines every 60 s on a rolling window, and stored in the
database / `exports/latest` / `data/engine_status.json`. Status: `GET /live`, `GET /stream`,
`data/live/live_status.json`. No ticks arrive outside NSE hours (Mon-Fri 09:15-15:30 IST); status then shows
`WAITING_FOR_TICKS` with a hint. Market data only: no order endpoints exist.
