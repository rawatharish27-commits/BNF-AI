# BNF-AI Dashboard Inspection & Audit (`DASHBOARD_AUDIT.md`)

**Audit Date:** 2026-12-18  
**Scope:** Pre-implementation inspection of the BNF-AI frontend, routes, API contracts, styling, chart engine, auth/session handling, and test compatibility prior to implementing the strict UI specification.

---

## 1. Existing Frontend Architecture

- **Framework / Delivery:** Vanilla HTML5 + CSS3 + ES2020+ JavaScript in a single-file SPA at `src/dashboard.html` (6,502 lines), served directly by Express in `server.ts` (`GET /` and `GET /index.html`).
- **Build & Runtime:**
  - `package.json`: `"dev": "tsx server.ts"`, `"build": "tsc"`, `"start": "node dist/server.js"`, `"lint": "tsc --noEmit"`.
  - No React, Vue, Vite, or Tailwind frontend build pipeline is configured; `src/dashboard.html` is read dynamically from disk by `getDashboardHtml()` in `server.ts`.
- **Static Assets:** Served from `public/` (`app.use(express.static(path.join(ROOT, "public")))` and `/public`).
- **Client State & Persistence:**
  - In-memory `state` object inside `src/dashboard.html` (`underlying`, `timeframe`, `chartAsset`, `customInstrument`, `alertsPaused`, cached API responses).
  - `localStorage` key `bnf_ui_prefs_v1` storing panel visibility (`hiddenPanels`), `chartHeight`, and `layoutMode`.
  - Optional Firebase Auth + Firestore cloud sync (`initFirebaseSync()` in `src/dashboard.html` lines 6158–6498) fetching `/firebase-applet-config.json`.

---

## 2. Existing Server Routes & API Contracts

All backend routes are defined in `server.ts` (read-only research terminal; zero broker order-execution routes):

