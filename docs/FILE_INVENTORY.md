# BNF-AI — Source & Operational File Inventory

> Companion structured breakdown to `docs/FILE_INVENTORY.csv`, documenting active responsibilities, boundaries, and test coverage across all modules.

## 1. Entry Points & Launch Scripts

| File | Responsibility | Status |
| :--- | :--- | :--- |
| `server.ts` | Express read-only API server, WebSocket telemetry/lifecycle routes, Setup Wizard `/setup/*`, `/llm/discover`, `/calendar/mcx/*`, `/external-feeds/*`, `/config/health`, `/system/services`, security headers & CSRF origin guard | Active |
| `scripts/bnf-ops.mjs` | Cross-platform ops CLI (`install`, `start [--daemon] [--open]`, `stop`, `restart`, `status`, `backup`, `restore`, `compact`, `replay`, `benchmark`, `seed`, `scenarios`, `backtest`, `fetch-all`) + directory bootstrapping + bounded RAM flags | Active |
| `START-BNF-AI.bat` | One-click Windows batch launcher invoking `deployment/windows/run.ps1` | Static-Verified (`UNVERIFIED_ON_WINDOWS_HOST`) |
| `deployment/windows/{install,run}.ps1` | Windows Node >=22 preflight, directory initialization, dependency install, bounded heap startup, auto-open dashboard | Static-Verified (`UNVERIFIED_ON_WINDOWS_HOST`) |
| `deployment/termux/{install,run}.sh`, `ONE-CLICK.sh` | Android Termux widget installer & Linux/POSIX one-click launcher | Static-Verified (Termux host) |

## 2. Configuration, Security & Infrastructure (`src/`)

| File | Responsibility | Callers / Consumers |
| :--- | :--- | :--- |
| `src/app_paths.ts` | Deterministic workspace path resolver, `ensureAppDirectories()`, `resolveWorkspacePath()` symlink/traversal guard | `db.ts`, `logger.ts`, `secrets_store.ts`, `config_manager.ts`, `setup_wizard.ts`, `store.ts` |
| `src/secrets_store.ts` | Encrypted credential store (`WINDOWS_DPAPI` via `ProtectedData` + `AES_256_GCM` fallback), corrupt backup recovery, masked status, SQLite legacy secret purge | `store.ts`, `setup_wizard.ts`, `llm_router.ts`, `gift_nifty_provider.ts` |
| `src/config_manager.ts` | Schema validation (`research.json`, `risk_settings.json`, calendars, instruments), additive migration preserving user overrides, `starter_thresholds_unvalidated` guard | `store.ts`, `server.ts` (`/config/health`) |
| `src/setup_wizard.ts` | 3-section Setup Wizard manager (`angel_one`, `telegram`, `llm`), live connectivity testers, safe `setup_report.json`, 16-service state machine matrix | `server.ts` (`/setup/*`, `/system/services`) |
| `src/db.ts` | `node:sqlite` WAL storage, additive migrations `001..005`, `deleteKv`, atomic `VACUUM INTO` backups, explicit write-error telemetry | `store.ts`, `supervisor.ts`, `server.ts` |
| `src/logger.ts` | Rotating JSONL logger (5 MB cap) with deep key & token (`sk-*`, TOTP, PIN, API key) redaction | `store.ts`, `smartapi.ts`, `server.ts` |

## 3. Optional Universal LLM & Supervisor (`src/llm/`, `src/supervisor.ts`)

