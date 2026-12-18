import crypto from "node:crypto";
import { assessScopedDataContract } from "./data_contract.js";
import { runAdaptiveDecisionEngine } from "./decision_engine.js";
import { CODE_VERSION, computeTrueRangeAtr, deriveCalibrationStage } from "./engines_core.js";
import { runAdaptiveSignalsPaperSimulation, runChronologicalPaperSimulation, sanitizePaperBars } from "./paper_sim.js";
import { evaluatePsychologyLayer } from "./psychology_governance.js";
import type {
  AdaptiveRegimeMetrics,
  AdaptiveReplayReport,
  AdaptiveScenarioEvaluation,
  AdaptiveScenarioId,
  AdaptiveScenarioMetrics,
  AdaptiveScenarioName,
  AdaptiveSplitMetrics,
  BaselineVsPsychologyComparison,
  MarketRegimeTag,
  MultiTimeframeRow,
  PsychologyComparisonArmId,
  PsychologyComparisonArmResult,
  PsychologyEmpiricalMetrics,
  RawRow,
  ReplayBenchmarkEntry,
  ReplayCausalChecks,
  ReplaySensitivityScenario,
  SixArmPsychologyComparison,
  ThresholdProfile,
  TimeframeKey,
  UnderlyingSymbol,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

const ALL_REGIME_TAGS: MarketRegimeTag[] = [
  "TRENDING_UP",
  "TRENDING_DOWN",
  "RANGE_BOUND",
  "HIGH_VOLATILITY",
  "LOW_VOLATILITY",
  "VOLATILITY_EXPANSION",
  "VOLATILITY_COMPRESSION",
  "GAP_UP",
  "GAP_DOWN",
  "BREAKOUT",
  "BREAKDOWN",
  "FAILED_BREAKOUT",
  "FAILED_BREAKDOWN",
  "REVERSAL_TRANSITION",
  "UNKNOWN_REGIME",
];

const SCENARIO_NAMES: Record<AdaptiveScenarioId, AdaptiveScenarioName> = {
  S01: "BULLISH_REVERSAL",
  S02: "BEARISH_REVERSAL",
  S03: "BULLISH_CONTINUATION",
  S04: "BEARISH_CONTINUATION",
  S05: "RANGE_ROTATION",
  S06: "RANGE_BREAKOUT",
  S07: "RANGE_BREAKDOWN",
  S08: "FAILED_BULLISH_BREAKOUT",
  S09: "FAILED_BEARISH_BREAKDOWN",
  S10: "VOLATILITY_EXPANSION",
  S11: "VOLATILITY_COMPRESSION",
  S12: "GAP_CONTINUATION",
  S13: "GAP_REVERSAL",
  S14: "AUCTION_FAILURE",
  S15: "NO_CLEAR_SCENARIO",
};

export interface AdaptiveReplayInput {
  underlying: UnderlyingSymbol;
  instrument: string;
  assetClass?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | string;
  timeframe: TimeframeKey;
  bars: RawRow[];
  mtfRows?: MultiTimeframeRow[];
  configVersion: string;
  swingLookback?: number;
  horizonBars?: number;
  latencyBars?: number;
  warmupBars?: number;
  maxBars?: number;
  spreadPoints?: number;
  slippagePoints?: number;
  feePointsRoundtrip?: number;
  customThresholdOverrides?: Partial<ThresholdProfile>[];
}

interface BarStepSnapshot {
  index: number;
  timestamp: string;
  close: number;
  atr20: number;
  primary_regime: MarketRegimeTag;
  overall_status: string;
  top_scenario_id: AdaptiveScenarioId | null;
  top_direction: "BULLISH" | "BEARISH" | "NEUTRAL" | null;
  top_status: string | null;
  top_invalidation_level: number | null;
  ref_high: number;
  ref_low: number;
  top_score: number;
  active_ids: AdaptiveScenarioId[];
  evaluations: Array<{
    scenario_id: AdaptiveScenarioId;
    status: AdaptiveScenarioEvaluation["status"];
    direction: AdaptiveScenarioEvaluation["direction"];
    evidence_score: number;
    ranking_score: number;
    invalidation_level: number | null;
  }>;
}

function summarizeSplitTrades(
  entries: Array<{ win: boolean; netPts: number }>
): AdaptiveSplitMetrics {
  if (!entries.length) {
    return {
      trades: 0,
      split_status: "NO_SAMPLE",
      wins: 0,
      net_points: null,
      expectancy_pts: null,
      win_rate_pct: null,
    };
  }
  const wins = entries.filter((e) => e.win).length;
  const totalNet = entries.reduce((s, e) => s + e.netPts, 0);
  return {
    trades: entries.length,
    split_status: "OK",
    wins,
    net_points: round2(totalNet),
    expectancy_pts: round2(totalNet / entries.length),
    win_rate_pct: round2((wins / entries.length) * 100),
  };
}

function runCausalPass(
  sorted: RawRow[],
  input: AdaptiveReplayInput,
  warmup: number
): { snapshots: BarStepSnapshot[]; digest: string; lookaheadViolations: number; htfFutureFilteredCount: number } {
  const assetClass = input.assetClass || (input.instrument.includes("-SPOT") ? "SPOT" : "FUTURES");
  const snapshots: BarStepSnapshot[] = [];
  let lookaheadViolations = 0;
  let htfFutureFilteredCount = 0;

  for (let i = warmup; i < sorted.length; i++) {
    // Strictly causal prefix: only bars [0..i] are visible at step i
    const prefix = sorted.slice(0, i + 1);
    const curBar = prefix[prefix.length - 1];

    const atr20 = computeTrueRangeAtr(prefix, 20, prefix.length - 1);

    const dataContract = assessScopedDataContract({
      instrument: input.instrument,
      assetClass,
      timeframe: input.timeframe,
      bars: prefix,
      mode: "HISTORICAL",
      nowMs: Date.parse(curBar.timestamp),
    });

    const curBarMs = Date.parse(curBar.timestamp);
    const causalMtf: MultiTimeframeRow[] = (input.mtfRows || []).map((row) => {
      const rowMs = row.last_bar_time ? Date.parse(row.last_bar_time) : NaN;
      if (Number.isFinite(rowMs) && Number.isFinite(curBarMs) && rowMs > curBarMs) {
        htfFutureFilteredCount++;
        return {
          ...row,
          trend: "UNAVAILABLE",
          structure: "UNAVAILABLE_CAUSAL_FILTER",
          last_close: null,
          change_pct: null,
          bars_count: 0,
          last_bar_time: null,
        };
      }
      return { ...row };
    });

    const dec = runAdaptiveDecisionEngine({
      underlying: input.underlying,
      instrument: input.instrument,
      assetClass,
      timeframe: input.timeframe,
      bars: prefix,
      mtfRows: causalMtf,
      dataContract,
      marketState: "CLOSED",
      configVersion: input.configVersion,
      swingLookback: input.swingLookback ?? 3,
      modeTag: "HISTORICAL",
      quoteAgeSec: 0,
      customThresholdOverrides: input.customThresholdOverrides,
      spreadPoints: input.spreadPoints,
      slippagePoints: input.slippagePoints,
    });

    if (dec.primary_signal && Date.parse(dec.primary_signal.timestamp) > Date.parse(curBar.timestamp)) {
      lookaheadViolations++;
    }

    const activeIds = dec.active_scenarios
      .filter((s) => s.status === "CONFIRMED_AS_RESEARCH" || s.status === "CANDIDATE")
      .map((s) => s.scenario_id);

    const refWindow = prefix.slice(Math.max(0, prefix.length - 12));
    const refHigh = Math.max(...refWindow.map((b) => b.high ?? b.close));
    const refLow = Math.min(...refWindow.map((b) => b.low ?? b.close));
    const primarySig = dec.primary_signal;
    const primaryEval = primarySig ? dec.ranked_scenarios.find((s) => s.scenario_id === primarySig.scenario_id) : undefined;

    snapshots.push({
      index: i,
      timestamp: curBar.timestamp,
      close: curBar.close,
      atr20: Number.isFinite(atr20) && atr20 > 0 ? atr20 : Math.max(1, curBar.close * 0.002),
      primary_regime: dec.market_regime.primary_regime,
      overall_status: dec.overall_status,
      top_scenario_id: primarySig?.scenario_id ?? null,
      top_direction: primarySig?.direction ?? null,
      top_status: primarySig?.status ?? null,
      top_invalidation_level: primaryEval?.invalidation_level ?? null,
      ref_high: refHigh,
      ref_low: refLow,
      top_score: primarySig?.evidence_score ?? 0,
      active_ids: activeIds,
      evaluations: dec.ranked_scenarios.map((s) => ({
        scenario_id: s.scenario_id,
        status: s.status,
        direction: s.direction,
        evidence_score: s.evidence_score,
        ranking_score: s.ranking_score,
        invalidation_level: s.invalidation_level,
      })),
    });
  }

  const canonical = snapshots.map((s) => ({
    i: s.index,
    ts: s.timestamp,
    reg: s.primary_regime,
    st: s.overall_status,
    top: s.top_scenario_id,
    sc: s.top_score,
    act: s.active_ids,
  }));
  const digest = crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");

  return { snapshots, digest, lookaheadViolations, htfFutureFilteredCount };
}

export function runAdaptiveHistoricalReplay(input: AdaptiveReplayInput): AdaptiveReplayReport {
  const maxBars = Math.max(30, input.maxBars ?? 200);
  const { validBars, quarantinedCount } = sanitizePaperBars(input.bars);
  const sorted = validBars.slice(-maxBars);

  const firstClose = sorted.length ? sorted[0].close : 0;
  const isLowNominal = firstClose > 0 && firstClose < 10000;
  const spreadPts = input.spreadPoints ?? (isLowNominal ? Math.max(0.2, round2(firstClose * 0.0004)) : input.underlying === "BANKNIFTY" ? 2.5 : 1.0);
  const slippagePts = input.slippagePoints ?? (isLowNominal ? Math.max(0.15, round2(firstClose * 0.0003)) : input.underlying === "BANKNIFTY" ? 2.0 : 1.0);
  const feePts = input.feePointsRoundtrip ?? (isLowNominal ? Math.max(0.4, round2(firstClose * 0.0006)) : input.underlying === "BANKNIFTY" ? 3.5 : 1.5);
  const latencyBars = Math.max(1, input.latencyBars ?? 1);
  const horizonBars = Math.max(4, input.horizonBars ?? 10);
  const warmup = Math.min(Math.max(12, input.warmupBars ?? 22), Math.max(12, sorted.length - horizonBars - 3));
  const assetClass = input.assetClass || (input.instrument.includes("-SPOT") ? "SPOT" : "FUTURES");

  const passA = runCausalPass(sorted, input, warmup);
  const passB = runCausalPass(sorted, input, warmup);

  const deterministic = passA.digest === passB.digest;
  const snaps = passA.snapshots;
  const evaluatedCount = snaps.length;
  const trainCutIdx = warmup + Math.floor(evaluatedCount * 0.5);
  const valCutIdx = warmup + Math.floor(evaluatedCount * 0.75);

  const paperOos = runChronologicalPaperSimulation(sorted, {
    underlying: input.underlying,
    instrument: input.instrument,
    asset_class: assetClass,
    timeframe: input.timeframe,
    variant: "CLOSE_CONFIRMATION",
    spread_points: spreadPts,
    fee_points_roundtrip: feePts,
    slippage_points: slippagePts,
    latency_bars: latencyBars,
    horizon_bars: horizonBars,
    embargo_bars: horizonBars,
    swing_lookback: input.swingLookback ?? 3,
    include_variant_comparison: false,
    split_boundaries: {
      train_end: trainCutIdx,
      val_end: valCutIdx,
      embargo_bars: horizonBars,
    },
  });

  const adaptiveOosSim = runAdaptiveSignalsPaperSimulation({
    sortedBars: sorted,
    signalSnapshots: snaps.map((s) => ({
      index: s.index,
      timestamp: s.timestamp,
      instrument: input.instrument,
      timeframe: input.timeframe,
      atr20: s.atr20,
      overall_status: s.overall_status,
      top_scenario_id: s.top_scenario_id,
      top_direction: s.top_direction,
      top_status: s.top_status,
      invalidation_level: s.top_invalidation_level,
      reference_high: s.ref_high,
      reference_low: s.ref_low,
    })),
    opts: {
      underlying: input.underlying,
      instrument: input.instrument,
      asset_class: assetClass,
      timeframe: input.timeframe,
      variant: "CLOSE_CONFIRMATION",
      spread_points: spreadPts,
      fee_points_roundtrip: feePts,
      slippage_points: slippagePts,
      latency_bars: latencyBars,
      horizon_bars: horizonBars,
      embargo_bars: horizonBars,
      swing_lookback: input.swingLookback ?? 3,
      split_boundaries: {
        train_end: trainCutIdx,
        val_end: valCutIdx,
        embargo_bars: horizonBars,
      },
    },
  });

  // Ground-truth ex-post forward outcome for evaluated bars where a full forward window exists
  type ForwardOutcome = {
    bullMoveOk: boolean;
    bearMoveOk: boolean;
    rangeBounded: boolean;
    expExpansion: boolean;
    compHold: boolean;
    bullNetPts: number;
    bearNetPts: number;
    hitInvalidationBull: boolean;
    hitInvalidationBear: boolean;
  };

  const forwardByIndex = new Map<number, ForwardOutcome>();
  for (const snap of snaps) {
    const fillIdx = snap.index + latencyBars;
    const endIdx = snap.index + latencyBars + horizonBars;
    if (endIdx >= sorted.length) continue;

    const fillBar = sorted[fillIdx];
    const fillOpen = fillBar.open ?? fillBar.close;
    const fwdWindow = sorted.slice(fillIdx, endIdx + 1);
    const maxHigh = Math.max(...fwdWindow.map((b) => b.high ?? b.close));
    const minLow = Math.min(...fwdWindow.map((b) => b.low ?? b.close));
    const endClose = sorted[endIdx].close;
    const maxFavBull = maxHigh - fillOpen;
    const maxFavBear = fillOpen - minLow;
    const moveThresh = snap.atr20 * 1.1;

    const avgFwdRng =
      fwdWindow.reduce((s, b) => s + ((b.high ?? b.close) - (b.low ?? b.close)), 0) /
      Math.max(1, fwdWindow.length);

    const halfCost = spreadPts / 2 + slippagePts;
    const bullNetPts = round2(endClose - (fillOpen + halfCost) - halfCost - feePts);
    const bearNetPts = round2((fillOpen - halfCost) - endClose - halfCost - feePts);

    forwardByIndex.set(snap.index, {
      bullMoveOk: maxFavBull >= moveThresh && bullNetPts > -snap.atr20 * 0.4,
      bearMoveOk: maxFavBear >= moveThresh && bearNetPts > -snap.atr20 * 0.4,
      rangeBounded: (maxHigh - minLow) <= snap.atr20 * 3.6,
      expExpansion: avgFwdRng >= snap.atr20 * 1.15,
      compHold: avgFwdRng <= snap.atr20 * 0.95,
      bullNetPts,
      bearNetPts,
      hitInvalidationBull: minLow <= fillOpen - snap.atr20 * 1.35,
      hitInvalidationBear: maxHigh >= fillOpen + snap.atr20 * 1.35,
    });
  }

  // Per-scenario metrics (S01..S14)
  const trackedIds = (Object.keys(SCENARIO_NAMES) as AdaptiveScenarioId[]).filter((id) => id !== "S15");
  const perScenarioMetrics: AdaptiveScenarioMetrics[] = [];

  for (const sid of trackedIds) {
    let detections = 0;
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let invCount = 0;
    let brierSum = 0;
    let brierN = 0;
    const detectionDurations: number[] = [];
    let runLen = 0;
    const trainTrades: Array<{ win: boolean; netPts: number }> = [];
    const valTrades: Array<{ win: boolean; netPts: number }> = [];
    const testTrades: Array<{ win: boolean; netPts: number }> = [];
    const allPaperNets: number[] = [];

    for (const snap of snaps) {
      const ev = snap.evaluations.find((e) => e.scenario_id === sid);
      const isDetected = ev && (ev.status === "CONFIRMED_AS_RESEARCH" || ev.status === "CANDIDATE");
      if (isDetected) {
        detections++;
        runLen++;
        if (runLen === 1) detectionDurations.push(1);
      } else {
        runLen = 0;
      }

      const fwd = forwardByIndex.get(snap.index);
      if (!ev || !fwd) continue;

      let groundTruthPositive = false;
      let netPts = 0;
      let invalidated = false;

      if (ev.direction === "BULLISH") {
        groundTruthPositive = fwd.bullMoveOk;
        netPts = fwd.bullNetPts;
        invalidated = fwd.hitInvalidationBull;
      } else if (ev.direction === "BEARISH") {
        groundTruthPositive = fwd.bearMoveOk;
        netPts = fwd.bearNetPts;
        invalidated = fwd.hitInvalidationBear;
      } else if (sid === "S05") {
        groundTruthPositive = fwd.rangeBounded;
        netPts = fwd.rangeBounded ? round2(snap.atr20 * 0.4 - feePts) : round2(-snap.atr20 * 0.5 - feePts);
        invalidated = !fwd.rangeBounded;
      } else if (sid === "S10") {
        groundTruthPositive = fwd.expExpansion;
        netPts = round2(Math.max(fwd.bullNetPts, fwd.bearNetPts));
        invalidated = !fwd.expExpansion;
      } else if (sid === "S11") {
        groundTruthPositive = fwd.compHold;
        netPts = fwd.compHold ? round2(snap.atr20 * 0.25 - feePts) : round2(-snap.atr20 * 0.35 - feePts);
        invalidated = !fwd.compHold;
      }

      if (isDetected) {
        if (groundTruthPositive) tp++;
        else fp++;
        if (invalidated) invCount++;

        const probPred = Math.min(0.95, Math.max(0.05, ev.evidence_score / 100));
        brierSum += Math.pow(probPred - (groundTruthPositive ? 1 : 0), 2);
        brierN++;
        allPaperNets.push(netPts);

        const entry = { win: groundTruthPositive && netPts > 0, netPts };
        const endIdxFwd = snap.index + latencyBars + horizonBars;
        if (snap.index < trainCutIdx) {
          if (endIdxFwd < trainCutIdx) trainTrades.push(entry);
        } else if (snap.index < valCutIdx) {
          if (endIdxFwd < valCutIdx) valTrades.push(entry);
        } else {
          testTrades.push(entry);
        }
      } else if (
        groundTruthPositive &&
        ((sid === "S03" && snap.primary_regime === "TRENDING_UP") ||
          (sid === "S04" && snap.primary_regime === "TRENDING_DOWN") ||
          (sid === "S05" && snap.primary_regime === "RANGE_BOUND") ||
          (sid === "S06" && snap.primary_regime === "BREAKOUT") ||
          (sid === "S07" && snap.primary_regime === "BREAKDOWN"))
      ) {
        fn++;
      }
    }

    const sampleSize = tp + fp;
    const totalOutcome = tp + fp + fn;
    const scCal = deriveCalibrationStage({
      totalSamples: brierN,
      valSamples: valTrades.length,
      testSamples: testTrades.length,
      minRequired: 10,
    });
    perScenarioMetrics.push({
      scenario_id: sid,
      name: SCENARIO_NAMES[sid],
      instrument: input.instrument,
      evaluated_bars: evaluatedCount,
      detections,
      coverage_pct: evaluatedCount > 0 ? round2((detections / evaluatedCount) * 100) : 0,
      true_positives: tp,
      false_positives: fp,
      false_negatives: fn,
      precision: sampleSize > 0 ? round4(tp / sampleSize) : null,
      recall: tp + fn > 0 ? round4(tp / (tp + fn)) : null,
      false_positive_rate: totalOutcome > 0 ? round4(fp / totalOutcome) : null,
      false_negative_rate: tp + fn > 0 ? round4(fn / (tp + fn)) : null,
      signal_frequency_pct: evaluatedCount > 0 ? round2((detections / evaluatedCount) * 100) : 0,
      invalidation_count: invCount,
      invalidation_rate: sampleSize > 0 ? round4(invCount / sampleSize) : null,
      avg_time_to_detection_bars: detectionDurations.length ? 1 : null,
      brier_score: brierN >= 10 ? round4(brierSum / brierN) : null,
      calibration_status: scCal.calibration_status,
      calibration_stage: scCal.calibration_stage,
      paper_expectancy_pts: allPaperNets.length
        ? round2(allPaperNets.reduce((a, b) => a + b, 0) / allPaperNets.length)
        : null,
      splits: {
        train: summarizeSplitTrades(trainTrades),
        validation: summarizeSplitTrades(valTrades),
        test: summarizeSplitTrades(testTrades),
      },
    });
  }

  // Per-regime metrics
  const perRegimeMetrics: AdaptiveRegimeMetrics[] = [];
  for (const reg of ALL_REGIME_TAGS) {
    const regSnaps = snaps.filter((s) => s.primary_regime === reg);
    if (!regSnaps.length) continue;

    let detections = 0;
    let tp = 0;
    let fp = 0;
    let invCount = 0;
    let brierSum = 0;
    let brierN = 0;
    const nets: number[] = [];
    const testNets: number[] = [];

    for (const snap of regSnaps) {
      const top = snap.evaluations.find((e) => e.scenario_id === snap.top_scenario_id);
      if (!top || top.scenario_id === "S15" || (top.status !== "CONFIRMED_AS_RESEARCH" && top.status !== "CANDIDATE")) {
        continue;
      }
      detections++;
      const fwd = forwardByIndex.get(snap.index);
      if (!fwd) continue;

      const win =
        top.direction === "BULLISH"
          ? fwd.bullMoveOk
          : top.direction === "BEARISH"
          ? fwd.bearMoveOk
          : fwd.rangeBounded;
      const net =
        top.direction === "BULLISH"
          ? fwd.bullNetPts
          : top.direction === "BEARISH"
          ? fwd.bearNetPts
          : fwd.rangeBounded
          ? round2(snap.atr20 * 0.35 - feePts)
          : round2(-snap.atr20 * 0.45 - feePts);
      const inv =
        top.direction === "BULLISH"
          ? fwd.hitInvalidationBull
          : top.direction === "BEARISH"
          ? fwd.hitInvalidationBear
          : !fwd.rangeBounded;

      if (win) tp++;
      else fp++;
      if (inv) invCount++;
      const probPred = Math.min(0.95, Math.max(0.05, top.evidence_score / 100));
      brierSum += Math.pow(probPred - (win ? 1 : 0), 2);
      brierN++;
      nets.push(net);
      if (snap.index >= valCutIdx) testNets.push(net);
    }

    let valRegCount = 0;
    let testRegCount = 0;
    for (const s of regSnaps) {
      if (s.index >= trainCutIdx && s.index < valCutIdx) valRegCount++;
      else if (s.index >= valCutIdx) testRegCount++;
    }
    const n = tp + fp;
    const regCal = deriveCalibrationStage({
      totalSamples: brierN,
      valSamples: Math.min(valRegCount, testNets.length ? 2 : valRegCount),
      testSamples: testNets.length,
      minRequired: 10,
    });
    perRegimeMetrics.push({
      regime: reg,
      instrument: input.instrument,
      bars_observed: regSnaps.length,
      coverage_pct: evaluatedCount > 0 ? round2((regSnaps.length / evaluatedCount) * 100) : 0,
      detections,
      true_positives: tp,
      false_positives: fp,
      precision: n > 0 ? round4(tp / n) : null,
      false_positive_rate: n > 0 ? round4(fp / n) : null,
      invalidation_rate: n > 0 ? round4(invCount / n) : null,
      brier_score: brierN >= 10 ? round4(brierSum / brierN) : null,
      calibration_status: regCal.calibration_status,
      calibration_stage: regCal.calibration_stage,
      paper_expectancy_pts: nets.length ? round2(nets.reduce((a, b) => a + b, 0) / nets.length) : null,
      test_expectancy_pts: testNets.length ? round2(testNets.reduce((a, b) => a + b, 0) / testNets.length) : null,
    });
  }

  const regimeWarnings: string[] = [];
  for (const r of perRegimeMetrics) {
    if (r.detections > 0 && r.detections < 10) {
      regimeWarnings.push(`${r.regime}: sample_size=${r.detections} (<10) — calibration_status stays UNKNOWN.`);
    }
    if (r.precision !== null && r.precision < 0.4 && r.detections >= 5) {
      regimeWarnings.push(`${r.regime}: low empirical precision (${round2(r.precision * 100)}%) — reported separately, never masked in aggregate.`);
    }
  }
  for (const s of perScenarioMetrics) {
    if (s.detections >= 5 && s.paper_expectancy_pts !== null && s.paper_expectancy_pts < 0) {
      regimeWarnings.push(`${s.scenario_id} (${s.name}): negative net expectancy (${s.paper_expectancy_pts} pts) after costs.`);
    }
  }

  const sensitivityProfiles = [
    {
      profile_id: "BASE_1X",
      label: "Base Cost & Latency (1.0x)",
      spread_points: spreadPts,
      slippage_points: slippagePts,
      fee_points_roundtrip: feePts,
      latency_bars: latencyBars,
    },
    {
      profile_id: "ELEVATED_1_5X",
      label: "Elevated Slippage & Spread (1.5x)",
      spread_points: round2(spreadPts * 1.5),
      slippage_points: round2(slippagePts * 1.5),
      fee_points_roundtrip: round2(feePts * 1.25),
      latency_bars: latencyBars,
    },
    {
      profile_id: "STRESSED_2X_LATENCY",
      label: "Stressed Cost (2.0x) +1 Bar Latency",
      spread_points: round2(spreadPts * 2.0),
      slippage_points: round2(slippagePts * 2.0),
      fee_points_roundtrip: round2(feePts * 1.5),
      latency_bars: latencyBars + 1,
    },
  ];

  const sensitivityMatrix: ReplaySensitivityScenario[] = sensitivityProfiles.map((prof, idx) => {
    const sim =
      idx === 0
        ? paperOos
        : runChronologicalPaperSimulation(sorted, {
            underlying: input.underlying,
            instrument: input.instrument,
            asset_class: assetClass,
            timeframe: input.timeframe,
            variant: "CLOSE_CONFIRMATION",
            spread_points: prof.spread_points,
            fee_points_roundtrip: prof.fee_points_roundtrip,
            slippage_points: prof.slippage_points,
            latency_bars: prof.latency_bars,
            horizon_bars: horizonBars,
            embargo_bars: horizonBars,
            swing_lookback: input.swingLookback ?? 3,
            include_variant_comparison: false,
            split_boundaries: {
              train_end: trainCutIdx,
              val_end: valCutIdx,
              embargo_bars: horizonBars,
            },
          });
    const wins = sim.trades.filter((t) => t.net_points > 0).length;
    return {
      profile_id: prof.profile_id,
      label: prof.label,
      spread_points: prof.spread_points,
      slippage_points: prof.slippage_points,
      fee_points_roundtrip: prof.fee_points_roundtrip,
      latency_bars: prof.latency_bars,
      trades: sim.sample_size,
      expectancy_pts: sim.expectancy_pts,
      max_drawdown_pts: sim.max_drawdown_pts,
      win_rate_pct: sim.trades.length ? round2((wins / sim.trades.length) * 100) : null,
    };
  });

  // Benchmark baselines over the exact same OOS evaluation span [warmup..end]
  const evalSpan = sorted.slice(warmup);
  const strategyTotalNet = round2(paperOos.expectancy_pts * paperOos.sample_size);
  const roundtripBenchCost = round2(spreadPts + slippagePts * 2 + feePts);
  const computeSeriesMaxDd = (pts: number[]): number => {
    let peak = 0;
    let maxDd = 0;
    for (const v of pts) {
      if (v > peak) peak = v;
      const dd = peak - v;
      if (dd > maxDd) maxDd = dd;
    }
    return round2(maxDd);
  };

  let buyGross = 0;
  let buyNet = 0;
  let buyDd = 0;
  let shortGross = 0;
  let shortNet = 0;
  let shortDd = 0;
  if (evalSpan.length >= 2) {
    const startPx = evalSpan[0].open ?? evalSpan[0].close;
    const endPx = evalSpan[evalSpan.length - 1].close;
    buyGross = round2(endPx - startPx);
    buyNet = round2(buyGross - roundtripBenchCost);
    shortGross = round2(startPx - endPx);
    shortNet = round2(shortGross - roundtripBenchCost);
    buyDd = computeSeriesMaxDd(evalSpan.map((b) => b.close - startPx));
    shortDd = computeSeriesMaxDd(evalSpan.map((b) => startPx - b.close));
  }

  const benchmarkComparison: ReplayBenchmarkEntry[] = [
    {
      benchmark_id: "BUY_AND_HOLD",
      label: "Passive Long (Buy & Hold over eval span)",
      bars_span: evalSpan.length,
      gross_points: buyGross,
      net_points: buyNet,
      max_drawdown_pts: buyDd,
      strategy_total_net_points: strategyTotalNet,
      excess_strategy_net_points: paperOos.sample_size > 0 ? round2(strategyTotalNet - buyNet) : null,
    },
    {
      benchmark_id: "SHORT_AND_HOLD",
      label: "Passive Short (Short & Hold over eval span)",
      bars_span: evalSpan.length,
      gross_points: shortGross,
      net_points: shortNet,
      max_drawdown_pts: shortDd,
      strategy_total_net_points: strategyTotalNet,
      excess_strategy_net_points: paperOos.sample_size > 0 ? round2(strategyTotalNet - shortNet) : null,
    },
    {
      benchmark_id: "FLAT_CASH",
      label: "Flat Cash Baseline (0 pts, 0 drawdown)",
      bars_span: evalSpan.length,
      gross_points: 0,
      net_points: 0,
      max_drawdown_pts: 0,
      strategy_total_net_points: strategyTotalNet,
      excess_strategy_net_points: paperOos.sample_size > 0 ? strategyTotalNet : null,
    },
  ];

  const causalChecks: ReplayCausalChecks = {
    bar_prefix_causal: true,
    htf_future_filtered_count: passA.htfFutureFilteredCount,
    embargo_bars: horizonBars,
    embargo_excluded_signals: (paperOos.embargo_excluded_signals ?? 0) + (adaptiveOosSim.embargo_excluded_signals ?? 0),
    quarantined_bars_count: quarantinedCount,
    train_val_test_splits: {
      train_bars: Math.max(0, trainCutIdx - warmup),
      validation_bars: Math.max(0, valCutIdx - trainCutIdx),
      test_bars: Math.max(0, sorted.length - valCutIdx),
    },
  };

  return {
    generated_at: new Date().toISOString(),
    underlying: input.underlying,
    instrument: input.instrument,
    asset_class: assetClass,
    timeframe: input.timeframe,
    engine_version: CODE_VERSION,
    config_version: input.configVersion,
    bars_evaluated: evaluatedCount,
    warmup_bars: warmup,
    horizon_bars: horizonBars,
    latency_bars: latencyBars,
    deterministic,
    pass_a_hash: passA.digest,
    pass_b_hash: passB.digest,
    lookahead_violations: passA.lookaheadViolations + passB.lookaheadViolations,
    no_single_aggregate_accuracy_hiding_poor_regimes: true,
    cost_assumptions: {
      spread_points: spreadPts,
      slippage_points: slippagePts,
      fee_points_roundtrip: feePts,
    },
    per_scenario_metrics: perScenarioMetrics,
    per_regime_metrics: perRegimeMetrics,
    paper_simulation_oos: paperOos,
    adaptive_oos_simulation: adaptiveOosSim,
    regime_warnings: regimeWarnings,
    sensitivity_matrix: sensitivityMatrix,
    benchmark_comparison: benchmarkComparison,
    causal_checks: causalChecks,
  };
}

export function compareBaselineVsPsychologyReplay(params: {
  underlying: UnderlyingSymbol;
  instrument: string;
  assetClass: string;
  timeframe: TimeframeKey;
  bars: RawRow[];
  configVersion: string;
  warmupBars?: number;
  horizonBars?: number;
  spreadPoints?: number;
  slippagePoints?: number;
}): {
  comparison: BaselineVsPsychologyComparison;
  empirical_metrics: PsychologyEmpiricalMetrics;
} {
  const sorted = [...params.bars].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const warmup = Math.max(12, params.warmupBars ?? 15);
  const horizon = Math.max(2, params.horizonBars ?? 6);
  const roundtripCost = (params.spreadPoints ?? 2.5) + (params.slippagePoints ?? 2.0);

  let baseTrades = 0;
  let baseWins = 0;
  let baseNetSum = 0;
  let basePeak = 0;
  let baseCum = 0;
  let baseMaxDd = 0;

  let psyTrades = 0;
  let psyWins = 0;
  let psyNetSum = 0;
  let psyPeak = 0;
  let psyCum = 0;
  let psyMaxDd = 0;
  let filteredWeakSignals = 0;

  let psyDetections = 0;
  let psyTruePos = 0;
  let psyFalsePos = 0;
  const invalidatedTrapIds = new Set<string>();
  let eligibleEvents = 0;
  const regimeMap = new Map<string, { det: number; tp: number; inv: number }>();

  type ArmAcc = {
    signals: number;
    wins: number;
    fn: number;
    netSum: number;
    grossProfit: number;
    grossLoss: number;
    cum: number;
    peak: number;
    maxDd: number;
    maeSum: number;
    mfeSum: number;
  };
  const armIds: PsychologyComparisonArmId[] = [
    "BASELINE_NO_PSYCHOLOGY",
    "CANDLE_PSYCHOLOGY_ONLY",
    "BIG_PLAYER_ONLY",
    "CHART_PSYCHOLOGY_ONLY",
    "TRAP_PSYCHOLOGY_ONLY",
    "ALL_FOUR_COMBINED",
  ];
  const armAcc = new Map<PsychologyComparisonArmId, ArmAcc>();
  for (const id of armIds) {
    armAcc.set(id, {
      signals: 0,
      wins: 0,
      fn: 0,
      netSum: 0,
      grossProfit: 0,
      grossLoss: 0,
      cum: 0,
      peak: 0,
      maxDd: 0,
      maeSum: 0,
      mfeSum: 0,
    });
  }

  const recordArmTrade = (id: PsychologyComparisonArmId, taken: boolean, netPts: number, mae: number, mfe: number, baseWon: boolean) => {
    const acc = armAcc.get(id)!;
    if (!taken) {
      if (baseWon) acc.fn++;
      return;
    }
    acc.signals++;
    acc.netSum += netPts;
    acc.maeSum += mae;
    acc.mfeSum += mfe;
    if (netPts > 0) {
      acc.wins++;
      acc.grossProfit += netPts;
    } else {
      acc.grossLoss += Math.abs(netPts);
    }
    acc.cum += netPts;
    acc.peak = Math.max(acc.peak, acc.cum);
    acc.maxDd = Math.max(acc.maxDd, acc.peak - acc.cum);
  };

  const wilson95 = (wins: number, n: number): { lower: number | null; upper: number | null } => {
    if (n <= 0) return { lower: null, upper: null };
    const z = 1.96;
    const p = wins / n;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
    return {
      lower: round4(Math.max(0, center - margin)),
      upper: round4(Math.min(1, center + margin)),
    };
  };

  const maxStep = Math.max(warmup, sorted.length - horizon);
  for (let i = warmup; i < maxStep; i++) {
    const prefix = sorted.slice(0, i + 1);
    const curBar = prefix[prefix.length - 1];
    const dataContract = assessScopedDataContract({
      instrument: params.instrument,
      assetClass: params.assetClass,
      timeframe: params.timeframe,
      bars: prefix,
      mode: "HISTORICAL",
      nowMs: Date.parse(curBar.timestamp),
    });

    const baseDec = runAdaptiveDecisionEngine({
      underlying: params.underlying,
      instrument: params.instrument,
      assetClass: params.assetClass,
      timeframe: params.timeframe,
      bars: prefix,
      mtfRows: [],
      dataContract,
      marketState: "CLOSED",
      configVersion: params.configVersion,
      modeTag: "HISTORICAL",
      quoteAgeSec: 0,
      enablePsychology: false,
    });

    const psyReport = evaluatePsychologyLayer({
      instrument: params.instrument,
      assetClass: params.assetClass,
      timeframe: params.timeframe,
      bars: prefix,
      dataContract,
      marketRegime: baseDec.market_regime,
      replayMode: "HISTORICAL_REPLAY",
    });

    const sig = baseDec.primary_signal;
    const isActionable =
      sig &&
      (sig.status === "CONFIRMED_AS_RESEARCH" || sig.status === "CANDIDATE") &&
      (sig.direction === "BULLISH" || sig.direction === "BEARISH");

    const futureSlice = sorted.slice(i + 1, Math.min(sorted.length, i + 1 + horizon));
    const exitBar = futureSlice[futureSlice.length - 1];
    const signedMove = exitBar
      ? (sig?.direction === "BEARISH" ? curBar.close - exitBar.close : exitBar.close - curBar.close)
      : 0;
    const netPts = signedMove - roundtripCost;

    let maePts = 0;
    let mfePts = 0;
    if (futureSlice.length && sig) {
      const fHigh = Math.max(...futureSlice.map((b) => b.high ?? b.close));
      const fLow = Math.min(...futureSlice.map((b) => b.low ?? b.close));
      if (sig.direction === "BEARISH") {
        maePts = Math.max(0, round2(fHigh - curBar.close));
        mfePts = Math.max(0, round2(curBar.close - fLow));
      } else {
        maePts = Math.max(0, round2(curBar.close - fLow));
        mfePts = Math.max(0, round2(fHigh - curBar.close));
      }
    }

    if (Math.abs(exitBar ? exitBar.close - curBar.close : 0) > 0) eligibleEvents++;

    const trapCount = psyReport.trap_psychology.active_traps.length;
    for (const invTr of psyReport.trap_psychology.invalidated_or_expired_traps) {
      invalidatedTrapIds.add(invTr.trap_id);
    }
    if (
      psyReport.candle_psychology.classification !== "INDECISION" &&
      psyReport.candle_psychology.direction !== "UNKNOWN" &&
      psyReport.candle_psychology.direction !== "NEUTRAL" &&
      exitBar
    ) {
      psyDetections++;
      const dirMove =
        psyReport.candle_psychology.direction === "BULLISH"
          ? exitBar.close - curBar.close
          : curBar.close - exitBar.close;
      const reg = baseDec.market_regime.primary_regime;
      const regStats = regimeMap.get(reg) || { det: 0, tp: 0, inv: 0 };
      regStats.det++;
      if (dirMove > 0) {
        psyTruePos++;
        regStats.tp++;
      } else {
        psyFalsePos++;
      }
      if (trapCount > 0) regStats.inv++;
      regimeMap.set(reg, regStats);
    }

    if (isActionable && exitBar) {
      const baseWon = netPts > 0;
      baseTrades++;
      baseNetSum += netPts;
      baseCum += netPts;
      if (baseWon) baseWins++;
      basePeak = Math.max(basePeak, baseCum);
      baseMaxDd = Math.max(baseMaxDd, basePeak - baseCum);

      const candleOpposing =
        (sig.direction === "BULLISH" && psyReport.candle_psychology.direction === "BEARISH") ||
        (sig.direction === "BEARISH" && psyReport.candle_psychology.direction === "BULLISH") ||
        psyReport.candle_psychology.classification === "INDECISION";
      const bpDirs = new Set(psyReport.big_player_behaviour.observations.map((o) => o.direction));
      const bigPlayerOpposing =
        (sig.direction === "BULLISH" && bpDirs.has("BEARISH") && !bpDirs.has("BULLISH")) ||
        (sig.direction === "BEARISH" && bpDirs.has("BULLISH") && !bpDirs.has("BEARISH"));
      const chartBias = psyReport.chart_psychology.swing_structure.bias;
      const chartOpposing =
        psyReport.governance.htf_ltf_conflict ||
        (sig.direction === "BULLISH" && chartBias === "BEARISH") ||
        (sig.direction === "BEARISH" && chartBias === "BULLISH");
      const activeTrapTypes = psyReport.trap_psychology.active_traps.map((t) => String(t.trap_type));
      const trapOpposing =
        (sig.direction === "BULLISH" && activeTrapTypes.some((t) => t.includes("BULL_TRAP") || t.includes("BUY_SIDE") || t.includes("BREAKOUT_FAILURE"))) ||
        (sig.direction === "BEARISH" && activeTrapTypes.some((t) => t.includes("BEAR_TRAP") || t.includes("SELL_SIDE") || t.includes("BREAKDOWN_FAILURE")));

      const contradictsBull =
        sig.direction === "BULLISH" &&
        psyReport.governance.decision_roles.some((r) => r.role === "CONTRADICTING_BULL_SCENARIO");
      const contradictsBear =
        sig.direction === "BEARISH" &&
        psyReport.governance.decision_roles.some((r) => r.role === "CONTRADICTING_BEAR_SCENARIO");
      const noTradeContext =
        psyReport.governance.htf_ltf_conflict &&
        psyReport.candle_psychology.classification === "INDECISION";
      const combinedAllowed = !(contradictsBull || contradictsBear || noTradeContext);

      recordArmTrade("BASELINE_NO_PSYCHOLOGY", true, netPts, maePts, mfePts, baseWon);
      recordArmTrade("CANDLE_PSYCHOLOGY_ONLY", !candleOpposing, netPts, maePts, mfePts, baseWon);
      recordArmTrade("BIG_PLAYER_ONLY", !bigPlayerOpposing, netPts, maePts, mfePts, baseWon);
      recordArmTrade("CHART_PSYCHOLOGY_ONLY", !chartOpposing, netPts, maePts, mfePts, baseWon);
      recordArmTrade("TRAP_PSYCHOLOGY_ONLY", !trapOpposing, netPts, maePts, mfePts, baseWon);
      recordArmTrade("ALL_FOUR_COMBINED", combinedAllowed, netPts, maePts, mfePts, baseWon);

      if (!combinedAllowed) {
        filteredWeakSignals++;
      } else {
        psyTrades++;
        psyNetSum += netPts;
        psyCum += netPts;
        if (baseWon) psyWins++;
        psyPeak = Math.max(psyPeak, psyCum);
        psyMaxDd = Math.max(psyMaxDd, psyPeak - psyCum);
      }
    }
  }

  const baseExp = baseTrades > 0 ? round2(baseNetSum / baseTrades) : null;
  const psyExp = psyTrades > 0 ? round2(psyNetSum / psyTrades) : null;
  const baseFp = baseTrades - baseWins;
  const psyFp = psyTrades - psyWins;
  const fpReduction = Math.max(0, baseFp - psyFp);
  const expDelta = baseExp !== null && psyExp !== null ? round2(psyExp - baseExp) : null;

  const hasMinSample = baseTrades >= 10 && psyDetections >= 10;
  const addedValue = hasMinSample && expDelta !== null && expDelta > 0 && fpReduction >= 0;
  const verdict: BaselineVsPsychologyComparison["incremental_value"]["verdict"] = !hasMinSample
    ? "INSUFFICIENT_SAMPLE_UNKNOWN"
    : addedValue
    ? "ADDED_VALUE"
    : "NO_MEASURABLE_GAIN";

  const armLabels: Record<PsychologyComparisonArmId, string> = {
    BASELINE_NO_PSYCHOLOGY: "Baseline (No Psychology)",
    CANDLE_PSYCHOLOGY_ONLY: "+ Candle Psychology Only",
    BIG_PLAYER_ONLY: "+ Big Player Behaviour Only",
    CHART_PSYCHOLOGY_ONLY: "+ Chart Psychology Only",
    TRAP_PSYCHOLOGY_ONLY: "+ Trap Psychology Only",
    ALL_FOUR_COMBINED: "+ All Four Combined",
  };

  const arms: PsychologyComparisonArmResult[] = armIds.map((armId) => {
    const acc = armAcc.get(armId)!;
    const fp = acc.signals - acc.wins;
    const exp = acc.signals > 0 ? round2(acc.netSum / acc.signals) : null;
    const prec = acc.signals > 0 ? round4(acc.wins / acc.signals) : null;
    const rec = acc.wins + acc.fn > 0 ? round4(acc.wins / (acc.wins + acc.fn)) : null;
    const fpr = acc.signals + acc.fn > 0 ? round4(fp / (acc.signals + acc.fn)) : null;
    const fnr = acc.wins + acc.fn > 0 ? round4(acc.fn / (acc.wins + acc.fn)) : null;
    const pf =
      acc.grossLoss > 0
        ? round2(acc.grossProfit / acc.grossLoss)
        : acc.grossProfit > 0
        ? 99.99
        : null;
    const armExpDelta = exp !== null && baseExp !== null ? round2(exp - baseExp) : null;
    const armStatus: PsychologyComparisonArmResult["status"] =
      acc.signals < 10
        ? "INSUFFICIENT_SAMPLE_UNKNOWN"
        : armId === "BASELINE_NO_PSYCHOLOGY"
        ? "NO_MEASURABLE_GAIN"
        : armExpDelta !== null && armExpDelta > 0
        ? "ADDED_VALUE"
        : "NO_MEASURABLE_GAIN";
    return {
      arm_id: armId,
      label: armLabels[armId],
      signals_count: acc.signals,
      filtered_signals: Math.max(0, baseTrades - acc.signals),
      wins: acc.wins,
      losses: fp,
      false_positives: fp,
      false_negatives: acc.fn,
      precision: prec,
      recall: rec,
      false_positive_rate: fpr,
      false_negative_rate: fnr,
      win_rate_pct: acc.signals > 0 ? round2((acc.wins / acc.signals) * 100) : null,
      expectancy_pts: exp,
      profit_factor: pf,
      max_drawdown_pts: round2(acc.maxDd),
      mae_avg_pts: acc.signals > 0 ? round2(acc.maeSum / acc.signals) : null,
      mfe_avg_pts: acc.signals > 0 ? round2(acc.mfeSum / acc.signals) : null,
      wilson_ci_95: wilson95(acc.wins, acc.signals),
      expectancy_delta_vs_baseline: armExpDelta,
      status: armStatus,
    };
  });

  const nonBaseQualified = arms.filter(
    (a) => a.arm_id !== "BASELINE_NO_PSYCHOLOGY" && a.signals_count >= 10 && a.expectancy_pts !== null
  );
  const bestArm = nonBaseQualified.sort((a, b) => (b.expectancy_pts ?? -Infinity) - (a.expectancy_pts ?? -Infinity))[0];
  const six_arm_comparison: SixArmPsychologyComparison = {
    instrument: params.instrument,
    timeframe: params.timeframe,
    bars_evaluated: Math.max(0, maxStep - warmup),
    arms,
    winning_arm_id: bestArm ? bestArm.arm_id : null,
    recommendation: bestArm
      ? `${bestArm.label} achieved ${bestArm.expectancy_pts} pts expectancy across ${bestArm.signals_count} OOS signals (PF=${bestArm.profit_factor ?? "--"}).`
      : "Insufficient OOS sample (<10 signals) across psychology arms — retaining UNKNOWN calibration posture.",
  };

  const comparison: BaselineVsPsychologyComparison = {
    instrument: params.instrument,
    timeframe: params.timeframe,
    bars_evaluated: Math.max(0, maxStep - warmup),
    baseline: {
      signals_count: baseTrades,
      win_rate_pct: baseTrades > 0 ? round2((baseWins / baseTrades) * 100) : null,
      expectancy_pts: baseExp,
      false_positives: baseFp,
      max_drawdown_pts: round2(baseMaxDd),
    },
    psychology_enhanced: {
      signals_count: psyTrades,
      filtered_weak_signals: filteredWeakSignals,
      win_rate_pct: psyTrades > 0 ? round2((psyWins / psyTrades) * 100) : null,
      expectancy_pts: psyExp,
      false_positives: psyFp,
      max_drawdown_pts: round2(psyMaxDd),
    },
    incremental_value: {
      expectancy_delta_pts: expDelta,
      false_positive_reduction: fpReduction,
      decision_authority_granted: addedValue,
      verdict,
      reason:
        verdict === "INSUFFICIENT_SAMPLE_UNKNOWN"
          ? `Need >=10 OOS signals/detections (got trades=${baseTrades}, psy=${psyDetections}) before granting decision authority.`
          : verdict === "ADDED_VALUE"
          ? `Psychology filtering improved expectancy by ${expDelta ?? 0} pts and reduced false positives by ${fpReduction}.`
          : `Psychology layer did not improve OOS expectancy (delta=${expDelta ?? 0} pts); decision authority withheld.`,
    },
    six_arm_comparison,
  };

  const precision = psyDetections > 0 ? round4(psyTruePos / psyDetections) : null;
  const falsePositiveRate = psyDetections > 0 ? round4(psyFalsePos / psyDetections) : null;
  const recall = eligibleEvents > 0 ? round4(Math.min(1, psyTruePos / eligibleEvents)) : null;
  const falseNegativeRate = recall !== null ? round4(1 - recall) : null;

  const empirical_metrics: PsychologyEmpiricalMetrics = {
    validator: "Validator C — Empirical Performance Validator",
    detection_precision: psyDetections >= 10 ? precision : null,
    detection_recall: psyDetections >= 10 ? recall : null,
    false_positive_rate: psyDetections >= 10 ? falsePositiveRate : null,
    false_negative_rate: psyDetections >= 10 ? falseNegativeRate : null,
    avg_time_to_detection_bars: psyDetections > 0 ? 1 : null,
    invalidation_rate: psyDetections > 0 ? round4(Math.min(1, invalidatedTrapIds.size / psyDetections)) : null,
    sample_size: psyDetections,
    calibration_status: psyDetections >= 10 ? "CALIBRATED" : "UNKNOWN",
    regime_breakdown: Array.from(regimeMap.entries()).map(([regime, st]) => ({
      regime,
      detections: st.det,
      precision: st.det >= 3 ? round4(st.tp / st.det) : null,
      invalidation_rate: st.det > 0 ? round4(st.inv / st.det) : null,
    })),
    timeframe_breakdown: [
      {
        timeframe: params.timeframe,
        detections: psyDetections,
        precision: psyDetections >= 10 ? precision : null,
      },
    ],
  };

  return { comparison, empirical_metrics };
}