| Route | Method | Purpose / Key Returned Fields |
|---|---|---|
| `/`, `/index.html` | `GET` | Serves `src/dashboard.html` |
| `/firebase-applet-config.json` | `GET` | Serves Firebase web config JSON if provisioned |
| `/health` | `GET` | `status`, `mode`, `database`, `database_connected`, `sqlite_integrity`, `db_write_error_count`, `db_last_error`, `database_counts`, `signal_analytics`, `market_stream`, `ws_lifecycle_state`, `rest_lifecycle_state`, `tick_telemetry`, `subscription_coverage`, `storage_policy`, `source_capabilities`, `order_execution: false` |
| `/market-data` | `GET` | `generated_at`, `source_as_of`, `live_as_of`, `age_seconds`, `quote_age_seconds`, `depth_age_seconds`, `stale_after_seconds`, `has_live_data`, `is_stale`, `series[]`, `latest[]`, `quotes[]`, `depth[]`, `coverage`, `limitations` |
| `/external-feeds` | `GET` | `checked_at`, `gift_nifty` (`available`, `status`, `ltp`, `prev_close`, `change_pct`, `updated_at`, `source`), `macro` (`USDINR`, `DXY`, `US10Y`, `CRUDE`, `FII_DII`), `event_calendar`, `observed_count`, `unknown_count`, `summary_status` |
| `/external-feeds/providers` | `GET` | `provider_registry[]`, `provider_health`, `gift_nifty`, `angel_one_gift_nifty_capability` |
| `/analytics` | `GET` | `?underlying=&tf=&asset=&instrument=`. Returns `underlying`, `timeframe`, `primary_asset`, `instrument`, `spot_ltp`, `futures_ltp`, `india_vix`, `basis`, `freshness`, `structure` (`swings`, `breaks`, `zones`, `fvg_zones`, `ob_zones`, `sweeps`, `liquidity_levels`, `opening_range`, `auction_context`, `displacement_series`), `futures_flow` (`vwap`, `vwap_series`, `volume_profile`, `depth`, `oi`, `oi_regime`), `options`, `volatility`, `market_regime`, `quality_gate`, `decision`, `signal_analytics` |
| `/candles` | `GET` | `?underlying=&asset=&tf=&instrument=`. Returns `underlying`, `asset_class`, `instrument`, `timeframe`, `count`, `candles[]` (`timestamp`, `open`, `high`, `low`, `close`, `volume`, `oi`, `source`) |
| `/ticks` | `GET` | `?underlying=&asset=&instrument=&limit=`. Returns live tick series |
| `/decision`, `/decisions`, `/adaptive-decision` | `GET` | Research bias, 6-pillar alignment, `adaptive_decision` (`market_regime`, `primary_signal`, `ranked_scenarios[]`, `conflicts[]`) |
| `/engines` | `GET` | `generated_at`, `engine_count` (37), `counts` (`PASS`, `PARTIAL`, `NOT_CONFIGURED`, `NOT_RUN`, `FAILED`), `execution_counts`, `engines[]` (`id` E00–E36, `engine`, `status`, `module`, `detail`, `category`, `execution_state`, `input_availability`, `input_freshness`, `dependencies`, `output_availability`, `error_or_blocker`, `last_successful_execution`, `execution_count`, `failure_count`, `last_duration_ms`, `last_outcome`) |
| `/scenarios` | `GET` | `?underlying=&tf=`. Returns `scenario_catalogue` (102 A–J definitions), `active_candidates[]`, `competing_hypotheses[]`, `adaptive_decision`, `threshold_calibration`, `probability_calibrations[]`, `invalidated_history[]`, `four_families[]`, `quality_gate`, `no_lookahead_audit`, `open_decisions[]` |
| `/scenarios/replay` | `GET` | `?underlying=&tf=`. Returns `audit_status`, `bars_replayed`, `data_range`, `replay`, `version_comparison`, `no_lookahead_audit`, `adaptive_replay` (per-scenario & per-regime OOS stats) |
| `/scenarios/paper-eval` | `GET` | `?underlying=&tf=&variant=&compare=`. Returns `sample_size`, `expectancy`, `win_rate`, `max_drawdown`, `trades[]`, splits |
| `/strategy/runs`, `/strategy/run`, `/strategy/run-suite` | `GET`/`POST` | Saved backtest runs and paper simulation runner |
| `/thresholds/calibrate` | `GET` | Walk-forward threshold calibration summary |
| `/psychology`, `/psychology/validators`, `/psychology/compare`, `/psychology/history` | `GET` | `candle_psychology`, `big_player_behaviour`, `chart_psychology`, `trap_psychology`, `validators`, `supervisor_audit`, `observations`, `state_history`, `replay_results`, `method_versions` |
| `/supervisor/status`, `/supervisor/diagnose`, `/supervisor/self-heal` | `GET`/`POST` | 17-agent Central AI Supervisor status, incidents, proposals, audit history, LLM diagnosis summary |
| `/system/services`, `/system/resources`, `/system/logs`, `/system/capabilities` | `GET` | 16-service state machine matrix, RSS/CPU metrics, redacted structured audit logs (`logs[]`), source capabilities |
| `/connection`, `/stream`, `/live`, `/market` | `GET` | Angel One session/WS status (`state`, `ws_lifecycle_state`, `credentials_configured`, `telegram_configured`, `worker_running`), market session state |
| `/alerts/ledger`, `/alerts/pause`, `/alerts/send-summary`, `/alerts/send-health` | `GET`/`POST` | Telegram alert delivery ledger (`paused`, `records[]`), alert pause toggle, manual dispatch |
| `/setup/status`, `/setup/angel-one`, `/setup/telegram`, `/setup/llm`, `/setup/test/:service`, `/llm/discover` | `GET`/`POST` | Setup wizard status (secret flags/hints only, never raw secrets) and encrypted credential configuration |
| `/config`, `/risk-settings`, `/storage-policy` | `GET`/`POST` | Versioned research parameters, paper risk settings, storage sampling policy |
| `/universe/nifty500*`, `/stocks*`, `/commodities*`, `/reconciliation`, `/ticks/telemetry`, `/ticks/rejections`, `/db/ledgers`, `/db/migrations` | `GET`/`POST` | Multi-asset universe, MCX commodities, reconciliation, tick telemetry, DB ledgers |

---

## 3. Existing Components (in `src/dashboard.html`)

