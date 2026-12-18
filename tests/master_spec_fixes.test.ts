import assert from "node:assert/strict";
import test from "node:test";
import { db } from "../src/db.js";
import { evaluateScenarioEvidencePolicy } from "../src/evidence_policy.js";
import { deriveBarStructureDirection, reconcileUnderlyingPrices } from "../src/reconciliation.js";
import { createWsLifecycleMachine } from "../src/smartapi.js";
import { buildEngineReport, store } from "../src/store.js";
import { validateTelegramAlertPayload } from "../src/telegram_validator.js";
import type { EvidenceModuleOutput, RawRow, ScopedDataContract } from "../src/types.js";

function makeBar(ts: string, open: number, high: number, low: number, close: number, instrument = "BANKNIFTY-SPOT"): RawRow {
  return {
    timestamp: ts,
    instrument,
    asset_class: instrument.includes("-FUT") ? "FUTURES" : "SPOT",
    underlying: instrument.startsWith("NIFTY") ? "NIFTY" : "BANKNIFTY",
    open,
    high,
    low,
    close,
    volume: instrument.includes("-SPOT") ? null : 1000,
    source: "TEST_FIXTURE",
  };
}

test("Task 1.2: store.getInstrumentFreshness enforces strict per-instrument isolation", () => {
  const prevLatest = [...store.liveLatest];
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];
  const prevHistoryPayload = store.historyPayload;
  // Friday 10:30 AM IST (active open market session)
  const now = new Date("2026-12-18T05:00:00.000Z").getTime();
  const freshIso = new Date(now - 2_000).toISOString();
  try {
    store.liveSeries = [];
    store.rawEvents = [];
    store.historyPayload = null;
    store.liveLatest = [
      {
        asset_class: "SPOT",
        exchange: "NSE",
        instrument: "NIFTY-SPOT",
        source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
        interval: "WS_MODE_1",
        timestamp: freshIso,
        exchange_time: freshIso,
        receive_time: freshIso,
        last_price: 24500,
      },
      {
        asset_class: "FUTURES",
        exchange: "NFO",
        instrument: "BANKNIFTY-FUT-TEST",
        source: "ANGEL_ONE_SMARTAPI_WEBSOCKET",
        interval: "WS_MODE_3",
        timestamp: freshIso,
        exchange_time: freshIso,
        receive_time: freshIso,
        last_price: 52100,
      },
    ];

    const niftySpot = store.getInstrumentFreshness("NIFTY-SPOT", now);
    const bnfSpot = store.getInstrumentFreshness("BANKNIFTY-SPOT", now);
    const bnfFut = store.getInstrumentFreshness("BANKNIFTY-FUT-TEST", now);

    assert.equal(niftySpot.freshness, "LIVE_FRESH");
    assert.equal(niftySpot.source_status, "LIVE_WS");
    assert.notEqual(bnfSpot.freshness, "LIVE_FRESH", "Fresh NIFTY-SPOT must never mark BANKNIFTY-SPOT fresh");
    assert.equal(bnfFut.freshness, "LIVE_FRESH");
    assert.notEqual(bnfSpot.freshness, "LIVE_FRESH", "Fresh Futures must never make Spot LIVE_FRESH");
  } finally {
    store.liveLatest = prevLatest;
    store.liveSeries = prevLiveSeries;
    store.rawEvents = prevRawEvents;
    store.historyPayload = prevHistoryPayload;
  }
});

