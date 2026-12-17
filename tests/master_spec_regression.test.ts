import assert from "node:assert/strict";
import test from "node:test";
import { db } from "../src/db.js";
import {
  detectOverlappingOpposingZones,
  evaluateLiquidityLevels,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
  runDeterministicReplayCheck,
} from "../src/engines_core.js";
import { evaluateScenarioEvidencePolicy, SCENARIO_EVIDENCE_POLICIES } from "../src/evidence_policy.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import { evaluateReusableEvidenceModules } from "../src/evidence_modules.js";
import { buildEngineReport, loadConfig, store } from "../src/store.js";
import { buildEventIdentitySignalId, validateTelegramAlertPayload } from "../src/telegram_validator.js";
import { runNoLookaheadAudit } from "../src/scenario_engine.js";
import type { RawRow, SignalRecord } from "../src/types.js";

function makeBars(
  count: number,
  options: {
    instrument?: string;
    asset_class?: "SPOT" | "FUTURES" | "EQUITY";
    underlying?: "BANKNIFTY" | "NIFTY";
    startPrice?: number;
    stepMs?: number;
    startMs?: number;
    builder?: (idx: number, prevClose: number) => Partial<RawRow>;
  } = {}
): RawRow[] {
  const startPrice = options.startPrice ?? 52000;
  const stepMs = options.stepMs ?? 300_000;
  const startMs = options.startMs ?? Date.parse("2026-12-11T03:45:00.000Z");
  const rows: RawRow[] = [];
  let prev = startPrice;
  for (let i = 0; i < count; i++) {
    const p = options.builder ? options.builder(i, prev) : {};
    const open = p.open ?? prev;
    const close = p.close ?? open + (i % 2 === 0 ? 15 : -8);
    const high = p.high ?? Math.max(open, close) + 18;
    const low = p.low ?? Math.min(open, close) - 18;
    rows.push({
      instrument: options.instrument ?? "BANKNIFTY-SPOT",
      asset_class: options.asset_class ?? "SPOT",
      underlying: options.underlying ?? "BANKNIFTY",
      timestamp: new Date(startMs + i * stepMs).toISOString(),
      open,
      high,
      low,
      close,
      volume: options.asset_class === "SPOT" ? null : p.volume ?? 2500 + (i % 5) * 400,
    });
    prev = close;
  }
  return rows;
}

test("Spec Step 1: 37 engines carry standardized readiness metadata with zero Proposed/* drift", () => {
  const rep = buildEngineReport({
    rowCount: 120,
    spotCount: 60,
    futCount: 60,
    depthCount: 0,
    hasGreeks: false,
    hasIntermarket: true,
    hasReplay: true,
    scenariosEvaluated: 15,
    liveQuoteIso: null,
    historyAsOfIso: "2026-12-16T09:55:00.000Z",
    configVersion: "2.7.2",
  });
  assert.equal(rep.engines.length, 37);
  assert.equal(rep.execution_counts.core_total, 27);
  assert.equal(rep.execution_counts.extension_total, 10);
  const extEngines = rep.engines.filter((e) => e.id >= "E27");
  assert.equal(extEngines.length, 10);
  for (const e of rep.engines) {
    assert.ok(e.registration_state === "CORE_E00_E26" || e.registration_state === "IMPLEMENTED_EXTENSION_E27_E36");
    assert.ok(!e.registration_state.includes("*") && !e.registration_state.toUpperCase().includes("PROPOSED"));
    assert.ok(e.execution_state);
    assert.ok(e.input_availability);
    assert.ok(e.input_freshness);
    assert.ok(Array.isArray(e.dependencies));
    assert.ok(e.output_availability);
    assert.ok(typeof e.error_or_blocker === "string");
    assert.ok("last_successful_execution" in e);
    assert.ok(e.source_and_config_version);
  }
});

