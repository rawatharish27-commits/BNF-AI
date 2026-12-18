# BNF-AI API Flow Map (Phase 1 Deliverable)

Verified against all **108 routes** registered in `server.ts` (Express 5, bound on `0.0.0.0:3000` by default).
Every mutating endpoint (`POST`) enforces `requireDashboardRequest()` (Origin / `sec-fetch-site` guard, optional `BNF_API_TOKEN` bearer auth, and sliding-window rate limiter). Zero broker order execution endpoints exist.

---

## 1. UI, Config & System Health

| Method | Path | Guard | Primary Handler Calls |
|---|---|---|---|
| `GET` | `/`, `/index.html` | Read | `getDashboardHtml()` (`src/dashboard.html`) |
| `GET` | `/firebase-applet-config.json` | Read | Reads `firebase-applet-config.json` |
| `GET` | `/health` | Read | `db.ping()`, `db.integrityCheck()`, `buildSourceCapabilityRegister()`, `store.*`, `wsLifecycleMachine`, `restLifecycleMachine` |
| `GET` | `/verify` | Read | `store.rawEvents`, `researchEvents`, `lifecycle`, `depthEvents`, `configVersions` |
| `GET` | `/summary` | Read | `store` collection lengths |
| `GET` | `/events` | Read | `store.researchEvents.slice(-1000)` |
| `GET` | `/config` | Read | `loadConfig()` |
| `POST` | `/config` | `requireDashboardRequest` | `updateResearchConfig()`, `store.invalidateEngineCaches(false)` |
| `GET` | `/risk-settings` | Read | `store.riskSettings` |
| `POST` | `/risk-settings` | `requireDashboardRequest` | `store.updateRiskSettings()` |
| `GET` | `/storage-policy` | Read | `store.getStoragePolicy()` |
| `POST` | `/storage-policy` | `requireDashboardRequest` | `store.updateStoragePolicy()` |
| `GET` | `/system/resources` | Read | `store.getSystemResources()` |
| `GET` | `/system/capabilities` | Read | `db.ping()`, `buildSourceCapabilityRegister()`, `ALL_ENGINE_CONTRACTS` |
| `GET` | `/system/logs` | Read | `getRecentLogs(100)` |
| `POST` | `/system/compact` | `requireDashboardRequest` | `db.compact()`, `store.invalidateEngineCaches(true)`, `db.appendAuditLog()` |
| `POST` | `/system/backup` | `requireDashboardRequest` | `db.createBackup()`, `logEvent()` |
| `POST` | `/system/restore` | `requireDashboardRequest` | `db.restoreBackup(resolved, dataRoot)`, `store.invalidateEngineCaches(true)` |
| `GET` | `/db/migrations` | Read | `db.listSchemaMigrations()`, `db.integrityCheck()`, `db.ping()` |
| `GET` | `/db/ledgers` | Read | `store.getAllPersistedLedgers()` |
| `GET` | `/storage/stats` | Read | `db.getStorageStats()` |
| `POST` | `/storage/retention` | `requireDashboardRequest` | `db.applyRetentionPolicy()` |
| `POST` | `/storage/recover` | `requireDashboardRequest` | `db.recoverFromCorruption()`, `store.invalidateEngineCaches(true)` |

## 2. Broker Connection, Ingestion, Freshness & Market Data

