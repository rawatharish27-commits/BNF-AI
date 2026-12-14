# Telegram alerts
Set both `BNF_TELEGRAM_BOT_TOKEN` and `BNF_TELEGRAM_CHAT_ID` in the local
`credentials.env` file or enter them in the dashboard's Connection Settings dialog.
They are passed only to the local live worker. Never paste tokens into source files
or chat.

## Operational notifications
The health transport allow-lists only
`ENGINE_HEALTH`, `DATA_WARNING`, and `BACKUP_STATUS`; it rejects research
classifications and market-direction messages. If variables are absent it returns
`NOT_CONFIGURED` without failing the pipeline.

## SMC trade alerts
`TelegramTradeTransport` sends futures setup alerts produced by the live SMC
pipeline. It does not place broker orders. Alerts require a completed 15m CHoCH
after a liquidity sweep, 5m directional displacement, a 3m zone retest/rejection
followed by a breakout, fresh data, valid tick metadata, and structural targets
meeting the configured reward/risk thresholds. Duplicate setup IDs are persisted
locally before delivery attempts.

Displayed depth is reported only as a labelled proxy; it is not represented as
executed order flow. The current SmartAPI stream does not provide option IV, so
options alerts remain blocked with `MODEL_SL_UNAVAILABLE`. Missing or stale
required market data must never be treated as confirmation.

Risk settings (capital, estimated per-lot costs, and slippage) are stored locally
in `data/risk_settings.json` with owner-only permissions. Telegram messages contain
the 0.5% risk cap and sizing status, never the configured capital amount. Quantity
sizing stays disabled until all local settings and official lot-size metadata are
available.

`bnf_agent.alerts.telegram_signal.format_futures_alert` formats the available
futures BUY/SELL entry, structural stop, targets, and depth/risk disclosures.
`format_option_alert` validates a precomputed CE/PE alert but is not connected to
live delivery: option model stops and targets remain unavailable until a trusted
IV source is provided.
