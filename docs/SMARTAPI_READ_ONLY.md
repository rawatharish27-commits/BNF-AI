# Angel One SmartAPI read-only integration

## Supported in this build
- REST Market Data FULL quote snapshots, up to 50 exchange tokens per request.
- Best available bid/ask derived from the first returned depth level; depth is retained separately as JSONL.
- OI and traded volume fields where the broker returns them.
- Options contracts are included when their NFO tokens are explicitly listed in the instrument map.
- Explicit instrument metadata mapping; no guessed Spot/Futures association.
- Retrospective two-candle labels: engulfing reversals and two-bar momentum continuation.
- NSE F&O 2026 holidays, source circular Ref. 212/2025.

## Not claimed / not included
- This REST snapshot client is not the WebSocket Streaming 2.0 implementation.
- No guarantee of every tick, complete order-by-order depth, aggressor-side trade classification, or exchange-level footprint data.
- OI and option Greeks are only present when supplied by the endpoint/source; Greeks are not calculated or fabricated.
- No order placement, modification, cancellation, or automated trading.
- No claim of live account connectivity until tested on the user's device with valid credentials and permitted network metadata.

## API contract
Official docs: https://smartapi.angelone.in/docs/MarketData
WebSocket docs: https://smartapi.angelbroking.com/docs/WebSocket2
Instrument master: https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json

## Credentials
Supply only through environment variables. Never paste API keys, JWT/feed tokens, PINs, TOTP seeds, or passwords into chat or commit them to files.