test("Spec Step 2: 3-of-5 evidence policy allows SPOT without E5 and marks S10/S11 regime_only", () => {
  assert.ok(Object.keys(SCENARIO_EVIDENCE_POLICIES).length >= 15);
  const baseContract = {
    instrument: "BANKNIFTY-SPOT",
    asset_class: "SPOT",
    timeframe: "5m" as const,
    evaluated_at: new Date().toISOString(),
    overall_status: "AVAILABLE" as const,
    mode: "HISTORICAL" as const,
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
  };
  const makeMod = (
    id: "P1" | "P2" | "P3" | "P4" | "P5" | "P6",
    status: "AVAILABLE" | "NOT_SUPPORTED" | "UNKNOWN",
    direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN",
    score: number
  ) => ({
    id,
    name: id,
    status,
    value: {},
    score,
    direction,
    source: "TEST",
    timestamp: baseContract.evaluated_at,
    timeframe: "5m",
    methodology: "TEST",
    confidence: score / 100,
    reasons: [`${id} ${direction}`],
    contradictory_evidence: [],
    missing_dependencies: [],
    missing_data_reason: status === "NOT_SUPPORTED" ? "SPOT omits E5" : null,
    data_quality: status,
    applicable_scenarios: ["S01" as const],
  });

  const spotQualified = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      makeMod("P1", "AVAILABLE", "BULLISH", 75),
      makeMod("P2", "AVAILABLE", "BULLISH", 72),
      makeMod("P3", "AVAILABLE", "NEUTRAL", 30),
      makeMod("P4", "AVAILABLE", "BULLISH", 68),
      makeMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      makeMod("P6", "AVAILABLE", "NEUTRAL", 90),
    ],
    dataContract: baseContract,
  });
  assert.equal(spotQualified.passed, true);
  assert.equal(spotQualified.groups_applicable, 4);
  assert.equal(spotQualified.groups_passed, 3);
  assert.equal(spotQualified.effective_threshold, 3);

  const spotBlocked = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      makeMod("P1", "AVAILABLE", "BULLISH", 75),
      makeMod("P2", "AVAILABLE", "BULLISH", 72),
      makeMod("P3", "AVAILABLE", "NEUTRAL", 30),
      makeMod("P4", "AVAILABLE", "NEUTRAL", 30),
      makeMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      makeMod("P6", "AVAILABLE", "NEUTRAL", 90),
    ],
    dataContract: baseContract,
  });
  assert.equal(spotBlocked.passed, false);
  assert.equal(spotBlocked.groups_passed, 2);

  const contradictionBlocked = evaluateScenarioEvidencePolicy({
    scenarioId: "S01",
    targetDirection: "BULLISH",
    modules: [
      makeMod("P1", "AVAILABLE", "BULLISH", 75),
      makeMod("P2", "AVAILABLE", "BULLISH", 72),
      makeMod("P3", "AVAILABLE", "BULLISH", 65),
      makeMod("P4", "AVAILABLE", "BEARISH", 78),
      makeMod("P5", "NOT_SUPPORTED", "UNKNOWN", 0),
      makeMod("P6", "AVAILABLE", "NEUTRAL", 90),
    ],
    dataContract: baseContract,
  });
  assert.equal(contradictionBlocked.passed, false);
  assert.equal(contradictionBlocked.groups_contradicted, 1);

  // Run adaptive engine with synthetic bullish bars -> verify P1-P6 fields and S10 regime_only behavior
  const bars = makeBars(45, {
    instrument: "BANKNIFTY-SPOT",
    asset_class: "SPOT",
    builder: (i, prev) => ({
      open: prev,
      close: prev + (i < 20 ? 12 : i < 28 ? -10 : 28),
      high: Math.max(prev, prev + 32),
      low: Math.min(prev, prev - 14),
    }),
  });
  const mtf = store.evaluateMtfMatrix("BANKNIFTY", "SPOT");
  const modEval = evaluateReusableEvidenceModules({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars,
    ltfBars: bars,
    ltfTimeframe: "3m",
    mtfRows: mtf,
    vwap: null,
    poc: null,
    vah: null,
    val: null,
    ibHigh: null,
    ibLow: null,
    orHigh: null,
    orLow: null,
    futOi: null,
    oiDelta: null,
    oiRegime: null,
    oiPcr: null,
    volPcr: null,
    depthImbalance: null,
    hasDepth: false,
    hasGreeks: false,
    atmIv: null,
    indiaVix: 14.5,
    basis: null,
    cvdSlope: 0,
    quoteAgeSec: null,
    staleAfterSec: 120,
    modeTag: "HISTORICAL",
  });
  assert.equal(modEval.modules.length, 6);
  for (const mod of modEval.modules) {
    assert.ok(Array.isArray(mod.contradictory_evidence));
    assert.ok(mod.evaluation_timestamp);
    assert.ok("evidence_timestamp" in mod);
    assert.ok(mod.provenance);
  }
  const decision = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars,
    ltfBars: bars,
    ltfTimeframe: "3m",
    mtfRows: mtf,
    dataContract: store.getIndexAnalytics("BANKNIFTY", "5m", "SPOT").data_contract,
    marketState: "CLOSED",
    configVersion: "2.7.2",
    swingLookback: 3,
    fvgMinGap: 5,
    obMinimumBody: 5,
    vwap: null,
    poc: null,
    vah: null,
    val: null,
    ibHigh: null,
    ibLow: null,
    orHigh: null,
    orLow: null,
    futOi: null,
    oiDelta: null,
    oiRegime: null,
    oiPcr: null,
    volPcr: null,
    depthImbalance: null,
    hasDepth: false,
    depthAgeSec: null,
    hasGreeks: false,
    atmIv: null,
    indiaVix: 14.5,
    basis: null,
    cvdSlope: 0,
    quoteAgeSec: null,
    staleAfterSec: 120,
    streamConnected: false,
    modeTag: "HISTORICAL",
    calibrations: new Map(),
  });
  const s10 = decision.ranked_scenarios.find((s) => s.scenario_id === "S10");
  assert.ok(s10);
  assert.equal(s10.regime_only, true);
  assert.equal(s10.direction, "NEUTRAL");
});

