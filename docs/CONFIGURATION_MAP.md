# BNF-AI — Configuration, Paths & Secrets Map

## 1. Centralized Workspace Paths (`src/app_paths.ts`)

All paths resolve through `resolveAppPaths()` and are checked by `resolveWorkspacePath()` against path traversal or symlink escapes outside `workspaceRoot`:

| Logical Key | Default Path | Purpose | Auto-Created | Overwrites Existing Data? |
| :--- | :--- | :--- | :---: | :--- |
| `config` | `config/` | User & starter JSON configurations | Yes | Never |
| `calendarsConfig` | `config/calendars/` | Verified MCX calendars & versioned backups | Yes | Creates versioned backup first |
| `instrumentsConfig` | `config/instruments/` | Optional instrument & ScripMaster overrides | Yes | Never |
| `providersConfig` | `config/providers/` | Non-secret LLM & external provider settings (`llm.json`, `external_providers.json`) | Yes | User values preserved |
| `researchConfig` | `config/research.json` | Strategy/structure/risk research parameters | Yes (if missing) | Migrates missing keys without overwriting user edits |
| `data` | `data/` | Persistent local storage root | Yes | Never |
| `database` | `data/bnf_research.sqlite` | Primary SQLite WAL research database | By `ResearchDatabase` | Never |
| `secretsFile` | `data/secrets.enc.json` | Encrypted API keys & credentials (gitignored) | On first secret save | Replaces only the targeted secret key |
| `backups` | `data/backups/` | Atomic `VACUUM INTO` SQLite backups & SHA-256 manifests | Yes | Timestamped snapshots |
| `runtime` | `data/runtime/` | Safe redacted `setup_report.json` & runtime markers (gitignored) | Yes | Safe overwrite of status report only |
| `logs` | `logs/` | Rotating redacted logs (`bnf_terminal.log`, `bnf_daemon.log`) | Yes | Rotates at 5 MB |
| `exports` | `exports/` | SHA-256 signed export bundles | Yes | Timestamped bundles |

---

## 2. Encrypted Secret Storage (`src/secrets_store.ts`)

| Secret Key | Source | Storage Backend | Exposed to Browser / Logs? |
| :--- | :--- | :--- | :--- |
| `ANGEL_API_KEY`, `ANGEL_CLIENT_CODE`, `ANGEL_PIN`, `ANGEL_TOTP_SECRET` | UI Setup Wizard Section A or `.env` override | `WINDOWS_DPAPI` (`win32`) / `AES_256_GCM` fallback (`data/secrets.enc.json`) | Never — masked hints only (`getSecretStatus()`) |
| `BNF_TELEGRAM_BOT_TOKEN`, `BNF_TELEGRAM_CHAT_ID` | UI Setup Wizard Section B or `.env` override | Encrypted `data/secrets.enc.json` | Never — masked hints only |
| `LLM_OPENAI_API_KEY`, `LLM_ANTHROPIC_API_KEY`, `LLM_OLLAMA_API_KEY` | UI Setup Wizard Section C (API key NOT required for local `OLLAMA`) | Encrypted `data/secrets.enc.json` | Never — `config/providers/llm.json` stores provider/model/url only |
| `UPSTOX_ACCESS_TOKEN` | Optional External Feed Setup | Encrypted `data/secrets.enc.json` | Never — masked presence flags only |

- **Legacy SQLite Purge**: On boot (`store.hydrateFromEnvAndFiles()`), any pre-existing `kv_state.credentials_local` JSON row is decrypted/migrated into `SecretsStore` and deleted from SQLite.

---

## 3. Research & Risk Configuration (`src/config_manager.ts`)

- **Schema Validation**: Bounds-checks `swing_lookback` (`[2..20]`), `sweep_lookback` (`[3..50]`), `sweep_followup_bars` (`[1..20]`), `eq_tolerance_pct` (`(0..2]`), `displacement_atr_mult` (`[0.5..5]`), `risk_per_trade_pct` (`[0.05..5]`), `max_daily_risk_pct` (`[0.2..10]`), etc.
- **Starter Default Honesty Policy**: Freshly initialized `config/research.json` retains `calibration_state: "STARTER_DEFAULTS_REVIEW_REQUIRED"` and `starter_thresholds_unvalidated: true` until real walk-forward out-of-sample validation promotes a profile (`calibration_status: "CALIBRATED"`).
- **Non-Destructive Upgrades**: `ensureAndMigrateConfig()` fills newly introduced schema defaults while keeping existing user settings intact and reporting health via `GET /config/health`.

---

## 4. 3-Section Setup Wizard & Environment Overrides

1. **Zero-Manual-Config Primary Path**: Start via `START-BNF-AI.bat` (Windows), `deployment/termux/run.sh` (Termux), or `npm run dev`, then open **Settings -> Setup & Integrations Wizard** at `http://127.0.0.1:3000`.
2. **Optional Environment Variables (`.env` / OS Env)**:
   - `ANGEL_API_KEY`, `ANGEL_CLIENT_CODE`, `ANGEL_PIN`, `ANGEL_TOTP_SECRET`
   - `BNF_TELEGRAM_BOT_TOKEN`, `BNF_TELEGRAM_CHAT_ID`
   - `BNF_GIFT_NIFTY_FILE`, `BNF_MACRO_FEED_FILE`, `BNF_MCX_HOLIDAYS_FILE` (all workspace-confined)
   - `BNF_DB_PATH`, `BNF_CONFIG`, `BNF_RISK_SETTINGS`, `BNF_API_TOKEN`, `BNF_HOST`, `BNF_LOOPBACK_ONLY`
   - `BNF_DISABLE_AUTOSTART`, `BNF_DISABLE_RATE_LIMIT`, `BNF_CREATE_DOTENV` (set to `1` only if you want `scripts/bnf-ops.mjs` to auto-copy `.env.example` when `.env` is absent).