test("Task 1.1 & 5.2: Reconciliation reports accurate basis_classification and uses confirmed swings for structure", () => {
  const now = Date.now();
  const spotFresh = new Date(now - 3_000).toISOString();
  const futFresh = new Date(now - 4_000).toISOString();

  // Confirmed Higher High + Higher Low uptrend candles
  const spotBars: RawRow[] = [
    makeBar("2026-12-16T09:15:00Z", 52000, 52060, 51980, 52040),
    makeBar("2026-12-16T09:20:00Z", 52040, 52140, 52020, 52120),
    makeBar("2026-12-16T09:25:00Z", 52120, 52130, 52030, 52050),
    makeBar("2026-12-16T09:30:00Z", 52050, 52090, 52010, 52070),
    makeBar("2026-12-16T09:35:00Z", 52070, 52180, 52060, 52170),
    makeBar("2026-12-16T09:40:00Z", 52170, 52240, 52150, 52220),
    makeBar("2026-12-16T09:45:00Z", 52220, 52230, 52110, 52130),
    makeBar("2026-12-16T09:50:00Z", 52130, 52290, 52120, 52280),
  ];
  const futBars: RawRow[] = spotBars.map((b) => ({
    ...b,
    instrument: "BANKNIFTY-FUT-TEST",
    asset_class: "FUTURES",
    open: (b.open ?? b.close) + 120,
    high: (b.high ?? b.close) + 120,
    low: (b.low ?? b.close) + 120,
    close: b.close + 120,
  }));

  const liveRec = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    nowMs: now,
    maxSkewSeconds: 60,
    staleAfterSeconds: 120,
    spotQuote: { last_price: 52280, timestamp: spotFresh, receive_time: spotFresh, source: "TEST_WS" },
    futQuote: { last_price: 52400, timestamp: futFresh, receive_time: futFresh, source: "TEST_WS", instrument: "BANKNIFTY-FUT-TEST" },
    spotBars,
    futBars,
  });
  assert.equal(liveRec.basis_classification, "LIVE_BASIS");
  assert.equal(liveRec.basis_status, "VALID");
  assert.equal(deriveBarStructureDirection(spotBars), "BULLISH");

  // Stale timestamp mismatch -> STALE_BASIS
  const staleTime = new Date(now - 600_000).toISOString();
  const staleRec = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    nowMs: now,
    maxSkewSeconds: 60,
    staleAfterSeconds: 120,
    spotQuote: { last_price: 52280, timestamp: spotFresh, receive_time: staleTime, source: "TEST_WS" },
    futQuote: { last_price: 52400, timestamp: futFresh, receive_time: futFresh, source: "TEST_WS", instrument: "BANKNIFTY-FUT-TEST" },
    spotBars,
    futBars,
  });
  assert.equal(staleRec.basis_classification, "INVALID_BASIS"); // mixed live fresh + live stale precludes reliable basis

  const bothStaleRec = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    nowMs: now,
    maxSkewSeconds: 60,
    staleAfterSeconds: 120,
    spotQuote: { last_price: 52280, timestamp: staleTime, receive_time: staleTime, source: "TEST_WS" },
    futQuote: { last_price: 52400, timestamp: staleTime, receive_time: staleTime, source: "TEST_WS", instrument: "BANKNIFTY-FUT-TEST" },
    spotBars,
    futBars,
  });
  assert.equal(bothStaleRec.basis_classification, "STALE_BASIS");

  // Missing futures -> UNKNOWN_BASIS
  const unknownRec = reconcileUnderlyingPrices({
    underlying: "BANKNIFTY",
    nowMs: now,
    maxSkewSeconds: 60,
    staleAfterSeconds: 120,
    spotQuote: null,
    futQuote: null,
    spotBars,
    futBars: [],
  });
  assert.equal(unknownRec.basis_classification, "UNKNOWN_BASIS");
});