- **Navigation Shell:** Left sidebar (248 px, 21 tabs across 4 groups) + sticky topbar (min-height 54 px) + global freshness telemetry strip + stale warning banner + layout customizer drawer.
- **Workspaces (21 sections `#ws-*`):**
  `ws-system-overview`, `ws-overview` (Chart Workbench), `ws-monitor`, `ws-structure`, `ws-liquidity`, `ws-futures`, `ws-options`, `ws-greeks`, `ws-orderflow`, `ws-auction`, `ws-nifty500`, `ws-sector-breadth`, `ws-commodities`, `ws-scenarios`, `ws-evidence`, `ws-replay`, `ws-paper`, `ws-psychology`, `ws-supervisor`, `ws-health`, `ws-settings`.
- **Modals / Feedback:** `#taxonomy-modal`, `#toast-bar`.
- **Reusable JS Helpers:** `apiGet()`, `apiPost()`, `safeStatus()`, `showToast()`, custom HTML5 Canvas candlestick/volume/overlay/sparkline/equity-curve renderer (no external chart library installed).

---

## 4. Existing CSS System & Chart Library

- **CSS System:** Embedded `<style>` block inside `src/dashboard.html` (lines 13–691), using custom CSS variables (`--bg-canvas: #0B1018`, `--bg-surface: #151E2B`, `--bg-elevated: #1A2433`, `--accent: #42A5F5`, `--bull: #18C58B`, `--bear: #F05261`, `--warn: #E8B84A`, `--text-primary: #E8EDF5`, `--text-secondary: #A6B4C8`, `--text-muted: #71829B`), Google Fonts `Plus Jakarta Sans`, `DM Sans`, and `JetBrains Mono`. No Tailwind CSS or external UI framework is used.
- **Chart Library:** None installed in `package.json`. All charts (`sys-ov-canvas`, `main-candle-canvas`, `fut-spread-canvas`, `opt-skew-canvas`, `fut-vp-canvas`, `lib-replay-canvas`, `strat-equity-canvas`) are custom-drawn via native HTML5 `<canvas>` 2D context and inline `<svg>` sparklines.

---

## 5. Authentication & Session Handling

- **Server Mutation Guard (`requireDashboardRequest` in `server.ts`):**
  - Enforces same-origin / allowed origin checks (`isAllowedOrigin`) and `sec-fetch-site` checks.
  - Optional bearer/header token check if `BNF_API_TOKEN` is configured (`Authorization: Bearer ...` or `x-bnf-token`).
  - Rate limit of 60 requests / 10 s per IP + path (unless `BNF_DISABLE_RATE_LIMIT=1`).
- **Broker & Alert Credentials (`src/secrets_store.ts`, `src/setup_wizard.ts`):**
  - Stored encrypted on disk (`data/secrets.enc.json` + `data/.secrets.key`). Never returned in plaintext to the browser; `/setup/status` and `/connection` expose only boolean flags and masked hints (`client_code_hint`, `chat_id_hint`).
- **Cloud Workspace Sync (Firebase):**
  - Client-side Google sign-in via Firebase Auth (`signInWithPopup`) + private per-user Firestore workspace & snapshot storage (`users/{uid}/workspaces/default`, `users/{uid}/snapshots`).

---

## 6. Missing / Mismatched Components vs. Strict Specification