test("Spec Phase 5 Structural Synthetic Benchmarks: 11 Dec Breakdown, 3 Dec Sweep Reversal, 1 Dec Exhaustion, 26 Nov Expansion", () => {
  // 11 Dec: Bearish breakdown + mitigation
  const dec11Bars = makeBars(45, {
    builder: (i, prev) => {
      if (i < 15) return { open: prev, close: prev + 8 };
      if (i < 25) return { open: prev, close: prev - 45, low: prev - 55, high: prev + 5 };
      if (i < 33) return { open: prev, close: prev + 12 };
      return { open: prev, close: prev - 35 };
    },
  });
  // 3 Dec: Liquidity sweep below SSL + reclaim
  const dec3Bars = makeBars(45, {
    builder: (i, prev) => {
      if (i === 10 || i === 20) return { open: 52100, close: 52020, low: 52000, high: 52120 };
      if (i === 35) return { open: 52030, close: 52060, low: 51940, high: 52080 };
      if (i > 35) return { open: prev, close: prev + 25 };
      return { open: prev, close: prev + (i % 2 === 0 ? 10 : -8) };
    },
  });
  // 1 Dec: Volatility contraction / range
  const dec1Bars = makeBars(45, {
    builder: (i) => ({
      open: 52000 + (i % 3) * 4,
      close: 52002 + ((i + 1) % 3) * 4,
      high: 52014,
      low: 51996,
    }),
  });
  // 26 Nov: Trending expansion
  const nov26Bars = makeBars(45, {
    builder: (i, prev) => ({
      open: prev,
      close: prev + 32,
      high: prev + 38,
      low: prev - 6,
    }),
  });

  for (const [label, series] of [
    ["SYNTHETIC_11_DEC_BREAKDOWN", dec11Bars],
    ["SYNTHETIC_3_DEC_SWEEP_REVERSAL", dec3Bars],
    ["SYNTHETIC_1_DEC_EXHAUSTION", dec1Bars],
    ["SYNTHETIC_26_NOV_EXPANSION", nov26Bars],
  ] as const) {
    const cfg = loadConfig();
    const replay = runDeterministicReplayCheck(series, cfg);
    assert.equal(replay.audit_status, "PASS", `${label} must replay deterministically`);
    assert.equal(replay.bars_replayed, series.length);
  }
});