test("Task 7.1: Evidence policy never lowers effective_threshold on UNKNOWN/MISSING groups (only NOT_SUPPORTED excluded)", () => {
  const mkContract = (assetClass: "FUTURES" | "SPOT"): ScopedDataContract => ({
    instrument: assetClass === "SPOT" ? "BANKNIFTY-SPOT" : "BANKNIFTY-FUT-TEST",
    asset_class: assetClass,
    timeframe: "5m",
    evaluated_at: new Date().toISOString(),
    overall_status: "AVAILABLE",
    mode: "HISTORICAL",
    stale_after_seconds: 120,
    age_seconds: 0,
    bars_count: 50,
    ohlc_valid: true,
    timestamps_monotonic: true,
    duplicates_count: 0,
    missing_required_fields: [],
    optional_degraded_fields: [],
    fields: {},
    issues: [],
  });

  const mkMod = (
    id: "P1" | "P2" | "P3" | "P4" | "P5" | "P6",
    status: EvidenceModuleOutput["status"],
    direction: EvidenceModuleOutput["direction"] = "BULLISH",
    score = 75
  ): EvidenceModuleOutput => ({
    id,
    name: id,
    status,
    value: {},
    score: status === "AVAILABLE" ? score : 0,
    direction,
    source: "TEST",
    timestamp: new Date().toISOString(),
    timeframe: "5m",
    methodology: "TEST",
    confidence: status === "AVAILABLE" ? 0.85 : 0,
    reasons: [status],
    contradictory_evidence: [],
    missing_dependencies: [],
    missing_data_reason: status === "UNKNOWN" || status === "NOT_SUPPORTED" ? status : null,
    data_quality: status,
    applicable_scenarios: ["S01"],
  });

  // Scenario: 2 AVAILABLE aligned, 3 UNKNOWN -> threshold MUST remain 3 (not lowered to 2), so passed = false
  const modsWithUnknown: EvidenceModuleOutput[] = [
    mkMod("P1", "AVAILABLE", "BULLISH", 78),
    mkMod("P2", "AVAILABLE", "BULLISH", 72),
    mkMod("P3", "UNKNOWN", "UNKNOWN", 0),
    mkMod("P4", "UNKNOWN", "UNKNOWN", 0),
    mkMod("P5", "UNKNOWN", "UNKNOWN", 0),
    mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
  ];
  const evalUnknown = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: modsWithUnknown,
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(evalUnknown.groups_applicable, 5);
  assert.equal(evalUnknown.effective_threshold, 3);
  assert.equal(evalUnknown.groups_passed, 2);
  assert.equal(evalUnknown.passed, false);
  assert.deepEqual(evalUnknown.missing_groups, [
    "E3_ZONE_REACTION",
    "E4_HTF_AUCTION",
    "E5_DERIVATIVES_FLOW",
  ]);

  // Scenario: SPOT asset where E5 (P5) is NOT_SUPPORTED -> applicable drops to 4, threshold stays 3 of 4
  const modsSpot: EvidenceModuleOutput[] = [
    mkMod("P1", "AVAILABLE", "BULLISH", 78),
    mkMod("P2", "AVAILABLE", "BULLISH", 72),
    mkMod("P3", "AVAILABLE", "BULLISH", 65),
    mkMod("P4", "UNKNOWN", "UNKNOWN", 0),
    mkMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
    mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
  ];
  const evalSpot = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: modsSpot,
    dataContract: mkContract("SPOT"),
  });
  assert.equal(evalSpot.groups_applicable, 4);
  assert.equal(evalSpot.effective_threshold, 3);
  assert.equal(evalSpot.passed, true);
  assert.equal(evalSpot.applicable_groups.includes("E5_DERIVATIVES_FLOW"), false);
});

test("Task 9.1: Telegram validator blocks directional contradictions even if message contains WARNING or CONFLICT", () => {
  const res = validateTelegramAlertPayload({
    alert_category: "RESEARCH_EVENT",
    verdict: "BUY",
    direction: "BULLISH",
    asset_class: "FUTURES",
    instrument: "BANKNIFTY-FUT-TEST",
    require_sizing: false,
    rationale: "Structure bullish",
    message: "WARNING: CONFLICT on HTF | BEARISH CHoCH detected on BUY signal",
  });
  assert.equal(res.valid, false);
  assert.ok(
    res.blocked_reasons.some((r) => r.includes("DIRECTIONAL_CONTRADICTION")),
    `Expected directional contradiction block, got: ${res.blocked_reasons.join("; ")}`
  );
});

