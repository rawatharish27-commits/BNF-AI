# Telegram operational notifications
Optional. Create a Telegram bot using Telegram's official bot interface, then set
`BNF_TELEGRAM_BOT_TOKEN` and `BNF_TELEGRAM_CHAT_ID` in the local environment.
Never paste tokens into source files or chat. The transport allow-lists only
`ENGINE_HEALTH`, `DATA_WARNING`, and `BACKUP_STATUS`; it rejects research
classifications and market-direction messages. If variables are absent it returns
`NOT_CONFIGURED` without failing the pipeline.
