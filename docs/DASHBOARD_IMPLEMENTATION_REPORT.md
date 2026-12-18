# BNF-AI Terminal — 7-Workspace / 52-Page Dashboard Implementation & Security Report

## 1. Summary of Architecture & UI Delivery
- **Terminal Entry Point:** `/src/dashboard.html` (migrated from legacy 9-page layout; legacy HTML backed up at `/data/backups/dashboard.9page.legacy.html`).
- **Modular Frontend Suite (`/public/ui/`):**
  - `terminal.css` — Institutional dark palette (`#0B1018` canvas, `#151E2B` surface, `#1A2433` elevated, `#233044` border, `#E8EDF5`/`#A6B4C8` typography, `#42A5F5` accent, `#18C58B` bullish, `#F05261` bearish, `#E8B84A` warning), flat crisp tags (zero pill `border-radius: 999px` badges), `Plus Jakarta Sans` + `DM Sans` + `JetBrains Mono` (`tabular-nums`), responsive 258px collapsible sidebar / 58px icon rail / mobile drawer (`<1024px`).
  - `nav_registry.js` — Authoritative 7 Workspaces × 52 Pages registry (`command-center`, `market-intelligence`, `research-intelligence`, `research-validation`, `market-universe`, `automation-supervision`, `platform-control`) and timeframes (`1m`–`1W`).
  - `core.js` — XSS-safe HTML escaping (`esc()`), explicit null/unknown formatting (`safeStatus()`, numeric formatters), strict `NO SAMPLE` (`n < 10`), `INSUFFICIENT DATA`, `UNKNOWN`, `NOT_CONFIGURED`, and `STALE` guards, serialized two-wave snapshot loading with smart throttling/caching for synchronous heavy audit endpoints (`/scenarios`, `/scenarios/replay`, `/scenarios/fixtures`), and `bnf_ui_strict_prefs_v1` `localStorage` persistence.
  - `chart.js` — Interactive HTML5 Canvas OHLC candlestick + volume + crosshair HUD + hover tooltips (timestamp, OHLCV, source, nearest structure marker) + historical replay bar cursor + mini sparklines.
  - `ws_command.js`, `ws_market.js`, `ws_research.js`, `ws_validation_universe.js`, `ws_ops_control.js` — Full UI renderers covering all 52 views, E00–E36 engine observatory, 4 Research Families (`BR`/`BRr`/`BC`/`BCr`), Scenario Matrix & 102-scenario Catalogue, Research Validation (Replay, Paper Simulation, Attribution, Calibration, No-Lookahead Auditor), Market Universe (NIFTY 500, MCX, Intermarket Feeds, Calendar, Instruments), AI Supervisor (`AG01`–`AG17`, Proposal Review Sandbox), and Platform Control (Data Sources, Quality, Service Monitor, SQLite Storage, Setup Wizard, Security & Access, System Logs).
  - `app.js` — Hash routing (`#workspace/page`), sidebar collapse/drawer bindings, replay transport controls, non-overlapping background poll scheduler (`25s` post-completion delay with `refreshInFlight` lock), and preserved static Firebase Auth & Firestore Cloud Workspace Sync (`#cloud-sync-anchor`).
- **Companion Documentation:**
  - `/docs/DASHBOARD_NAVIGATION_MAP.md`
  - `/docs/DASHBOARD_API_MATRIX.md`
  - `/docs/DASHBOARD_ENGINE_SCENARIO_MAP.md`

## 2. Security & Integrity Verification
- **Strict Read-Only Enforcement (`order_execution: false`):** Zero broker order placement/modification/cancellation APIs or UI triggers (`placeOrder`, `/orders`, `modifyOrder`, `cancelOrder`) exist across `/src/dashboard.html` and `/public/ui/*.js` (asserted in automated tests and verified live via `GET /health` and `GET /system/capabilities`).
- **Credential Hygiene & Masked Displays:** Secrets (`Angel One`, `Telegram`, `LLM` keys) remain encrypted in `/data/secrets.enc.json` on the backend; UI forms are write-only inputs with masked status indicators from `/setup/status`.
- **XSS & CSRF Guards:** Dynamic strings rendered into DOM templates pass through `esc()` (`& < > " '`); mutating actions only run on explicit user click (never auto-POST on page load) and include optional `Authorization: Bearer <token>` / origin protections enforced by `requireDashboardRequest` in `/server.ts`.
- **Honest Data Discipline:** Missing values render `UNKNOWN` / `—` rather than `0`; calibration with `n < 10` renders `NO SAMPLE` rather than fabricated accuracy; `SYNTHETIC` fixtures and `PROXY` metrics carry explicit provenance badges and never escalate to `OBSERVED`.

## 3. Build, Lint, Test & Live Runtime Verification
- **JavaScript Module Syntax Check (`node --check public/ui/*.js`):** Passed (`exit 0` on all 9 UI JS modules).
- **TypeScript Build (`compile_applet` / `tsc`):** Passed (`exit 0`).
- **TypeScript Lint (`lint_applet` / `tsc --noEmit`):** Passed (`exit 0`).
- **Test Suite (`npx tsx --test` across all 34 test files from `package.json`):**
  - UI & Governance Suite (`tests/blueprint.test.ts`, `tests/master_spec_fixes.test.ts`, `tests/phase13_15_db_api_ops.test.ts`, `tests/dashboard_7ws_52pages.test.ts`): **36/36 passed** (`exit 0`).
  - Core Engine & Multi-Asset Regression Batch 1 (`16` test files): **78/78 passed** (`exit 0`).
  - Audit, Replay, Calibration & Firestore Rules Batch 2 (`14` test files including `tests/audit_regressions.test.ts` and `firestore.rules.test.ts`): **66/66 passed** (`exit 0`).
  - **Combined Total:** **180/180 tests passed**.
- **Live Server Verification (`http://127.0.0.1:3000` after restart):**
  - `GET /` -> `HTTP 200` (`26,846` bytes, `7` workspaces, `52` `.page-host` panels).
  - Static UI assets (`/ui/terminal.css`, `/ui/nav_registry.js`, `/ui/core.js`, `/ui/app.js`) -> all `HTTP 200` (`4–12 ms`).
  - Core API routes (`/health`, `/engines`, `/market-data`, `/system/capabilities`, `/scenarios`) -> all `HTTP 200` (`registered_engines_count=37`, `order_execution=false`, `read_only=true`).

## 4. Known Container Limitations & Next Steps
- **Headless Browser Screenshots:** No Chromium/Chrome/Playwright browser binary is installed in this Linux container (`which google-chrome chromium chromium-browser playwright` returned none), so automated headless browser pixel screenshots across breakpoints could not be captured inside the container environment. Responsive layout breakpoints (`desktop`, `laptop`, `tablet < 1024px`, `mobile < 640px`), interactive DOM states, and Canvas rendering should be visually inspected in a desktop/mobile browser against the running server on port `3000`.
- **Live Market Feeds:** Angel One SmartAPI, Telegram bot, and external LLM provider credentials are optional setup items in `07 · Platform Control -> Configuration Centre` (`NOT_CONFIGURED` until supplied via operator credentials). Historical SQLite data (`244,946` candles, `5,000` benchmark cases) is immediately available offline.