| File | Responsibility | Notes |
| :--- | :--- | :--- |
| `src/llm/provider_registry.ts` | Explicit provider specs (`NONE`, `OPENAI`, `ANTHROPIC`, `OLLAMA`), rejects empty/unmatched provider & key-prefix guessing | Pure config validator |
| `src/llm/openai_adapter.ts` | OpenAI `/v1/chat/completions` & `/v1/models` Bearer adapter with timeouts | Optional hosted LLM |
| `src/llm/anthropic_adapter.ts` | Anthropic `/v1/messages` & `/v1/models` (`x-api-key` + `anthropic-version: 2023-06-01`) adapter | Optional hosted LLM |
| `src/llm/ollama_adapter.ts` | Local Ollama `/api/generate` & `/api/tags` adapter (works with zero API key) | Optional local LLM |
| `src/llm/model_discovery.ts` | Safe model discovery & verification across selected provider | `/llm/discover` |
| `src/llm/response_schema.ts` | Strictly validates `READ_ONLY_NON_TRADING` diagnostic JSON & rejects signal/threshold mutation directives | Safety boundary |
| `src/llm/llm_router.ts` | Unified diagnostic router with automatic `DETERMINISTIC_FALLBACK` | `supervisor.ts`, `setup_wizard.ts` |
| `src/supervisor.ts` | 17 read-only diagnostic agents + bounded self-heal + audit ledger | `store.ts`, `server.ts` |

## 4. Market Data, Calendars, External Providers & Core Engines

| File | Responsibility | Notes |
| :--- | :--- | :--- |
| `src/smartapi.ts` | Angel One SmartAPI REST auth, TOTP, OpenAPIScripMaster, WS 2.0 Mode 3, Telegram delivery/retry queue | Read-only (`order_execution: false`) |
| `src/store.ts` | Single-process research state, OHLCV MTF resampling, 6-pillar + adaptive trade plans, signal lifecycle, exports | Core runtime coordinator |
| `src/calendar/mcx_calendar_provider.ts` | Official MCX HTML/JSON parser (`morning_closed` / `evening_closed`), 2026 diff check, honest `NOT_PUBLISHED` for 2027 | Zero fabricated dates |
| `src/calendar/calendar_manager.ts` | Versioned MCX calendar backups, refresh lifecycle, UI/API status summary | `server.ts` (`/calendar/mcx/*`) |
| `src/external/provider_registry.ts`, `provider_health.ts` | Multi-provider capability & health metadata tracking latency, age, and freshness | Strictly `UNKNOWN` when unconfigured |
| `src/external/gift_nifty_provider.ts`, `macro_provider.ts` | Honest `checkAngelOneGiftNiftyCapability`, optional Upstox adapter, macro provider normalization | Zero fabricated prices |
| `src/external_feeds.ts` | Confined workspace GIFT NIFTY / Macro / Event ingestion integrated with provider registry | `store.ts`, `server.ts` |
| `src/mcx_commodities.ts`, `src/universe_master.ts` | MCX 2026 holiday calendar/contracts & NIFTY 500 sector/constituent registry | Domain universes |
| `src/engines_core.ts`, `src/data_contract.ts`, `src/regime_engine.ts`, `src/evidence_modules.ts`, `src/evidence_policy.ts`, `src/scenario_evaluators.ts`, `src/scenario_engine.ts`, `src/decision_engine.ts`, `src/decision_governance.ts`, `src/threshold_profiles.ts`, `src/paper_sim.ts`, `src/replay_harness.ts`, `src/psychology_engines.ts`, `src/psychology_governance.ts`, `src/candidate_selection.ts`, `src/trade_plan.ts`, `src/reconciliation.ts`, `src/telegram_validator.ts`, `src/types.ts` | All `E00–E36` research engines, `S01–S15` evaluators, `102` scenario catalogue, psychology intelligence, chronological paper simulation, causal replay harness, and strict TypeScript types | Verified by 30+ test suites |
| `src/dashboard.html` | Dark fintech Canvas terminal + 18 workspaces including 16-Service State Machines (`System Health`) & 3-Section Setup Wizard (`Settings`) | Served at `/` |

## 5. Automated Test Suites (`tests/` + `firestore.rules.test.ts`)

Covers core blueprints (`blueprint.test.ts`), audit regressions (`audit_regressions.test.ts`, `no_lookahead.test.ts`, `paper_sim_integrity.test.ts`), phase-wise engines & market mechanics (`phase1_*` – `phase20_25_*`, `phase_b_*` – `phase_g_*`, `psychology_intelligence.test.ts`), and automatic setup, DPAPI/AES encrypted secrets, schema validation, LLM routing/fallback, official MCX 2026/2027 calendar, GIFT NIFTY capability, and 16-service API endpoints (`phase15_setup_secrets_llm_calendar.test.ts`).
