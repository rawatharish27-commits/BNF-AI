# Termux One-Tap Launcher & Angel One SmartAPI Read-Only Setup

## Android Termux One-Tap Home Screen Widget
1. Install **Termux** (F-Droid) and **Termux:Widget**.
2. Run the Termux installer once inside the project directory:
   ```bash
   bash deployment/termux/install.sh
   ```
   This installs dependencies, prepares `.env`, and creates `~/.shortcuts/Start-BNF-AI.sh`.
   You can also add `~/.shortcuts/BNF Agent.sh` via `bash deployment/termux/widget/install-widget.sh`.
3. Place the **Termux:Widget** widget on your Android home screen and tap **`Start-BNF-AI.sh`**.
4. It runs `bash deployment/termux/run.sh`, acquires `termux-wake-lock`, boots the Node server on port `3000`, auto-connects `.env` credentials, streams WebSocket 2.0 ticks, and opens `http://127.0.0.1:3000` in your Android browser (`termux-open-url`).

## SmartAPI Read-Only Auto-Connect (`.env`)
Put your local broker credentials inside `.env` (never commit `.env` to Git):
```env
ANGEL_API_KEY=...
ANGEL_CLIENT_CODE=...
ANGEL_PIN=...
ANGEL_TOTP_SECRET=...
BNF_TELEGRAM_BOT_TOKEN=...
BNF_TELEGRAM_CHAT_ID=...
```
On boot, `src/store.ts` automatically loads `.env`, authenticates SmartAPI (`ensureSession`), downloads `OpenAPIScripMaster` tokens for **NIFTY & BANKNIFTY Spot, Near/Next Futures, ATM±10 Options, and Top-10 Cash Equities**, starts **WebSocket 2.0** (Mode 3 SnapQuote) with **REST 1.5s fallback**, and backfills missing historical candles into `data/bnf_research.sqlite`.

> This terminal is strictly read-only (`order_execution: false`). No broker order placement or trading APIs are present.
