# BNF-AI Dashboard API Gaps (`DASHBOARD_API_GAPS.md`)

Documented gaps between the strict UI specification data requirements and the existing backend API routes in `server.ts` / `src/*.ts`. Per Section 6 of the contract, missing fields are **not** invented or mocked.

---

## 1. Market Overview Cards (NIFTY, BANKNIFTY, INDIA VIX, GIFT NIFTY)

- **NIFTY & BANKNIFTY:**
  - Available via `/market-data` (`quotes[]` / `latest[]`) and `/analytics?underlying=NIFTY|BANKNIFTY`.
  - **Gap:** When live quotes have not streamed yet (`quotes[]` entry has `source: "SUBSCRIBED_NO_TICKS"` or empty), `/market-data` may have `timestamp: null`, `last_price: null`, and no explicit human-readable `provider` name separate from `source` (`ANGEL_ONE_SMARTAPI_WEBSOCKET` / `SUBSCRIBED_NO_TICKS`). Historical fallback price is only in `/analytics` (`spot_ltp`) or `/candles`, not always in `quotes[]` when `historyPayload` is for the other underlying.
- **INDIA VIX:**
  - Available only if `"INDIA-VIX"` exists in `store.liveLatest` (surfaced in `/market-data` `quotes[]` and `/analytics` `india_vix`).
  - **Gap:** When no live feed is active, `"INDIA-VIX"` may be absent from `quotes[]` or have `last_price: null` without a dedicated `vix_timestamp` / `vix_provider` field in `/analytics`. Must display `UNKNOWN` when absent.
- **GIFT NIFTY:**
  - Available via `/external-feeds` (`gift_nifty`: `ltp`, `updated_at`, `source`, `status`, `available`).
  - **Gap:** No `stale_warning` string field beyond `status: "STALE" | "UNKNOWN" | "OBSERVED"` and `note`. Sufficient to render `UNKNOWN` or stale warning from `status` + `stale_after_seconds`.

---

## 2. Main Market Chart

- **Candlesticks & Volume:** `/candles?underlying=&asset=&tf=&instrument=` returns `candles[]` (`timestamp`, `open`, `high`, `low`, `close`, `volume`).
- **Structure Overlays (BOS, CHoCH, FVG, Order Blocks, Liquidity Levels):**
  - Available via `/analytics`: `structure.breaks` (BOS/CHoCH), `structure.fvg_zones`, `structure.ob_zones`, `structure.zones`, `structure.liquidity_levels`, `structure.sweeps`.
  - **Gap 1 — Historical Replay Selector:** The UI contract requires a *"Historical replay selector"* on the main chart toolbar. Existing endpoints are `/history/catalog` (lists stored SQLite series), `/scenarios/replay` (runs replay audit on latest 500 bars), and `/library/conditions` (15 synthetic benchmark fixtures). There is **no** backend endpoint to fetch/step a historical replay session by date/cursor on the main chart without adding a new backend route or performing client-side slice scrubbing over `/candles` bars.
  - **Gap 2 — Live vs. Delayed vs. Historical Marker:** `/analytics` exposes `freshness.mode_tag` (`"LIVE"` | `"HISTORICAL"` | `"UNKNOWN"`), and `/market-data` exposes `age_seconds` and `is_stale`. There is **no** dedicated `"DELAYED"` enum value from the backend (stale live ticks are `"LIVE_STALE"` or `"STALE"`).
  - **Gap 3 — Marker Source & Evidence on Hover:** `structure.breaks` and `structure.zones` include timestamps and prices, while full `source_candle_ids` and ruleset attribution live separately in `/scenarios` (`candle_attributions[]`), not inline on every `/analytics` overlay item.

---

## 3. System Health Panel (6 Required Rows)

| Service | Required Info | Existing API Field Mapping | Gap |
|---|---|---|---|
| **Angel One** | Auth + WebSocket status | `/connection` (`credentials_configured`, `state`, `ws_lifecycle_state`, `worker_running`) | None; all fields present. |
| **Telegram** | Connection + last delivery status | `/connection` (`telegram_configured`), `/alerts/ledger` (`paused`, `records[0]`) | Last delivery status must be derived from `records[0]?.state` and `records[0]?.sent_at` (empty array = no deliveries yet). |
| **SQLite** | DB health + write status | `/health` (`database_connected`, `sqlite_integrity.ok`, `db_write_error_count`, `db_last_error`) | None; all fields present. |
| **LLM** | Provider, model, availability | `/setup/status` (`sections.llm.provider`, `model`, `enabled`, `api_key_configured`) | No explicit live reachability probe field in `/setup/status` without invoking `POST /setup/test/llm`. |
| **Market feed** | Last received event + data age | `/market-data` (`live_as_of`, `source_as_of`, `age_seconds`), `/health` (`market_stream`, `tick_telemetry`) | None; when no events received, `live_as_of` & `age_seconds` are `null`. |
| **Supervisor** | Last diagnostic cycle | `/supervisor/status` (`generated_at`, `agent_count`, `agents[]`, `open_incidents_count`, `llm_mode`) | **Gap:** `/supervisor/status` returns `generated_at` (current evaluation time) rather than a persisted `last_diagnostic_cycle_at` timestamp of when `POST /supervisor/diagnose` was last explicitly run (unless read from `audit_history`). |

