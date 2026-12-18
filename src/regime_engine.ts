import { evaluateStructureWithProtectedSwings } from "./engines_core.js";
import { safeFiniteNumber } from "./data_contract.js";
import type {
  MarketRegimeFeatureSnapshot,
  MarketRegimeState,
  MarketRegimeTag,
  MarketRegimeTransitionState,
  RawRow,
  RegimeDetectionThresholds,
  TimeframeKey,
} from "./types.js";

export const DEFAULT_REGIME_THRESHOLDS: RegimeDetectionThresholds = {
  atr_fast_window: 5,
  atr_slow_window: 20,
  expansion_ratio: 1.25,
  compression_ratio: 0.78,
  high_vol_percentile: 75,
  low_vol_percentile: 25,
  trend_efficiency_min: 0.34,
  range_efficiency_max: 0.24,
  gap_min_pct: 0.3,
  gap_min_atr_mult: 0.85,
  swing_lookback: 3,
  breakout_buffer_atr: 0.12,
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getIstDay(ts: string): string {
  const ms = Date.parse(ts);
  if (!Number.isFinite(ms)) return ts.slice(0, 10);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(ms));
  const m: Record<string, string> = {};
  for (const p of parts) m[p.type] = p.value;
  return `${m.year}-${m.month}-${m.day}`;
}

function computeCausalAtr(bars: RawRow[], window: number): number | null {
  if (bars.length < window) return null;
  const slice = bars.slice(-window);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < slice.length; i++) {
    const b = slice[i];
    const hi = safeFiniteNumber(b.high) ?? b.close;
    const lo = safeFiniteNumber(b.low) ?? b.close;
    const prevClose = i > 0 ? slice[i - 1].close : b.open ?? b.close;
    const tr = Math.max(hi - lo, Math.abs(hi - prevClose), Math.abs(lo - prevClose));
    if (Number.isFinite(tr) && tr >= 0) {
      sum += tr;
      valid++;
    }
  }
  return valid >= Math.max(2, Math.floor(window / 2)) ? round2(sum / valid) : null;
}

function computeRealizedVolPct(bars: RawRow[], tf: TimeframeKey, window = 24): number | null {
  const slice = bars.slice(-window);
  if (slice.length < 6) return null;
  const logRets: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    if (slice[i - 1].close > 0 && slice[i].close > 0) {
      logRets.push(Math.log(slice[i].close / slice[i - 1].close));
    }
  }
  if (logRets.length < 5) return null;
  const mean = logRets.reduce((a, b) => a + b, 0) / logRets.length;
  const variance = logRets.reduce((a, r) => a + (r - mean) ** 2, 0) / logRets.length;
  const periodsPerYear =
    tf === "1M"
      ? 12
      : tf === "1W"
      ? 52
      : tf === "1D"
      ? 252
      : tf === "4h"
      ? 252 * 2
      : tf === "1h"
      ? 252 * 6.25
      : tf === "30m"
      ? 252 * 12.5
      : tf === "15m"
      ? 252 * 25
      : tf === "3m"
      ? 252 * 125
      : tf === "1m"
      ? 252 * 375
      : 252 * 75;
  return round2(Math.sqrt(variance * periodsPerYear) * 100);
}

export interface AdaptiveRegimeInput {
  instrument: string;
  timeframe: TimeframeKey;
  bars: RawRow[];
  thresholds?: Partial<RegimeDetectionThresholds>;
  vwap?: number | null;
  poc?: number | null;
  vah?: number | null;
  val?: number | null;
  indiaVix?: number | null;
  oiRegime?: string | null;
  previousPrimaryRegime?: MarketRegimeTag | null;
}

/**
 * Adaptive Multi-Label Market Regime Detector.
 * Strictly causal: uses ONLY bars supplied in `input.bars` (no future bar lookups).
 * Confirmed swing pivots rely on `evaluateStructureWithProtectedSwings`, which delays pivot confirmation by `swing_lookback`.
 */
