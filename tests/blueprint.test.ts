import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";

import { spawnSync } from "node:child_process";
import {
  ALL_ENGINE_CONTRACTS,
  validateInstrumentContract,
  evaluateQualityGate,
  evaluateZoneLifecycles,
  evaluateSweepLifecycle,
  evaluateFourFamilies,
  runDeterministicReplayCheck,
  buildTransitionId,
  ingestWithQuarantine,
  buildCapabilityMatrix,
  assessBarCompleteness,
  emitBarRevisionEvent,
  evaluateLiquidityLevels,
  evaluateDepthResiliency,
  computeMarketImpactRecords,
  evaluateBehaviourHypotheses,
  buildCandleAttributions,
  runReplayVersionComparison,
  computeDevelopingPocSeries,
  computeGapClassification,
  computeConstituentBreadth,
  evaluateOrderFlowExtras,
} from "../src/engines_core.js";
import {
  SCENARIO_CATALOGUE,
  buildEventRelationships,
  matchScenariosAndCompete,
  discoverProvisionalPatterns,
  validateProvisionalPattern,
  buildScenarioFixtures,
  buildDefaultInbuiltConditionPack,
  detectRegimeTransitions,
  attributeCaseOutcome,
  computeProbabilityCalibrations,
  runNoLookaheadAudit,
  runComprehensiveScenarioMatrix,
} from "../src/scenario_engine.js";
import { runChronologicalPaperSimulation } from "../src/paper_sim.js";
import { redactSecrets } from "../src/logger.js";
import { db } from "../src/db.js";
import { loadConfig, resampleBars, store, updateResearchConfig } from "../src/store.js";
import type {
  InstrumentMeta,
  LifecycleTransitionRecord,
  OutcomeAttributionRecord,
  RawRow,
} from "../src/types.js";

function makeBars(count: number, startPrice = 52000, stepFn?: (i: number, prev: number) => Partial<RawRow>): RawRow[] {
  const out: RawRow[] = [];
  const baseMs = Date.parse("2026-12-10T03:45:00.000Z");
  let price = startPrice;
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i / 6) * 40 + ((i % 7) - 3) * 10;
    const open = price;
    const close = Math.round((open + wave) * 100) / 100;
    const high = Math.round((Math.max(open, close) + 25) * 100) / 100;
    const low = Math.round((Math.min(open, close) - 22) * 100) / 100;
    const override = stepFn ? stepFn(i, open) : {};
    const bar: RawRow = {
      row_number: i + 1,
      timestamp: new Date(baseMs + i * 300_000).toISOString(),
      receive_time: new Date(baseMs + i * 300_000 + 200).toISOString(),
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-FUT",
      underlying: "BANKNIFTY",
      open,
      high,
      low,
      close,
      volume: 1500 + (i % 4) * 300,
      ...override,
    };
    out.push(bar);
    price = bar.close;
  }
  return out;
}

const SAMPLE_INSTRUMENT_MAP: Record<string, InstrumentMeta> = {
  "99926009": {
    token: "99926009",
    instrument: "BANKNIFTY-SPOT",
    asset_class: "SPOT",
    underlying: "BANKNIFTY",
  },
  "50001": {
    token: "50001",
    instrument: "BANKNIFTY-FUT",
    asset_class: "FUTURES",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
  },
  "50002": {
    token: "50002",
    instrument: "BANKNIFTY-EXPIRED-FUT",
    asset_class: "FUTURES",
    underlying: "BANKNIFTY",
    expiry: "2026-11-26",
  },
  "60001": {
    token: "60001",
    instrument: "BANKNIFTY-52000-CE",
    asset_class: "OPTIONS",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
    strike: 52000,
    option_type: "CE",
  },
};

// =========================================================================
// LAYER 1 & 4: UNIT & INTEGRATION — E00 Contract Isolation & Engine Specs
// =========================================================================
test("Layer 1/4: E00-E36 engine contracts complete & E00 rejects contaminated or expired contracts", () => {
  assert.equal(ALL_ENGINE_CONTRACTS.length, 37);
  assert.equal(ALL_ENGINE_CONTRACTS.filter((e) => e.category === "CORE_E00_E26").length, 27);
  assert.equal(ALL_ENGINE_CONTRACTS.filter((e) => e.category === "IMPLEMENTED_EXTENSION_E27_E36").length, 10);

  const validSpot = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-SPOT",
      asset_class: "SPOT",
      underlying: "BANKNIFTY",
      timestamp: "2026-12-15T06:00:00Z",
    },
    SAMPLE_INSTRUMENT_MAP,
    "2026-12-15T06:00:00Z"
  );
  assert.equal(validSpot.valid, true);
  assert.equal(validSpot.state, "ACTIVE");

  const spotWithFutId = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-FUT",
      asset_class: "SPOT",
      underlying: "BANKNIFTY",
      timestamp: "2026-12-15T06:00:00Z",
    },
    SAMPLE_INSTRUMENT_MAP
  );
  assert.equal(spotWithFutId.valid, false);
  assert.equal(spotWithFutId.state, "REJECTED");

  const expiredFut = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-EXPIRED-FUT",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      expiry: "2026-11-26",
      timestamp: "2026-12-15T06:00:00Z",
    },
    SAMPLE_INSTRUMENT_MAP,
    "2026-12-15T06:00:00Z"
  );
  assert.equal(expiredFut.valid, false);
  assert.equal(expiredFut.state, "EXPIRED");

  const rolloverFut = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-FUT",
      asset_class: "FUTURES",
      underlying: "BANKNIFTY",
      expiry: "2026-12-31",
      timestamp: "2026-12-31T06:00:00Z",
    },
    SAMPLE_INSTRUMENT_MAP,
    "2026-12-31T06:00:00Z"
  );
  assert.equal(rolloverFut.valid, true);
  assert.equal(rolloverFut.state, "ROLLOVER");

  const badOpt = validateInstrumentContract(
    {
      instrument: "BANKNIFTY-52000-OPT",
      asset_class: "OPTIONS",
      underlying: "BANKNIFTY",
      timestamp: "2026-12-15T06:00:00Z",
    },
    SAMPLE_INSTRUMENT_MAP
  );
  assert.equal(badOpt.valid, false);
  assert.equal(badOpt.state, "REJECTED");
});

// =========================================================================
// LAYER 2: DATA QUALITY GATE + SECRET REDACTION + REGRESSION #6 & #7
// =========================================================================
test("Layer 2 & Regression #6/#7: Quality gate detects stale, missing, duplicate, OOO, wrong expiry, invalid OHLC, skew & blocks missing depth/Greeks", () => {
  const baseTs = "2026-12-15T04:00:00.000Z";
  const badRows: RawRow[] = [
    {
      row_number: 1,
      timestamp: baseTs,
      receive_time: "2026-12-15T04:05:00.000Z", // skew > 60s
      asset_class: "SPOT",
      instrument: "BANKNIFTY-SPOT",
      underlying: "BANKNIFTY",
      open: 52000,
      high: 51900, // INVALID_OHLC (high < open)
      low: 51950,
      close: 52010,
      volume: 100, // SPOT_HAS_NON_INDEX_FIELDS
    },
    {
      row_number: 2,
      timestamp: "2026-12-15T04:02:00.000Z",
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-EXPIRED-FUT",
      underlying: "BANKNIFTY",
      expiry: "2026-11-26",
      open: 52100,
      high: 52150,
      low: 52050,
      close: 52120,
      sequence: 1,
    },
    {
      row_number: 3,
      timestamp: "2026-12-15T04:02:00.000Z",
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-EXPIRED-FUT",
      underlying: "BANKNIFTY",
      expiry: "2026-11-26",
      open: 52100,
      high: 52150,
      low: 52050,
      close: 52120,
      sequence: 1, // DUPLICATE
    },
    {
      row_number: 4,
      timestamp: "2026-12-15T04:01:00.000Z", // OUT_OF_ORDER
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-EXPIRED-FUT",
      underlying: "BANKNIFTY",
      expiry: "2026-11-26",
      open: 52050,
      high: 52100,
      low: 52000,
      close: 52080,
    },
  ];

  const report = evaluateQualityGate({
    rows: badRows,
    lastQuoteIso: "2026-12-15T03:50:00.000Z",
    lastDepthIso: null, // missing depth -> UNKNOWN, blocks E05_DEPTH_DISTRIBUTION
    hasGreeks: false,   // missing Greeks -> UNKNOWN, blocks E16_OPTIONS_GREEKS_IV
    instrumentMap: SAMPLE_INSTRUMENT_MAP,
    maxSkewSeconds: 60,
    staleThresholdSeconds: 120,
    nowMs: Date.parse("2026-12-15T04:10:00.000Z"),
  });

  assert.equal(report.overall_state, "INVALID");
  assert.equal(report.quote_state, "DEGRADED");
  assert.equal(report.depth_state, "UNKNOWN");
  assert.equal(report.greeks_state, "UNKNOWN");
  assert.ok(report.issue_counts.INVALID_OHLC >= 1);
  assert.ok(report.issue_counts.WRONG_EXPIRY >= 1);
  assert.ok(report.issue_counts.DUPLICATE >= 1);
  assert.ok(report.issue_counts.OUT_OF_ORDER >= 1);
  assert.ok(report.issue_counts.EVENT_RECEIVE_SKEW >= 1);
  assert.ok(report.issue_counts.SPOT_HAS_NON_INDEX_FIELDS >= 1);
  assert.ok(report.blocked_dependencies.includes("E05_DEPTH_DISTRIBUTION"));
  assert.ok(report.blocked_dependencies.includes("E16_OPTIONS_GREEKS_IV"));

  // Secret redaction verification
  const redacted = redactSecrets({
    api_key: "secret-key-123",
    totp_secret: "BASE32SECRET",
    message: "Authorization Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig and bot123456:ABCDEFGH_IJKLMNOPQRSTUVWXYZ",
  }) as Record<string, string>;
  assert.equal(redacted.api_key, "[REDACTED]");
  assert.equal(redacted.totp_secret, "[REDACTED]");
  assert.equal(redacted.message.includes("eyJhbGciOiJIUzI1NiJ9"), false);
  assert.equal(redacted.message.includes("ABCDEFGH_IJKLMNOPQRSTUVWXYZ"), false);
});

// =========================================================================
// MANDATORY REGRESSION CASES #1–#8 (BLUEPRINT §9 PAGE 13)
// =========================================================================
test("Regression #1: SSL breach followed by continuation down MUST NOT become bullish reversal", () => {
  const fams = evaluateFourFamilies({
    htfTrend: "BEARISH",
    hasSslSweep: true,
    hasBslSweep: false,
    sweepFollowsContinuationBreakDown: true,
    sweepFollowsContinuationBreakUp: false,
    hasBullChoch: false,
    hasBearChoch: false,
    hasBullDisplacement: false,
    hasBearDisplacement: true,
    hasBullZoneRetest: false,
    hasBearZoneRetest: true,
    qualityState: "HEALTHY",
  });
  const bullRev = fams.find((f) => f.family === "BULLISH_REVERSAL")!;
  assert.notEqual(bullRev.state, "CONFIRMED-AS-RESEARCH");
  assert.equal(bullRev.state, "UNRESOLVED");
  assert.ok(bullRev.contradictory.includes("POST_SSL_BEARISH_CONTINUATION"));

  // Also test sweep lifecycle directly on continuation bars
  const bars = makeBars(25, 52000, (i) => {
    if (i < 12) return { open: 52000, high: 52050, low: 51950, close: 52010 };
    if (i === 12) return { open: 51960, high: 51970, low: 51900, close: 51910 }; // breaches SSL 51950
    return { open: 51910 - (i - 12) * 20, high: 51920 - (i - 12) * 20, low: 51870 - (i - 12) * 20, close: 51880 - (i - 12) * 20 };
  });
  const sweeps = evaluateSweepLifecycle(bars, 12, 4);
  const sslFailed = sweeps.find((s) => s.direction === "BULLISH" && s.lifecycle_state === "FAILED");
  assert.ok(sslFailed, "SSL breach followed by downward closes must transition to FAILED");
});