| Method | Path | Guard | Primary Handler Calls |
|---|---|---|---|
| `GET` | `/stream` | Read | `store.streamStatus`, `wsLifecycleMachine.getState/getSnapshot()` |
| `GET` | `/live` | Read | `store.liveStatus` |
| `GET` | `/market` | Read | `loadHolidays()`, `marketState()` |
| `GET` | `/connection` | Read | `store.connectionStatus`, `credentialsConfigured()`, `telegramConfigured()`, `wsLifecycleMachine` |
| `POST` | `/connection/start` | `requireDashboardRequest` | `parseConnectionForm()`, `startConnectionWorker()` |
| `POST` | `/services/start` | `requireDashboardRequest` | `startConnectionWorker(store.credentials, ...)` |
| `POST` | `/services/stop` | `requireDashboardRequest` | `stopLiveCollector()`, `store.recordLifecycleTransition()` |
| `GET` | `/market-data` | Read | `store.getLiveMarketData()` |
| `GET` | `/market-data/greeks` | Read | `store.greeksSnapshot` |
| `POST` | `/market-data/greeks/refresh` | `requireDashboardRequest` | `ensureSession()`, `refreshAllOptionGreeks()` |
| `GET` | `/history` | Read | `store.historyStatus`, `store.historyPayload` |
| `GET` | `/history/research` | Read | `store.historyResearchExports`, `limitResearchRows()` |
| `GET` | `/history/engines` | Read | `store.historyEngineReport`, `buildEngineReport()`, `auctionReadiness()` |
| `GET` | `/history/catalog` | Read | `db.listAvailableHistorySeries()`, `store.instrumentMap` |
| `POST` | `/history/sync` | `requireDashboardRequest` | `startHistorySyncWorker(scope)` |
| `GET` | `/ticks` | Read | `store.getTickSeries()` |
| `GET` | `/ticks/telemetry` | Read | `store.tickTelemetry`, `wsLifecycleMachine`, `restLifecycleMachine`, `ingestionGaps`, `rawPacketCaptures` |
| `GET` | `/ingestion/state` | Read | `store.tickTelemetry`, `wsLifecycleMachine`, `restLifecycleMachine`, `ingestionGaps`, `subscriptionConfirmations` |
| `GET` | `/ticks/rejections` | Read | `store.tickRejections` |
| `GET` | `/candles` | Read | `store.getBarsForTimeframe()` |
| `GET` | `/instrument-freshness` | Read | `store.getInstrumentFreshness()` |
| `GET` | `/freshness/policies` | Read | `ASSET_FRESHNESS_POLICIES`, `TIMEFRAME_FRESHNESS_POLICIES` |
| `GET` | `/freshness/dependencies` | Read | `store.getCrossFeedDependencies()` |
| `POST` | `/observations/validate` | Read/Check | `validateMarketObservation()` |
| `GET` | `/quality` | Read | `validateRows()`, `computeCoverage()`, `evaluateQualityGate()` |
| `GET` | `/reconciliation` | Read | `store.getPriceReconciliation()` |
| `GET` | `/instruments` | Read | Distinct `(asset_class, instrument)` from `store.rawEvents` |
| `GET` | `/instruments/versions` | Read | `store.getInstrumentMasterVersions()` |
| `GET` | `/instruments/resolve-historical` | Read | `store.resolveHistoricalInstrumentIdentity()` |

## 3. Analytics, Decisions, Psychology, Scenarios, Candidates & Signals

| Method | Path | Guard | Primary Handler Calls |
|---|---|---|---|
| `GET` | `/analytics` | Read | `store.getIndexAnalytics()`, `evaluateQualityGate()`, `store.compileTradeDecision()`, `store.getSignalAnalytics()` |
| `GET` | `/engines` | Read | `store.noteEngineExecution("E24", ...)`, `store.refreshStartupEngineReport()`, `buildEngineReport()` |
| `GET` | `/research` | Read | `store.researchExports` |
| `GET` | `/decision` | Read | `store.compileTradeDecision(sym)` |
| `GET` | `/decisions` | Read | `compileTradeDecision()`, `compileOptionsTradeDecision()`, `compileEquityDecisions()` |
| `GET` | `/adaptive-decision` | Read | `store.getAdaptiveDecision(sym, tf)` |
| `GET` | `/thresholds/calibrate` | Read | `store.getWalkForwardCalibration()` |
| `GET` | `/psychology` | Read | `store.getPsychologyIntelligence()` |
| `GET` | `/psychology/validators` | Read | `store.getPsychologyIntelligence()`, `db.loadPsychologyMethodVersions()` |
| `GET` | `/psychology/compare` | Read | `store.getPsychologyComparison()` |
| `GET` | `/psychology/history` | Read | `db.loadPsychologyObservations()`, `loadPsychologyStateHistory()`, `loadPsychologyReplayResults()`, `loadPsychologyMethodVersions()` |
| `GET` | `/psychology/failure-attribution` | Read | `store.runFailureAttribution()` |
| `POST` | `/psychology/failure-attribution` | `requireDashboardRequest` | `store.runFailureAttribution()` |
| `GET` | `/scenarios` | Read | `store.getScenarioIntelligence()` |
| `POST` | `/scenarios/run-batch` | `requireDashboardRequest` | `store.runComprehensiveScenarioSuite(true)` |
| `GET` | `/scenarios/paper-eval` | Read | `store.getPaperSimulation()` |
| `GET` | `/scenarios/replay` | Read | `store.runReplayAndAudit()` |
| `GET` | `/scenarios/fixtures` | Read | `buildScenarioFixtures()` |
| `POST` | `/scenarios/provisional/review` | `requireDashboardRequest` | `store.reviewProvisionalDiscovery()` |
| `GET` | `/candidates/selection` | Read | `store.getCandidateSelectionReport()` |
| `GET` | `/signals` | Read | `store.getSignalAnalytics()` |
| `GET` | `/signals/ledger` | Read | `db.loadSignalLedger()`, `loadDecisionLedger()`, `loadEvidenceLedger()`, `loadPaperLedger()` |
| `POST` | `/signals/ledger/:id/transition` | `requireDashboardRequest` | `store.transitionSignalLifecycle()` |

