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
} from "../src/engines_core.js";
import {
  SCENARIO_CATALOGUE,
  buildEventRelationships,
  matchScenariosAndCompete,
  discoverProvisionalPatterns,
  validateProvisionalPattern,
  buildScenarioFixtures,
  detectRegimeTransitions,
  attributeCaseOutcome,
  computeProbabilityCalibrations,
  runNoLookaheadAudit,
} from "../src/scenario_engine.js";
import { runChronologicalPaperSimulation } from "../src/paper_sim.js";
import { redactSecrets } from "../src/logger.js";
import { db } from "../src/db.js";
import { loadConfig, resampleBars, store } from "../src/store.js";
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
  assert.equal(ALL_ENGINE_CONTRACTS.filter((e) => e.category === "PROPOSED_E27_E36").length, 10);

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