test("Task 1.3: WsLifecycleMachine enforces strict 13-state progression and blocks REST promotion to LIVE_CONFIRMED", () => {
  const ws = createWsLifecycleMachine();
  assert.equal(ws.getState(), "DISCONNECTED");

  // Cannot subscribe before auth or jump directly to subscribed / live
  assert.equal(ws.markSubscribing().ok, false);
  assert.equal(ws.markSubscribed().ok, false);
  assert.equal(ws.confirmLive().ok, false);

  // REST snapshots must NEVER confirm live WebSocket streaming
  const restRes = ws.onRestSnapshot("REST poll while disconnected");
  assert.equal(restRes.promoted_live, false);
  assert.equal(ws.getState(), "DISCONNECTED");

  // Valid lifecycle progression: CONNECTING -> AUTHENTICATED -> SUBSCRIBING -> SUBSCRIBED -> FIRST_VALID_TICK -> LIVE_CONFIRMED
  assert.equal(ws.markConnecting().state, "CONNECTING");
  assert.equal(ws.markAuthenticated().state, "AUTHENTICATED");
  assert.equal(ws.markSubscribing().state, "SUBSCRIBING");
  assert.equal(ws.markSubscribed().state, "SUBSCRIBED");

  // Reject invalid exchange timestamp or unmapped packet even when subscribed
  const badTs = ws.onValidMappedWsTick({ exchangeTimestampValid: false, mappedInstrument: "BANKNIFTY-SPOT" });
  assert.equal(badTs.ok, false);
  assert.equal(ws.getState(), "SUBSCRIBED");

  const unmapped = ws.onValidMappedWsTick({ exchangeTimestampValid: true, mappedInstrument: null });
  assert.equal(unmapped.ok, false);
  assert.equal(ws.getState(), "SUBSCRIBED");

  // First valid mapped WS tick -> FIRST_VALID_TICK; second valid tick -> LIVE_CONFIRMED
  const firstTick = ws.onValidMappedWsTick({ exchangeTimestampValid: true, mappedInstrument: "BANKNIFTY-SPOT" });
  assert.equal(firstTick.ok, true);
  assert.equal(ws.getState(), "FIRST_VALID_TICK");

  const secondTick = ws.onValidMappedWsTick({ exchangeTimestampValid: true, mappedInstrument: "BANKNIFTY-FUT-TEST" });
  assert.equal(secondTick.ok, true);
  assert.equal(ws.getState(), "LIVE_CONFIRMED");

  // Error/stale/reconnect/failure branches
  assert.equal(ws.markStale().state, "STALE");
  assert.equal(ws.markDegraded().state, "DEGRADED");
  assert.equal(ws.markReconnecting().state, "RECONNECTING");
  assert.equal(ws.markSubscriptionFailed().state, "SUBSCRIPTION_FAILED");
  assert.equal(ws.markAuthFailed().state, "AUTH_FAILED");
  assert.equal(ws.markUnknown().state, "UNKNOWN");
  assert.equal(ws.markDisconnected().state, "DISCONNECTED");
});

test("Phase 12 & Task 3.2: All 8 SQLite ledger tables expose ping counts, roundtrip CRUD, and startup store hydration", () => {
  const counts = db.ping().counts || {};
  for (const tbl of [
    "nifty500_membership_history",
    "sector_index_weights",
    "commodity_session_metadata",
    "subscription_coverage",
    "cross_asset_sync_audit",
    "feed_entitlement_status",
    "engine_execution_ledger",
    "telegram_regression_ledger",
  ]) {
    assert.ok(tbl in counts, `Expected db.ping().counts to include ${tbl}`);
  }

  const nowIso = new Date().toISOString();
  // Roundtrip test for membership history & telegram regression ledger
  db.saveNifty500MembershipHistory([
    {
      event_id: `TEST_MEM_${Date.now()}`,
      index_id: "NIFTY_500",
      nse_symbol: "HDFCBANK",
      action: "UPDATED",
      effective_date: nowIso.slice(0, 10),
      source: "TEST_AUDIT",
      recorded_at: nowIso,
    },
  ]);
  assert.ok(db.loadNifty500MembershipHistory(20).some((r) => r.nse_symbol === "HDFCBANK"));

  db.recordTelegramRegression({
    case_id: `TEST_TG_REG_${Date.now()}`,
    recorded_at: nowIso,
    instrument: "RELIANCE-EQ",
    expected_status: "BLOCKED_VALIDATOR",
    actual_status: "BLOCKED_VALIDATOR",
    passed: true,
    detail: "Contradiction guard verified",
  });
  assert.ok(db.loadTelegramRegressionLedger(20).some((r) => r.instrument === "RELIANCE-EQ" && r.passed));

  // Verify store startup hydration & writers populated ledgers cleanly
  const ledgers = store.getAllPersistedLedgers();
  assert.ok(ledgers.sector_index_weights.length > 0, "sector_index_weights must be hydrated");
  assert.ok(ledgers.commodity_session_metadata.length > 0, "commodity_session_metadata must be hydrated");
  assert.ok(ledgers.feed_entitlement_statuses.some((f) => f.feed_name === "SEBI_EXCHANGE_L3_ORDERBOOK" && f.status === "NOT_IMPLEMENTED"));
  assert.ok(ledgers.engine_execution_ledger.length >= 2, "engine_execution_ledger must persist real executed engine records");
  assert.ok(ledgers.engine_execution_ledger.every((r) => r.executed !== false && r.execution_count >= 1), "engine_execution_ledger must not persist unexecuted fake rows");
  assert.ok(db.loadLatestSubscriptionCoverage() !== null, "subscription_coverage must persist to SQLite");
});