export function detectAdaptiveMarketRegime(input: AdaptiveRegimeInput): MarketRegimeState {
  const thresholds: RegimeDetectionThresholds = {
    ...DEFAULT_REGIME_THRESHOLDS,
    ...(input.thresholds || {}),
  };
  const bars = (input.bars || []).filter((b) => safeFiniteNumber(b.close) !== null && b.close > 0);
  const nowIso = new Date().toISOString();
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const missingFeatures: string[] = [];
  const reasons: string[] = [];

  if (input.vwap == null) missingFeatures.push("vwap");
  if (input.poc == null) missingFeatures.push("market_profile_poc");
  if (input.indiaVix == null) missingFeatures.push("india_vix");
  if (!input.oiRegime) missingFeatures.push("futures_oi_regime");

  if (bars.length < 10 || !lastBar) {
    return {
      evaluated_at: nowIso,
      as_of_bar_time: lastBar?.timestamp ?? null,
      instrument: input.instrument,
      timeframe: input.timeframe,
      primary_regime: "UNKNOWN_REGIME",
      secondary_regimes: [],
      all_regimes: ["UNKNOWN_REGIME"],
      confidence: 0,
      is_mixed: false,
      transition_state: "UNKNOWN",
      evidence_class: "UNKNOWN",
      feature_snapshot: {
        bars_analyzed: bars.length,
        atr_fast: null,
        atr_slow: null,
        atr_ratio: null,
        realized_vol_pct: null,
        volatility_percentile: null,
        trend_efficiency: null,
        directional_slope_atr: null,
        range_width_atr: null,
        range_position_pct: null,
        gap_points: null,
        gap_pct: null,
        vwap_distance_pct: null,
        poc_distance_pct: null,
        india_vix: safeFiniteNumber(input.indiaVix),
        oi_regime: input.oiRegime ?? null,
        latest_structure_break: null,
      },
      thresholds_used: thresholds,
      reasons: [`Insufficient closed bars (${bars.length}/10 required for adaptive regime detection)`],
      missing_features: missingFeatures,
    };
  }

  // 1. Causal volatility metrics (ATR fast/slow + historical causal TR percentile)
  const atrFast = computeCausalAtr(bars, thresholds.atr_fast_window);
  const atrSlow = computeCausalAtr(bars, Math.min(thresholds.atr_slow_window, bars.length));
  const atrRatio = atrFast != null && atrSlow != null && atrSlow > 0 ? round2(atrFast / atrSlow) : null;
  const realizedVolPct = computeRealizedVolPct(bars, input.timeframe, 24);

  // Rolling causal true-range window ratios (bars[0..i] only)
  const trSeries = bars.map((b, idx) => {
    const hi = safeFiniteNumber(b.high) ?? b.close;
    const lo = safeFiniteNumber(b.low) ?? b.close;
    const pc = idx > 0 ? bars[idx - 1].close : b.open ?? b.close;
    const tr = Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc));
    return b.close > 0 ? tr / b.close : 0;
  });
  const recentTrMean =
    trSeries.slice(-thresholds.atr_fast_window).reduce((a, b) => a + b, 0) /
    Math.min(thresholds.atr_fast_window, trSeries.length);
  const lookbackTrs = trSeries.slice(-Math.min(80, trSeries.length));
  const volPercentile = lookbackTrs.length >= 12
    ? round2((lookbackTrs.filter((v) => v <= recentTrMean).length / lookbackTrs.length) * 100)
    : null;

  // 2. Causal Price Structure (confirmed pivots only)
  const lb = Math.max(2, thresholds.swing_lookback);
  const structRes = evaluateStructureWithProtectedSwings(bars.slice(-140), lb);
  const recentBreaks = structRes.breaks.slice(-4);
  const latestBreak = recentBreaks[recentBreaks.length - 1];
  const prevBreak = recentBreaks.length >= 2 ? recentBreaks[recentBreaks.length - 2] : undefined;

  const effWindow = bars.slice(-Math.min(20, bars.length));
  const netMove = effWindow[effWindow.length - 1].close - effWindow[0].close;
  let totalPath = 0;
  for (let i = 1; i < effWindow.length; i++) {
    totalPath += Math.abs(effWindow[i].close - effWindow[i - 1].close);
  }
  const trendEfficiency = totalPath > 0 ? round2(Math.abs(netMove) / totalPath) : 0;
  const directionalSlopeAtr = atrSlow && atrSlow > 0 ? round2(netMove / atrSlow) : null;

  // 3. Prior Range (STRICTLY excluding the last 2 bars so breakout/failure tests prior boundary without leakage)
  const priorBoxBars = bars.slice(-Math.min(34, bars.length), -2);
  const priorHigh = priorBoxBars.length ? Math.max(...priorBoxBars.map((b) => b.high ?? b.close)) : lastBar.high ?? lastBar.close;
  const priorLow = priorBoxBars.length ? Math.min(...priorBoxBars.map((b) => b.low ?? b.close)) : lastBar.low ?? lastBar.close;
  const priorWidth = Math.max(0.01, priorHigh - priorLow);
  const rangeWidthAtr = atrSlow && atrSlow > 0 ? round2(priorWidth / atrSlow) : null;
  const rangePosPct = round2(((lastBar.close - priorLow) / priorWidth) * 100);

  // 4. Session Gap Detection (last session open vs prior session close inside causal prefix)
  let gapPoints: number | null = null;
  let gapPct: number | null = null;
  const dayGroups = new Map<string, { firstOpen: number; lastClose: number }>();
  for (const b of bars.slice(-120)) {
    const day = getIstDay(b.timestamp);
    const cur = dayGroups.get(day);
    if (!cur) {
      dayGroups.set(day, { firstOpen: b.open ?? b.close, lastClose: b.close });
    } else {
      cur.lastClose = b.close;
    }
  }
  const sortedDays = Array.from(dayGroups.keys()).sort();
  if (sortedDays.length >= 2) {
    const prevDay = dayGroups.get(sortedDays[sortedDays.length - 2])!;
    const currDay = dayGroups.get(sortedDays[sortedDays.length - 1])!;
    gapPoints = round2(currDay.firstOpen - prevDay.lastClose);
    gapPct = prevDay.lastClose > 0 ? round2((gapPoints / prevDay.lastClose) * 100) : null;
  }

  // Optional context distances
  const vwapDistPct =
    input.vwap != null && input.vwap > 0 ? round2(((lastBar.close - input.vwap) / input.vwap) * 100) : null;
  const pocDistPct =
    input.poc != null && input.poc > 0 ? round2(((lastBar.close - input.poc) / input.poc) * 100) : null;

  const buffer = (atrSlow ?? lastBar.close * 0.001) * thresholds.breakout_buffer_atr;
  const prevBar = bars[bars.length - 2];
  const prevHi = prevBar.high ?? prevBar.close;
  const prevLo = prevBar.low ?? prevBar.close;
  const lastHi = lastBar.high ?? lastBar.close;
  const lastLo = lastBar.low ?? lastBar.close;

  const secondary: MarketRegimeTag[] = [];
  const addTag = (t: MarketRegimeTag) => {
    if (!secondary.includes(t)) secondary.push(t);
  };

  // Volatility tags (multi-label)
  if (atrRatio !== null && atrRatio >= thresholds.expansion_ratio) {
    addTag("VOLATILITY_EXPANSION");
    reasons.push(`ATR ratio ${atrRatio} >= ${thresholds.expansion_ratio} (volatility expanding)`);
  } else if (atrRatio !== null && atrRatio <= thresholds.compression_ratio) {
    addTag("VOLATILITY_COMPRESSION");
    reasons.push(`ATR ratio ${atrRatio} <= ${thresholds.compression_ratio} (volatility compressing)`);
  }

  const vixVal = safeFiniteNumber(input.indiaVix);
  if ((volPercentile !== null && volPercentile >= thresholds.high_vol_percentile) || (vixVal !== null && vixVal >= 18)) {
    addTag("HIGH_VOLATILITY");
    reasons.push(
      vixVal != null && vixVal >= 18
        ? `High volatility stress (India VIX ${vixVal})`
        : `High causal volatility (${volPercentile}th percentile)`
    );
  } else if (
    (volPercentile !== null && volPercentile <= thresholds.low_vol_percentile) ||
    (vixVal !== null && vixVal > 0 && vixVal <= 12)
  ) {
    addTag("LOW_VOLATILITY");
    reasons.push(`Low causal volatility regime (${volPercentile ?? "VIX"}%)`);
  }

  // Gap tags
  if (gapPct !== null && gapPoints !== null && atrSlow !== null) {
    const absGap = Math.abs(gapPoints);
    if (absGap >= atrSlow * thresholds.gap_min_atr_mult || Math.abs(gapPct) >= thresholds.gap_min_pct) {
      if (gapPoints > 0) {
        addTag("GAP_UP");
        reasons.push(`Session gap up +${gapPoints} pts (+${gapPct}%)`);
      } else {
        addTag("GAP_DOWN");
        reasons.push(`Session gap down ${gapPoints} pts (${gapPct}%)`);
      }
    }
  }

  // Breakout / Breakdown / Failed Breakout / Failed Breakdown
  const breachedAbove = lastHi > priorHigh + buffer || prevHi > priorHigh + buffer;
  const breachedBelow = lastLo < priorLow - buffer || prevLo < priorLow - buffer;
  const closedAbove = lastBar.close > priorHigh + buffer * 0.5;
  const closedBelow = lastBar.close < priorLow - buffer * 0.5;

  let hasFailedBreakout = false;
  let hasFailedBreakdown = false;
  let hasBreakout = false;
  let hasBreakdown = false;

  if (breachedAbove && lastBar.close <= priorHigh - buffer * 0.25) {
    hasFailedBreakout = true;
    addTag("FAILED_BREAKOUT");
    reasons.push(`Price breached above prior range high ${round2(priorHigh)} and rejected back to ${round2(lastBar.close)}`);
  } else if (closedAbove && (prevBar.close > priorHigh * 0.999 || lastBar.close > lastBar.open!)) {
    hasBreakout = true;
    addTag("BREAKOUT");
    reasons.push(`Sustained close ${round2(lastBar.close)} above prior range high ${round2(priorHigh)}`);
  }

  if (breachedBelow && lastBar.close >= priorLow + buffer * 0.25) {
    hasFailedBreakdown = true;
    addTag("FAILED_BREAKDOWN");
    reasons.push(`Price breached below prior range low ${round2(priorLow)} and reclaimed to ${round2(lastBar.close)}`);
  } else if (closedBelow && (prevBar.close < priorLow * 1.001 || lastBar.close < lastBar.open!)) {
    hasBreakdown = true;
    addTag("BREAKDOWN");
    reasons.push(`Sustained close ${round2(lastBar.close)} below prior range low ${round2(priorLow)}`);
  }

  // Reversal transition detection (CHoCH opposing prior BOS or failed breakout/breakdown with structure flip)
  const latestBreakStr = latestBreak?.event ? String(latestBreak.event) : null;
  const prevBreakStr = prevBreak?.event ? String(prevBreak.event) : null;
  const isChoch = Boolean(latestBreakStr && latestBreakStr.endsWith("_CHOCH"));
  const structuralFlip =
    Boolean(latestBreakStr && prevBreakStr) &&
    ((latestBreakStr!.startsWith("BULLISH") && prevBreakStr!.startsWith("BEARISH")) ||
      (latestBreakStr!.startsWith("BEARISH") && prevBreakStr!.startsWith("BULLISH")));
  const isReversalTransition = isChoch || structuralFlip || hasFailedBreakout || hasFailedBreakdown;
  if (isReversalTransition) {
    addTag("REVERSAL_TRANSITION");
    reasons.push(
      latestBreakStr
        ? `Structural transition via ${latestBreakStr.replace(/_/g, " ")}`
        : "Failed boundary extension signaling potential reversal transition"
    );
  }

  // Directional Trend vs Range scoring (multi-factor, not single fixed threshold)
  let bullScore = 0;
  let bearScore = 0;
  let rangeScore = 0;

  const hhCount = structRes.external_swings.filter((s) => s.type === "HH" || s.type === "HL").length;
  const lhllCount = structRes.external_swings.filter((s) => s.type === "LH" || s.type === "LL").length;
  if (hhCount > lhllCount + 1 || structRes.structure_bias === "BULLISH") bullScore += 1.5;
  if (lhllCount > hhCount + 1 || structRes.structure_bias === "BEARISH") bearScore += 1.5;
  if (latestBreakStr?.startsWith("BULLISH")) bullScore += 1.5;
  if (latestBreakStr?.startsWith("BEARISH")) bearScore += 1.5;

  if (trendEfficiency >= thresholds.trend_efficiency_min && directionalSlopeAtr != null) {
    if (directionalSlopeAtr >= 1.2) {
      bullScore += trendEfficiency >= 0.55 && directionalSlopeAtr >= 3.0 ? 3.0 : 2.0;
    } else if (directionalSlopeAtr <= -1.2) {
      bearScore += trendEfficiency >= 0.55 && directionalSlopeAtr <= -3.0 ? 3.0 : 2.0;
    }
  } else if (trendEfficiency <= thresholds.range_efficiency_max && !hasBreakout && !hasBreakdown) {
    rangeScore += 2.2;
  }

  if (vwapDistPct !== null) {
    if (vwapDistPct > 0.08) bullScore += 0.8;
    else if (vwapDistPct < -0.08) bearScore += 0.8;
    else rangeScore += 0.6;
  }
  if (input.vah != null && input.val != null) {
    if (lastBar.close > input.vah) bullScore += 0.7;
    else if (lastBar.close < input.val) bearScore += 0.7;
    else rangeScore += 0.9;
  }
  if (input.oiRegime === "LONG_BUILDUP" || input.oiRegime === "SHORT_COVERING") bullScore += 0.7;
  if (input.oiRegime === "SHORT_BUILDUP" || input.oiRegime === "LONG_UNWINDING") bearScore += 0.7;

  if (!hasBreakout && !hasBreakdown && rangePosPct >= 15 && rangePosPct <= 85 && trendEfficiency < thresholds.trend_efficiency_min) {
    rangeScore += 1.2;
  }

  // Primary regime selection + mixed regime detection
  let primaryRegime: MarketRegimeTag = "RANGE_BOUND";
  if (bullScore >= 2.5 && bearScore < 1.5) {
    primaryRegime = "TRENDING_UP";
    reasons.push(`Bullish structure + directional efficiency (${trendEfficiency}, slope ${directionalSlopeAtr ?? 0}x ATR)`);
  } else if (bearScore >= 2.5 && bullScore < 1.5) {
    primaryRegime = "TRENDING_DOWN";
    reasons.push(`Bearish structure + directional efficiency (${trendEfficiency}, slope ${directionalSlopeAtr ?? 0}x ATR)`);
  } else if (hasFailedBreakout) {
    primaryRegime = "FAILED_BREAKOUT";
  } else if (hasFailedBreakdown) {
    primaryRegime = "FAILED_BREAKDOWN";
  } else if (hasBreakout && bullScore >= bearScore) {
    primaryRegime = "BREAKOUT";
  } else if (hasBreakdown && bearScore >= bullScore) {
    primaryRegime = "BREAKDOWN";
  } else if (isReversalTransition && Math.abs(bullScore - bearScore) <= 1.2) {
    primaryRegime = "REVERSAL_TRANSITION";
  } else if (rangeScore >= Math.max(bullScore, bearScore)) {
    primaryRegime = "RANGE_BOUND";
    reasons.push(`Rotational auction / balanced price action (efficiency ${trendEfficiency})`);
  } else if (bullScore > bearScore) {
    primaryRegime = "TRENDING_UP";
  } else if (bearScore > bullScore) {
    primaryRegime = "TRENDING_DOWN";
  }

  // Ensure secondary regimes does not duplicate primary
  const filteredSecondary = secondary.filter((t) => t !== primaryRegime);
  // Add trend/range as secondary tag when primary was breakout/gap/reversal
  if (primaryRegime !== "TRENDING_UP" && bullScore >= 2.2) filteredSecondary.push("TRENDING_UP");
  if (primaryRegime !== "TRENDING_DOWN" && bearScore >= 2.2) filteredSecondary.push("TRENDING_DOWN");
  if (primaryRegime !== "RANGE_BOUND" && rangeScore >= 2.0) filteredSecondary.push("RANGE_BOUND");

  const uniqueSecondary = Array.from(new Set(filteredSecondary));
  const hasMixedSignals =
    (bullScore >= 1.5 && bearScore >= 1.5) ||
    (isReversalTransition && (primaryRegime === "TRENDING_UP" || primaryRegime === "TRENDING_DOWN")) ||
    uniqueSecondary.some((s) => s === "REVERSAL_TRANSITION" || s === "FAILED_BREAKOUT" || s === "FAILED_BREAKDOWN");

  const transitionState: MarketRegimeTransitionState =
    input.previousPrimaryRegime && input.previousPrimaryRegime !== primaryRegime
      ? "TRANSITIONING"
      : isReversalTransition || hasMixedSignals
      ? "MIXED"
      : "STABLE";

  const maxScore = Math.max(bullScore, bearScore, rangeScore, hasBreakout || hasBreakdown ? 2.5 : 1.0);
  const clarityPenalty = bullScore >= 1.5 && bearScore >= 1.5 ? 0.2 : 0;
  const featureCoverage = 1 - Math.min(0.2, missingFeatures.length * 0.04);
  const confidence = round2(Math.max(0.25, Math.min(0.95, (maxScore / 5.5) * featureCoverage + 0.25 - clarityPenalty)));

  return {
    evaluated_at: nowIso,
    as_of_bar_time: lastBar.timestamp,
    instrument: input.instrument,
    timeframe: input.timeframe,
    primary_regime: primaryRegime,
    secondary_regimes: uniqueSecondary,
    all_regimes: [primaryRegime, ...uniqueSecondary],
    confidence,
    is_mixed: hasMixedSignals,
    transition_state: transitionState,
    evidence_class: "DERIVED",
    feature_snapshot: {
      bars_analyzed: bars.length,
      atr_fast: atrFast,
      atr_slow: atrSlow,
      atr_ratio: atrRatio,
      realized_vol_pct: realizedVolPct,
      volatility_percentile: volPercentile,
      trend_efficiency: trendEfficiency,
      directional_slope_atr: directionalSlopeAtr,
      range_width_atr: rangeWidthAtr,
      range_position_pct: rangePosPct,
      gap_points: gapPoints,
      gap_pct: gapPct,
      vwap_distance_pct: vwapDistPct,
      poc_distance_pct: pocDistPct,
      india_vix: vixVal,
      oi_regime: input.oiRegime ?? null,
      latest_structure_break: latestBreakStr,
    },
    thresholds_used: thresholds,
    reasons: reasons.length ? reasons : [`Classified as ${primaryRegime} from ${bars.length} causal bars`],
    missing_features: missingFeatures,
  };
}

/**
 * Evaluates causal regime progression across a series without future leakage.
 * Each step i sees ONLY bars[0..i].
 */
export function evaluateCausalRegimeSeries(
  bars: RawRow[],
  instrument: string,
  timeframe: TimeframeKey,
  thresholds?: Partial<RegimeDetectionThresholds>,
  startIdx = 15
): MarketRegimeState[] {
  const out: MarketRegimeState[] = [];
  let prevPrimary: MarketRegimeTag | null = null;
  for (let i = Math.max(10, startIdx); i < bars.length; i++) {
    const state = detectAdaptiveMarketRegime({
      instrument,
      timeframe,
      bars: bars.slice(0, i + 1),
      thresholds,
      previousPrimaryRegime: prevPrimary,
    });
    prevPrimary = state.primary_regime;
    out.push(state);
  }
  return out;
}
