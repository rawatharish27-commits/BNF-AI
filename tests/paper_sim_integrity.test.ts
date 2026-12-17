import assert from "node:assert/strict";
import test from "node:test";
import { computeTrueRangeAtr, deriveCalibrationStage } from "../src/engines_core.js";
import {
  runAdaptiveSignalsPaperSimulation,
  runChronologicalPaperSimulation,
  sanitizePaperBars,
} from "../src/paper_sim.js";
import { store } from "../src/store.js";
import { runWalkForwardThresholdCalibration } from "../src/threshold_profiles.js";
import type { RawRow } from "../src/types.js";

function makeBaseSeries(count: number, startPrice = 8500): RawRow[] {
  const startMs = Date.parse("2026-12-01T03:45:00.000Z");
  const rows: RawRow[] = [];
  let px = startPrice;
  for (let i = 0; i < count; i++) {
    const open = Math.round(px * 100) / 100;
    const close = Math.round((open + (i % 2 === 0 ? 14 : -10)) * 100) / 100;
    const high = Math.round((Math.max(open, close) + 18) * 100) / 100;
    const low = Math.round((Math.min(open, close) - 18) * 100) / 100;
    rows.push({
      instrument: "NIFTY-FUT-TEST",
      asset_class: "FUTURES",
      underlying: "NIFTY",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 3000 + i * 25,
      oi: 1_000_000 + i * 100,
    });
    px = close;
  }
  return rows;
}

test("Part M1: Future-cost leakage removed (final bar nominal spike never alters historical trade costs)", () => {
  const bars = makeBaseSeries(80, 8200);
  // Inject deterministic SSL sweep + reclaim at index 26 (<10000 nominal regime)
  bars[26] = {
    ...bars[26],
    open: 8210,
    low: 7980,
    high: 8340,
    close: 8320,
  };
  bars[27] = {
    ...bars[27],
    open: 8325,
    high: 8460,
    low: 8310,
    close: 8440,
  };

  const baseSim = runChronologicalPaperSimulation(bars, {
    underlying: "NIFTY",
    instrument: "NIFTY-FUT-TEST",
    timeframe: "5m",
    lot_size: 75,
  });
  assert.ok(baseSim.trades.length >= 1);
  assert.equal(baseSim.cost_model?.future_price_leakage_removed, true);
  assert.equal(baseSim.cost_model?.provenance, "MODEL_ESTIMATED");
  assert.ok(baseSim.cost_model?.estimated_inr_per_lot && baseSim.cost_model.estimated_inr_per_lot > 0);

  // Double the final bar close above 10,000 threshold (previously triggered lastClose < 10000 flip!)
  const spikedEnd = bars.map((b, i) =>
    i >= bars.length - 3 ? { ...b, open: 18000, high: 18100, low: 17900, close: 18050 } : { ...b }
  );
  const spikedSim = runChronologicalPaperSimulation(spikedEnd, {
    underlying: "NIFTY",
    instrument: "NIFTY-FUT-TEST",
    timeframe: "5m",
    lot_size: 75,
  });

  const tBase = baseSim.trades[0];
  const tSpike = spikedSim.trades[0];
  assert.equal(tBase.spread_cost, tSpike.spread_cost);
  assert.equal(tBase.fee_cost, tSpike.fee_cost);
  assert.equal(tBase.slippage_cost, tSpike.slippage_cost);
  assert.equal(tBase.net_points, tSpike.net_points);
});

