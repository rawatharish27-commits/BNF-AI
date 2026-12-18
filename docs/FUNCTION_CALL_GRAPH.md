# BNF-AI Function Call Graph (Phase 1 Deliverable)

Verified call paths across `server.ts`, `src/smartapi.ts`, `src/store.ts`, `src/decision_engine.ts`, `src/psychology_governance.ts`, `src/replay_harness.ts`, `src/supervisor.ts`, and `src/db.ts`.

---

## 1. Ingestion & Storage Call Graph (REST / WebSocket -> Store -> SQLite)

```text
startConnectionWorker() [smartapi.ts]
  ├── ensureSession() -> login() / refreshSession() -> getProfile()
  ├── fetchFullQuotes() -> processRestQuoteFetchedPayload()
  │     ├── validateSmartApiOhlcQuote() [smartapi.ts]
  │     ├── restLifecycleMachine.markNoValidQuote() / markFetched()
  │     ├── db.recordTickRejection() / db.insertQuarantinedRecords() [db.ts]
  │     └── recordQuoteSample() -> buildMarketObservation() -> store.rawEvents / db.insertRawEvents()
  ├── fetchHistoricalCandles() -> tagBackfillBars() -> verifyRecoveredBackfillCompleteness()
  │     └── validateSmartApiCandle() -> db.saveHistoryCandles() [db.ts]
  └── WebSocket frame -> processIncomingWsFrame() [smartapi.ts]
        ├── captureRawPacket() -> store.rawPacketCaptures
        ├── decodePacket() (Modes 1/2/3)
        ├── validateInstrumentContract() [engines_core.ts] + validateExchangeTimestampIntegrity()
        ├── wsLifecycleMachine.onValidMappedWsTick() (DISCONNECTED -> ... -> LIVE_CONFIRMED)
        └── recordQuoteSample() -> db.recordRawTickAudit() / db.insertRawEvents() / store.flushLiveCandlesToDb()
```

## 2. Multi-Timeframe & Data Contract Call Graph

```text
store.getBarsForTimeframe(underlying, assetClass, tf, customInstrument) [store.ts]
  ├── load rawEvents / historyCandles
  ├── resampleBars() / buildDeterministicCandles() -> getBarCompletionStatus()
  └── emitBarRevisionEvent() -> db.saveBarRevisions()

store.getInstrumentFreshness(instrument) [store.ts]
  ├── evaluateSessionAwareFreshness() [data_contract.ts] -> getExchangeSessionState()
  ├── computeObservationLatency() [data_contract.ts] (ReceiveTime - EventTime; UNKNOWN if missing)
  └── assessScopedDataContract() [data_contract.ts] -> db.saveCrossAssetSyncAudit()
```

## 3. Adaptive Decision, Psychology, Trade Plan & Candidate Selection Call Graph

```text
GET /decision | GET /adaptive-decision -> store.compileTradeDecision(sym) [store.ts]
  ├── resolveNearFuturesContract() + reconcileUnderlyingPrices() [reconciliation.ts]
  ├── getIndexAnalytics() -> evaluateStructureWithProtectedSwings(), evaluateLiquidityLevels(), evaluateZoneLifecycles(), evaluateSweepLifecycle(), computeTrueRangeAtr() [engines_core.ts]
  └── runAdaptiveDecisionEngine(input) [decision_engine.ts]
        ├── assessScopedDataContract() [data_contract.ts]
        ├── detectAdaptiveMarketRegime() [regime_engine.ts]
        ├── resolveThresholdProfile() [threshold_profiles.ts]
        ├── evaluateAllEvidenceModules() [evidence_modules.ts] (P1..P6)
        ├── evaluatePsychologyLayer() [psychology_governance.ts]
        │     ├── evaluateCandlePsychology() [psychology_engines.ts]
        │     ├── evaluateBigPlayerBehaviour() [psychology_engines.ts]
        │     ├── evaluateChartPsychology() [psychology_engines.ts]
        │     ├── evaluateTrapPsychology() [psychology_engines.ts]
        │     ├── runValidatorAMath() + runValidatorBEventBehaviour() [psychology_governance.ts]
        │     ├── auditEvidenceIndependence() [psychology_governance.ts]
        │     └── runPsychologySupervisorAuditors()
        ├── evaluateParallelScenarios() [scenario_evaluators.ts] -> evaluateScenarioEvidencePolicy() [evidence_policy.ts] (S01..S15)
        ├── buildValidatedTradePlan() -> validateTradePlanMath() [trade_plan.ts]
        ├── compileDecisionGovernanceReport() [decision_governance.ts]
        └── db.insertDecisionLedger() + db.insertEvidenceLedger() [db.ts]

GET /candidates/selection -> store.getCandidateSelectionReport() [store.ts]
  └── runCandidateSelectionLayer() [candidate_selection.ts]
        ├── validateAssetResearchPath() (CASH_EQUITY, FUTURES, OPTIONS, MCX)
        └── buildSignalDuplicateIdentity() -> db.insertSignalLedger()
```

## 4. Replay, Paper Simulation, Attribution & Telegram Call Graph

```text
GET /scenarios/paper-eval -> store.getPaperSimulation() [store.ts]
  ├── runChronologicalPaperSimulation() [paper_sim.ts]
  │     ├── sanitizePaperBars() -> validateSingleOhlcvBar()
  │     ├── resolveCausalTradeCosts() + selectCausalTarget()
  │     └── db.insertPaperLedger() [db.ts]
  └── runAdaptiveSignalsPaperSimulation() [paper_sim.ts]

GET /scenarios/replay -> store.runReplayAndAudit() [store.ts]
  ├── runNoLookaheadAudit() [scenario_engine.ts]
  ├── runAdaptiveHistoricalReplay() [replay_harness.ts] (dual-pass SHA-256)
  └── compareBaselineVsPsychologyReplay() [replay_harness.ts] (6-arm comparison -> db.savePsychologyReplayResult())

POST /alerts/send-summary | send-health -> sendTelegramAlert() [smartapi.ts]
  ├── validateTelegramAlertPayload() [telegram_validator.ts]
  ├── db.reserveAlertDispatch() / db.finalizeAlertReservation() [db.ts]
  └── Telegram Bot API fetch (10s AbortController timeout + 429 retry_after queue)
```

## 5. Central AI Supervisor Call Graph

```text
GET /supervisor/status | POST /supervisor/diagnose -> store.diagnoseSupervisor() [store.ts]
  ├── store.getSystemResources() (RSS, CPU, SQLite disk, 8GB budget check)
  └── centralSupervisor.runDiagnose(ctx) [supervisor.ts]
        ├── evaluateAgents(ctx) (AG01..AG17)
        ├── optional fetch(BNF_LOCAL_LLM_URL) else DETERMINISTIC_FALLBACK
        └── db.upsertSupervisorIncident() + db.upsertSupervisorProposal() + db.insertSupervisorAudit()

POST /supervisor/self-heal -> centralSupervisor.runSelfHeal() [supervisor.ts]
  └── store.invalidateEngineCaches() / db.applyRetentionPolicy() / db.integrityCheck() / startConnectionWorker()

POST /supervisor/proposals/:id/sandbox-test -> centralSupervisor.verifyProposalInSandbox() [supervisor.ts]
  └── db.integrityCheck() + buildValidatedTradePlan() + validateTradePlanMath() + validateTelegramAlertPayload()
```
