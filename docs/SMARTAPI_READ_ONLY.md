# Angel One SmartAPI read-only integration

## Supported in this build
- REST Market Data FULL quote snapshots, up to 50 exchange tokens per request.
- WebSocket Streaming 2.0 live feed: Spot LTP and derivative Snap Quote packets.
- Raw received WebSocket tick persistence plus ten-second sampled OHLC rows, derivative cumulative-volume increments and provider-supplied OI.
- Best-five displayed depth snapshots retained for Futures and Options; Spot has no index order book.
- Options contracts are included when their NFO tokens are explicitly listed in the instrument map.
- On-demand REST Option Greeks for the configured BANKNIFTY expiry; Delta/IV and other Greeks are shown only when supplied by Angel One.
- Explicit instrument metadata mapping; no guessed Spot/Futures association.
- Retrospective two-candle labels: engulfing reversals and two-bar momentum continuation.
- NSE F&O 2026 holidays, source circular Ref. 212/2025.

## Not claimed / not included
- No guarantee of every tick, complete order-by-order depth, aggressor-side trade classification, or exchange-level footprint data.
- Historical candle sync requests BANKNIFTY Spot and configured Futures/Options contracts; provider entitlements and historical availability can vary by contract.
- No local model-derived Greeks, fabricated volume/OI, or Spot depth.
- No order placement, modification, cancellation, or automated trading.
- No claim of live account connectivity until tested on the user's device with valid credentials and permitted network metadata.

## API contract
Official docs: https://smartapi.angelone.in/docs/MarketData
WebSocket docs: https://smartapi.angelbroking.com/docs/WebSocket2
Instrument master: https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json

## Credentials
Use the ignored, device-local `credentials.env` file or process environment variables.
The API/CLI load the local file automatically. Never paste API keys, JWT/feed tokens,
PINs, TOTP seeds, or passwords into chat or commit them to files.