test("Part M2: Split-crossing trades, embargo enforcement, and persisted WalkForward timestamp boundaries", () => {
  const bars = makeBaseSeries(120, 52000);
  const trainEnd = 60;
  const valEnd = 90;
  const embargoBars = 12;

  // Signal right at index 55 -> fillIdx = 56, fillIdx + 12 = 68 > 59 (crosses TRAIN -> VALIDATION boundary!)
  bars[55] = {
    ...bars[55],
    open: 52010,
    low: 51750,
    high: 52220,
    close: 52200,
  };
  // Signal safely inside TRAIN at index 30 -> fillIdx = 31, exit <= 43 <= 59
  bars[30] = {
    ...bars[30],
    open: 52010,
    low: 51720,
    high: 52240,
    close: 52210,
  };

  const sim = runChronologicalPaperSimulation(bars, {
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-TEST",
    timeframe: "5m",
    horizon_bars: embargoBars,
    embargo_bars: embargoBars,
    split_boundaries: {
      train_end: trainEnd,
      val_end: valEnd,
      embargo_bars: embargoBars,
    },
  });

  assert.ok((sim.embargo_excluded_signals ?? 0) >= 1, "Boundary-crossing trade near trainEnd must be embargoed");
  const trainBoundaryTs = bars[trainEnd].timestamp;
  const valBoundaryTs = bars[valEnd].timestamp;
  for (const t of sim.trades) {
    if (t.split === "TRAIN") {
      assert.ok(t.exit_time < trainBoundaryTs, `TRAIN trade exit ${t.exit_time} crossed ${trainBoundaryTs}`);
    } else if (t.split === "VALIDATION") {
      assert.ok(t.exit_time < valBoundaryTs, `VALIDATION trade exit ${t.exit_time} crossed ${valBoundaryTs}`);
    }
  }

  // Adaptive embargo verification with explicit split_boundaries
  const adapt = runAdaptiveSignalsPaperSimulation({
    sortedBars: bars,
    signalSnapshots: [
      {
        index: 56,
        timestamp: bars[56].timestamp,
        instrument: "BANKNIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: bars[56].close - 80,
        reference_high: bars[56].close + 250,
        reference_low: bars[56].close - 100,
      },
    ],
    opts: {
      underlying: "BANKNIFTY",
      instrument: "BANKNIFTY-FUT-TEST",
      timeframe: "5m",
      horizon_bars: embargoBars,
      embargo_bars: embargoBars,
      split_boundaries: {
        train_end: trainEnd,
        val_end: valEnd,
        embargo_bars: embargoBars,
      },
    },
  });
  assert.equal(adapt.embargo_excluded_signals, 1);
  assert.equal(adapt.snapshot_rejections?.EMBARGO_BOUNDARY, 1);

  // Nested split persistence & chronological sorting inside WalkForward calibration
  const reversed = [...bars].reverse();
  const wf = runWalkForwardThresholdCalibration(reversed, "BANKNIFTY", "BANKNIFTY-FUT-TEST", "5m");
  assert.equal(wf.split_boundaries.train_end_idx, 60);
  assert.equal(wf.split_boundaries.val_end_idx, 90);
  assert.ok(wf.split_boundaries.train_end_time && wf.split_boundaries.val_start_time);
  assert.ok(wf.split_boundaries.train_end_time! < wf.split_boundaries.val_start_time!);
  assert.ok(wf.split_boundaries.val_end_time! < wf.split_boundaries.test_start_time!);
});

test("Part M3: True Range ATR handles gap candles, flat candles, and missing OHLC cleanly", () => {
  const gapBars = [
    { high: 105, low: 95, close: 100 },
    { high: 155, low: 145, close: 150 }, // +50 gap open -> H-L=10, |H-prevC|=55 -> TR=55
  ];
  const trGap = computeTrueRangeAtr(gapBars, 2, 1);
  assert.equal(trGap, (10 + 55) / 2);

  const flatBars = [
    { high: 100, low: 100, close: 100 },
    { high: 100, low: 100, close: 100 },
  ];
  assert.equal(computeTrueRangeAtr(flatBars, 2, 1), 0);

  const missingOhlc = [
    { high: null, low: null, close: 200 },
    { high: null, low: null, close: 215 },
  ];
  assert.equal(computeTrueRangeAtr(missingOhlc, 2, 1), 7.5);
});

