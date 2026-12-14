# Termux one-tap + Angel One SmartAPI read-only setup

## Home-screen one-tap
The project includes `deployment/termux/widget/install-widget.sh`. Run it once from the project.
It installs one shortcut under `~/.shortcuts/BNF Agent.sh`. Android must have the Termux:Widget
add-on installed and a widget placed on the home screen. This is a Termux add-on requirement;
a ZIP cannot silently install an Android app or place a widget without the user's Android action.

## SmartAPI data connection
This build's SmartAPI client supports FULL Quote REST snapshots (up to 50 tokens/request), including
fields returned by Angel One such as LTP/OHLC, volume, OI and best-five depth where available.
It is read-only. No order placement, modification, cancellation, or execution modules are used.

Before live data can arrive, the user-specific API key/session and exact exchange token universe
must be configured locally. The package deliberately contains examples, not invented BANKNIFTY
token IDs. Copy:
`config/smartapi_instruments.example.json` -> `config/smartapi_instruments.json`
and replace every EXAMPLE token with verified values from Angel One's instrument master. Each
entry must state asset_class and underlying; options also need expiry, strike and option_type.

The existing client expects these environment variables at runtime:
`ANGEL_API_KEY`, `ANGEL_JWT_TOKEN`, `ANGEL_CLIENT_CODE`,
`ANGEL_CLIENT_LOCAL_IP`, `ANGEL_CLIENT_PUBLIC_IP`, `ANGEL_MAC_ADDRESS`.
Do not paste credentials into chat, source code, or the instrument map. The API key/JWT/session
must be provided locally. JWT/feed tokens expire; obtain a fresh authenticated session as required.
This package does not claim the user's broker account is connected until a successful on-device
response is observed.

## Current boundary
The current connector is REST snapshot collection, not continuous WebSocket Streaming 2.0.
It does not guarantee every tick or complete order-by-order depth. The dashboard is descriptive
research; any historical labels are not personalized investment advice or instructions to trade.