test("Task 5.4: Scalable queued NIFTY 500 evaluator sweeps beyond 10 starter stocks cleanly in bounded batches", () => {
  const prevCursor = store.nifty500BatchCursor;
  try {
    // Inject synthetic 5m bars for 5 non-starter NIFTY 500 members around cursor index 20
    const nonStarterSlice = store.nifty500Members.slice(20, 25);
    const createdInstruments: string[] = [];
    for (const member of nonStarterSlice) {
      const inst = member.instrument || `${member.nse_symbol}-EQ`;
      createdInstruments.push(inst);
      if (!store.mtfHistory[inst]?.["5m"]?.length) {
        const bars: RawRow[] = Array.from({ length: 42 }, (_, i) => {
          const ts = new Date(Date.UTC(2026, 11, 16, 4, i * 5)).toISOString();
          const px = 1000 + i * 2;
          return {
            timestamp: ts,
            instrument: inst,
            asset_class: "EQUITY",
            underlying: member.nse_symbol,
            open: px - 1,
            high: px + 2,
            low: px - 2,
            close: px,
            volume: 10_000,
            source: "TEST_BATCH_FIXTURE",
          };
        });
        store.setMtfHistory(inst, "5m", bars);
      }
    }

    const batch1 = store.runNifty500QueuedBatch({ batchSize: 30, cursor: 0, syncScenarios: true });
    assert.equal(batch1.total_universe, 500);
    assert.equal(batch1.processed, 30);
    assert.equal(batch1.next_cursor, 30);
    assert.ok(batch1.evaluated_total >= 30, `Expected >= 30 stocks evaluated beyond starter 10, got ${batch1.evaluated_total}`);

    const batch2 = store.runNifty500QueuedBatch({ batchSize: 30, syncScenarios: false });
    assert.equal(batch2.start_cursor, 30);
    assert.equal(batch2.next_cursor, 60);
    assert.ok(batch2.evaluated_total >= 60);

    const status = store.getNifty500BatchStatus();
    assert.equal(status.total_universe, 500);
    assert.ok(status.coverage_pct >= 12);
    const report = store.getConstituentStocksReport({ scope: "evaluated" });
    assert.ok(report.stocks.length >= 60, `Evaluated constituent report should include >= 60 stocks, got ${report.stocks.length}`);

    for (const inst of createdInstruments) {
      delete store.mtfHistory[inst];
    }
  } finally {
    store.nifty500BatchCursor = prevCursor;
  }
});

