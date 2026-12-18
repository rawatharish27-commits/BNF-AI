# BNF-AI Database Access Map (Phase 1 Deliverable)

Verified against `src/db.ts` (`ResearchDatabase`, SQLite WAL via `node:sqlite`) and `firebase-blueprint.json` / `firestore.rules`.

**DB Callers (`db.*`) by Source File:**
- `src/db.ts` (106 public methods across 48 tables)
- `src/store.ts` (129 call sites)
- `src/smartapi.ts` (41 call sites)
- `server.ts` (28 call sites)
- `src/supervisor.ts` (17 call sites)

---

## 1. SQLite Tables (`data/bnf_research.sqlite`) & Access Methods

| Table | Read / Write Methods (`src/db.ts`) | Primary Callers |
|---|---|---|
| `raw_events` | `insertRawEvents`, `loadRecentRawEvents`, `applyRetentionPolicy`, `ping` | `store.ts`, `smartapi.ts`, `server.ts` |
| `history_candles` | `saveHistoryCandles`, `loadHistoryCandles`, `listAvailableHistorySeries` | `store.ts`, `smartapi.ts`, `server.ts` |
| `research_events` | `insertResearchEvents`, `loadRecentResearchEvents` | `store.ts`, `server.ts` |
| `depth_events` | `insertDepthEvents`, `loadRecentDepthEvents` | `store.ts`, `smartapi.ts` |
| `active_signals` | `saveActiveSignal`, `deleteActiveSignal`, `loadActiveSignals` | `store.ts` |
| `config_versions` | `saveConfigVersion` | `store.ts` |
| `kv_state` | `setKv`, `saveUniverseMembers` | `store.ts`, `db.ts` |
| `lifecycle_transitions` | `appendLifecycleTransitions`, `loadLifecycleTransitions` | `store.ts` |
| `scenario_cases` | `saveScenarioCases`, `loadScenarioCases`, `loadConfirmedScenarioCases`, `getScenarioSummary` | `store.ts`, `server.ts` |
| `outcome_attributions` | `getScenarioSummary`, `saveOutcomeAttributions`, `loadOutcomeAttributions` | `store.ts` |
| `quarantined_records` | `insertQuarantinedRecords`, `loadQuarantinedRecords` | `store.ts`, `smartapi.ts` |
| `alert_ledger` | `recordAlertAttempt`, `isAlertDuplicate`, `reserveAlertDispatch`, `finalizeAlertReservation`, `loadPersistedAlertSignalIds`, `loadAlertLedger` | `smartapi.ts`, `server.ts` |
| `alert_dedupe` | `recordAlertAttempt`, `isAlertDuplicate`, `reserveAlertDispatch`, `loadPersistedAlertSignalIds` | `smartapi.ts` |
| `regime_transitions` | `saveRegimeTransitions`, `loadRegimeTransitions` | `store.ts` |
| `bar_revisions` | `saveBarRevisions`, `loadBarRevisions` | `store.ts` |
| `provisional_discoveries` | `saveProvisionalDiscoveries`, `updateProvisionalReviewStatus`, `loadProvisionalDiscoveries` | `store.ts` |
| `audit_logs` | `appendAuditLog`, `loadAuditLogs`, `applyRetentionPolicy` | `server.ts`, `store.ts` |
| `backtest_runs` | `saveBacktestRun`, `loadBacktestRuns` | `store.ts` |
| `market_condition_library` | `saveMarketConditions`, `loadMarketConditions`, `getMarketConditionById` | `store.ts` |
| `schema_migrations` | `listSchemaMigrations`, `getErrorStats` | `server.ts`, `store.ts` |
| `instrument_universe_master` | `saveUniverseMembers` | `store.ts` |
| `nifty500_membership_history` | `saveNifty500MembershipHistory`, `loadNifty500MembershipHistory` | `store.ts` |
| `sector_index_weights` | `saveSectorIndexWeights`, `loadSectorIndexWeights` | `store.ts` |
| `mcx_contract_master` | `saveMcxContracts` | `store.ts` |
| `commodity_session_metadata` | `saveCommoditySessionMetadata`, `loadCommoditySessionMetadata` | `store.ts` |
| `raw_tick_audit` | `recordRawTickAudit`, `applyRetentionPolicy` | `smartapi.ts`, `store.ts` |
| `tick_quality_ledger` | `recordTickRejection`, `loadTickRejections` | `smartapi.ts`, `store.ts` |
| `subscription_coverage` | `saveSubscriptionCoverage`, `loadLatestSubscriptionCoverage` | `smartapi.ts`, `store.ts` |
| `cross_asset_sync_audit` | `saveCrossAssetSyncAudit`, `loadCrossAssetSyncAudits` | `store.ts` |
| `feed_entitlement_status` | `saveFeedEntitlementStatuses`, `loadFeedEntitlementStatuses` | `store.ts` |
| `engine_execution_ledger` | `saveEngineExecutionLedger`, `loadEngineExecutionLedger`, `getErrorStats` | `store.ts` |
| `telegram_regression_ledger` | `recordTelegramRegression`, `loadTelegramRegressionLedger` | `smartapi.ts`, `store.ts` |
| `psychology_observations` | `savePsychologyObservations`, `loadPsychologyObservations` | `store.ts`, `server.ts` |
| `psychology_evidence_links` | `savePsychologyObservations` | `store.ts` |
| `psychology_state_history` | `recordPsychologyStateTransition`, `loadPsychologyStateHistory` | `store.ts`, `server.ts` |
| `psychology_calibration` | `savePsychologyCalibration` | `store.ts` |
| `psychology_replay_results` | `savePsychologyReplayResult`, `loadPsychologyReplayResults` | `store.ts`, `server.ts` |
| `psychology_method_versions` | `upsertPsychologyMethodVersion`, `loadPsychologyMethodVersions` | `store.ts`, `server.ts` |
| `instrument_master_versions` | `saveInstrumentMasterSnapshot`, `listInstrumentMasterVersions` | `store.ts` |
| `instrument_identity_snapshots` | `saveInstrumentMasterSnapshot`, `resolveHistoricalInstrumentIdentity` | `store.ts` |
| `decision_ledger` | `insertDecisionLedger`, `loadDecisionLedger` | `store.ts`, `server.ts` |
| `evidence_ledger` | `insertEvidenceLedger`, `loadEvidenceLedger` | `store.ts`, `server.ts` |
| `signal_ledger` | `insertSignalLedger`, `updateSignalLedgerState`, `loadSignalLedger` | `store.ts`, `server.ts` |
| `paper_ledger` | `insertPaperLedger`, `loadPaperLedger` | `store.ts`, `server.ts` |
| `calibration_store` | `insertCalibrationStore`, `loadCalibrationStore` | `store.ts` |
| `supervisor_incidents` | `upsertSupervisorIncident`, `loadSupervisorIncidents` | `supervisor.ts` |
| `supervisor_proposals` | `upsertSupervisorProposal`, `loadSupervisorProposals` | `supervisor.ts` |
| `supervisor_audit_history` | `insertSupervisorAudit`, `loadSupervisorAudit` | `supervisor.ts` |

## 2. Database Maintenance & Recovery Operations (`src/db.ts`)

- `ping()`, `getLastError()`, `getErrorStats()` — health & write-error counters
- `integrityCheck()` — SQLite `PRAGMA integrity_check`
- `compact()` — WAL checkpoint + `VACUUM`
- `createBackup()`, `restoreBackup(backupPath, allowedRootDir)` — symlink-confined backup/restore inside `data/`
- `getStorageStats()`, `applyRetentionPolicy()`, `recoverFromCorruption()` — disk budgeting & recovery

## 3. Cloud Firestore Collections (Client-Side Optional Workspace Sync)

Defined in `firebase-blueprint.json` and secured in `firestore.rules` (accessed from `src/dashboard.html` via Firebase Auth + Firestore SDK):
- `/users/{userId}` (`UserProfile` — non-PII profile metadata)
- `/users/{userId}/private/info` (`UserPrivateInfo` — isolated PII/email)
- `/users/{userId}/workspaces/{workspaceId}` (`ResearchWorkspace` — saved dashboard filters/layouts)
- `/users/{userId}/snapshots/{snapshotId}` (`ResearchSnapshot` — optional exported JSON snapshots)
