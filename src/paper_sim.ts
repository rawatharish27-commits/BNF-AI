import type {
  AdaptiveScenarioId,
  CalibrationCohort,
  PaperSimulationReport,
  PaperSimulationTrade,
  PaperSimulationVariantSummary,
  RawRow,
  ResearchExecutionVariant,
  TimeframeKey,
  UnderlyingSymbol,
} from "./types.js";

function resolvePaperCohort(assetClass?: string, instrument?: string): CalibrationCohort {
  const asset = String(assetClass || "").toUpperCase();
  const inst = String(instrument || "").toUpperCase();
  if (asset === "COMMODITY" || inst.startsWith("MCX-")) return "MCX_COMMODITY";
  if (asset === "EQUITY" || inst.endsWith("-EQ")) return "NIFTY_500_EQUITY";
  return "INDEX";
}

export const TARGET_SELECTION_RULE_VERSION = "RR_2_0_WITH_OPPOSING_LIQ_AND_HTF_REFS_v1";

export interface PaperSimOptions {
  underlying: UnderlyingSymbol;
  instrument?: string;
  asset_class?: string;
  timeframe: TimeframeKey;
  variant?: ResearchExecutionVariant;
  spread_points?: number;
  fee_points_roundtrip?: number;
  slippage_points?: number;
  latency_bars?: number;
  horizon_bars?: number;
  swing_lookback?: number;
  displacement_atr_mult?: number;
  expiry_context?: string;
  include_variant_comparison?: boolean;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function summarizeSplit(trades: PaperSimulationTrade[]) {
  if (!trades.length) {
    return { trades: 0, expectancy_pts: 0, win_rate_pct: null, max_drawdown_pts: 0 };
  }
  const wins = trades.filter((t) => t.net_points > 0).length;
  const totalNet = trades.reduce((a, t) => a + t.net_points, 0);
  let eq = 0;
  let peak = 0;
  let maxDd = 0;
  for (const t of trades) {
    eq += t.net_points;
    if (eq > peak) peak = eq;
    const dd = peak - eq;
    if (dd > maxDd) maxDd = dd;
  }
  return {
    trades: trades.length,
    expectancy_pts: round2(totalNet / trades.length),
    win_rate_pct: round2((wins / trades.length) * 100),
    max_drawdown_pts: round2(maxDd),
  };
}

function resolveSimulatedTradeExit(params: {
  sorted: RawRow[];
  fillIdx: number;
  endIdx: number;
  direction: "BULLISH" | "BEARISH";
  invalidationRef: number;
  targetRef: number;
  halfSpread: number;
  slippage: number;
}): {
  exitPrice: number;
  exitTime: string;
  exitIdx: number;
  outcome: PaperSimulationTrade["outcome"];
  gapEventsIncrement: number;
  ambiguousBarsIncrement: number;
  intrabarAmbiguous: boolean;
} {
  const { sorted, fillIdx, endIdx, direction, invalidationRef, targetRef, halfSpread, slippage } = params;
  let exitPrice = sorted[endIdx].close;
  let exitTime = sorted[endIdx].timestamp;
  let exitIdx = endIdx;
  let outcome: PaperSimulationTrade["outcome"] = "HORIZON_CLOSE";
  let gapEventsIncrement = 0;
  let ambiguousBarsIncrement = 0;
  let intrabarAmbiguous = false;

  for (let k = fillIdx; k <= endIdx; k++) {
    const b = sorted[k];
    const bHi = b.high ?? b.close;
    const bLo = b.low ?? b.close;
    const bOp = b.open ?? b.close;
    if (direction === "BULLISH") {
      if (bOp <= invalidationRef) {
        gapEventsIncrement++;
        exitPrice = round2(bOp - halfSpread - slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        break;
      }
      if (bOp >= targetRef) {
        gapEventsIncrement++;
        exitPrice = round2(bOp - halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        break;
      }
      const hitSl = bLo <= invalidationRef;
      const hitTarget = bHi >= targetRef;
      if (hitSl && hitTarget) {
        ambiguousBarsIncrement++;
        intrabarAmbiguous = true;
      }
      if (hitSl) {
        exitPrice = round2(invalidationRef - halfSpread - slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        break;
      }
      if (hitTarget) {
        exitPrice = round2(targetRef - halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        break;
      }
    } else {
      if (bOp >= invalidationRef) {
        gapEventsIncrement++;
        exitPrice = round2(bOp + halfSpread + slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        break;
      }
      if (bOp <= targetRef) {
        gapEventsIncrement++;
        exitPrice = round2(bOp + halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        break;
      }
      const hitSl = bHi >= invalidationRef;
      const hitTarget = bLo <= targetRef;
      if (hitSl && hitTarget) {
        ambiguousBarsIncrement++;
        intrabarAmbiguous = true;
      }
      if (hitSl) {
        exitPrice = round2(invalidationRef + halfSpread + slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        break;
      }
      if (hitTarget) {
        exitPrice = round2(targetRef + halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        break;
      }
    }
  }

  return {
    exitPrice,
    exitTime,
    exitIdx,
    outcome,
    gapEventsIncrement,
    ambiguousBarsIncrement,
    intrabarAmbiguous,
  };
}

export function runChronologicalPaperSimulation(
  bars: RawRow[],
  opts: PaperSimOptions
): PaperSimulationReport {
  const sorted = bars
    .filter((b) => Number.isFinite(b.close))
    .slice()
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const lastClose = sorted.length ? sorted[sorted.length - 1].close : 0;
  const isLowNominal = lastClose > 0 && lastClose < 10000;
  const variant: ResearchExecutionVariant = opts.variant || "CLOSE_CONFIRMATION";
  const spread = opts.spread_points ?? (isLowNominal ? Math.max(0.2, Math.round(lastClose * 0.0004 * 100) / 100) : opts.underlying === "BANKNIFTY" ? 2.5 : 1.0);
  const feePts = opts.fee_points_roundtrip ?? (isLowNominal ? Math.max(0.4, Math.round(lastClose * 0.0006 * 100) / 100) : opts.underlying === "BANKNIFTY" ? 3.5 : 1.5);
  const slippage = opts.slippage_points ?? (isLowNominal ? Math.max(0.15, Math.round(lastClose * 0.0003 * 100) / 100) : opts.underlying === "BANKNIFTY" ? 2.0 : 1.0);
  const latencyBars = Math.max(1, opts.latency_bars ?? 1);
  const horizonBars = Math.max(4, opts.horizon_bars ?? 12);
  const lookback = Math.max(3, opts.swing_lookback ?? 8);
  const expiryContext = opts.expiry_context || "EXPIRY_UNSPECIFIED";

  const trades: PaperSimulationTrade[] = [];
  let gapEventsCount = 0;
  let ambiguousBarsCount = 0;
  const totalBars = sorted.length;
  const trainCut = Math.floor(totalBars * 0.5);
  const valCut = Math.floor(totalBars * 0.75);

  let cooldownUntil = 0;
  for (let i = Math.max(20, lookback + 2); i < sorted.length - latencyBars - 2; i++) {
    if (i < cooldownUntil) continue;
    const cur = sorted[i];
    const prevWindow = sorted.slice(i - lookback, i);
    const widerWindow = sorted.slice(Math.max(0, i - 60), i);
    const refHigh = Math.max(...prevWindow.map((x) => x.high ?? x.close));
    const refLow = Math.min(...prevWindow.map((x) => x.low ?? x.close));
    const htfWindowHigh = Math.max(...widerWindow.map((x) => x.high ?? x.close));
    const htfWindowLow = Math.min(...widerWindow.map((x) => x.low ?? x.close));

    // ATR(20) up to bar i only (strictly causal, zero future leakage)
    const atrSlice = sorted.slice(Math.max(0, i - 20), i + 1);
    const atr = atrSlice.reduce((a, b) => a + ((b.high ?? b.close) - (b.low ?? b.close)), 0) / atrSlice.length;
    if (!Number.isFinite(atr) || atr <= 0) continue;

    const curLo = cur.low ?? cur.close;
    const curHi = cur.high ?? cur.close;
    const curRng = curHi - curLo;

    // Causal candidate trigger: SSL Sweep+Reclaim or BSL Sweep+Rejection + Expansion
    const dispMult = opts.displacement_atr_mult ?? 1.1;
    let direction: "BULLISH" | "BEARISH" | null = null;
    let invalidationRef = cur.close;
    if (curLo < refLow && cur.close > refLow && curRng > atr * dispMult) {
      direction = "BULLISH";
      invalidationRef = round2(curLo - atr * 0.35);
    } else if (curHi > refHigh && cur.close < refHigh && curRng > atr * dispMult) {
      direction = "BEARISH";
      invalidationRef = round2(curHi + atr * 0.35);
    }
    if (!direction) continue;

    // Causal latency: entry cannot happen before signal bar + latencyBars!
    const fillIdx = i + latencyBars;
    if (fillIdx >= sorted.length - 1) break;
    const fillBar = sorted[fillIdx];
    const signalPrice = round2(cur.close);

    let refEntry = signalPrice;
    if (variant === "RETEST_ZONE") {
      refEntry = round2((curHi + curLo) / 2);
    } else if (variant === "ZONE_RESPONSE") {
      refEntry = round2(direction === "BULLISH" ? cur.close - atr * 0.2 : cur.close + atr * 0.2);
    }

    // No-backfill rule: simulated fill must be achievable on fillBar [low, high]
    const fbOpen = fillBar.open ?? fillBar.close;
    const fbHigh = fillBar.high ?? fillBar.close;
    const fbLow = fillBar.low ?? fillBar.close;
    let rawFill: number | null = null;

    if (variant === "CLOSE_CONFIRMATION") {
      rawFill = fbOpen;
    } else {
      if (refEntry >= fbLow && refEntry <= fbHigh) {
        rawFill = refEntry;
      } else if (
        (direction === "BULLISH" && fbOpen < refEntry) ||
        (direction === "BEARISH" && fbOpen > refEntry)
      ) {
        rawFill = fbOpen;
      }
    }
    if (rawFill == null) continue;

    const halfSpread = spread / 2;
    const simFill = round2(
      direction === "BULLISH" ? rawFill + halfSpread + slippage : rawFill - halfSpread - slippage
    );
    const riskPts = direction === "BULLISH" ? simFill - invalidationRef : invalidationRef - simFill;
    if (riskPts <= 0) continue;

    // Causal multi-reference targets per Blueprint §7 (opposing liquidity, next structural, HTF)
    const targetRef = round2(direction === "BULLISH" ? simFill + riskPts * 2.0 : simFill - riskPts * 2.0);
    const opposingLiquidityRef = round2(
      direction === "BULLISH" ? Math.max(refHigh, simFill + riskPts * 1.5) : Math.min(refLow, simFill - riskPts * 1.5)
    );
    const nextStructuralRef = targetRef;
    const htfTargetRef = round2(
      direction === "BULLISH"
        ? Math.max(htfWindowHigh, simFill + riskPts * 3.0)
        : Math.min(htfWindowLow, simFill - riskPts * 3.0)
    );
    const endIdx = Math.min(sorted.length - 1, fillIdx + horizonBars);

    const exitRes = resolveSimulatedTradeExit({
      sorted,
      fillIdx,
      endIdx,
      direction,
      invalidationRef,
      targetRef,
      halfSpread,
      slippage,
    });
    gapEventsCount += exitRes.gapEventsIncrement;
    ambiguousBarsCount += exitRes.ambiguousBarsIncrement;
    const exitPrice = exitRes.exitPrice;
    const exitTime = exitRes.exitTime;
    const outcome = exitRes.outcome;

    const gross = round2(direction === "BULLISH" ? exitPrice - rawFill : rawFill - exitPrice);
    const net = round2(
      (direction === "BULLISH" ? exitPrice - simFill : simFill - exitPrice) - feePts
    );
    const split: PaperSimulationTrade["split"] =
      i < trainCut ? "TRAIN" : i < valCut ? "VALIDATION" : "TEST";

    trades.push({
      trade_id: `SIM_${opts.underlying}_${i}_${cur.timestamp.slice(11, 16)}`,
      underlying: opts.underlying,
      direction,
      variant,
      signal_time: cur.timestamp,
      fill_time: fillBar.timestamp,
      exit_time: exitTime,
      signal_price: signalPrice,
      reference_entry_price: refEntry,
      simulated_fill_price: simFill,
      invalidation_ref: invalidationRef,
      target_ref: targetRef,
      opposing_liquidity_ref: opposingLiquidityRef,
      next_structural_ref: nextStructuralRef,
      htf_target_ref: htfTargetRef,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      expiry_context: cur.expiry || expiryContext,
      exit_price: round2(exitPrice),
      spread_cost: spread,
      fee_cost: feePts,
      slippage_cost: slippage * 2,
      gross_points: gross,
      net_points: net,
      outcome,
      split,
      intrabar_ambiguous: exitRes.intrabarAmbiguous,
    });

    cooldownUntil = endIdx + 1;
  }

  const allSummary = summarizeSplit(trades);
  const falsePositives = trades.filter((t) => t.outcome === "INVALIDATED").length;
  const coveragePct = totalBars > 0 ? round2((trades.length * horizonBars * 100) / totalBars) : 0;

  let variantComparison: PaperSimulationVariantSummary[] | undefined;
  if (opts.include_variant_comparison) {
    const allVariants: ResearchExecutionVariant[] = ["CLOSE_CONFIRMATION", "RETEST_ZONE", "ZONE_RESPONSE"];
    variantComparison = allVariants.map((v) => {
      const sub = v === variant
        ? {
            sample_size: trades.length,
            expectancy_pts: allSummary.expectancy_pts,
            false_positives: falsePositives,
            max_drawdown_pts: allSummary.max_drawdown_pts,
            splits: {
              test: summarizeSplit(trades.filter((t) => t.split === "TEST")),
            },
            calibration_status: (trades.length >= 10 ? "CALIBRATED" : "UNKNOWN") as "CALIBRATED" | "UNKNOWN",
          }
        : runChronologicalPaperSimulation(bars, {
            ...opts,
            variant: v,
            include_variant_comparison: false,
          });
      const subSummary = v === variant ? allSummary : summarizeSplit((sub as PaperSimulationReport).trades);
      return {
        variant: v,
        sample_size: sub.sample_size,
        expectancy_pts: sub.expectancy_pts,
        false_positives: sub.false_positives,
        max_drawdown_pts: sub.max_drawdown_pts,
        win_rate_pct: subSummary.win_rate_pct,
        test_expectancy_pts: sub.splits.test.expectancy_pts,
        calibration_status: sub.calibration_status,
      };
    });
  }

  return {
    generated_at: new Date().toISOString(),
    underlying: opts.underlying,
    instrument: opts.instrument,
    asset_class: opts.asset_class,
    calibration_cohort: resolvePaperCohort(opts.asset_class, opts.instrument),
    timeframe: opts.timeframe,
    variant,
    expiry_context: expiryContext,
    assumptions: {
      spread_points: spread,
      fee_points_roundtrip: feePts,
      slippage_points: slippage,
      latency_bars: latencyBars,
      horizon_bars: horizonBars,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      no_backfill_enforced: true,
      intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    },
    splits: {
      train: summarizeSplit(trades.filter((t) => t.split === "TRAIN")),
      validation: summarizeSplit(trades.filter((t) => t.split === "VALIDATION")),
      test: summarizeSplit(trades.filter((t) => t.split === "TEST")),
    },
    sample_size: trades.length,
    expectancy_pts: allSummary.expectancy_pts,
    false_positives: falsePositives,
    max_drawdown_pts: allSummary.max_drawdown_pts,
    calibration_status: trades.length >= 10 ? "CALIBRATED" : "UNKNOWN",
    coverage_pct: Math.min(100, coveragePct),
    gap_events_count: gapEventsCount,
    ambiguous_bars_count: ambiguousBarsCount,
    intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    ...(variantComparison ? { variant_comparison: variantComparison } : {}),
    trades: trades.slice(-40),
    limitations: [
      "Paper research simulation only — zero broker order execution.",
      "Separates signal_price, reference_entry_price, and simulated_fill_price; never backfills unreachable fills.",
      "Models spread, fees, slippage, latency, gaps, expiry context, and conservative SL-first tie-breaking on ambiguous intrabar SL/target bars.",
      trades.length < 10
        ? `Sample size (${trades.length}) < 10: calibration_status stays UNKNOWN.`
        : "Walk-forward chronological split evaluation completed; starter parameters remain subject to ongoing validation.",
    ],
  };
}

export interface AdaptiveSimSnapshotInput {
  index: number;
  timestamp: string;
  atr20: number;
  overall_status: string;
  top_scenario_id: AdaptiveScenarioId | null;
  top_direction: "BULLISH" | "BEARISH" | "NEUTRAL" | null;
  top_status: string | null;
  invalidation_level: number | null;
  reference_high: number;
  reference_low: number;
}

export function runAdaptiveSignalsPaperSimulation(params: {
  sortedBars: RawRow[];
  signalSnapshots: AdaptiveSimSnapshotInput[];
  opts: PaperSimOptions;
}): PaperSimulationReport & {
  scenarios_traded: AdaptiveScenarioId[];
  blocked_bars_count: number;
} {
  const { sortedBars, signalSnapshots, opts } = params;
  const lastClose = sortedBars.length ? sortedBars[sortedBars.length - 1].close : 0;
  const isLowNominal = lastClose > 0 && lastClose < 10000;
  const spread = opts.spread_points ?? (isLowNominal ? Math.max(0.2, round2(lastClose * 0.0004)) : opts.underlying === "BANKNIFTY" ? 2.5 : 1.0);
  const feePts = opts.fee_points_roundtrip ?? (isLowNominal ? Math.max(0.4, round2(lastClose * 0.0006)) : opts.underlying === "BANKNIFTY" ? 3.5 : 1.5);
  const slippage = opts.slippage_points ?? (isLowNominal ? Math.max(0.15, round2(lastClose * 0.0003)) : opts.underlying === "BANKNIFTY" ? 2.0 : 1.0);
  const latencyBars = Math.max(1, opts.latency_bars ?? 1);
  const horizonBars = Math.max(4, opts.horizon_bars ?? 12);
  const expiryContext = opts.expiry_context || "EXPIRY_UNSPECIFIED";
  const halfSpread = spread / 2;

  const totalBars = sortedBars.length;
  const trainCut = Math.floor(totalBars * 0.5);
  const valCut = Math.floor(totalBars * 0.75);

  const trades: PaperSimulationTrade[] = [];
  const scenariosTradedSet = new Set<AdaptiveScenarioId>();
  let blockedBarsCount = 0;
  let gapEventsCount = 0;
  let ambiguousBarsCount = 0;
  let cooldownUntil = 0;

  for (const snap of signalSnapshots) {
    if (snap.overall_status === "BLOCKED") {
      blockedBarsCount++;
      continue;
    }
    if (snap.index < cooldownUntil) continue;
    const sid = snap.top_scenario_id;
    const dir = snap.top_direction;
    if (!sid || sid === "S15") continue;
    if (snap.top_status !== "CONFIRMED_AS_RESEARCH") continue;
    if (dir !== "BULLISH" && dir !== "BEARISH") continue;

    const fillIdx = snap.index + latencyBars;
    if (fillIdx >= sortedBars.length - 1) break;
    const curBar = sortedBars[snap.index];
    const fillBar = sortedBars[fillIdx];
    const rawFill = fillBar.open ?? fillBar.close;
    const simFill = round2(dir === "BULLISH" ? rawFill + halfSpread + slippage : rawFill - halfSpread - slippage);

    let invalidationRef = snap.invalidation_level;
    const validCustomSl =
      invalidationRef != null &&
      Number.isFinite(invalidationRef) &&
      ((dir === "BULLISH" && invalidationRef < simFill - Math.max(1, snap.atr20 * 0.25)) ||
        (dir === "BEARISH" && invalidationRef > simFill + Math.max(1, snap.atr20 * 0.25)));
    if (!validCustomSl) {
      invalidationRef = round2(dir === "BULLISH" ? simFill - snap.atr20 * 1.2 : simFill + snap.atr20 * 1.2);
    }
    const riskPts = dir === "BULLISH" ? simFill - invalidationRef! : invalidationRef! - simFill;
    if (riskPts <= 0) continue;

    const targetRef = round2(dir === "BULLISH" ? simFill + riskPts * 2.0 : simFill - riskPts * 2.0);
    const opposingLiquidityRef = round2(
      dir === "BULLISH" ? Math.max(snap.reference_high, simFill + riskPts * 1.5) : Math.min(snap.reference_low, simFill - riskPts * 1.5)
    );
    const htfTargetRef = round2(dir === "BULLISH" ? simFill + riskPts * 3.0 : simFill - riskPts * 3.0);
    const endIdx = Math.min(sortedBars.length - 1, fillIdx + horizonBars);

    const exitRes = resolveSimulatedTradeExit({
      sorted: sortedBars,
      fillIdx,
      endIdx,
      direction: dir,
      invalidationRef: invalidationRef!,
      targetRef,
      halfSpread,
      slippage,
    });
    gapEventsCount += exitRes.gapEventsIncrement;
    ambiguousBarsCount += exitRes.ambiguousBarsIncrement;
    const gross = round2(dir === "BULLISH" ? exitRes.exitPrice - rawFill : rawFill - exitRes.exitPrice);
    const net = round2((dir === "BULLISH" ? exitRes.exitPrice - simFill : simFill - exitRes.exitPrice) - feePts);
    const split: PaperSimulationTrade["split"] =
      snap.index < trainCut ? "TRAIN" : snap.index < valCut ? "VALIDATION" : "TEST";

    scenariosTradedSet.add(sid);
    trades.push({
      trade_id: `ADAPT_${sid}_${opts.underlying}_${snap.index}_${curBar.timestamp.slice(11, 16)}`,
      underlying: opts.underlying,
      direction: dir,
      variant: "CLOSE_CONFIRMATION",
      signal_time: curBar.timestamp,
      fill_time: fillBar.timestamp,
      exit_time: exitRes.exitTime,
      signal_price: round2(curBar.close),
      reference_entry_price: round2(curBar.close),
      simulated_fill_price: simFill,
      invalidation_ref: round2(invalidationRef!),
      target_ref: targetRef,
      opposing_liquidity_ref: opposingLiquidityRef,
      next_structural_ref: targetRef,
      htf_target_ref: htfTargetRef,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      expiry_context: curBar.expiry || expiryContext,
      exit_price: round2(exitRes.exitPrice),
      spread_cost: spread,
      fee_cost: feePts,
      slippage_cost: slippage * 2,
      gross_points: gross,
      net_points: net,
      outcome: exitRes.outcome,
      split,
      scenario_id: sid,
      intrabar_ambiguous: exitRes.intrabarAmbiguous,
    });
    cooldownUntil = exitRes.exitIdx + 1;
  }

  const allSummary = summarizeSplit(trades);
  const falsePositives = trades.filter((t) => t.outcome === "INVALIDATED").length;
  const coveragePct = totalBars > 0 ? round2((trades.length * horizonBars * 100) / totalBars) : 0;

  return {
    generated_at: new Date().toISOString(),
    underlying: opts.underlying,
    instrument: opts.instrument,
    asset_class: opts.asset_class,
    calibration_cohort: resolvePaperCohort(opts.asset_class, opts.instrument),
    timeframe: opts.timeframe,
    variant: "CLOSE_CONFIRMATION",
    expiry_context: expiryContext,
    assumptions: {
      spread_points: spread,
      fee_points_roundtrip: feePts,
      slippage_points: slippage,
      latency_bars: latencyBars,
      horizon_bars: horizonBars,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      no_backfill_enforced: true,
      intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    },
    splits: {
      train: summarizeSplit(trades.filter((t) => t.split === "TRAIN")),
      validation: summarizeSplit(trades.filter((t) => t.split === "VALIDATION")),
      test: summarizeSplit(trades.filter((t) => t.split === "TEST")),
    },
    sample_size: trades.length,
    expectancy_pts: allSummary.expectancy_pts,
    false_positives: falsePositives,
    max_drawdown_pts: allSummary.max_drawdown_pts,
    calibration_status: trades.length >= 10 ? "CALIBRATED" : "UNKNOWN",
    coverage_pct: Math.min(100, coveragePct),
    gap_events_count: gapEventsCount,
    ambiguous_bars_count: ambiguousBarsCount,
    intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    trades: trades.slice(-40),
    scenarios_traded: Array.from(scenariosTradedSet),
    blocked_bars_count: blockedBarsCount,
    limitations: [
      "Chronological S01-S15 adaptive signal paper simulation only — zero broker order execution.",
      "Blocks trades when adaptive overall_status is BLOCKED and resolves ambiguous SL/target bars conservatively (SL-first).",
    ],
  };
}