test("Part M4: Target selection selects valid structural target (>=1.5R) or logs BELOW_MIN_RR / WRONG_SIDE on 2R fallback", () => {
  const barsA = makeBaseSeries(40, 52000);
  // Prior lookback max high = ~52035; place swing at 22..29 high up to 52280 so opposing liquidity >= 1.5R & != 2R
  barsA[25] = { ...barsA[25], open: 52050, high: 52320, low: 52030, close: 52040 };
  barsA[30] = { ...barsA[30], open: 52000, low: 51880, high: 52120, close: 52100 };

  const simStruct = runAdaptiveSignalsPaperSimulation({
    sortedBars: barsA,
    signalSnapshots: [
      {
        index: 30,
        timestamp: barsA[30].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 40,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: barsA[30].close - 80,
        reference_high: barsA[30].close + 160, // ~1.9R -> >= 1.5R structural target
        reference_low: barsA[30].close - 120,
      },
    ],
    opts: {
      underlying: "NIFTY",
      instrument: "NIFTY-FUT-TEST",
      timeframe: "5m",
      split_boundaries: { train_end: 36, val_end: 38, embargo_bars: 4 },
      horizon_bars: 4,
    },
  });
  assert.equal(simStruct.trades.length, 1);
  assert.ok(simStruct.trades[0].target_selection_reason?.startsWith("STRUCTURAL_OPPOSING_LIQUIDITY"));

  // Below min RR (<1.5R) structural level triggers BELOW_MIN_RR and selects TWO_R_FALLBACK
  const simFallback = runAdaptiveSignalsPaperSimulation({
    sortedBars: barsA,
    signalSnapshots: [
      {
        index: 28,
        timestamp: barsA[28].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 40,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: barsA[28].close - 100,
        reference_high: barsA[28].close + 40, // ~0.4R (<1.5R)
        reference_low: barsA[28].close - 120,
      },
    ],
    opts: {
      underlying: "NIFTY",
      instrument: "NIFTY-FUT-TEST",
      timeframe: "5m",
      split_boundaries: { train_end: 36, val_end: 38, embargo_bars: 4 },
      horizon_bars: 4,
    },
  });
  assert.equal(simFallback.trades.length, 1);
  assert.equal(simFallback.trades[0].target_selection_reason, "DEFAULT_2R_FALLBACK");
  assert.ok(
    simFallback.trades[0].rejected_targets?.some((r) => r.rejection_reason === "BELOW_MIN_RR"),
    "Rejected structural target below 1.5R must log BELOW_MIN_RR"
  );
});

test("Part M5: Adaptive snapshot sorting/validation, OHLCV quarantine, NO_SAMPLE splits, outcome/coverage denominators & calibration tiers", () => {
  const bars = makeBaseSeries(60, 52000);
  const badBars = [...bars];
  badBars[5] = { ...badBars[5], oi: -100 }; // invalid OI
  badBars[6] = { ...badBars[6], instrument: "OTHER-INST" }; // mixed instrument
  badBars[7] = { ...badBars[7], high: badBars[7].low! - 5 }; // invalid OHLC geometry
  badBars.push({ ...badBars[10] }); // duplicate timestamp

  const sanitized = sanitizePaperBars(badBars);
  assert.equal(sanitized.reasons.INVALID_OI, 1);
  assert.equal(sanitized.reasons.MIXED_INSTRUMENT, 1);
  assert.equal(sanitized.reasons.INVALID_OHLC_GEOMETRY, 1);
  assert.equal(sanitized.reasons.DUPLICATE_TIMESTAMP, 1);

  const validBars = makeBaseSeries(70, 52000);
  const adapt = runAdaptiveSignalsPaperSimulation({
    sortedBars: validBars,
    signalSnapshots: [
      // Unsorted valid indices: 36 before 24 -> sorted chronologically cleanly!
      {
        index: 36,
        timestamp: validBars[36].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: validBars[36].close - 80,
        reference_high: validBars[36].close + 200,
        reference_low: validBars[36].close - 100,
      },
      {
        index: 24,
        timestamp: validBars[24].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: validBars[24].close - 80,
        reference_high: validBars[24].close + 200,
        reference_low: validBars[24].close - 100,
      },
      // Duplicate index 24
      {
        index: 24,
        timestamp: validBars[24].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: validBars[24].close - 80,
        reference_high: validBars[24].close + 200,
        reference_low: validBars[24].close - 100,
      },
      // Negative index
      {
        index: -2,
        timestamp: validBars[0].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: null,
        reference_high: 52100,
        reference_low: 51900,
      },
      // Out of range index
      {
        index: 999,
        timestamp: validBars[0].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: null,
        reference_high: 52100,
        reference_low: 51900,
      },
      // Future timestamp mismatch on index 50
      {
        index: 50,
        timestamp: validBars[55].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: null,
        reference_high: 52100,
        reference_low: 51900,
      },
      // Timeframe mismatch on index 51
      {
        index: 51,
        timestamp: validBars[51].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "15m",
        atr20: 45,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: null,
        reference_high: 52100,
        reference_low: 51900,
      },
    ],
    opts: {
      underlying: "NIFTY",
      instrument: "NIFTY-FUT-TEST",
      timeframe: "5m",
      horizon_bars: 5,
      split_boundaries: { train_end: 45, val_end: 58, embargo_bars: 5 },
    },
  });

  assert.equal(adapt.unsorted_snapshots_reordered, 1);
  assert.equal(adapt.snapshot_rejections?.DUPLICATE_SNAPSHOT_INDEX, 1);
  assert.equal(adapt.snapshot_rejections?.NEGATIVE_SNAPSHOT_INDEX, 1);
  assert.equal(adapt.snapshot_rejections?.OUT_OF_BOUNDS_INDEX, 1);
  assert.equal(adapt.snapshot_rejections?.FUTURE_SNAPSHOT_TIMESTAMP, 1);
  assert.equal(adapt.snapshot_rejections?.TIMEFRAME_MISMATCH, 1);
  assert.equal(adapt.trades.length, 2);
  assert.ok(adapt.trades[0].signal_time < adapt.trades[1].signal_time, "Unsorted valid snapshots must execute in chronological order");

  // Empty TEST split must report NO_SAMPLE & null performance metrics
  assert.equal(adapt.splits.validation.trades, 0);
  assert.equal(adapt.splits.validation.split_status, "NO_SAMPLE");
  assert.equal(adapt.splits.validation.expectancy_pts, null);
  assert.equal(adapt.splits.validation.win_rate_pct, null);
  assert.equal(adapt.splits.validation.profit_factor, null);
  assert.equal(adapt.splits.validation.max_drawdown_pts, null);
  assert.equal(adapt.splits.test.split_status, "NO_SAMPLE");

  // Denominator funnel & coverage honesty
  assert.ok(adapt.coverage_funnel);
  assert.equal(
    adapt.outcome_breakdown!.target_hits + adapt.outcome_breakdown!.invalidated + adapt.outcome_breakdown!.horizon_close,
    adapt.outcome_breakdown!.denominator_trades
  );
  assert.ok(adapt.coverage_pct <= 100 && adapt.coverage_pct > 0);

  // Explicit CalibrationStage transitions
  assert.equal(deriveCalibrationStage({ totalSamples: 0, valSamples: 0, testSamples: 0 }).calibration_stage, "UNKNOWN");
  assert.equal(deriveCalibrationStage({ totalSamples: 5, valSamples: 0, testSamples: 0 }).calibration_stage, "INSUFFICIENT_SAMPLE");
  const metOnly = deriveCalibrationStage({ totalSamples: 14, valSamples: 0, testSamples: 0 });
  assert.equal(metOnly.calibration_stage, "SAMPLE_THRESHOLD_MET");
  assert.equal(metOnly.calibration_status, "UNKNOWN");
  assert.equal(deriveCalibrationStage({ totalSamples: 14, valSamples: 3, testSamples: 0 }).calibration_stage, "VALIDATION_COMPLETE");
  assert.equal(deriveCalibrationStage({ totalSamples: 14, valSamples: 3, testSamples: 2, walkForwardSelected: true }).calibration_stage, "PROVISIONALLY_CALIBRATED");
  assert.equal(deriveCalibrationStage({ totalSamples: 24, valSamples: 4, testSamples: 6 }).calibration_stage, "SUFFICIENT_OOS_EVIDENCE");
});

