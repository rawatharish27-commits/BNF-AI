# BNF Agent v2.6.0 — consolidated read-only research/data system

- One project root, SQLite research store and user configuration.
- Termux one-click startup and optional Termux:Widget shortcut.
- Local dashboard/API bound to loopback.
- Angel One SmartAPI FULL Quote REST snapshot connector.
- Angel One WebSocket 2.0 read-only collector for LTP/QUOTE/SNAP_QUOTE.
- Documented binary packet decoding, best-five levels and OI field parsing.
- `credentials.env` local loading (template only; real secrets excluded).
- Explicit token subscription file; official instrument master downloader.
- JSONL plus SQLite `live_ticks` persistence.
- Stream status and API `/stream` endpoint.
- Telegram operational health alerts only.
- Historical CSV research, validation, backups and reports.
- No order placement, modification, cancellation, or automated execution code.
- No personal trade-entry/exit recommendations.

## Not verifiable before installation
Live Angel One connectivity, credential validity, account entitlements, phone network stability,
and Telegram delivery require the user's own on-device test. A passing unit test is not a
live-account test. No credentials or token IDs are invented or included.