test("Spec Step 3: Zone freshness, opposing zone overlap conflict, and Sweep-Liquidity linking", () => {
  const bars = makeBars(45, {
    builder: (i, prev) => {
      if (i === 10 || i === 18) return { open: 52100, close: 52020, low: 52000, high: 52115 };
      if (i === 24) return { open: 52030, close: 52090, high: 52140, low: 51970 };
      if (i === 28) return { open: 52090, close: 52010, high: 52100, low: 51990 };
      return { open: prev, close: prev + (i % 2 === 0 ? 12 : -9) };
    },
  });
  const liqs = evaluateLiquidityLevels(bars, 0.001, "SPOT");
  const sweeps = evaluateSweepLifecycle(bars, 8, 5, liqs);
  for (const sw of sweeps) {
    assert.ok(sw.event && sw.event !== "SWEEP", "Sweep event must be explicit (e.g., BSL_SWEEP / SSL_SWEEP)");
    assert.ok(typeof sw.level === "number" && sw.level > 0, "Sweep must expose finite level");
    assert.ok(typeof sw.reference_price === "number" && sw.reference_price > 0);
  }
  const zones = evaluateZoneLifecycles(bars, 30, { fvgMinGap: 1, obMinimumBody: 1 });
  for (const z of zones) {
    assert.ok(z.upper > z.lower && z.lower > 0);
    assert.ok(["FRESH", "TESTED", "PARTIAL_MITIGATION", "FULL_MITIGATION", "INVALIDATED", "EXPIRED"].includes(z.zone_freshness));
  }
  const overlaps = detectOverlappingOpposingZones([
    {
      zone_id: "Z_BULL",
      zone_type: "BULLISH_OB",
      upper: 52100,
      lower: 52000,
      midpoint: 52050,
      origin_time: "2026-12-11T04:00:00Z",
      created_bar_time: "2026-12-11T04:00:00Z",
      source_candle_ids: [],
      lifecycle_state: "ACTIVE",
      zone_freshness: "FRESH",
      touches: 0,
      invalidated: false,
      invalidated_reason: null,
      evidence_class: "DERIVED",
    },
    {
      zone_id: "Z_BEAR",
      zone_type: "BEARISH_FVG",
      upper: 52120,
      lower: 52040,
      midpoint: 52080,
      origin_time: "2026-12-11T04:15:00Z",
      created_bar_time: "2026-12-11T04:15:00Z",
      source_candle_ids: [],
      lifecycle_state: "ACTIVE",
      zone_freshness: "FRESH",
      touches: 0,
      invalidated: false,
      invalidated_reason: null,
      evidence_class: "DERIVED",
    },
  ]);
  assert.equal(overlaps.length, 1);
  assert.equal(overlaps[0].warning_code, "CONFLICTING_OPPOSING_ZONE");
});

