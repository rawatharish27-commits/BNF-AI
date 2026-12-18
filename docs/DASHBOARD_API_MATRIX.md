# BNF-AI Frontend-to-Backend API Integration Matrix

| Component / Workspace | API Endpoint | Method | Mode |
|---|---|---|---|
| Global Header & Pulse Strip | `/health`, `/market`, `/connection`, `/market-data`, `/external-feeds`, `/system/services` | GET | 15s background polling |
| Chart Studio & Executive Chart | `/candles`, `/analytics`, `/history/catalog` | GET | 15s + on TF/instrument change |
| Futures Basis Reconciliation | `/reconciliation` | GET | Lazy on `futures-positioning` |
| Option Greeks Refresh | `/market-data/greeks/refresh` | POST | User-triggered only |
| 37 Engine Observatory | `/engines` | GET | Core wave |
| Scenarios & 4 Families | `/scenarios`, `/adaptive-decision` | GET | Core wave |
| Batch Scenario Verification | `/scenarios/run-batch` | POST | User-triggered only |
| Scenario Catalogue & Fixtures | `/scenarios`, `/scenarios/fixtures` | GET | Lazy on `scenario-catalogue` |
| Provisional Pattern Review | `/scenarios/provisional/review` | POST | User-triggered only |
| Psychology & Comparison | `/psychology`, `/psychology/validators`, `/psychology/compare`, `/psychology/history` | GET | Core / Lazy |
| Evidence & Signals Ledger | `/signals/ledger`, `/signals` | GET | Lazy |
| Replay & No-Lookahead Auditor | `/scenarios/replay`, `/exports/list`, `/exports/bundle` | GET/POST | Lazy / User-triggered POST |
| Paper Research & Strategy Runs | `/scenarios/paper-eval`, `/strategy/runs`, `/strategy/run`, `/strategy/run-suite` | GET/POST | Lazy / User-triggered POST |
| Walk-Forward Calibration | `/thresholds/calibrate` | GET | Lazy on `probability-calibration` |
| NIFTY 500 Universe & Breadth | `/universe/nifty500`, `/universe/nifty500/breadth`, `/universe/nifty500/coverage`, `/universe/nifty500/batch-status`, `/universe/nifty500/evaluate-batch` | GET/POST | Lazy / User-triggered POST |
| Stocks Sync | `/stocks`, `/stocks/sync` | GET/POST | Core / User-triggered |
| MCX Commodities & Calendar | `/commodities`, `/commodities/coverage`, `/commodities/:symbol/analytics`, `/commodities/sync`, `/calendar/mcx/status`, `/calendar/mcx/refresh` | GET/POST | Lazy / User-triggered POST |
| Intermarket Upstox / External | `/external-feeds/upstox/refresh`, `/external-feeds/clear` | POST | User-triggered only |
| AI Supervisor & 17 Agents | `/supervisor/status`, `/supervisor/diagnose`, `/supervisor/self-heal`, `/supervisor/proposals/:id/*` | GET/POST | Lazy / User-triggered POST |
| Telegram Controls & Ledger | `/alerts/ledger`, `/alerts/pause`, `/alerts/send-summary`, `/alerts/send-health` | GET/POST | Core / User-triggered POST |
| SmartAPI Services & History Sync | `/services/start`, `/services/stop`, `/history/sync`, `/stream`, `/system/capabilities` | GET/POST | Lazy / User-triggered POST |
| Data Quality & Tick Integrity | `/quality`, `/ticks/telemetry`, `/ticks/rejections`, `/ingestion/state` | GET | Lazy on Platform Control |
| SQLite Storage & Resources | `/system/resources`, `/storage/stats`, `/db/migrations`, `/db/ledgers`, `/system/backup`, `/system/compact`, `/storage/retention` | GET/POST | Lazy / User-triggered POST |
| Configuration, Setup & LLM | `/config`, `/risk-settings`, `/storage-policy`, `/setup/status`, `/setup/angel-one`, `/setup/telegram`, `/setup/llm`, `/llm/discover`, `/setup/test/*` | GET/POST | Lazy / User-triggered POST |
| System Logs | `/system/logs` | GET | Core wave |