test("Regression #2: BSL breach/reclaim without bearish CHoCH remains candidate/watch, never confirmed", () => {
  const fams = evaluateFourFamilies({
    htfTrend: "NEUTRAL",
    hasSslSweep: false,
    hasBslSweep: true,
    sweepFollowsContinuationBreakDown: false,
    sweepFollowsContinuationBreakUp: false,
    hasBullChoch: false,
    hasBearChoch: false,
    hasBullDisplacement: false,
    hasBearDisplacement: true,
    hasBullZoneRetest: false,
    hasBearZoneRetest: false,
    qualityState: "HEALTHY",
  });
  const bearRev = fams.find((f) => f.family === "BEARISH_REVERSAL")!;
  assert.equal(bearRev.state, "WATCH");
  assert.notEqual(bearRev.state, "CONFIRMED-AS-RESEARCH");

  const quality = evaluateQualityGate({
    rows: [],
    lastQuoteIso: new Date().toISOString(),
    lastDepthIso: null,
    hasGreeks: false,
  });
  const matched = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso: "2026-12-15T06:00:00.000Z",
    htfTrend: "NEUTRAL",
    quality,
    sweeps: [{ time: "2026-12-15T05:55:00.000Z", event: "BSL_SWEEP", direction: "BEARISH", level: 52300 }],
    breaks: [],
    zones: [],
    displacements: [],
    lastPrice: 52240,
    hasDepth: false,
    hasGreeks: false,
    oiPcr: null,
    cvdSlope: 0,
    rangePosPct: 75,
    attributions: [],
  });
  const c02 = matched.candidates.find((c) => c.scenario_id === "C02")!;
  assert.ok(c02);
  assert.equal(c02.lifecycle_state, "CANDIDATE");
});

test("Regression #3: Lower-TF bullish CHoCH with bearish HTF remains a timeframe conflict", () => {
  const fams = evaluateFourFamilies({
    htfTrend: "BEARISH",
    hasSslSweep: true,
    hasBslSweep: false,
    sweepFollowsContinuationBreakDown: false,
    sweepFollowsContinuationBreakUp: false,
    hasBullChoch: true,
    hasBearChoch: false,
    hasBullDisplacement: true,
    hasBearDisplacement: false,
    hasBullZoneRetest: true,
    hasBearZoneRetest: false,
    qualityState: "HEALTHY",
  });
  const bullRev = fams.find((f) => f.family === "BULLISH_REVERSAL")!;
  assert.equal(bullRev.state, "TIMEFRAME_CONFLICT");

  const quality = evaluateQualityGate({
    rows: [],
    lastQuoteIso: "2026-12-15T06:00:00.000Z",
    lastDepthIso: "2026-12-15T06:00:00.000Z",
    hasGreeks: true,
    nowMs: Date.parse("2026-12-15T06:00:05.000Z"),
  });
  const matched = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso: "2026-12-15T06:00:00.000Z",
    htfTrend: "BEARISH",
    quality,
    sweeps: [],
    breaks: [{ time: "2026-12-15T05:55:00.000Z", event: "BULLISH_CHOCH", reference: 52000, price: 52120 }],
    zones: [],
    displacements: [],
    lastPrice: 52120,
    hasDepth: true,
    hasGreeks: true,
    oiPcr: 1.0,
    cvdSlope: 0,
    rangePosPct: 50,
    attributions: [],
  });
  const j01 = matched.competing_hypotheses.find((c) => c.scenario_id === "J01");
  assert.ok(j01, "J01 Timeframe Conflict candidate must be emitted");
  assert.equal(j01.lifecycle_state, "UNRESOLVED");
});