---

## 4. Scenario Engine (A–J)

- **Required columns:** Scenario ID, Scenario name, Current status, Supporting evidence, Conflicting evidence, Confidence/sample coverage, Invalidation conditions.
- **Existing API (`/scenarios`):**
  - `scenario_catalogue` contains all 102 definitions across families `A`–`J` (`A01`–`J12`) with `scenario_id`, `name`, `family`, `invalidation_conditions[]`, `status` (`"APPROVED"` — design status, NOT live market detection status).
  - `active_candidates[]` contains **only** the scenarios that matched/triggered on current bars (with `supporting_evidence[]`, `contradictory_evidence[]`, `lifecycle_state`, `calibrated_probability`, `probability_status`, `invalidation_ref`).
  - `adaptive_decision.ranked_scenarios[]` evaluates `S01`–`S15` (a different 15-scenario ID scheme, not `A01`–`J12`).
- **Gap:** Unmatched scenarios in the `A`–`J` catalogue do **not** have per-row live `current_status`, `supporting_evidence`, `conflicting_evidence`, or `sample_coverage` objects returned in `/scenarios`; only `active_candidates[]` and `probability_calibrations[]` carry runtime evaluation data. Non-active catalogue rows must display `INACTIVE` / `UNKNOWN` for live status unless matched in `active_candidates[]`.

---

## 5. Psychology Engine (6 Cards)

- **Required cards:** Liquidity behaviour, Participation & volume context, Market regime, Volatility state, Behavioural evidence, Data limitations (with `INSUFFICIENT DATA` guard).
- **Existing APIs:** `/psychology` (`candle_psychology`, `big_player_behaviour`, `chart_psychology`, `trap_psychology`, `data_quality`, `limitations`) + `/analytics` (`market_regime`, `volatility`, `futures_flow`).
- **Gap:** `/psychology` does not return a 6-card structure grouped under those exact 6 labels; those 6 cards must be assembled strictly from `/psychology` + `/analytics` fields (`market_regime` and `volatility` come from `/analytics` or `chart_psychology`, `liquidity` from `trap_psychology` / `big_player_behaviour`, `participation` from `candle_psychology.metrics.relative_volume` / `futures_flow`, `limitations` from each sub-engine's `limitations[]`). When `status !== "AVAILABLE"` or metrics are `null`, the card must render `INSUFFICIENT DATA`.

---

## 6. 37-Engine Monitor (E00–E36)

- **Required fields:** Engine ID & name, Current status, Last execution time, Input data status, Output status, Error count, Expandable diagnostic details; Filters: `All`, `Healthy`, `Degraded`, `Failed`, `Not Started`.
- **Existing API (`/engines`):**
  - Returns `id`, `engine`, `status` (`"PASS" | "PARTIAL" | "NOT_CONFIGURED" | "NOT_RUN" | "FAILED"`), `last_successful_execution`, `input_availability`, `output_availability`, `failure_count`, `error_or_blocker`, `detail`, `dependencies`, `module`.
- **Gap:**
  - Status enum mapping must be documented/confirmed (`PASS` → `Healthy`, `PARTIAL` → `Degraded`, `FAILED` → `Failed`, `NOT_RUN` / `NOT_CONFIGURED` → `Not Started`).
  - `last_successful_execution` records last success, not last failed attempt timestamp when `status === "FAILED"`.

---

## 7. Research Tracker

- **Required metrics:** Number of observations, Valid & invalid samples, Historical expectancy, Drawdown statistics, Calibration status, Evaluation period, Sample sufficiency (with `NO SAMPLE` when 0 observations).
- **Existing APIs:** `/scenarios/replay`, `/scenarios/paper-eval`, `/strategy/runs`, `/thresholds/calibrate`, `/scenarios` (`outcome_attributions`, `probability_calibrations`, `quarantine`).
- **Gap:** There is no single `/research-tracker` endpoint combining all 7 metrics. Specifically:
  - `valid_samples` vs `invalid_samples` is not directly returned as a pair in `/scenarios/paper-eval` (though `quarantine.count` and `sample_size` exist in `/scenarios`).
  - `evaluation_period` exists in `/scenarios/replay` (`data_range`) and `/strategy/runs` (`runs[].from` / `to`), not in `/scenarios/paper-eval` summary if 0 bars exist.

---

## 8. Event Log / Alert Centre

- **Required columns:** `Timestamp · Service · Event · Severity · Details`.
- **Existing APIs:** `/system/logs` (`logs[]` with `timestamp`, `level`, `category`, `message`, `meta`) and `/alerts/ledger` (`records[]` with `created_at`, `channel`, `signal_id`, `state`, `error`).
- **Gap:** Two separate endpoints (`/system/logs` and `/alerts/ledger`); combining them client-side requires mapping `category` → `Service`, `level` → `Severity`, `message` → `Event`, `meta` → `Details` (and alert `channel` → `Service`, `state` → `Severity`).