test("Task 3.2, 5.4 & Phase 13: Engine invocation provenance persists in SQLite, strategy suite evaluates multiple equities, and dashboard exposes WS/ledger/batch UI", async () => {
  const refreshed = store.refreshStartupEngineReport();
  assert.equal(refreshed.engines.length, 37);
  assert.equal(refreshed.registered_engines_count, 37);
  assert.ok((refreshed.executed_engines_count ?? 0) >= 2 && (refreshed.executed_engines_count ?? 0) <= 37);
  const reloaded = db.loadEngineExecutionLedger(50, "E00");
  const e00 = reloaded.find((r) => r.engine_id === "E00");
  assert.ok(e00, "E00 ledger record must be persisted");
  assert.ok(e00.invocation_id, "invocation_id must be recorded");
  assert.ok(e00.instrument_id, "instrument_id must be recorded");
  assert.ok(e00.asset_class, "asset_class must be recorded");
  assert.ok(e00.timeframe, "timeframe must be recorded");
  assert.ok(e00.start_time && e00.end_time, "start_time & end_time must be recorded");
  assert.ok(e00.configuration_version && e00.code_version, "configuration_version & code_version must be recorded");

  // Phase 6 Plan: No fabricated execution_count=1 or fake timestamp when engine has not run
  const unrunReport = buildEngineReport({
    config: { version: "2.7.0" },
    bars: [],
    engine_telemetry: {},
  });
  assert.equal(unrunReport.registered_engines_count, 37);
  assert.equal(unrunReport.executed_engines_count, 0);
  assert.equal(unrunReport.unexecuted_engines_count, 37);
  for (const eng of unrunReport.engines) {
    assert.equal(eng.execution_count, 0, `${eng.id} unexecuted engine must report execution_count=0`);
    assert.equal(eng.executed, false);
    assert.equal(eng.last_successful_execution, null);
  }

  // Verify cache hit does NOT inflate execution_count, retry increments retries without double-counting, and real failures are caught
  const prevCounts = { ...store.engineExecutionCounts };
  try {
    delete store.engineExecutionCounts["E13"];
    store.runTrackedEngine("E13", { instrument_id: "BANKNIFTY-FUT", asset_class: "FUTURES", timeframe: "5m" }, () => 42);
    assert.equal(store.engineExecutionCounts["E13"]?.executions, 1);
    store.noteEngineExecution("E13", true, { instrument_id: "BANKNIFTY-FUT", cache_hit: true });
    assert.equal(store.engineExecutionCounts["E13"]?.executions, 1);
    assert.equal(store.engineExecutionCounts["E13"]?.cache_hits, 1);
    store.noteEngineExecution("E13", true, { instrument_id: "BANKNIFTY-FUT", is_retry: true });
    assert.equal(store.engineExecutionCounts["E13"]?.executions, 1);
    assert.equal(store.engineExecutionCounts["E13"]?.retries, 1);
    assert.throws(() =>
      store.runTrackedEngine("E13", { instrument_id: "BANKNIFTY-FUT", asset_class: "FUTURES", timeframe: "5m" }, () => {
        throw new Error("Simulated E13 failure");
      })
    );
    const failedRep = buildEngineReport({
      config: { version: "2.7.0" },
      bars: [],
      engine_telemetry: store.engineExecutionCounts,
    });
    const e13Entry = failedRep.engines.find((e) => e.id === "E13");
    assert.equal(e13Entry?.status, "FAILED");
    assert.equal(e13Entry?.failure_count, 1);
    assert.match(e13Entry?.detail || "", /Simulated E13 failure/);
  } finally {
    store.engineExecutionCounts = prevCounts;
  }

  // Multi-equity strategy suite check
  const eqTargets = ["RELIANCE-EQ", "HDFCBANK-EQ"];
  const added: string[] = [];
  for (const eq of eqTargets) {
    if (!store.mtfHistory[eq]?.["5m"] || store.mtfHistory[eq]["5m"].length < 30) {
      const bars: RawRow[] = Array.from({ length: 35 }, (_, i) => ({
        timestamp: new Date(Date.UTC(2026, 11, 16, 4, i * 5)).toISOString(),
        instrument: eq,
        asset_class: "EQUITY",
        underlying: eq.replace("-EQ", ""),
        open: 1500 + i,
        high: 1503 + i,
        low: 1498 + i,
        close: 1501 + i,
        volume: 5000,
        source: "TEST_MULTI_EQ_SUITE",
      }));
      store.setMtfHistory(eq, "5m", bars);
      added.push(eq);
    }
  }
  try {
    const suite = store.runFullStrategySuiteAndSave({ maxEquities: 2 });
    const eqRuns = suite.runs.filter((r) => r.asset_class === "EQUITY");
    assert.ok(eqRuns.length >= 2, `Expected multi-equity suite runs >= 2, got ${eqRuns.length}`);
  } finally {
    for (const k of added) delete store.mtfHistory[k];
  }

  // Dashboard parity check for redesigned 7-workspace / 52-page institutional terminal controls
  const fs = await import("node:fs");
  const path = await import("node:path");
  const uiBundle = [
    fs.readFileSync(path.join(process.cwd(), "src", "dashboard.html"), "utf-8"),
    fs.readFileSync(path.join(process.cwd(), "public", "ui", "core.js"), "utf-8"),
    fs.readFileSync(path.join(process.cwd(), "public", "ui", "ws_command.js"), "utf-8"),
    fs.readFileSync(path.join(process.cwd(), "public", "ui", "app.js"), "utf-8"),
  ].join("\n");
  for (const marker of [
    "ws_lifecycle_state",
    "ov-main-chart",
    "Four Research Families",
    "Scenario Competition",
    "Engine Execution",
    "/system/services",
    "/ticks/telemetry",
  ]) {
    assert.ok(uiBundle.includes(marker), `Dashboard UI must wire ${marker}`);
  }
});