test("Regression #4: OB/FVG 7-stage lifecycle progresses through CREATED -> ACTIVE -> TESTED/PARTIAL/FULL -> INVALIDATED & EXPIRED", () => {
  const baseMs = Date.parse("2026-12-15T03:45:00.000Z");
  const zoneBars: RawRow[] = [
    { timestamp: new Date(baseMs).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52000, high: 52040, low: 51980, close: 52010 },
    // Bullish OB origin candle (bearish candle 51990..52020)
    { timestamp: new Date(baseMs + 300_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52015, high: 52020, low: 51990, close: 51995 },
    // Impulse close above 52020 creates BULLISH_OB (51990..52020)
    { timestamp: new Date(baseMs + 600_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 51995, high: 52100, low: 51995, close: 52090 },
    // Retest upper half -> TESTED (low 52012 > mid 52005)
    { timestamp: new Date(baseMs + 900_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52080, high: 52085, low: 52012, close: 52040 },
    // Retest midpoint -> PARTIAL_MITIGATION (low 52002 <= mid 52005)
    { timestamp: new Date(baseMs + 1200_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52040, high: 52050, low: 52002, close: 52030 },
    // Wick touches lower -> FULL_MITIGATION (low 51988 <= 51990, close 52010 >= 51990)
    { timestamp: new Date(baseMs + 1500_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52030, high: 52035, low: 51988, close: 52010 },
    // Close below 51990 -> INVALIDATED
    { timestamp: new Date(baseMs + 1800_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52000, high: 52005, low: 51960, close: 51970 },
  ];

  const zones = evaluateZoneLifecycles(zoneBars, 60);
  const bullOb = zones.find((z) => z.zone_type === "BULLISH_OB");
  assert.ok(bullOb);
  assert.equal(bullOb.lifecycle_state, "INVALIDATED");
  const states = bullOb.transitions.map((t) => t.to);
  assert.deepEqual(states, ["CREATED", "ACTIVE", "TESTED", "PARTIAL_MITIGATION", "FULL_MITIGATION", "INVALIDATED"]);

  // Expiry check with short expiryBars=2
  const expBars: RawRow[] = [
    zoneBars[0],
    zoneBars[1],
    zoneBars[2],
    { timestamp: new Date(baseMs + 900_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52100, high: 52120, low: 52080, close: 52110 },
    { timestamp: new Date(baseMs + 1200_000).toISOString(), asset_class: "FUTURES", instrument: "BANKNIFTY-FUT", open: 52110, high: 52130, low: 52090, close: 52120 },
  ];
  const expZones = evaluateZoneLifecycles(expBars, 2);
  const expiredOb = expZones.find((z) => z.zone_type === "BULLISH_OB");
  assert.ok(expiredOb);
  assert.equal(expiredOb.lifecycle_state, "EXPIRED");
});

test("Regression #5 & #8: CVD proxy remains PROXY & competing scenarios stay simultaneously visible", () => {
  const g01 = SCENARIO_CATALOGUE.find((s) => s.scenario_id === "G01")!;
  assert.ok(g01.evidence_labels.includes("PROXY"));

  const quality = evaluateQualityGate({
    rows: [],
    lastQuoteIso: "2026-12-15T06:00:00.000Z",
    lastDepthIso: null,
    hasGreeks: false,
    nowMs: Date.parse("2026-12-15T06:00:05.000Z"),
  });

  // Scenario with HTF BULLISH + open Bull Zone retest AND simultaneous BSL sweep (C02 vs D01 competition!)
  const matched = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso: "2026-12-15T06:00:00.000Z",
    htfTrend: "BULLISH",
    quality,
    sweeps: [{ time: "2026-12-15T05:55:00.000Z", event: "BSL_SWEEP", direction: "BEARISH", level: 52300 }],
    breaks: [],
    zones: [{ time: "2026-12-15T05:45:00.000Z", zone_type: "BULLISH_OB", lower: 52000, upper: 52060, status: "ACTIVE" }],
    displacements: [{ ratio: 1.7, dir: 1, is_displacement: true }],
    lastPrice: 52040,
    hasDepth: false,
    hasGreeks: false,
    oiPcr: 1.15,
    cvdSlope: 1800,
    rangePosPct: 55,
    attributions: [],
  });

  const c02 = matched.competing_hypotheses.find((c) => c.scenario_id === "C02");
  const d01 = matched.competing_hypotheses.find((c) => c.scenario_id === "D01");
  const g01Cand = matched.candidates.find((c) => c.scenario_id === "G01");
  assert.ok(c02 && d01, "Both competing directional hypotheses C02 and D01 must remain visible side-by-side");
  assert.ok(g01Cand);
  assert.equal(g01Cand.supporting_evidence[0].evidence_class, "PROXY");
  assert.ok(matched.calibrations.every((c) => c.probability_status === "UNKNOWN"));
});

// =========================================================================
// LAYER 5: SCENARIO CATALOGUE (10 FAMILIES + 6 SCREENSHOTS), DISCOVERY, CALIBRATION
// =========================================================================
test("Layer 5: 10 families + 6 screenshot observations registered; provisional discovery never auto-promotes; small samples return UNKNOWN", () => {
  const families = new Set(SCENARIO_CATALOGUE.map((s) => s.family));
  assert.equal(families.size, 10);
  const visualObs = SCENARIO_CATALOGUE.filter((s) => s.status === "VISUAL_RESEARCH_OBSERVATION");
  assert.equal(visualObs.length, 6);

  const rels = buildEventRelationships([
    { event_id: "E1", event_type: "SSL_SWEEP", time: "2026-12-15T04:00:00Z", price: 52000 },
    { event_id: "E2", event_type: "GAP_TEST", time: "2026-12-15T04:10:00Z", price: 52100 },
  ]);
  assert.equal(rels.length, 1);
  assert.equal(rels[0].dt_seconds, 600);
  assert.equal(rels[0].chronological_valid, true);

  // Novel recurring sequence appears twice -> flagged PROVISIONAL (never APPROVED)
  const discoveries = discoverProvisionalPatterns([
    { event_id: "1", event_type: "IB_BREAK", time: "2026-12-15T04:00:00Z" },
    { event_id: "2", event_type: "VWAP_CROSS", time: "2026-12-15T04:05:00Z" },
    { event_id: "3", event_type: "PCR_SPIKE", time: "2026-12-15T04:10:00Z" },
    { event_id: "4", event_type: "IB_BREAK", time: "2026-12-15T05:00:00Z" },
    { event_id: "5", event_type: "VWAP_CROSS", time: "2026-12-15T05:05:00Z" },
    { event_id: "6", event_type: "PCR_SPIKE", time: "2026-12-15T05:10:00Z" },
  ]);
  assert.equal(discoveries.length, 1);
  assert.equal(discoveries[0].review_status, "PROVISIONAL");

  // E32 Regime transition
  const transitions = detectRegimeTransitions(
    { trend: "BEARISH", range: "DISCOUNT", volatility: "LOW", session: "OPEN" },
    { trend: "BULLISH", range: "DISCOUNT", volatility: "HIGH", session: "OPEN" },
    "2026-12-15T06:00:00Z",
    "5m"
  );
  assert.equal(transitions.length, 2);

  // E33 + E34 Calibration: 5 samples -> UNKNOWN; 12 samples -> CALIBRATED
  const smallSample: OutcomeAttributionRecord[] = Array.from({ length: 5 }, (_, i) => ({
    attribution_id: `A${i}`,
    case_id: `C${i}`,
    scenario_id: "C01",
    signal_time: "2026-12-15T04:00:00Z",
    outcome_window_bars: 12,
    resolved_at: "2026-12-15T05:00:00Z",
    max_favorable_excursion: 100,
    max_adverse_excursion: 20,
    forward_return_pts: 80,
    outcome_label: "FAVORABLE",
    evidence_class: "DERIVED",
  }));
  const calSmall = computeProbabilityCalibrations(smallSample, 10).find((c) => c.scenario_id === "C01")!;
  assert.equal(calSmall.probability_status, "UNKNOWN");
  assert.equal(calSmall.empirical_frequency, null);

  const largeSample: OutcomeAttributionRecord[] = Array.from({ length: 12 }, (_, i) => ({
    attribution_id: `L${i}`,
    case_id: `LC${i}`,
    scenario_id: "C01",
    signal_time: "2026-12-15T04:00:00Z",
    outcome_window_bars: 12,
    resolved_at: "2026-12-15T05:00:00Z",
    max_favorable_excursion: 100,
    max_adverse_excursion: 20,
    forward_return_pts: i < 9 ? 80 : -40,
    outcome_label: i < 9 ? "FAVORABLE" : "ADVERSE",
    evidence_class: "DERIVED",
  }));
  const calLarge = computeProbabilityCalibrations(largeSample, 10).find((c) => c.scenario_id === "C01")!;
  assert.equal(calLarge.probability_status, "CALIBRATED");
  assert.equal(calLarge.empirical_frequency, 75);
  assert.ok(calLarge.uncertainty_interval_95 && calLarge.uncertainty_interval_95[0] < 75 && calLarge.uncertainty_interval_95[1] > 75);
});

// =========================================================================
// LAYER 3 & 7: CHRONOLOGY, NO-LOOKAHEAD AUDITOR (E35) & DETERMINISTIC REPLAY (E25)
// =========================================================================
test("Layer 3/7: E35 Auditor catches lookahead pivot & backdated transitions; E25 Replay passes dual-run SHA-256 identity", () => {
  const bars = makeBars(40, 52000);
  const cleanAudit = runNoLookaheadAudit({
    bars,
    swings: [{ time: bars[10].timestamp, price: bars[10].high!, type: "HIGH" }],
    transitions: [
      {
        transition_id: buildTransitionId("RESEARCH_CASE", "CASE1", "WATCH", "CONFIRMED-AS-RESEARCH", bars[12].timestamp),
        object_type: "RESEARCH_CASE",
        object_id: "CASE1",
        previous_state: "WATCH",
        next_state: "CONFIRMED-AS-RESEARCH",
        reason: "Valid confirmation after event time",
        event_time: bars[12].timestamp,
        receive_time: bars[12].timestamp,
        recording_time: bars[12].timestamp,
        confirmation_time: bars[14].timestamp,
        evidence_ids: [],
        code_version: "2.7.0",
        config_version: "1",
      },
    ],
    swingLookback: 3,
  });
  assert.equal(cleanAudit.passed, true);

  // Inject lookahead pivot inside last 3 bars + backdated confirmation_time
  const badTransitions: LifecycleTransitionRecord[] = [
    {
      transition_id: "BAD_1",
      object_type: "RESEARCH_CASE",
      object_id: "CASE_BAD",
      previous_state: "WATCH",
      next_state: "CONFIRMED-AS-RESEARCH",
      reason: "Backdated confirmation test",
      event_time: bars[20].timestamp,
      receive_time: bars[20].timestamp,
      confirmation_time: bars[10].timestamp, // BEFORE event_time!
      evidence_ids: [],
      code_version: "2.7.0",
      config_version: "1",
    },
  ];
  const dirtyAudit = runNoLookaheadAudit({
    bars,
    swings: [{ time: bars[bars.length - 1].timestamp, price: 52500, type: "HIGH" }],
    transitions: badTransitions,
    swingLookback: 3,
  });
  assert.equal(dirtyAudit.passed, false);
  assert.ok(dirtyAudit.violations.length >= 2);

  // E25 Deterministic Replay
  const cfg = loadConfig();
  const replay = runDeterministicReplayCheck(bars, cfg);
  assert.equal(replay.deterministic, true);
  assert.equal(replay.run1_hash, replay.run2_hash);

  // E33 attribution check
  const attr = attributeCaseOutcome(
    { case_id: "CASE_X", scenario_id: "C01", direction: "BULLISH", detected_at: bars[10].timestamp },
    bars,
    12
  );
  assert.ok(attr);
  assert.equal(attr.outcome_window_bars, 12);
});

// =========================================================================
// LAYER 6: PHASE 14 CHRONOLOGICAL PAPER SIMULATION
// =========================================================================
test("Layer 6: Paper Simulation separates signal_price, reference_entry_price & simulated_fill_price and models spread/slippage/fees", () => {
  // Construct 140 bars with clean SSL sweep+reclaim expansions across Train/Val/Test
  const bars = makeBars(140, 52000, (i, open) => {
    if (i > 22 && i % 24 === 0) {
      return {
        open,
        high: open + 70,
        low: open - 220, // deep SSL sweep below prior window + reclaim close
        close: open + 55,
      };
    }
    return {};
  });

  const simClose = runChronologicalPaperSimulation(bars, {
    underlying: "BANKNIFTY",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
    spread_points: 2.5,
    fee_points_roundtrip: 3.5,
    slippage_points: 2.0,
    latency_bars: 1,
    horizon_bars: 10,
  });

  assert.equal(simClose.assumptions.no_backfill_enforced, true);
  assert.ok(simClose.sample_size >= 1, "Expected at least 1 simulated trade on sweep-reclaim bars");
  for (const t of simClose.trades) {
    assert.ok(Number.isFinite(t.signal_price));
    assert.ok(Number.isFinite(t.reference_entry_price));
    assert.ok(Number.isFinite(t.simulated_fill_price));
    assert.notEqual(t.simulated_fill_price, t.signal_price, "Fill price includes spread/slippage/latency separation");
    assert.ok(Date.parse(t.fill_time) > Date.parse(t.signal_time), "Fill strictly occurs after signal bar");
  }
});

// =========================================================================
// LAYER 8: STORAGE INTEGRITY, APPEND-ONLY TRANSITIONS & BACKUP / RESTORE
// =========================================================================
test("Layer 8: SQLite integrity check, append-only transition dedupe, backup & corrupt-restore guard", () => {
  const integ = db.integrityCheck();
  assert.equal(integ.ok, true);
  assert.equal(integ.result.toLowerCase(), "ok");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "bnf-backup-test-"));
  try {
    const backup = db.createBackup(tmpDir);
    assert.equal(backup.ok, true);
    assert.ok(fs.existsSync(backup.backup_path));
    assert.ok(fs.existsSync(`${backup.backup_path}.manifest.json`));

    // Verify backup is readable standalone SQLite
    const probe = new DatabaseSync(backup.backup_path, { readOnly: true });
    try {
      const res = probe.prepare("PRAGMA integrity_check").get() as { integrity_check: string };
      assert.equal(res.integrity_check.toLowerCase(), "ok");
    } finally {
      probe.close();
    }

    // Corrupt file must be rejected by restoreBackup BEFORE overwriting live DB
    const corruptPath = path.join(tmpDir, "corrupt.sqlite");
    fs.writeFileSync(corruptPath, "NOT A VALID SQLITE FILE");
    assert.throws(() => db.restoreBackup(corruptPath));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// =========================================================================
// LAYER 10: PERFORMANCE & RESOURCE BENCHMARK (RAM / CPU / LATENCY)
// =========================================================================
test("Layer 10: 500-bar replay + paper simulation stays well within lightweight resource budget", () => {
  const bars = makeBars(500, 52000);
  const cfg = loadConfig();
  const t0 = performance.now();
  const cpu0 = process.cpuUsage();

  const replay = runDeterministicReplayCheck(bars, cfg);
  const paper = runChronologicalPaperSimulation(bars, {
    underlying: "BANKNIFTY",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
  });

  const elapsedMs = performance.now() - t0;
  const cpu = process.cpuUsage(cpu0);
  const rssMb = Math.round((process.memoryUsage().rss / 1024 / 1024) * 100) / 100;

  assert.equal(replay.deterministic, true);
  assert.ok(elapsedMs < 2000, `Expected <2000ms replay+sim, got ${elapsedMs.toFixed(1)}ms`);
  assert.ok(rssMb < 512, `Expected RSS <512MB, got ${rssMb}MB`);
  console.log(
    `[BENCHMARK] 500-bar E25 replay + Phase14 paper sim: elapsed=${elapsedMs.toFixed(1)}ms, cpu=${Math.round(
      (cpu.user + cpu.system) / 1000
    )}ms, rss=${rssMb}MB, paper_trades=${paper.sample_size}`
  );
});

// =========================================================================
// LAYER 11: COMPLETE BLUEPRINT E01-E36 & OPS SAFETY EXTENSIONS
// =========================================================================
test("Layer 11A: E01 quarantine store, capability matrix, E03 1m/4h bars & completeness/late revisions", () => {
  const mixedRows: RawRow[] = [
    ...makeBars(6, 52000),
    {
      row_number: 99,
      timestamp: "NOT_A_DATE",
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-FUT",
      close: 52100,
    },
    {
      row_number: 100,
      timestamp: "2026-12-10T04:15:00.000Z",
      asset_class: "FUTURES",
      instrument: "BANKNIFTY-FUT",
      close: -10,
    },
  ];
  const { valid, quarantined } = ingestWithQuarantine(mixedRows);
  assert.equal(valid.length, 6);
  assert.equal(quarantined.length, 2);
  db.insertQuarantinedRecords(quarantined);
  const loadedQ = db.loadQuarantinedRecords(10);
  assert.ok(loadedQ.length >= 2);

  const caps = buildCapabilityMatrix({
    spotCount: 1,
    futCount: 1,
    optCount: 5,
    depthCount: 0,
    hasGreeks: false,
    hasIntermarket: true,
    hasVix: true,
  });
  const spotCap = caps.find((c) => c.stream === "SPOT");
  const depthCap = caps.find((c) => c.stream === "DEPTH");
  assert.ok(spotCap && spotCap.unavailable_fields.includes("volume"));
  assert.ok(depthCap && depthCap.available === false && depthCap.evidence_class === "UNKNOWN");

  // 1m and 4h resampling + completeness
  const oneMin = makeBars(240, 52000).map((b, idx) => ({
    ...b,
    timestamp: new Date(Date.parse("2026-12-10T03:45:00.000Z") + idx * 60_000).toISOString(),
  }));
  const bars4h = resampleBars(oneMin, 240);
  assert.ok(bars4h.length >= 1);
  const comp = assessBarCompleteness({
    bars: oneMin,
    timeframe: "1m",
    assetClass: "FUTURES",
    expectedIntervalSec: 60,
    nowMs: Date.parse(oneMin[oneMin.length - 1].timestamp) + 10_000, // last 1m bar still forming
  });
  assert.equal(comp.confirmed_closed_bars, 239);
  assert.equal(comp.forming_bars, 1);

  const rev = emitBarRevisionEvent({
    instrument: "BANKNIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    barTime: "2026-12-10T04:00:00.000Z",
    prevClose: 52010,
    nextClose: 52035,
  });
  assert.equal(rev.previous_close, 52010);
  assert.equal(rev.revised_close, 52035);
});

test("Layer 11B: E04 liquidity levels, E05 depth resiliency, E08 source_candle_ids, E13 non-causal impact, E19 hypotheses & E23 attribution", () => {
  const bars = makeBars(40, 52000, (i, open) =>
    i === 18 ? { open, high: open + 140, low: open - 10, close: open + 125 } : {}
  );
  const liqs = evaluateLiquidityLevels(bars, 0.001, "FUTURES");
  assert.ok(liqs.some((l) => l.liquidity_type === "PDH") && liqs.some((l) => l.liquidity_type === "PDL"));

  const missingDepth = evaluateDepthResiliency([]);
  assert.equal(missingDepth.state, "DISABLED_MISSING_DEPTH");
  assert.equal(missingDepth.persistence_ratio, null);

  const activeDepth = evaluateDepthResiliency([
    { instrument: "BANKNIFTY-FUT", timestamp: "2026-12-10T04:00:00.000Z", bids: [{ price: 52000, quantity: 100 }], asks: [{ price: 52005, quantity: 100 }] },
    { instrument: "BANKNIFTY-FUT", timestamp: "2026-12-10T04:00:05.000Z", bids: [{ price: 52000, quantity: 150 }], asks: [{ price: 52005, quantity: 80 }] },
  ]);
  assert.equal(activeDepth.state, "AVAILABLE");
  assert.equal(activeDepth.replenishment_events, 1);
  assert.equal(activeDepth.withdrawal_events, 1);

  const zones = evaluateZoneLifecycles(bars, 60);
  assert.ok(zones.length >= 1);
  assert.equal(zones[0].source_candle_ids.length, 3);

  const impacts = computeMarketImpactRecords(bars, 5);
  assert.ok(impacts.length >= 1);
  assert.equal(impacts.every((m) => m.causal_claim === false), true);

  const hyps = evaluateBehaviourHypotheses({
    sweeps: [{ direction: "BULLISH", time: bars[20].timestamp, level: 51900 }],
    cvdSlope: 250,
    depthResiliency: missingDepth,
    rangePosPct: 48,
    displacements: [],
    nowIso: bars[39].timestamp,
  });
  assert.ok(hyps.every((h) => h.evidence_class === "HYPOTHESIS"));

  const attrs = buildCandleAttributions({
    bars,
    swings: [{ time: bars[10].timestamp, type: "HH", price: 52200 }],
    sweeps: [{ time: bars[20].timestamp, event: "SSL_SWEEP", level: 51900 }],
    breaks: [{ time: bars[21].timestamp, event: "BULLISH_CHOCH", price: 52220 }],
    zones,
  });
  assert.ok(attrs.some((a) => a.label_type === "ZONE" && a.source_candle_ids.length === 3 && Boolean(a.event_time) && Boolean(a.confirmation_time)));
});

test("Layer 11C: E27 full 96-ID 10-family catalogue + 6 VIS_* observations + SYNTHETIC fixtures + E30 holdout stays PROVISIONAL", () => {
  const canonical = SCENARIO_CATALOGUE.filter((s) => /^[A-J]\d{2}$/.test(s.scenario_id));
  const visual = SCENARIO_CATALOGUE.filter((s) => s.scenario_id.startsWith("VIS_"));
  assert.equal(canonical.length, 96, `Expected 96 canonical IDs A01-J12, got ${canonical.length}`);
  assert.equal(visual.length, 6, `Expected 6 VIS_* entries, got ${visual.length}`);
  assert.equal(SCENARIO_CATALOGUE.length, 102);

  const fixtures = buildScenarioFixtures();
  const familiesInFixtures = new Set(fixtures.map((f) => f.family));
  assert.equal(familiesInFixtures.size, 10);
  assert.ok(fixtures.every((f) => f.source === "SYNTHETIC"));

  const oneOff = [
    { event_id: "E1", event_type: "SSL_SWEEP", time: "2026-12-10T04:00:00.000Z", price: 52000, timeframe: "5m", instrument: "BANKNIFTY-FUT" },
    { event_id: "E2", event_type: "FVG_TOUCH", time: "2026-12-10T04:05:00.000Z", price: 52050, timeframe: "5m", instrument: "BANKNIFTY-FUT" },
    { event_id: "E3", event_type: "BULLISH_CHOCH", time: "2026-12-10T04:10:00.000Z", price: 52120, timeframe: "5m", instrument: "BANKNIFTY-FUT" },
  ];
  assert.equal(discoverProvisionalPatterns(oneOff, []).length, 0, "One-off sequence must not be overfit");

  const recurringNovel = [
    ...oneOff,
    { event_id: "E4", event_type: "SSL_SWEEP", time: "2026-12-10T05:00:00.000Z", price: 52100, timeframe: "5m", instrument: "BANKNIFTY-FUT" },
    { event_id: "E5", event_type: "FVG_TOUCH", time: "2026-12-10T05:05:00.000Z", price: 52140, timeframe: "5m", instrument: "BANKNIFTY-FUT" },
    { event_id: "E6", event_type: "BULLISH_CHOCH", time: "2026-12-10T05:10:00.000Z", price: 52220, timeframe: "5m", instrument: "BANKNIFTY-FUT" },
  ];
  const provisional = discoverProvisionalPatterns(recurringNovel, []);
  assert.ok(provisional.length >= 1);
  assert.equal(provisional[0].review_status, "PROVISIONAL");

  const holdoutSlice = [
    { event_id: "H1", event_type: "SSL_SWEEP", time: "2026-12-11T04:00:00.000Z" },
    { event_id: "H2", event_type: "FVG_TOUCH", time: "2026-12-11T04:05:00.000Z" },
    { event_id: "H3", event_type: "BULLISH_CHOCH", time: "2026-12-11T04:10:00.000Z" },
  ];
  const holdout = validateProvisionalPattern(provisional[0], holdoutSlice);
  assert.ok(holdout.holdout_matches >= 1);
  assert.equal(holdout.review_status, "PROVISIONAL", "Holdout validation must NEVER auto-promote PROVISIONAL patterns");
});

test("Layer 11D: E22 alert ledger/pause, E25 version compare, E26 signed export bundle & Phase 15 cleanup guard", () => {
  const bars = makeBars(45, 52000);
  const cfg = loadConfig();
  const cmp = runReplayVersionComparison(bars, cfg, {
    ...cfg,
    version: `${cfg.version}-alt`,
    sweep_followup_bars: cfg.sweep_followup_bars + 2,
  });
  assert.ok(cmp.version_a !== cmp.version_b && cmp.bars_count === 45);

  const prevPaused = store.alertsPaused;
  store.setAlertsPaused(true);
  assert.equal(store.alertsPaused, true);
  db.recordAlertAttempt({
    alert_id: `TEST_ALERT_${Date.now()}`,
    signal_id: "TEST_SIG_1",
    channel: "TELEGRAM",
    state: "SUPPRESSED_DUPLICATE",
    created_at: new Date().toISOString(),
    detail: "Automated test entry",
  });
  const ledger = db.loadAlertLedger(10);
  assert.ok(ledger.some((r) => r.signal_id === "TEST_SIG_1"));
  store.setAlertsPaused(prevPaused);

  const manifest = store.exportDatasetBundle("BANKNIFTY", "5m");
  assert.ok(manifest.sha256 && fs.existsSync(manifest.bundle_path) && fs.existsSync(manifest.manifest_path));
  fs.rmSync(manifest.bundle_path, { force: true });
  fs.rmSync(manifest.manifest_path, { force: true });

  // Phase 15 non-destructive cleanup guard must refuse without --confirm
  const cleanupRun = spawnSync("node", ["scripts/bnf-ops.mjs", "cleanup"], {
    cwd: process.cwd(),
    encoding: "utf-8",
  });
  assert.notEqual(cleanupRun.status, 0, "cleanup without --confirm must refuse with non-zero exit code");
});

test("Layer 11E: Blueprint §6 RawRow SQLite roundtrip, new persistence tables, compact(), E08 config thresholds & E27/E28/E30/E33/E34", () => {
  const uniqueId = `EVT_S6_${Date.now()}`;
  const uniqueTs = new Date().toISOString();
  const optRow: RawRow = {
    event_id: uniqueId,
    raw_ref: `RAW_REF_${uniqueId}`,
    sequence: "4242",
    timezone: "Asia/Kolkata",
    method: "BROKER_OPTIONS_CHAIN",
    quality: "HEALTHY",
    schema_version: "1.0.0",
    timestamp: uniqueTs,
    receive_time: uniqueTs,
    asset_class: "OPTIONS",
    instrument: "BANKNIFTY-52000-CE",
    underlying: "BANKNIFTY",
    expiry: "2026-12-31",
    strike: 52000,
    option_type: "CE",
    open: 210,
    high: 225,
    low: 205,
    close: 220,
    volume: 12000,
    oi: 450000,
    iv: 14.8,
    source: "ANGEL_ONE_SMARTAPI",
    evidence: "OBSERVED",
  };
  db.insertRawEvents([optRow]);
  const loadedRaw = db.loadRecentRawEvents(250).find((r) => r.event_id === uniqueId);
  assert.ok(loadedRaw, "RawRow §6 metadata must persist and hydrate from SQLite");
  assert.equal(loadedRaw.raw_ref, `RAW_REF_${uniqueId}`);
  assert.equal(loadedRaw.sequence, "4242");
  assert.equal(loadedRaw.timezone, "Asia/Kolkata");
  assert.equal(loadedRaw.method, "BROKER_OPTIONS_CHAIN");
  assert.equal(loadedRaw.quality, "HEALTHY");
  assert.equal(loadedRaw.schema_version, "1.0.0");
  assert.equal(loadedRaw.expiry, "2026-12-31");
  assert.equal(loadedRaw.strike, 52000);
  assert.equal(loadedRaw.option_type, "CE");
  assert.equal(loadedRaw.iv, 14.8);

  // Regime transitions, bar revisions, provisional discoveries, audit logs + compact()
  const tsNow = new Date().toISOString();
  db.saveRegimeTransitions([
    {
      transition_id: `RT_${Date.now()}`,
      dimension: "TREND",
      from_regime: "NEUTRAL",
      to_regime: "BULLISH",
      timestamp: tsNow,
      timeframe: "5m",
      evidence_class: "DERIVED",
      reason: "Test regime shift",
    },
  ]);
  assert.ok(db.loadRegimeTransitions(20).length >= 1);

  db.saveBarRevisions([
    {
      revision_id: `BR_${Date.now()}`,
      instrument: "BANKNIFTY-FUT",
      asset_class: "FUTURES",
      timeframe: "5m",
      bar_time: "2026-12-15T05:25:00.000Z",
      previous_close: 52010,
      revised_close: 52040,
      received_at: tsNow,
      reason: "Late tick revision test",
    },
  ]);
  assert.ok(db.loadBarRevisions(20).length >= 1);

  db.saveProvisionalDiscoveries([
    {
      candidate_id: `PROV_TEST_${Date.now()}`,
      version: "0.1.0-provisional",
      pattern_fingerprint: "TEST_A->TEST_B->TEST_C",
      event_sequence: ["TEST_A", "TEST_B", "TEST_C"],
      event_refs: ["E1", "E2", "E3"],
      sample_count: 3,
      baseline_frequency: 4.5,
      false_discovery_review: "HOLDOUT_RECURRING",
      review_status: "PROVISIONAL",
      limitations: ["Test provisional"],
      first_seen: tsNow,
      last_seen: tsNow,
    },
  ]);
  assert.ok(db.loadProvisionalDiscoveries(20).some((p) => p.baseline_frequency === 4.5));

  db.appendAuditLog({
    engine_id: "E26_TEST",
    action: "TEST_AUDIT_LOG",
    code_version: "2.7.0",
    config_version: "1.0.0",
    detail: "Audit log persistence test",
    timestamp: tsNow,
  });
  assert.ok(db.loadAuditLogs(20).some((a) => a.action === "TEST_AUDIT_LOG"));

  const compactRes = db.compact();
  assert.equal(compactRes.ok, true);
  assert.equal(compactRes.integrity.toLowerCase(), "ok");

  // E08 config threshold sensitivity
  const zBars = makeBars(12, 52000, (i, open) =>
    i === 5
      ? { open, high: open + 25, low: open - 5, close: open - 3 }
      : i === 6
      ? { open, high: open + 70, low: open + 35, close: open + 65 }
      : {}
  );
  const unFilteredZones = evaluateZoneLifecycles(zBars, 60, { fvgMinGap: 0, obMinimumBody: 0 });
  const strictFilteredZones = evaluateZoneLifecycles(zBars, 60, { fvgMinGap: 500, obMinimumBody: 500 });
  assert.ok(unFilteredZones.length >= 1);
  assert.equal(strictFilteredZones.length, 0);

  // E27 fixtures cover ALL APPROVED definitions + all 6 VIS_* observations
  const fixtures = buildScenarioFixtures();
  const fixtureIds = new Set(fixtures.map((f) => f.scenario_id));
  const requiredDefs = SCENARIO_CATALOGUE.filter(
    (d) => d.status === "APPROVED" || d.status === "VISUAL_RESEARCH_OBSERVATION"
  );
  for (const def of requiredDefs) {
    assert.ok(fixtureIds.has(def.scenario_id), `Missing SYNTHETIC fixture for ${def.scenario_id}`);
  }
  assert.ok(fixtures.every((f) => f.source === "SYNTHETIC"));

  // E28 filters out quality === "INVALID" and future-dated events
  const relsFiltered = buildEventRelationships(
    [
      { event_id: "R1", event_type: "SSL_SWEEP", time: "2026-12-15T04:00:00Z", price: 52000, quality: "HEALTHY" },
      { event_id: "R_BAD", event_type: "BAD_EVT", time: "2026-12-15T04:03:00Z", price: 52010, quality: "INVALID" },
      { event_id: "R2", event_type: "BULLISH_CHOCH", time: "2026-12-15T04:05:00Z", price: 52050, quality: "HEALTHY" },
      { event_id: "R_FUT", event_type: "FUTURE_EVT", time: "2026-12-15T09:00:00Z", price: 52500, quality: "HEALTHY" },
    ],
    5,
    "2026-12-15T04:10:00Z"
  );
  assert.equal(relsFiltered.length, 1);
  assert.equal(relsFiltered[0].from_event_id, "R1");
  assert.equal(relsFiltered[0].to_event_id, "R2");

  // E30 baseline_frequency & false_discovery_review + E33 UNRESOLVED & regime_tag + E34 excluding UNRESOLVED
  const baseEvts = [
    { event_id: "B1", event_type: "X_A", time: "2026-12-10T04:00:00Z" },
    { event_id: "B2", event_type: "X_B", time: "2026-12-10T04:05:00Z" },
    { event_id: "B3", event_type: "X_C", time: "2026-12-10T04:10:00Z" },
    { event_id: "B4", event_type: "X_A", time: "2026-12-10T05:00:00Z" },
    { event_id: "B5", event_type: "X_B", time: "2026-12-10T05:05:00Z" },
    { event_id: "B6", event_type: "X_C", time: "2026-12-10T05:10:00Z" },
  ];
  const prov = discoverProvisionalPatterns(baseEvts, [])[0];
  const valRes = validateProvisionalPattern(prov, baseEvts.slice(0, 3), baseEvts);
  assert.ok(typeof valRes.baseline_frequency === "number");
  assert.ok(valRes.false_discovery_review.length > 0);
  assert.equal(valRes.review_status, "PROVISIONAL");

  const shortBars = makeBars(15, 52000);
  const unresolvedAttr = attributeCaseOutcome(
    { case_id: "UNRES_CASE", scenario_id: "C01", direction: "BULLISH", detected_at: shortBars[10].timestamp },
    shortBars,
    12,
    "HIGH_VOL_5M"
  );
  assert.ok(unresolvedAttr);
  assert.equal(unresolvedAttr.outcome_label, "UNRESOLVED");
  assert.equal(unresolvedAttr.regime_tag, "HIGH_VOL_5M");

  const mixedAttributions: OutcomeAttributionRecord[] = [
    ...Array.from({ length: 10 }, (_, i) => ({
      attribution_id: `RES_${i}`,
      case_id: `RC_${i}`,
      scenario_id: "C01",
      signal_time: new Date(Date.parse("2026-12-15T04:00:00Z") + i * 300_000).toISOString(),
      outcome_window_bars: 12,
      resolved_at: new Date(Date.parse("2026-12-15T05:00:00Z") + i * 300_000).toISOString(),
      max_favorable_excursion: 90,
      max_adverse_excursion: 15,
      forward_return_pts: i < 8 ? 60 : -20,
      outcome_label: (i < 8 ? "FAVORABLE" : "ADVERSE") as "FAVORABLE" | "ADVERSE",
      regime_tag: "TRENDING_5M",
      evidence_class: "DERIVED" as const,
    })),
    unresolvedAttr,
  ];
  const calWithUnres = computeProbabilityCalibrations(mixedAttributions, 10).find((c) => c.scenario_id === "C01")!;
  assert.equal(calWithUnres.sample_size, 10, "UNRESOLVED attributions must be excluded from calibration denominator");
  assert.ok(calWithUnres.regime_coverage.includes("TRENDING_5M"));
  assert.equal(calWithUnres.documented_horizon, "12 bars");
  assert.ok(calWithUnres.split_hit_rates && typeof calWithUnres.split_hit_rates.train === "number");
});

test("Layer 11F: E35 FUTURE_CANDLE_ACCESS & OUTCOME_LEAKAGE detection, Phase 14 gap-through fills & read-only/stream boundaries", () => {
  const bars = makeBars(40, 52000);
  const leakyAudit = runNoLookaheadAudit({
    bars,
    swings: [{ time: bars[8].timestamp, price: bars[8].high!, type: "HIGH" }],
    transitions: [],
    swingLookback: 3,
    attributions: [
      {
        attribution_id: "LEAK_FUTURE",
        case_id: "CFUT",
        scenario_id: "C01",
        signal_time: bars[10].timestamp,
        outcome_window_bars: 12,
        resolved_at: new Date(Date.parse(bars[bars.length - 1].timestamp) + 600_000).toISOString(),
        max_favorable_excursion: 100,
        max_adverse_excursion: 10,
        forward_return_pts: 90,
        outcome_label: "FAVORABLE",
        evidence_class: "DERIVED",
      },
      {
        attribution_id: "LEAK_OUTCOME",
        case_id: "CLEAK",
        scenario_id: "C01",
        signal_time: bars[15].timestamp,
        outcome_window_bars: 12,
        resolved_at: bars[12].timestamp,
        max_favorable_excursion: 100,
        max_adverse_excursion: 10,
        forward_return_pts: 90,
        outcome_label: "FAVORABLE",
        evidence_class: "DERIVED",
      },
    ],
    paperTrades: [
      {
        trade_id: "BAD_TRADE_1",
        underlying: "BANKNIFTY",
        direction: "BULLISH",
        variant: "CLOSE_CONFIRMATION",
        signal_time: bars[15].timestamp,
        fill_time: bars[14].timestamp,
        exit_time: bars[13].timestamp,
        signal_price: 52000,
        reference_entry_price: 52000,
        simulated_fill_price: 52002,
        invalidation_ref: 51900,
        target_ref: 52200,
        opposing_liquidity_ref: 52150,
        next_structural_ref: 52200,
        htf_target_ref: 52300,
        target_selection_rule: "TEST",
        expiry_context: "2026-12-31",
        exit_price: 52100,
        spread_cost: 2,
        fee_cost: 3,
        slippage_cost: 2,
        gross_points: 100,
        net_points: 93,
        outcome: "TARGET",
        split: "TRAIN",
      },
    ],
  });
  assert.equal(leakyAudit.passed, false);
  const futureCheck = leakyAudit.checks.find((c) => c.check === "FUTURE_CANDLE_ACCESS");
  const outcomeCheck = leakyAudit.checks.find((c) => c.check === "OUTCOME_LEAKAGE");
  assert.equal(futureCheck?.passed, false);
  assert.equal(outcomeCheck?.passed, false);

  // Phase 14 bar-open target gap-through fill check
  const gapBars = makeBars(35, 52000, (i) => {
    if (i < 22) return { open: 52000, high: 52020, low: 51980, close: 52005 };
    if (i === 22) return { open: 52000, high: 52050, low: 51910, close: 52040 }; // SSL sweep & reclaim trigger
    if (i === 23) return { open: 52045, high: 52060, low: 52040, close: 52055 }; // fillBar
    if (i === 24) return { open: 52800, high: 52850, low: 52790, close: 52820 }; // open gaps far past 2R targetRef
    return { open: 52820, high: 52840, low: 52800, close: 52810 };
  });
  const gapSim = runChronologicalPaperSimulation(gapBars, {
    underlying: "BANKNIFTY",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
    horizon_bars: 6,
  });
  assert.ok(gapSim.sample_size >= 1);
  assert.ok((gapSim.gap_events_count ?? 0) >= 1, "Expected bar-open gap-through exit to increment gap_events_count");

  // Strict no-order-execution boundary & stream boundary check
  const serverSource = fs.readFileSync(path.join(process.cwd(), "server.ts"), "utf-8");
  assert.equal(/placeOrder|\/orders\b|modifyOrder|cancelOrder/i.test(serverSource), false, "server.ts must contain zero broker execution routes");
  const dashHtml = fs.readFileSync(path.join(process.cwd(), "src", "dashboard.html"), "utf-8");
  assert.equal(/placeOrder|\/orders\b|modifyOrder|cancelOrder/i.test(dashHtml), false, "dashboard.html must contain zero broker execution controls");
});

test("Layer 12: EQUITY isolation, E05 multi-level depth diffs, E10 dev-POC & gap, E17 breadth, DB backtests & portable benchmark library", () => {
  // 1. EQUITY stream support & isolation
  const eqInstMap: Record<string, InstrumentMeta> = {
    ...SAMPLE_INSTRUMENT_MAP,
    "1333": {
      token: "1333",
      instrument: "HDFCBANK-EQ",
      asset_class: "EQUITY",
      underlying: "BANKNIFTY",
      exchange: "NSE",
    },
  };
  const eqCheck = validateInstrumentContract(
    { instrument: "HDFCBANK-EQ", asset_class: "EQUITY", underlying: "BANKNIFTY", timestamp: "2026-12-15T06:00:00Z" },
    eqInstMap
  );
  assert.equal(eqCheck.valid, true);
  assert.equal(eqCheck.state, "ACTIVE");

  // 2. E05 Multi-level depth bid/ask additions & cancellations
  const depthRes = evaluateDepthResiliency([
    {
      instrument: "BANKNIFTY-FUT",
      timestamp: "2026-12-15T04:00:00Z",
      receive_time: "2026-12-15T04:00:00Z",
      bids: [
        { price: 52000, quantity: 100, orders: 2 },
        { price: 51995, quantity: 200, orders: 3 },
      ],
      asks: [
        { price: 52010, quantity: 150, orders: 2 },
        { price: 52015, quantity: 100, orders: 1 },
      ],
    },
    {
      instrument: "BANKNIFTY-FUT",
      timestamp: "2026-12-15T04:00:02Z",
      receive_time: "2026-12-15T04:00:02Z",
      bids: [
        { price: 52000, quantity: 180, orders: 3 }, // +80 bid addition
        { price: 51995, quantity: 140, orders: 2 }, // -60 bid cancellation
      ],
      asks: [
        { price: 52010, quantity: 210, orders: 3 }, // +60 ask addition
        { price: 52015, quantity: 50, orders: 1 },  // -50 ask cancellation
      ],
    },
  ]);
  assert.equal(depthRes.state, "AVAILABLE");
  assert.equal(depthRes.bid_additions, 1);
  assert.equal(depthRes.bid_cancellations, 1);
  assert.equal(depthRes.ask_additions, 1);
  assert.equal(depthRes.ask_cancellations, 1);
  assert.equal(depthRes.net_added_qty, 140);
  assert.equal(depthRes.net_cancelled_qty, 110);

  // 3. E10 Developing POC & Gap classification
  const bars = makeBars(40, 52000);
  const devPoc = computeDevelopingPocSeries(bars, 20);
  assert.equal(devPoc.length, 4);
  assert.deepEqual(devPoc.map((d) => d.checkpoint_pct), [25, 50, 75, 100]);

  const gapUp = computeGapClassification(52300, 52000, 52400, 52100);
  assert.equal(gapUp.gap_type, "GAP_UP");
  assert.equal(gapUp.gap_filled, false);

  // 4. E17 Constituent Breadth
  const breadth = computeConstituentBreadth([
    {
      symbol: "HDFCBANK",
      instrument: "HDFCBANK-EQ",
      exchange: "NSE",
      starter_weight_bnf_pct: 28.5,
      starter_weight_nifty_pct: 11.4,
      weight_method: "STARTER_WEIGHT_APPROX",
      last_price: 1750,
      prev_close: 1700,
      day_change_pct: 2.94,
      volume: 100000,
      bars_5m_count: 50,
      bars_1d_count: 20,
      last_bar_time: "2026-12-15T09:00:00Z",
      trend_bias: "BULLISH",
      status: "OBSERVED",
    },
    {
      symbol: "ICICIBANK",
      instrument: "ICICIBANK-EQ",
      exchange: "NSE",
      starter_weight_bnf_pct: 23.2,
      starter_weight_nifty_pct: 8.1,
      weight_method: "STARTER_WEIGHT_APPROX",
      last_price: 1300,
      prev_close: 1310,
      day_change_pct: -0.76,
      volume: 80000,
      bars_5m_count: 50,
      bars_1d_count: 20,
      last_bar_time: "2026-12-15T09:00:00Z",
      trend_bias: "BEARISH",
      status: "OBSERVED",
    },
  ]);
  assert.equal(breadth.available, true);
  assert.equal(breadth.advancing, 1);
  assert.equal(breadth.declining, 1);
  assert.ok(breadth.weighted_bnf_score_pct !== null);

  // 5. Portable Inbuilt Market Condition Pack validation
  const pack = buildDefaultInbuiltConditionPack();
  assert.equal(pack.length, 15);
  assert.ok(pack.every((c) => c.source === "SYNTHETIC_BENCHMARK" && c.bars.length === 80));

  // 6. Strategy Run SQLite save + Seed pack SQLite save + Provisional Review persistence
  const seeded = store.seedInbuiltMarketConditions(true);
  assert.equal(seeded.source, "SYNTHETIC_BENCHMARK");
  assert.ok(seeded.total >= 15);
  const loadedCond = store.getMarketConditionDetail("COND_A01_BULL_TREND");
  assert.ok(loadedCond && loadedCond.bars.length === 80);

  const syntheticRun = store.runStrategyAndSave({
    underlying: "BANKNIFTY",
    asset_class: "FUTURES",
    instrument: "BANKNIFTY-TEST-FUT",
    timeframe: "5m",
    variant: "CLOSE_CONFIRMATION",
    save: true,
  });
  assert.ok(syntheticRun.run_id.startsWith("RUN_"));
  const runsList = store.listSavedBacktestRuns(10);
  assert.ok(runsList.some((r) => r.run_id === syntheticRun.run_id));

  // Verify config override update works cleanly and restores default threshold cleanly
  const prevCfg = loadConfig();
  const updatedCfg = updateResearchConfig({ swing_lookback: 4 });
  assert.equal(updatedCfg.swing_lookback, 4);
  updateResearchConfig({ swing_lookback: prevCfg.swing_lookback, version: prevCfg.version });
});

test("Layer 13: Intraday SL/target bounds, active lot sizing, trailing SL tracking, Options/Equity setups, Lee-Ready DERIVED flow, and Spot ticks", () => {
  const prevActiveSignals = [...store.activeSignals];
  const prevLiveLatest = [...store.liveLatest];
  const prevLiveSeries = [...store.liveSeries];
  const prevBnfHist = store.mtfHistory["BANKNIFTY-SPOT"] ? { ...store.mtfHistory["BANKNIFTY-SPOT"] } : undefined;
  const prevHdfcHist = store.mtfHistory["HDFCBANK-EQ"] ? { ...store.mtfHistory["HDFCBANK-EQ"] } : undefined;

  try {
    // 1. Default lot sizing must be enabled (never DISABLED_SETTINGS_INCOMPLETE)
    assert.equal(store.riskSettings.quantity_sizing, "ENABLED");
    assert.ok((store.riskSettings.capital || 0) >= 100000);
    assert.ok((store.riskSettings.risk_percent || 0) > 0);

    // 2. Lee-Ready Quote+Tick DERIVED classification vs bar-only PROXY fallback
    const futBars = makeBars(40, 52000);
    const vwapSeries = futBars.map((b, i) => ({
      time: b.timestamp,
      price: b.close,
      vwap: b.close - 5,
      cvd: 100 * (i + 1),
      volume: Number(b.volume || 1000),
    }));
    const barOnlyFlow = evaluateOrderFlowExtras({
      futBars,
      latestDepth: null,
      vwapSeries,
    });
    assert.equal(barOnlyFlow.trade_side_method, "PROXY");

    const quoteTicks: RawRow[] = [
      { instrument: "BANKNIFTY-FUT", asset_class: "FUTURES", timestamp: "2026-12-15T04:00:01Z", close: 52010, trade_price: 52010, bid: 52005, ask: 52010, volume: 300 },
      { instrument: "BANKNIFTY-FUT", asset_class: "FUTURES", timestamp: "2026-12-15T04:00:02Z", close: 52012, trade_price: 52012, bid: 52006, ask: 52012, volume: 450 },
      { instrument: "BANKNIFTY-FUT", asset_class: "FUTURES", timestamp: "2026-12-15T04:00:03Z", close: 52004, trade_price: 52004, bid: 52004, ask: 52010, volume: 120 },
      { instrument: "BANKNIFTY-FUT", asset_class: "FUTURES", timestamp: "2026-12-15T04:00:04Z", close: 52015, trade_price: 52015, bid: 52010, ask: 52015, volume: 600 },
    ];
    const derivedFlow = evaluateOrderFlowExtras({
      futBars,
      latestDepth: null,
      vwapSeries,
      liveQuoteTicks: quoteTicks,
    });
    assert.equal(derivedFlow.trade_side_method, "DERIVED");
    assert.equal(derivedFlow.derived_buy_vol, 1350);
    assert.equal(derivedFlow.derived_sell_vol, 120);
    assert.equal(derivedFlow.derived_cvd, 1230);

    // 3. Anti-spam lock + T1/T2 trailing SL + SL_TRAILED_PROFIT + SL_HIT state machine
    store.activeSignals = [
      {
        signal_id: "SIG-TRAIL-WIN",
        underlying: "BANKNIFTY",
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-TEST",
        direction: "BULLISH",
        timeframe: "5m",
        signal_time: new Date().toISOString(),
        entry: 52000,
        stop_loss: 51920,
        initial_stop_loss: 51920,
        targets: [52120, 52160, 52200],
        risk_points: 80,
        reward_ratio: 1.5,
        zone: "BULL FVG",
        depth_status: "OBSERVED",
        state: "ACTIVE",
        outcome: "PENDING",
        telegram_status: "SENT",
        rationale: "Test bullish trailing SL",
      },
    ];
    assert.equal(store.hasOpenSignal("BANKNIFTY-FUT-TEST", "BANKNIFTY", "FUTURES"), true);

    // Tick hits T1 (52125): must emit TARGET_1_HIT, stay open, trail SL to entry (52000)
    store.liveLatest = [
      {
        asset_class: "FUTURES",
        instrument: "BANKNIFTY-FUT-TEST",
        source: "TEST",
        interval: "Tick",
        timestamp: new Date().toISOString(),
        last_price: 52125,
      },
    ];
    const t1Evs = store.evaluateSignalsOnTick();
    assert.equal(t1Evs.length, 1);
    assert.equal(t1Evs[0].event, "TARGET_1_HIT");
    assert.equal(store.activeSignals[0].state, "TARGET_1_HIT");
    assert.equal(store.activeSignals[0].outcome, "PENDING");
    assert.equal(store.activeSignals[0].stop_loss, 52000);

    // Tick hits T2 (52165): must emit TARGET_2_HIT, stay open, trail SL to T1 (52120)
    store.liveLatest[0].last_price = 52165;
    const t2Evs = store.evaluateSignalsOnTick();
    assert.equal(t2Evs.length, 1);
    assert.equal(t2Evs[0].event, "TARGET_2_HIT");
    assert.equal(store.activeSignals[0].state, "TARGET_2_HIT");
    assert.equal(store.activeSignals[0].stop_loss, 52120);

    // Tick pulls back to trailed SL (52115): must classify strictly as TRAILED_STOP_HIT (never TARGET_HIT) while preserving positive PnL (+115)
    store.liveLatest[0].last_price = 52115;
    const trailClose = store.evaluateSignalsOnTick();
    assert.equal(trailClose.length, 1);
    assert.equal(trailClose[0].event, "TRAILED_STOP_HIT");
    assert.equal(store.activeSignals[0].outcome, "TRAILED_STOP_HIT");
    assert.equal(store.activeSignals[0].exit_classification, "TRAILED_STOP_HIT");
    assert.equal(store.activeSignals[0].pnl_points, 115);
    assert.equal(store.hasOpenSignal("BANKNIFTY-FUT-TEST", "BANKNIFTY", "FUTURES"), false);
    assert.equal(store.inSignalCooldown("BANKNIFTY-FUT-TEST", 15 * 60_000, "BANKNIFTY", "FUTURES"), true);

    // 4. Intraday Spot+Futures chart merging & getTickSeries
    const nowIso = new Date().toISOString();
    store.liveSeries.push({
      id: "live:ws:SPOT:BANKNIFTY-SPOT",
      asset_class: "SPOT",
      instrument: "BANKNIFTY-SPOT",
      source: "TEST_WS",
      evidence: "BROKER_OBSERVED",
      interval: "Tick-by-tick stream",
      points: [
        { instrument: "BANKNIFTY-SPOT", asset_class: "SPOT", underlying: "BANKNIFTY", timestamp: nowIso, open: 52100, high: 52100, low: 52100, close: 52100, volume: null },
        { instrument: "BANKNIFTY-SPOT", asset_class: "SPOT", underlying: "BANKNIFTY", timestamp: new Date(Date.now() + 1000).toISOString(), open: 52105, high: 52105, low: 52105, close: 52105, volume: null },
      ],
    });
    const tickRes = store.getTickSeries("BANKNIFTY", "SPOT", undefined, 50);
    assert.equal(tickRes.instrument, "BANKNIFTY-SPOT");
    assert.ok(tickRes.ticks.length >= 2);

    // 5. Intraday SL bounds on BANKNIFTY compileTradeDecision even with wide prior bars
    const wideBars = makeBars(90, 52000, (i) => {
      if (i === 15) return { open: 53000, high: 53200, low: 51900, close: 52100 }; // extreme 1300-pt old bar
      return { open: 52100, high: 52140, low: 52060, close: 52110, volume: 1200 };
    });
    store.mtfHistory["BANKNIFTY-SPOT"] = { "5m": wideBars };
    const dec = store.compileTradeDecision("BANKNIFTY");
    if (dec.trade_plan.risk_points != null) {
      assert.ok(dec.trade_plan.risk_points <= 180, `Expected intraday risk <= 180 pts, got ${dec.trade_plan.risk_points}`);
      assert.ok((dec.trade_plan.reward_ratio ?? 0) >= 1.5);
    }

    // 6. Cash Equities (EQUITY *-EQ only) scenarios & signals
    const eqBars = makeBars(50, 1750, (i) => {
      if (i === 48) return { open: 1748, high: 1756, low: 1742, close: 1755, volume: 8000 };
      if (i === 49) return { open: 1755, high: 1768, low: 1754, close: 1766, volume: 12000 };
      return { open: 1745 + i * 0.2, high: 1748 + i * 0.2, low: 1742 + i * 0.2, close: 1746 + i * 0.2, volume: 5000 };
    });
    store.mtfHistory["HDFCBANK-EQ"] = { "5m": eqBars, "1D": eqBars.slice(-20) };
    const stocksRep = store.getConstituentStocksReport();
    const hdfc = stocksRep.stocks.find((s) => s.instrument === "HDFCBANK-EQ");
    assert.ok(hdfc);
    assert.ok(hdfc.atr_5m != null && hdfc.atr_5m > 0);
    assert.ok(hdfc.active_scenario !== null);

    // 7. Scenario completeness on invalidated/contradicted candidates must be > 0%
    const scenTest = matchScenariosAndCompete({
      underlying: "BANKNIFTY",
      timeframe: "5m",
      nowIso,
      htfTrend: "BULLISH",
      quality: evaluateQualityGate({ rows: futBars.slice(-20), lastQuoteIso: nowIso, lastDepthIso: null, hasGreeks: false }),
      sweeps: [{ time: nowIso, event: "SSL_SWEEP", direction: "BULLISH", level: 51950, state: "FAILED" }],
      breaks: [{ time: nowIso, event: "BEARISH_CHOCH", reference: 51900, price: 51890 }],
      zones: [{ time: nowIso, zone_type: "BEARISH_FVG", lower: 52050, upper: 52100, status: "ACTIVE" }],
      displacements: [{ ratio: 1.8, dir: -1, is_displacement: true }],
      lastPrice: 51960,
      hasDepth: false,
      hasGreeks: false,
      oiPcr: 0.85,
      cvdSlope: -200,
      rangePosPct: 30,
      attributions: [],
      tradeSideMethod: "PROXY",
    });
    const invCand = scenTest.candidates.find((c) => c.lifecycle_state === "INVALIDATED");
    assert.ok(invCand, "Expected at least one invalidated scenario candidate in conflicting state");
    assert.ok(invCand.evidence_completeness > 0, "Invalidated scenario completeness must reflect evaluated evidence (> 0)");
  } finally {
    db.deleteActiveSignal("SIG-TRAIL-WIN");
    store.activeSignals = prevActiveSignals;
    store.liveLatest = prevLiveLatest;
    store.liveSeries = prevLiveSeries;
    if (prevBnfHist) store.mtfHistory["BANKNIFTY-SPOT"] = prevBnfHist;
    else delete store.mtfHistory["BANKNIFTY-SPOT"];
    if (prevHdfcHist) store.mtfHistory["HDFCBANK-EQ"] = prevHdfcHist;
    else delete store.mtfHistory["HDFCBANK-EQ"];
  }
});

test("Layer 14: Asset-aligned chart overlays, 300+ tested & confirmed scenarios in SQLite, and E00-E36 engine matrix", () => {
  const prevBnfSpot = store.mtfHistory["BANKNIFTY-SPOT"] ? { ...store.mtfHistory["BANKNIFTY-SPOT"] } : undefined;
  const prevHdfc = store.mtfHistory["HDFCBANK-EQ"] ? { ...store.mtfHistory["HDFCBANK-EQ"] } : undefined;
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];
  try {
    store.liveSeries = [];
    store.rawEvents = [];
    // 1. SPOT chart_overlays must stay isolated from Futures volume/VWAP/POC while keeping SPOT swings/breaks aligned
    const spotBars = makeBars(60, 52000, (i) => ({
      open: 52000 + i * 8,
      high: 52025 + i * 8 + (i % 7 === 0 ? 30 : 0),
      low: 51980 + i * 8 - (i % 5 === 0 ? 25 : 0),
      close: 52010 + i * 8,
      volume: null,
    }));
    store.mtfHistory["BANKNIFTY-SPOT"] = { "5m": spotBars };
    const anSpot = store.getIndexAnalytics("BANKNIFTY", "5m", "SPOT");
    assert.equal(anSpot.chart_overlays.asset_class, "SPOT");
    assert.equal(anSpot.chart_overlays.vwap_available, false);
    assert.equal(anSpot.chart_overlays.volume_profile.available, false);
    assert.equal(anSpot.chart_overlays.candles.length, 60);

    // 2. EQUITY chart_overlays must align strictly to HDFCBANK-EQ price scale & volume profile (not BANKNIFTY 52,000!)
    const eqBars = makeBars(60, 1720, (i) => ({
      open: 1720 + Math.sin(i / 4) * 12,
      high: 1728 + Math.sin(i / 4) * 12,
      low: 1714 + Math.sin(i / 4) * 12,
      close: 1724 + Math.sin(i / 4) * 12,
      volume: 4200 + (i % 6) * 650,
    }));
    store.mtfHistory["HDFCBANK-EQ"] = { "5m": eqBars };
    const anEq = store.getIndexAnalytics("BANKNIFTY", "5m", "EQUITY", "HDFCBANK-EQ");
    assert.equal(anEq.chart_overlays.asset_class, "EQUITY");
    assert.equal(anEq.chart_overlays.instrument, "HDFCBANK-EQ");
    assert.equal(anEq.chart_overlays.vwap_available, true);
    assert.equal(anEq.chart_overlays.volume_profile.available, true);
    assert.ok((anEq.chart_overlays.volume_profile.poc ?? 0) > 1650 && (anEq.chart_overlays.volume_profile.poc ?? 0) < 1850);
    if (anEq.chart_overlays.breaks.length > 0) {
      assert.ok(anEq.chart_overlays.breaks[0].reference_time, "Breaks must expose reference_time for horizontal chart alignment");
    }

    // 3. Comprehensive 300+ scenario matrix verification & SQLite persistence
    const matrix = runComprehensiveScenarioMatrix();
    assert.ok(matrix.total_tested >= 300, `Expected >= 300 tested scenarios, got ${matrix.total_tested}`);
    assert.ok(matrix.confirmed_count >= 100, `Expected >= 100 confirmed scenarios, got ${matrix.confirmed_count}`);
    assert.equal(matrix.no_lookahead_passed, true);

    const dbRes = store.runComprehensiveScenarioSuite(true);
    assert.ok(dbRes.total_tested >= 300, `Expected SQLite total_tested >= 300, got ${dbRes.total_tested}`);
    assert.ok(dbRes.confirmed_count >= 100, `Expected SQLite confirmed_count >= 100, got ${dbRes.confirmed_count}`);
    assert.equal(dbRes.no_lookahead_passed, true);

    const scenPayload = store.getScenarioIntelligence("BANKNIFTY", "5m");
    assert.ok(scenPayload.scenario_summary.total_cases >= 300);
    assert.equal(scenPayload.no_lookahead_audit.passed, true);

    // 4. Startup E00-E36 report includes all 37 registered engines
    const enginesRep = store.refreshStartupEngineReport();
    assert.equal(enginesRep.engine_count, 37);
  } finally {
    store.liveSeries = prevLiveSeries;
    store.rawEvents = prevRawEvents;
    if (prevBnfSpot) store.mtfHistory["BANKNIFTY-SPOT"] = prevBnfSpot;
    else delete store.mtfHistory["BANKNIFTY-SPOT"];
    if (prevHdfc) store.mtfHistory["HDFCBANK-EQ"] = prevHdfc;
    else delete store.mtfHistory["HDFCBANK-EQ"];
  }
});

test("Layer 15: Scenario-to-Decision wiring, PDH/PDL & Traceable Chart Overlays, CPU Telemetry, and 7-Workspace / 52-Page Institutional Dashboard", async () => {
  const prevLiveSeries = [...store.liveSeries];
  const prevRawEvents = [...store.rawEvents];
  const prevBnfSpot = store.mtfHistory["BANKNIFTY-SPOT"]
    ? { ...store.mtfHistory["BANKNIFTY-SPOT"] }
    : undefined;
  const prevHdfc = store.mtfHistory["HDFCBANK-EQ"]
    ? { ...store.mtfHistory["HDFCBANK-EQ"] }
    : undefined;

  try {
    // 1. Multi-day SPOT bars: verify SPOT stream isolation (no volume_series/vwap), PDH/PDL from prior IST day, and traceable source IDs
    const day1Spot = makeBars(25, 51800, (i) => ({
      timestamp: new Date(Date.parse("2026-12-09T04:00:00.000Z") + i * 5 * 60_000).toISOString(),
      open: 51800 + i * 10,
      high: 51835 + i * 10,
      low: 51770 + i * 10,
      close: 51820 + i * 10,
      volume: null,
    }));
    const day2Spot = makeBars(45, 52100, (i) => ({
      timestamp: new Date(Date.parse("2026-12-10T04:00:00.000Z") + i * 5 * 60_000).toISOString(),
      open: 52100 + Math.sin(i / 3) * 45,
      high: 52145 + Math.sin(i / 3) * 45,
      low: 52055 + Math.sin(i / 3) * 45,
      close: 52115 + Math.sin(i / 3) * 45,
      volume: null,
    }));
    store.mtfHistory["BANKNIFTY-SPOT"] = { "5m": [...day1Spot, ...day2Spot] };
    store.liveSeries = [];
    store.rawEvents = [];

    const spotAnalytics = store.getIndexAnalytics("BANKNIFTY", "5m", "SPOT");
    const spotOv = spotAnalytics.chart_overlays as Record<string, any>;
    assert.equal(spotOv.volume_available, false, "SPOT must never expose volume_available=true");
    assert.deepEqual(spotOv.volume_series, [], "SPOT must never synthesize volume_series");
    assert.equal(spotOv.vwap_available, false);
    assert.ok(spotOv.ruleset_version && spotOv.config_version, "chart_overlays must expose ruleset_version & config_version");
    assert.ok(spotOv.pdh_pdl && spotOv.pdh_pdl.pdh !== null && spotOv.pdh_pdl.pdl !== null, "Multi-day bars must populate PDH/PDL");
    assert.equal(spotOv.pdh_pdl.prev_date, "2026-12-09");
    assert.ok(Array.isArray(spotOv.liquidity_levels));
    assert.ok(Array.isArray(spotOv.displacement_bars));
    if (spotOv.swings.length > 0) {
      assert.ok(spotOv.swings[0].source_event_id && Array.isArray(spotOv.swings[0].source_candle_ids), "Swings must carry provenance");
    }
    if (spotOv.liquidity_levels.length > 0) {
      assert.ok(spotOv.liquidity_levels[0].source_event_id && spotOv.liquidity_levels[0].ruleset_version, "Liquidity levels must trace to event & ruleset");
    }
    assert.ok(spotAnalytics.freshness && typeof spotAnalytics.freshness.mode_tag === "string", "Freshness telemetry must be present");

    // 2. Multi-day EQUITY bars: verify real volume_series & PDH/PDL isolated to HDFCBANK-EQ
    const eqDay1 = makeBars(20, 1700, (i) => ({
      timestamp: new Date(Date.parse("2026-12-09T04:00:00.000Z") + i * 5 * 60_000).toISOString(),
      open: 1700 + i,
      high: 1706 + i,
      low: 1695 + i,
      close: 1703 + i,
      volume: 3500 + i * 100,
    }));
    const eqDay2 = makeBars(40, 1730, (i) => ({
      timestamp: new Date(Date.parse("2026-12-10T04:00:00.000Z") + i * 5 * 60_000).toISOString(),
      open: 1730 + Math.sin(i / 4) * 10,
      high: 1738 + Math.sin(i / 4) * 10,
      low: 1722 + Math.sin(i / 4) * 10,
      close: 1734 + Math.sin(i / 4) * 10,
      volume: 4200 + (i % 5) * 450,
    }));
    store.mtfHistory["HDFCBANK-EQ"] = { "5m": [...eqDay1, ...eqDay2] };
    const eqAnalytics = store.getIndexAnalytics("BANKNIFTY", "5m", "EQUITY", "HDFCBANK-EQ");
    const eqOv = eqAnalytics.chart_overlays as Record<string, any>;
    assert.equal(eqOv.volume_available, true);
    assert.ok(Array.isArray(eqOv.volume_series) && eqOv.volume_series.length > 0, "EQUITY must expose backend volume_series");
    assert.ok(eqOv.pdh_pdl && eqOv.pdh_pdl.pdh !== null && eqOv.pdh_pdl.pdh < 1800, "EQUITY PDH must use HDFCBANK scale");

    // 3. Decision-to-Scenario integration & insufficient-sample UNKNOWN enforcement
    const decision = store.compileTradeDecision("BANKNIFTY");
    assert.ok(decision.scenario_context, "compileTradeDecision must attach scenario_context");
    assert.ok(typeof decision.scenario_context.source_version === "string");
    assert.ok(["BOOSTED", "CONFLICT_WARNING", "CONFLICT_BLOCKED", "NEUTRAL"].includes(decision.scenario_context.gate_adjustment));
    for (const sc of decision.scenario_context.confirmed_scenarios) {
      if (sc.sample_size < 10) {
        assert.equal(sc.probability_status, "UNKNOWN", `Scenario ${sc.scenario_id} with sample_size=${sc.sample_size} (<10) must report UNKNOWN probability`);
        assert.equal(sc.calibrated_probability, null);
      }
    }

    // 4. System resources include RSS memory & CPU telemetry
    const sysRes = store.getSystemResources() as Record<string, any>;
    assert.ok(sysRes.memory_mb && typeof sysRes.memory_mb.rss === "number");
    assert.ok(sysRes.cpu_metrics && typeof sysRes.cpu_metrics.process_cpu_pct === "number");
    assert.ok(typeof sysRes.cpu_metrics.load_avg_1m === "number");
    assert.ok(typeof sysRes.cpu_metrics.cpu_cores === "number" && sysRes.cpu_metrics.cpu_cores >= 1);

    // 5. Institutional 7-workspace / 52-page dashboard checks (tokens, workspaces, 52 routes, preferences, zero order execution)
    const dashHtml = fs.readFileSync(path.join(process.cwd(), "src", "dashboard.html"), "utf8");
    const uiCss = fs.readFileSync(path.join(process.cwd(), "public", "ui", "terminal.css"), "utf8");
    const uiCore = fs.readFileSync(path.join(process.cwd(), "public", "ui", "core.js"), "utf8");
    const uiCmd = fs.readFileSync(path.join(process.cwd(), "public", "ui", "ws_command.js"), "utf8");
    const uiAll = dashHtml + "\n" + uiCss + "\n" + uiCore + "\n" + uiCmd;

    const requiredColors = ["#0B1018", "#151E2B", "#1A2433", "#233044", "#E8EDF5", "#A6B4C8", "#42A5F5", "#18C58B", "#F05261", "#E8B84A"];
    for (const hex of requiredColors) {
      assert.ok(uiCss.includes(hex), `Dashboard CSS must use exact token color ${hex}`);
    }
    const requiredWorkspaces = [
      "command-center",
      "market-intelligence",
      "research-intelligence",
      "research-validation",
      "market-universe",
      "automation-supervision",
      "platform-control",
    ];
    for (const ws of requiredWorkspaces) {
      assert.ok(dashHtml.includes(`id="ws-${ws}"`), `Dashboard missing workspace container: ws-${ws}`);
      assert.ok(dashHtml.includes(`data-workspace="${ws}"`), `Dashboard navigation missing workspace trigger: ${ws}`);
    }
    const { WORKSPACES } = await import("../public/ui/nav_registry.js");
    const allPages = WORKSPACES.flatMap((w: { pages: Array<{ id: string }> }) => w.pages.map((p) => p.id));
    assert.equal(allPages.length, 52, "BNF-AI terminal must define exact 52 pages across 7 workspaces");
    for (const page of allPages) {
      assert.ok(dashHtml.includes(`id="page-${page}"`), `Dashboard missing dedicated page container: page-${page}`);
      assert.ok(dashHtml.includes(`data-nav-page="${page}"`), `Dashboard navigation missing page link: ${page}`);
    }
    assert.ok(uiCore.includes("bnf_ui_strict_prefs_v1"), "Dashboard must persist sidebar/page preferences");
    assert.ok(uiAll.includes("NO SAMPLE") && uiAll.includes("INSUFFICIENT DATA"), "Dashboard must enforce NO SAMPLE and INSUFFICIENT DATA guards");
    assert.ok(dashHtml.includes("READ-ONLY"), "Dashboard must visibly enforce READ-ONLY label");
    assert.ok(!/placeOrder|\/orders\b|modifyOrder|cancelOrder/i.test(uiAll), "Dashboard must contain zero broker order-execution references");

    // 6. Mixed IST (+05:30) and UTC (Z) ascending timestamps must not trigger false-positive OUT_OF_ORDER
    const mixedTzQuality = evaluateQualityGate({
      rows: [
        { instrument: "BANKNIFTY-SPOT", asset_class: "SPOT", timestamp: "2026-12-16T14:25:00+05:30", close: 53000 },
        { instrument: "BANKNIFTY-SPOT", asset_class: "SPOT", timestamp: "2026-12-16T08:56:00.000Z", close: 53005 },
      ],
      lastQuoteIso: new Date().toISOString(),
      lastDepthIso: null,
      hasGreeks: false,
    });
    assert.equal(
      mixedTzQuality.issues.some((i) => i.code === "OUT_OF_ORDER"),
      false,
      "Mixed +05:30 and Z chronological timestamps must not produce false OUT_OF_ORDER"
    );

    // 7. Bearish Continuation (fresh 15m BEARISH_BOS + Bearish HTF + 5m bearish displacement) emits SELL
    const futTarget = store.resolveTargetInstrument("BANKNIFTY", "FUTURES");
    const prevFutHist = [...store.futuresHistoryCandles];
    const prevFutMtf = store.mtfHistory[futTarget] ? { ...store.mtfHistory[futTarget] } : undefined;
    try {
      store.futuresHistoryCandles = [];
      const tEnd = Date.now();
      const bearTrendBars5m = makeBars(120, 64800, (i) => {
        const wave = Math.sin(i / 3) * 40;
        const base = 64800 - i * 16 + wave;
        const isFlush = i >= 117;
        const o = base;
        const c = isFlush ? o - 95 : o - 12;
        return {
          instrument: futTarget,
          asset_class: "FUTURES" as const,
          timestamp: new Date(tEnd - (120 - i) * 5 * 60_000).toISOString(),
          open: o,
          high: Math.max(o, c) + 14,
          low: Math.min(o, c) - 14,
          close: c,
          volume: 4500,
        };
      });
      const bearTrend15m = makeBars(60, 65000, (i) => {
        const drop = i < 42 ? i * 12 : i < 50 ? 42 * 12 - (i - 42) * 35 : 42 * 12 - 8 * 35 + (i - 50) * 60;
        const o = 65000 - drop;
        const c = i >= 50 ? o - 55 : i >= 42 ? o + 30 : o - 10;
        return {
          instrument: futTarget,
          asset_class: "FUTURES" as const,
          timestamp: new Date(tEnd - (60 - i) * 15 * 60_000).toISOString(),
          open: o,
          high: Math.max(o, c) + 18,
          low: Math.min(o, c) - 18,
          close: c,
          volume: 12000,
        };
      });
      const bearTrend1h = makeBars(40, 65600, (i) => ({
        instrument: futTarget,
        asset_class: "FUTURES" as const,
        timestamp: new Date(tEnd - (40 - i) * 3600_000).toISOString(),
        open: 65600 - i * 35,
        high: 65620 - i * 35,
        low: 65550 - i * 35,
        close: 65565 - i * 35,
        volume: 25000,
      }));
      const bearTrend1d = makeBars(30, 66200, (i) => ({
        instrument: futTarget,
        asset_class: "FUTURES" as const,
        timestamp: new Date(tEnd - (30 - i) * 86400_000).toISOString(),
        open: 66200 - i * 60,
        high: 66240 - i * 60,
        low: 66120 - i * 60,
        close: 66140 - i * 60,
        volume: 120000,
      }));
      store.mtfHistory[futTarget] = { "5m": bearTrendBars5m, "15m": bearTrend15m, "1h": bearTrend1h, "1D": bearTrend1d };
      const bearDec = store.compileTradeDecision("BANKNIFTY");
      assert.equal(bearDec.htf_trend, "BEARISH");
      assert.equal(bearDec.pillars[0].status, "CONFIRMED");
      assert.equal(bearDec.pillars[0].bias, "BEARISH");
      assert.equal(bearDec.verdict, "SELL");
      assert.ok(bearDec.trade_plan.entry != null && bearDec.trade_plan.stop_loss != null && bearDec.trade_plan.stop_loss > bearDec.trade_plan.entry);
    } finally {
      store.futuresHistoryCandles = prevFutHist;
      if (prevFutMtf) store.mtfHistory[futTarget] = prevFutMtf;
      else delete store.mtfHistory[futTarget];
    }
  } finally {
    store.liveSeries = prevLiveSeries;
    store.rawEvents = prevRawEvents;
    if (prevBnfSpot) store.mtfHistory["BANKNIFTY-SPOT"] = prevBnfSpot;
    else delete store.mtfHistory["BANKNIFTY-SPOT"];
    if (prevHdfc) store.mtfHistory["HDFCBANK-EQ"] = prevHdfc;
    else delete store.mtfHistory["HDFCBANK-EQ"];
  }
});