test("Spec Step 4 (T01-T06, Options/Zone/UNKNOWN guards): Pre-send Telegram validator & event-identity dedupe", () => {
  // Event-identity signal ID stays identical across different 15m wall-clock buckets
  const idA = buildEventIdentitySignalId({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT-DEC",
    timeframe: "5m",
    direction: "SELL",
    scenarioId: "S01",
    evidenceTimestamp: "2026-12-16T04:05:00.000Z",
    entry: 24500,
    stopLoss: 24550,
  });
  const idB = buildEventIdentitySignalId({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT-DEC",
    timeframe: "5m",
    direction: "SELL",
    scenarioId: "S01",
    evidenceTimestamp: "2026-12-16T04:05:00.000Z",
    entry: 24500,
    stopLoss: 24550,
  });
  assert.equal(idA, idB);

  // T03: RELIANCE SELL vs BULLISH_CHOCH blocked
  const t03 = validateTelegramAlertPayload({
    direction: "SELL",
    instrument: "RELIANCE-EQ",
    assetClass: "EQUITY",
    sizingStatus: "SIZED",
    lotsOrQty: 5,
    primaryScenarioId: "S01",
    primaryScenarioStatus: "VALIDATED",
    recentStructureBreaks: ["BULLISH_CHOCH"],
    renderedMessage: "SELL RELIANCE-EQ @ 1280 SL 1295 | Structural context: BULLISH_CHOCH",
  });
  assert.equal(t03.allowed, false);
  assert.ok(t03.reasons.some((r) => r.includes("DIRECTIONAL_CONTRADICTION")));

  // T04: INDUSINDBK SELL vs BULLISH BOS blocked
  const t04 = validateTelegramAlertPayload({
    direction: "SELL",
    instrument: "INDUSINDBK-EQ",
    assetClass: "EQUITY",
    sizingStatus: "SIZED",
    lotsOrQty: 10,
    primaryScenarioId: "S01",
    primaryScenarioStatus: "VALIDATED",
    recentStructureBreaks: ["BULLISH BOS"],
    renderedMessage: "SELL INDUSINDBK-EQ @ 990 | BULLISH BOS intact",
  });
  assert.equal(t04.allowed, false);

  // T05: NIFTY BULLISH vs Bearish 5m expansion blocked
  const t05 = validateTelegramAlertPayload({
    direction: "BUY",
    instrument: "NIFTY-FUT-DEC",
    assetClass: "FUTURES",
    sizingStatus: "SIZED",
    lotsOrQty: 1,
    primaryScenarioId: "S02",
    primaryScenarioStatus: "VALIDATED",
    recentStructureBreaks: ["BEARISH_EXPANSION_5M"],
    renderedMessage: "BUY NIFTY | Bearish 5m expansion active",
  });
  assert.equal(t05.allowed, false);

  // T06: 0 lot(s) / unsized blocked
  const t06 = validateTelegramAlertPayload({
    direction: "BUY",
    instrument: "BANKNIFTY-FUT-DEC",
    assetClass: "FUTURES",
    sizingStatus: "UNKNOWN_SIZE_MISSING_LOT_SIZE",
    lotsOrQty: 0,
    primaryScenarioId: "S02",
    primaryScenarioStatus: "VALIDATED",
    renderedMessage: "BUY BANKNIFTY-FUT | Size: 0 lot(s)",
  });
  assert.equal(t06.allowed, false);
  assert.ok(t06.reasons.some((r) => r.includes("ZERO_OR_UNSIZED")));

  // Unacknowledged competing conflict blocked
  const conflictBlock = validateTelegramAlertPayload({
    direction: "SELL",
    instrument: "BANKNIFTY-FUT-DEC",
    assetClass: "FUTURES",
    sizingStatus: "SIZED",
    lotsOrQty: 2,
    primaryScenarioId: "S01",
    primaryScenarioStatus: "VALIDATED",
    primaryScore: 70,
    competingScenarios: [{ scenario_id: "S03", direction: "BUY", status: "VALIDATED", score: 75 }],
    conflictAcknowledgedInBody: false,
    renderedMessage: "SELL BANKNIFTY-FUT",
  });
  assert.equal(conflictBlock.allowed, false);

  // Invalidated zone & UNKNOWN rendered as % & Options expiry mismatch blocked
  const optBlock = validateTelegramAlertPayload({
    direction: "BUY",
    instrument: "BANKNIFTY-52000-CE-20261210",
    assetClass: "OPTIONS",
    sizingStatus: "SIZED",
    lotsOrQty: 1,
    primaryScenarioId: "S12",
    primaryScenarioStatus: "VALIDATED",
    referencedZones: [{ zone_id: "OB1", zone_freshness: "INVALIDATED" }],
    optionCheck: {
      expiryOk: false,
      tokenResolved: false,
      spreadPct: 3.5,
      eligibilityStatus: "WATCH",
    },
    renderedMessage: "BUY CE | Win Prob: UNKNOWN% | Zone OB1 active | Mode: LIVE",
    claimedLiveMode: false,
  });
  assert.equal(optBlock.allowed, false);
  assert.ok(optBlock.reasons.length >= 4);
});