test("Phase 1 Plan: 3-of-5 evidence policy rejects silent reduction and handles all 9 strict cases", () => {
  const mkContract = (assetClass: "FUTURES" | "SPOT"): ScopedDataContract => ({
    instrument: assetClass === "SPOT" ? "BANKNIFTY-SPOT" : "BANKNIFTY-FUT-TEST",
    asset_class: assetClass,
    timeframe: "5m",
    evaluated_at: new Date().toISOString(),
    overall_status: "AVAILABLE",
    mode: "HISTORICAL",
    stale_after_seconds: 120,
    age_seconds: 0,
    bars_count: 50,
    ohlc_valid: true,
    timestamps_monotonic: true,
    duplicates_count: 0,
    missing_required_fields: [],
    optional_degraded_fields: [],
    fields: {},
    issues: [],
  });
  const mkMod = (
    id: "P1" | "P2" | "P3" | "P4" | "P5" | "P6",
    status: EvidenceModuleOutput["status"],
    direction: EvidenceModuleOutput["direction"] = "BULLISH",
    score = 75
  ): EvidenceModuleOutput => ({
    id,
    name: id,
    status,
    value: {},
    score: status === "AVAILABLE" ? score : 0,
    direction,
    source: "TEST",
    timestamp: new Date().toISOString(),
    timeframe: "5m",
    methodology: "TEST",
    confidence: status === "AVAILABLE" ? 0.85 : 0,
    reasons: [status],
    contradictory_evidence: [],
    missing_dependencies: [],
    missing_data_reason: status === "UNKNOWN" || status === "NOT_SUPPORTED" ? status : null,
    data_quality: status,
    applicable_scenarios: ["S01"],
  });

  // 1) 5 applicable, 3 PASS -> passes
  const c5p3 = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 70),
      mkMod("P3", "AVAILABLE", "BULLISH", 68),
      mkMod("P4", "AVAILABLE", "NEUTRAL", 30),
      mkMod("P5", "AVAILABLE", "NEUTRAL", 20),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(c5p3.passed, true);
  assert.equal(c5p3.threshold_required, 3);
  assert.equal(c5p3.effective_threshold, 3);

  // 2) 5 applicable, 2 PASS -> fails
  const c5p2 = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 70),
      mkMod("P3", "AVAILABLE", "NEUTRAL", 30),
      mkMod("P4", "AVAILABLE", "NEUTRAL", 30),
      mkMod("P5", "AVAILABLE", "NEUTRAL", 20),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(c5p2.passed, false);
  assert.match(String(c5p2.no_trade_reason), /NO_TRADE_INSUFFICIENT_EVIDENCE/);

  // 3) 4 applicable, 2 PASS -> fails under 3-required policy
  const c4p2 = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 70),
      mkMod("P3", "AVAILABLE", "NEUTRAL", 30),
      mkMod("P4", "AVAILABLE", "NEUTRAL", 30),
      mkMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("SPOT"),
  });
  assert.equal(c4p2.groups_applicable, 4);
  assert.equal(c4p2.effective_threshold, 3);
  assert.equal(c4p2.passed, false);

  // 4) 3 applicable, 2 PASS -> MUST NOT silently reduce threshold to 2
  const c3p2 = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 70),
      mkMod("P3", "AVAILABLE", "NEUTRAL", 30),
      mkMod("P4", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("SPOT"),
  });
  assert.equal(c3p2.groups_applicable, 3);
  assert.equal(c3p2.threshold_required, 3);
  assert.equal(c3p2.effective_threshold, 3);
  assert.equal(c3p2.passed, false);

  // 5) UNKNOWN group does NOT count as PASS (and increases missing_groups_count)
  const cUnknown = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 70),
      mkMod("P3", "UNKNOWN", "UNKNOWN", 0),
      mkMod("P4", "UNKNOWN", "UNKNOWN", 0),
      mkMod("P5", "UNKNOWN", "UNKNOWN", 0),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(cUnknown.groups_passed, 2);
  assert.equal(cUnknown.missing_groups_count, 3);
  assert.equal(cUnknown.passed, false);

  // 6) Mandatory group (P1) UNKNOWN -> blocked even if P2/P3/P4 pass
  const cMandUnknown = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "UNKNOWN", "UNKNOWN", 0),
      mkMod("P2", "AVAILABLE", "BULLISH", 75),
      mkMod("P3", "AVAILABLE", "BULLISH", 75),
      mkMod("P4", "AVAILABLE", "BULLISH", 75),
      mkMod("P5", "AVAILABLE", "NEUTRAL", 20),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(cMandUnknown.mandatory_met, false);
  assert.equal(cMandUnknown.passed, false);
  assert.equal(cMandUnknown.no_trade_reason, "NO_TRADE_MANDATORY_GROUP_BLOCKED");

  // 7) Contradictory group -> blocked
  const cContra = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 75),
      mkMod("P3", "AVAILABLE", "BULLISH", 75),
      mkMod("P4", "AVAILABLE", "BEARISH", 80),
      mkMod("P5", "AVAILABLE", "NEUTRAL", 20),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(cContra.groups_contradicted, 1);
  assert.equal(cContra.passed, false);
  assert.equal(cContra.no_trade_reason, "NO_TRADE_CONTRADICTORY_EVIDENCE");

  // 8) Explicit NOT_APPLICABLE optional group (SPOT omits E5) -> documented policy exception, threshold stays 3
  const cSpotNa = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 75),
      mkMod("P3", "AVAILABLE", "BULLISH", 75),
      mkMod("P4", "AVAILABLE", "NEUTRAL", 20),
      mkMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("SPOT"),
  });
  assert.equal(cSpotNa.passed, true);
  assert.deepEqual(cSpotNa.not_applicable_groups, ["E5_DERIVATIVES_FLOW"]);
  assert.ok(String(cSpotNa.policy_exception_applied).includes("E5_DERIVATIVES_FLOW"));

  // 9) No usable evidence (all groups NOT_SUPPORTED) -> NO-TRADE (never passes on 0>=0)
  const cNone = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P2", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P3", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P4", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("SPOT"),
  });
  assert.equal(cNone.groups_applicable, 0);
  assert.equal(cNone.passed, false);
  assert.equal(cNone.no_trade_reason, "NO_TRADE_NO_USABLE_EVIDENCE");

  // 10) Omitted modules (not explicitly NOT_SUPPORTED) MUST remain applicable as MISSING, never shrinking pool
  const cOmitted = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      mkMod("P1", "AVAILABLE", "BULLISH", 75),
      mkMod("P2", "AVAILABLE", "BULLISH", 75),
      mkMod("P6", "AVAILABLE", "NEUTRAL", 85),
    ],
    dataContract: mkContract("FUTURES"),
  });
  assert.equal(cOmitted.groups_applicable, 5);
  assert.equal(cOmitted.missing_groups_count, 3);
  assert.equal(cOmitted.effective_threshold, 3);
  assert.equal(cOmitted.passed, false);
});