## 4. Multi-Asset Universe (NIFTY 500, MCX, External Feeds), Alerts, Strategy, Library & Supervisor

| Method | Path | Guard | Primary Handler Calls |
|---|---|---|---|
| `GET` | `/stocks` | Read | `store.getConstituentStocksReport()` |
| `POST` | `/stocks/sync` | `requireDashboardRequest` | `startStockSyncWorker()` |
| `GET` | `/universe/nifty500` | Read | `store.getNifty500UniverseReport()` |
| `GET` | `/universe/nifty500/breadth` | Read | `store.getNifty500UniverseReport()` |
| `GET` | `/universe/nifty500/coverage` | Read | `store.getNifty500UniverseReport()`, `store.getSubscriptionCoverageReport()` |
| `POST` | `/universe/nifty500/import` | `requireDashboardRequest` (1MB limit) | `validateAndNormalizeNifty500Members()`, `store.importNifty500Universe()` |
| `GET` | `/universe/nifty500/batch-status` | Read | `store.getNifty500BatchStatus()` |
| `POST` | `/universe/nifty500/evaluate-batch` | `requireDashboardRequest` | `store.runNifty500QueuedBatch()` |
| `GET` | `/commodities` | Read | `store.getMcxMarketReport()` |
| `GET` | `/commodities/coverage` | Read | `store.getMcxMarketReport()` |
| `GET` | `/commodities/:symbol/analytics` | Read | `store.getMcxContractAnalytics()` |
| `POST` | `/commodities/sync` | `requireDashboardRequest` | `startMcxSyncWorker()` |
| `GET` | `/external-feeds` | Read | `store.getExternalFeedsStatus()` |
| `POST` | `/external-feeds/ingest` | `requireDashboardRequest` | `store.ingestExternalFeeds()` |
| `POST` | `/external-feeds/clear` | `requireDashboardRequest` | `store.clearExternalFeeds()` |
| `POST` | `/alerts/send-summary` | `requireDashboardRequest` | `compileTradeDecision()`, `compileOptionsTradeDecision()`, `sendTelegramAlert()` |
| `POST` | `/alerts/send-health` | `requireDashboardRequest` | `db.ping()`, `db.integrityCheck()`, `sendTelegramAlert()` |
| `POST` | `/alerts/pause` | `requireDashboardRequest` | `store.setAlertsPaused()` |
| `GET` | `/alerts/ledger` | Read | `store.alertsPaused`, `db.loadAlertLedger(50)` |
| `POST` | `/exports/bundle` | `requireDashboardRequest` | `store.exportDatasetBundle()` |
| `GET` | `/exports/list` | Read | `store.listExportBundles()` |
| `GET` | `/strategy/runs` | Read | `store.listSavedBacktestRuns()` |
| `POST` | `/strategy/run` | `requireDashboardRequest` | `store.runStrategyAndSave()` |
| `POST` | `/strategy/run-suite` | `requireDashboardRequest` | `store.runFullStrategySuiteAndSave()` |
| `GET` | `/library/conditions` | Read | `store.listMarketConditions()` |
| `GET` | `/library/conditions/:id` | Read | `store.getMarketConditionDetail()` |
| `POST` | `/library/seed` | `requireDashboardRequest` | `store.seedInbuiltMarketConditions()` |
| `GET` | `/supervisor/status` | Read | `store.getSupervisorStatus()` |
| `POST` | `/supervisor/diagnose` | `requireDashboardRequest` | `store.diagnoseSupervisor()` |
| `POST` | `/supervisor/self-heal` | `requireDashboardRequest` | `store.selfHealSupervisor()` |
| `POST` | `/supervisor/proposals/:id/sandbox-test` | `requireDashboardRequest` | `store.verifySupervisorProposalSandbox()` |
| `POST` | `/supervisor/proposals/:id/approve` | `requireDashboardRequest` | `store.approveSupervisorProposal()` |
| `POST` | `/supervisor/proposals/:id/reject` | `requireDashboardRequest` | `store.rejectSupervisorProposal()` |