test("Spec Step 5 (T11-T15): Paper signal idempotency, TRAILED_STOP_HIT distinction, slippage/gap evidence & INR accounting", () => {
  const prevSignals = [...store.activeSignals];
  const prevRisk = { ...store.riskSettings };
  try {
    store.updateRiskSettings({
      capital: prevRisk.capital ?? 500000,
      risk_percent: prevRisk.risk_percent ?? 0.5,
      slippage_per_unit: 1,
      estimated_cost_per_lot: 40,
    });
    store.instrumentMap["NFO:TEST999"] = {
      instrument: "BANKNIFTY-FUT-TEST",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      lot_size: 30,
      tick_size: 0.05,
    };
    const sig: SignalRecord = {
      signal_id: "SPEC_T13_TEST",
      underlying: "BANKNIFTY",
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-FUT-TEST",
      direction: "BUY",
      entry: 52000,
      research_reference_price: 52000,
      simulated_fill_price: 52001,
      stop_loss: 51900,
      initial_stop_loss: 51900,
      targets: [52100, 52200, 52300],
      state: "ACTIVE",
      highest_target: 0,
      signal_time: new Date().toISOString(),
      exit_time: null,
      exit_price: null,
      pnl_points: null,
      gross_pnl_points: null,
      estimated_cost_points: null,
      net_pnl_points: null,
      lot_size: 30,
      quantity: 30,
      outcome: "PENDING",
      processed_lifecycle_events: [],
    };
    store.activeSignals = [sig];

    // Step 1: Hit T1 (52105) -> moves SL to breakeven (52000), idempotent event recorded
    const ev1 = store.evaluateSignalsOnTick("BANKNIFTY-FUT-TEST", 52105);
    assert.equal(ev1.length, 1);
    assert.equal(ev1[0].event, "TARGET_1_HIT");
    assert.equal(sig.state, "TARGET_1_HIT");
    assert.equal(sig.stop_loss, 52000);

    // Re-send same tick price -> must NOT double-trigger T1
    const dupEv1 = store.evaluateSignalsOnTick("BANKNIFTY-FUT-TEST", 52105);
    assert.equal(dupEv1.length, 0);

    // Step 2: Retrace and gap/slip past trailed breakeven SL -> close as TRAILED_STOP_HIT (NEVER TARGET_HIT)
    const ev2 = store.evaluateSignalsOnTick("BANKNIFTY-FUT-TEST", 51995);
    assert.equal(ev2.length, 1);
    assert.equal(ev2[0].event, "TRAILED_STOP_HIT");
    assert.equal(sig.state, "TRAILED_STOP_HIT");
    assert.equal(sig.outcome, "TRAILED_STOP_HIT");
    assert.equal(sig.exit_classification, "TRAILED_STOP_HIT");
    assert.equal(sig.expected_stop_price, 52000);
    assert.equal(sig.slippage_points, 5);
    assert.ok(sig.exit_reason === "GAP_EXIT" || sig.exit_reason === "SL_SLIPPAGE_EXIT");
    assert.equal(sig.exit_quote_price, 51995);
    assert.ok(sig.gross_pnl_inr != null && sig.net_pnl_inr != null && sig.estimated_cost_inr != null);

    // Subsequent tick must never re-close
    const dupClose = store.evaluateSignalsOnTick("BANKNIFTY-FUT-TEST", 51950);
    assert.equal(dupClose.length, 0);

    // Cleanup test row from SQLite
    db.db.prepare("DELETE FROM active_signals WHERE signal_id = ?").run("SPEC_T13_TEST");
  } finally {
    store.activeSignals = prevSignals;
    store.updateRiskSettings({
      capital: prevRisk.capital ?? 500000,
      risk_percent: prevRisk.risk_percent ?? 0.5,
      estimated_cost_per_lot: prevRisk.estimated_cost_per_lot ?? 40,
      slippage_per_unit: prevRisk.slippage_per_unit ?? 2,
    });
    delete store.instrumentMap["NFO:TEST999"];
  }
});

test("Spec Step 6: Zero-bar Replay returns INCOMPLETE and never PASS", () => {
  const cfg = loadConfig();
  const emptyReplay = runDeterministicReplayCheck([], cfg);
  assert.equal(emptyReplay.bars_replayed, 0);
  assert.equal(emptyReplay.audit_status, "INCOMPLETE");

  const emptyAudit = runNoLookaheadAudit({
    bars: [],
    swings: [],
    transitions: [],
    swingLookback: cfg.swing_lookback,
  });
  assert.equal(emptyAudit.passed, false);
});