| Spec Component | Current State in `src/dashboard.html` | Gap / Action Needed |
|---|---|---|
| **Fixed CSS Tokens & Typography** | Uses `#0B1018`, `#151E2B`, `DM Sans` / `Plus Jakarta Sans` | Must migrate to `#0B1220`, `#111D2B`, `#172638`, `#E8B940`, `#F1F5F9`, `#94A3B8`, `#22C55E`, `#EF4444` and `Inter` with `tabular-nums`. |
| **Header (64 px fixed, 6 middle nav links, right session/connection/bell/settings)** | Currently 54 px topbar with underlying/TF selectors & metric strip, no 6-link middle nav, no notification bell | Rebuild header to exact 64 px height and required left/middle/right layout. |
| **Sidebar (220 px expanded / 72 px collapsed, 9 pages)** | Currently 248 px sidebar with 21 tabs, no collapse toggle | Implement 220 px / 72 px collapsible sidebar with the exact 9 pages. |
| **Overview Row 1: 4 Market Cards (NIFTY, BANKNIFTY, INDIA VIX, GIFT NIFTY)** | Currently 3 KPI cards (NIFTY 50, BANKNIFTY, BANKNIFTY FUT) | Replace with 4 equal 25% cards showing Value, Timestamp, Provider, Feed Status, Stale Warning, or `UNKNOWN`. |
| **Overview Row 2: Main Chart (66.67%) + System Health (33.33%)** | Currently 3-column hero (`Chart | Scenarios | Evidence`), System Health on separate tab | Move System Health (6 service rows) beside Main Chart; add historical replay selector & marker hover evidence popover. |
| **Overview Row 3: Scenario Engine A–J (50%) + Psychology Engine (50%)** | Scenarios & Psychology are separate deep tabs | Add 50/50 Row 3 on Overview with A–J structured table and 6-card Psychology panel (`INSUFFICIENT DATA` guard). |
| **Overview Row 4: 37-Engine Monitor (50%) + Research Tracker (50%)** | Engine Monitor is buried inside `ws-health`; Research Tracker split across `ws-replay` & `ws-paper` | Add 50/50 Row 4 on Overview with E00–E36 filterable/expandable monitor (`All, Healthy, Degraded, Failed, Not Started`) and Research Tracker (`NO SAMPLE` guard). |
| **Overview Bottom: Event Log / Alert Centre (100%)** | Event timeline is small 4-col table; full logs on `ws-health` | Add full-width bottom Event Log / Alert Centre (`Timestamp · Service · Event · Severity · Details`). |
| **9 Dedicated Pages** | Currently 21 tabs | Consolidate/align to exact 9 pages (`Overview`, `Market Structure`, `Engine Monitor`, `Scenario Lab`, `Psychology Lab`, `Research Tracker`, `Data Sources`, `System Logs`, `Settings`). |

---

## 7. Files Proposed for Modification

- **Backup before edit:** `data/backups/dashboard.legacy.html` (exact copy of original `src/dashboard.html`).
- **Primary frontend file:** `src/dashboard.html` (or modular static assets under `public/` loaded by `src/dashboard.html` if needed, keeping `server.ts` serving `src/dashboard.html`).
- **Backend files:** **None** (per strict contract rule 8 & user recommendation: do not modify backend decision logic, strategy rules, thresholds, or DB schemas).
- **Test files:** Subject to open question decision (see `DASHBOARD_OPEN_QUESTIONS.md`).

---

## 8. Compatibility Risks

1. **Automated Test Suite Breakage (CRITICAL):**
   - `tests/blueprint.test.ts` (lines 1723–1742) asserts old palette hex codes (`#0B1018`, `#151E2B`, `#E8EDF5`, `#18C58B`, `#F05261`, `#E8B84A`, `#42A5F5`) and 16 legacy `data-tab="..."` identifiers (`system-overview`, `monitor`, `liquidity`, `futures`, `options`, `greeks`, `orderflow`, `auction`, `evidence`, `replay`, `paper`, `health`, etc.).
   - `tests/phase13_15_db_api_ops.test.ts` (lines 44–78) asserts 18 `data-tab` and `id="ws-..."` elements including `ws-nifty500`, `ws-sector-breadth`, `ws-commodities`, plus `function safeStatus(` and `"Missing Greeks"`.
   - `tests/master_spec_fixes.test.ts` (lines 515–525) asserts `btn-n500-eval-batch`, `health-entitlements-list`, `health-ledgers-list`, `/universe/nifty500/evaluate-batch`, `/db/ledgers`.
   - Replacing `src/dashboard.html` with the strict 9-page / `#0B1220` design will cause `npm test` to fail on those assertions unless the tests are explicitly approved to be updated or a legacy compatibility strategy is chosen.
2. **No Headless Browser Installed for Screenshots:**
   - Neither `chromium`, `google-chrome`, nor `playwright` is installed in the container (`/usr/local/bin/npx` only), creating a limitation for capturing local 1536×1024 and 390×844 PNG screenshots unless Playwright/Chromium is installed.
3. **API Schema Mismatches for New UI Fields:**
   - Several requested fields (detailed in `DASHBOARD_API_GAPS.md`) are either spread across multiple endpoints or not directly returned in the exact shape requested.