test("Part M6: Unknown Futures custom instrument, expired Futures replay fallback, and rollover isolation", () => {
  const prevMap = { ...store.instrumentMap };
  const prevMtf = { ...store.mtfHistory };
  try {
    const unknownRes = store.resolveNearFuturesContract("BANKNIFTY", "BANKNIFTY-FUT-UNKNOWN");
    assert.equal(unknownRes.expiry_status, "UNVERIFIED");

    // Expired futures must NOT be used by getPaperSimulation even if it has bars; falls back to SPOT with clear provenance
    store.instrumentMap = {
      "NFO:OLD": {
        instrument: "BANKNIFTY-FUT-20240125",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        expiry: "2024-01-25",
        lot_size: 30,
        tick_size: 0.05,
      },
    };
    const futBars = makeBaseSeries(45, 48000).map((b) => ({ ...b, instrument: "BANKNIFTY-FUT-20240125" }));
    const spotBars = makeBaseSeries(45, 52000).map((b) => ({ ...b, instrument: "BANKNIFTY-SPOT", asset_class: "SPOT" as const }));
    store.mtfHistory["BANKNIFTY-FUT-20240125"] = { "5m": futBars };
    store.mtfHistory["BANKNIFTY-SPOT"] = { "5m": spotBars };

    const paperRes = store.getPaperSimulation("BANKNIFTY", "5m");
    assert.equal(paperRes.instrument, "BANKNIFTY-SPOT");
    assert.ok(paperRes.expiry_context.includes("SPOT_FALLBACK"));
  } finally {
    store.instrumentMap = prevMap;
    store.mtfHistory = prevMtf;
  }
});
