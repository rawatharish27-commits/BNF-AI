# BNF-AI Source Dependency Graph (Phase 1 Deliverable)

Generated directly from static ES module `import` inspection of `server.ts` and `src/*.ts`.

## 1. Layered Dependency Hierarchy

- **Layer 0 (Contracts & Utilities — Zero internal deps)**
  - `src/types.ts` (imports: none)
  - `src/logger.ts` (imports: `node:fs`, `node:path`)
  - `src/telegram_validator.ts` (imports: `node:crypto`)
- **Layer 1 (Canonical Data, Persistence, Config & Universe Masters)**
  - `src/data_contract.ts` → `types.ts`
  - `src/db.ts` → `types.ts` (`node:sqlite`, `node:crypto`, `node:fs`, `node:path`)
  - `src/external_feeds.ts` → `types.ts`
  - `src/universe_master.ts` → `types.ts`
  - `src/trade_plan.ts` → `types.ts`
  - `src/candidate_selection.ts` → `types.ts`
  - `src/evidence_policy.ts` → `types.ts`
  - `src/decision_governance.ts` → `types.ts`
- **Layer 2 (Deterministic Core Engines & Market Context)**
  - `src/engines_core.ts` → `data_contract.ts`, `types.ts`
  - `src/reconciliation.ts` → `engines_core.ts`, `types.ts`
  - `src/mcx_commodities.ts` → `engines_core.ts`, `reconciliation.ts`, `types.ts`
  - `src/regime_engine.ts` → `engines_core.ts`, `data_contract.ts`, `types.ts`
  - `src/paper_sim.ts` → `engines_core.ts`, `types.ts`
  - `src/threshold_profiles.ts` → `regime_engine.ts`, `paper_sim.ts`, `types.ts`
- **Layer 3 (Psychology, Evidence Modules & Scenario Evaluators)**
  - `src/psychology_engines.ts` → `data_contract.ts`, `engines_core.ts`, `types.ts`
  - `src/psychology_governance.ts` → `engines_core.ts`, `psychology_engines.ts`, `types.ts`
  - `src/evidence_modules.ts` → `engines_core.ts`, `data_contract.ts`, `threshold_profiles.ts`, `regime_engine.ts`, `types.ts`
  - `src/scenario_evaluators.ts` → `evidence_policy.ts`, `types.ts`
  - `src/scenario_engine.ts` → `engines_core.ts`, `paper_sim.js`, `types.ts`
- **Layer 4 (Decision Compilation, Replay & Supervisor)**
  - `src/decision_engine.ts` → `data_contract.ts`, `engines_core.ts`, `decision_governance.ts`, `evidence_modules.ts`, `regime_engine.ts`, `scenario_evaluators.ts`, `threshold_profiles.ts`, `psychology_governance.ts`, `trade_plan.ts`, `types.ts`
  - `src/replay_harness.ts` → `data_contract.js`, `decision_engine.js`, `engines_core.js`, `paper_sim.js`, `psychology_governance.js`, `types.js`
  - `src/supervisor.ts` → `db.ts`, `trade_plan.ts`, `telegram_validator.ts`, `types.ts`
- **Layer 5 (Central State Store & Broker/Alert Runtime)**
  - `src/store.ts` → `db.ts`, `engines_core.ts`, `logger.ts`, `paper_sim.ts`, `scenario_engine.ts`, `external_feeds.ts`, `data_contract.ts`, `regime_engine.ts`, `decision_engine.ts`, `threshold_profiles.ts`, `replay_harness.ts`, `psychology_engines.ts`, `psychology_governance.ts`, `reconciliation.ts`, `universe_master.ts`, `mcx_commodities.ts`, `candidate_selection.ts`, `supervisor.ts`, `types.ts`
  - `src/smartapi.ts` → `db.ts`, `engines_core.ts`, `logger.ts`, `store.ts` *(runtime circular reference via singleton `store`)*, `telegram_validator.ts`, `mcx_commodities.ts`, `types.ts`, `ws`
- **Layer 6 (HTTP Server, Dashboard UI & Ops CLI)**
  - `server.ts` → `express`, `db.ts`, `engines_core.ts`, `data_contract.ts`, `logger.ts`, `scenario_engine.ts`, `store.ts`, `smartapi.ts`, `universe_master.ts`, `types.ts`
  - `src/dashboard.html` → fetches JSON APIs from `server.ts` and optionally `/firebase-applet-config.json` + Firebase JS SDK v11.4.0 CDN
  - `scripts/bnf-ops.mjs` → standalone Node >= 22 CLI (`node:sqlite`, `node:child_process`, `node:fs`, `node:http`)

## 2. Architecture Flow Diagram

```text
SmartAPI REST/WS (src/smartapi.ts) ──┐
External Feeds (src/external_feeds.ts)├──▶ Store & Candle Engine (src/store.ts) ◀──▶ SQLite WAL (src/db.ts)
Universe/MCX Masters                  ┘          │
                                                 ▼
      Data Contract & Freshness (src/data_contract.ts) + Reconciliation (src/reconciliation.ts)
                                                 │
         ┌───────────────────────┬───────────────┴───────────────────────┐
         ▼                       ▼                                       ▼
 Core Engines E00–E36      4 Psychology Engines                    Evidence P1–P6
 (src/engines_core.ts)     (src/psychology_engines.ts)             (src/evidence_modules.ts)
         │                       │                                       │
         └───────────────────────┴───────────────┬───────────────────────┘
                                                 ▼
                   Adaptive Decision Engine & 12-Stage Governance
                   (src/decision_engine.ts, src/scenario_evaluators.ts, src/trade_plan.ts)
                                                 │
                  ┌──────────────────────────────┼───────────────────────────────┐
                  ▼                              ▼                               ▼
     Candidate Selection             Paper Sim & OOS Replay          Telegram Pre-Send Gate
     (src/candidate_selection.ts)    (src/paper_sim.ts,              (src/telegram_validator.ts)
                                      src/replay_harness.ts)
                                                 │
                                                 ▼
                             Central AI Supervisor (src/supervisor.ts)
                                  [Read-Only Monitor + L2/L3 Gates]
                                                 │
                                                 ▼
                             Express 5 API (server.ts) ──▶ Dashboard (src/dashboard.html)
```
