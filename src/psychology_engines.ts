import crypto from "node:crypto";
import { safeFiniteNumber } from "./data_contract.js";
import {
  computeTrueRangeAtr,
  evaluateDepthResiliency,
  evaluateLiquidityLevels,
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
} from "./engines_core.js";
import type {
  BigPlayerBehaviourResult,
  BigPlayerObservationItem,
  CandlePatternContext,
  CandlePsychologyClassification,
  CandlePsychologyMetrics,
  CandlePsychologyResult,
  ChartPsychologySnapshot,
  DepthSnapshot,
  EvidenceModuleOutput,
  FieldQualityStatus,
  MarketRegimeState,
  MarketSessionPhase,
  MultiTimeframeRow,
  PsychologyEvidence,
  PsychologyObservationState,
  RawRow,
  ScopedDataContract,
  TimeframeKey,
  TrapCategory,
  TrapLifecycleRecord,
  TrapLifecycleStage,
  TrapPsychologyResult,
} from "./types.js";

export const PSYCHOLOGY_METHOD_VERSIONS = {
  CandlePsychologyEngine: "psy-candle-1.0.0",
  BigPlayerBehaviourEngine: "psy-bigplayer-1.0.0",
  ChartPsychologyEngine: "psy-chart-1.0.0",
  TrapPsychologyEngine: "psy-trap-1.0.0",
} as const;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function makeEvidenceId(parts: Array<string | number | null | undefined>): string {
  const hash = crypto
    .createHash("sha1")
    .update(parts.map((p) => String(p ?? "")).join("|"))
    .digest("hex")
    .slice(0, 12);
  return `PSY_${hash}`;
}

export interface PsychologyEvaluationInput {
  instrument: string;
  assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" | string;
  timeframe: TimeframeKey;
  bars: RawRow[];
  ltfBars?: RawRow[];
  ltfTimeframe?: TimeframeKey;
  mtfRows?: MultiTimeframeRow[];
  dataContract: ScopedDataContract;
  marketRegime: MarketRegimeState;
  evidenceModules?: EvidenceModuleOutput[];
  sessionPhase?: MarketSessionPhase;
  isCompletedBar?: boolean;
  replayMode?: "LIVE" | "HISTORICAL_REPLAY" | "UNKNOWN";
  swingLookback?: number;
  bosMaxAgeBars?: number;
  // Microstructure / Order-flow / Derivatives (optional; UNKNOWN if absent)
  depthSnapshots?: DepthSnapshot[];
  depthImbalance?: number | null;
  hasDepth?: boolean;
  depthAgeSec?: number | null;
  aggressorBuyVolume?: number | null;
  aggressorSellVolume?: number | null;
  aggressorSource?: "SOURCE_PROVIDED" | "PROXY" | "UNKNOWN";
  cvdSlope?: number | null;
  futOi?: number | null;
  oiDelta?: number | null;
  oiRegime?: string | null;
  oiPcr?: number | null;
  atmIv?: number | null;
  basis?: number | null;
  vwap?: number | null;
  poc?: number | null;
  vah?: number | null;
  val?: number | null;
  pdh?: number | null;
  pdl?: number | null;
  orHigh?: number | null;
  orLow?: number | null;
}

// =====================================================================
// P1 — CandlePsychologyEngine
// =====================================================================

export function evaluateCandlePsychology(input: PsychologyEvaluationInput): CandlePsychologyResult {
  const methodVer = PSYCHOLOGY_METHOD_VERSIONS.CandlePsychologyEngine;
  const bars = input.bars;
  const isCompleted = input.isCompletedBar ?? true;
  const replayMode = input.replayMode ?? (input.dataContract.mode === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY");
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const prevBar = bars.length >= 2 ? bars[bars.length - 2] : null;
  const prior2Bar = bars.length >= 3 ? bars[bars.length - 3] : null;
  const evalIso = lastBar?.timestamp || new Date().toISOString();
  const limitations: string[] = [
    "Candles measure interval price reaction only; buyer/seller identity cannot be observed from OHLCV.",
  ];

  const emptyMetrics: CandlePsychologyMetrics = {
    body_ratio: null,
    upper_wick_ratio: null,
    lower_wick_ratio: null,
    close_location: null,
    range_expansion_atr: null,
    relative_volume: null,
    candle_overlap_ratio: null,
    consecutive_direction_count: 0,
    consecutive_direction: "NEUTRAL",
    gap_response: "UNKNOWN",
    bar_structure: "NORMAL",
    follow_through_status: "UNKNOWN",
    zero_range_bar: false,
  };

  const emptyPattern: CandlePatternContext = {
    pattern: "NONE",
    context_supported: false,
    market_regime: input.marketRegime.primary_regime,
    sr_context: "UNKNOWN",
    trend_direction: "UNKNOWN",
    volume_context: String(input.assetClass).toUpperCase() === "SPOT" ? "NOT_SUPPORTED" : "UNKNOWN",
    relative_range_atr: null,
    location: "UNKNOWN",
    follow_through: "UNKNOWN",
    standalone_signal_blocked: true,
    interpretation_note: "Insufficient bars for candle psychology.",
  };

  if (!lastBar || !input.dataContract.ohlc_valid || bars.length < 3) {
    return {
      engine_id: "CandlePsychologyEngine",
      methodology_version: methodVer,
      instrument: input.instrument,
      asset_class: String(input.assetClass),
      timeframe: input.timeframe,
      bar_timestamp: lastBar?.timestamp ?? null,
      is_completed_bar: isCompleted,
      status: !input.dataContract.ohlc_valid ? "INVALID" : "UNKNOWN",
      classification: "UNKNOWN",
      direction: "UNKNOWN",
      provenance: "UNKNOWN",
      metrics: emptyMetrics,
      pattern_context: emptyPattern,
      evidence_items: [],
      limitations,
      signal_authority: false,
    };
  }

  const o = safeFiniteNumber(lastBar.open) ?? lastBar.close;
  const h = safeFiniteNumber(lastBar.high) ?? lastBar.close;
  const l = safeFiniteNumber(lastBar.low) ?? lastBar.close;
  const c = safeFiniteNumber(lastBar.close) ?? o;
  const range = h - l;
  const zeroRange = !(Number.isFinite(range) && range > 0);

  const body = Math.abs(c - o);
  const upperWick = Math.max(0, h - Math.max(o, c));
  const lowerWick = Math.max(0, Math.min(o, c) - l);

  const bodyRatio = zeroRange ? null : round4(body / range);
  const upperWickRatio = zeroRange ? null : round4(upperWick / range);
  const lowerWickRatio = zeroRange ? null : round4(lowerWick / range);
  const closeLocation = zeroRange ? null : round4((c - l) / range);

  const atr = computeTrueRangeAtr(bars, Math.min(20, bars.length), bars.length - 1);
  const rangeExpansion = atr > 0 && Number.isFinite(range) ? round2(range / atr) : null;

  // Volume context — never coerce missing/SPOT volume to 0
  const isSpot = String(input.assetClass).toUpperCase() === "SPOT";
  let rvol: number | null = null;
  let volumeContext: CandlePatternContext["volume_context"] = isSpot ? "NOT_SUPPORTED" : "UNKNOWN";
  if (!isSpot) {
    const curVol = safeFiniteNumber(lastBar.volume);
    const baselineVols = bars
      .slice(-21, -1)
      .map((b) => safeFiniteNumber(b.volume))
      .filter((v): v is number => v !== null && v > 0);
    if (curVol !== null && curVol > 0 && baselineVols.length >= 3) {
      const meanV = baselineVols.reduce((s, v) => s + v, 0) / baselineVols.length;
      if (meanV > 0) {
        rvol = round2(curVol / meanV);
        volumeContext = rvol >= 1.5 ? "HIGH_RVOL" : rvol >= 0.8 ? "NORMAL_RVOL" : "LOW_RVOL";
      }
    }
  }

  // Overlap with previous bar
  let overlapRatio: number | null = null;
  let barStructure: CandlePsychologyMetrics["bar_structure"] = "NORMAL";
  if (prevBar) {
    const ph = safeFiniteNumber(prevBar.high) ?? prevBar.close;
    const pl = safeFiniteNumber(prevBar.low) ?? prevBar.close;
    const unionSpan = Math.max(h, ph) - Math.min(l, pl);
    const overlapSpan = Math.max(0, Math.min(h, ph) - Math.max(l, pl));
    if (unionSpan > 0) overlapRatio = round4(overlapSpan / unionSpan);
    if (h <= ph && l >= pl) barStructure = "INSIDE_BAR";
    else if (h >= ph && l <= pl) barStructure = "OUTSIDE_BAR";
  }

  // Consecutive sequence
  let consecutiveDir: "BULLISH" | "BEARISH" | "NEUTRAL" = c > o ? "BULLISH" : c < o ? "BEARISH" : "NEUTRAL";
  let consecutiveCount = consecutiveDir === "NEUTRAL" ? 0 : 1;
  if (consecutiveDir !== "NEUTRAL") {
    for (let i = bars.length - 2; i >= Math.max(0, bars.length - 10); i--) {
      const bi = bars[i];
      const bo = safeFiniteNumber(bi.open) ?? bi.close;
      const d = bi.close > bo ? "BULLISH" : bi.close < bo ? "BEARISH" : "NEUTRAL";
      if (d === consecutiveDir) consecutiveCount++;
      else break;
    }
  }

  // Gap response
  let gapResponse: CandlePsychologyMetrics["gap_response"] = "FLAT";
  if (prevBar && Number.isFinite(prevBar.close) && prevBar.close > 0) {
    const gapPct = ((o - prevBar.close) / prevBar.close) * 100;
    if (gapPct >= 0.12) {
      gapResponse = c >= o ? "GAP_UP_ACCEPTED" : "GAP_UP_REJECTED";
    } else if (gapPct <= -0.12) {
      gapResponse = c <= o ? "GAP_DOWN_ACCEPTED" : "GAP_DOWN_REJECTED";
    }
  }

  // Follow-through relative to previous directional bar (strictly causal: uses prevBar -> lastBar)
  let followThroughStatus: CandlePsychologyMetrics["follow_through_status"] = "UNKNOWN";
  if (prevBar) {
    const po = safeFiniteNumber(prevBar.open) ?? prevBar.close;
    const pc = prevBar.close;
    if (pc > po) {
      followThroughStatus = c >= pc ? "CONFIRMED" : c < po ? "FAILED" : "PENDING";
    } else if (pc < po) {
      followThroughStatus = c <= pc ? "CONFIRMED" : c > po ? "FAILED" : "PENDING";
    } else {
      followThroughStatus = "PENDING";
    }
  }

  // Price location & S/R context (strictly from bars up to current bar)
  const lookbackBars = bars.slice(-30);
  const dealHigh = Math.max(...lookbackBars.map((b) => safeFiniteNumber(b.high) ?? b.close));
  const dealLow = Math.min(...lookbackBars.map((b) => safeFiniteNumber(b.low) ?? b.close));
  const dealSpan = dealHigh - dealLow;
  const posPct = dealSpan > 0 ? ((c - dealLow) / dealSpan) * 100 : null;
  const location: CandlePatternContext["location"] =
    posPct === null
      ? "UNKNOWN"
      : posPct >= 67
      ? "PREMIUM"
      : posPct <= 33
      ? "DISCOUNT"
      : "EQUILIBRIUM";

  const nearSupport = posPct !== null && posPct <= 25;
  const nearResistance = posPct !== null && posPct >= 75;
  const srContext: CandlePatternContext["sr_context"] = nearSupport
    ? "NEAR_SUPPORT"
    : nearResistance
    ? "NEAR_RESISTANCE"
    : posPct !== null
    ? "MIDDLE_OF_RANGE"
    : "UNKNOWN";

  const trendDir: CandlePatternContext["trend_direction"] =
    input.marketRegime.primary_regime === "TRENDING_UP"
      ? "BULLISH"
      : input.marketRegime.primary_regime === "TRENDING_DOWN"
      ? "BEARISH"
      : "NEUTRAL";

  // Pattern detection (never standalone signal!)
  let pattern: CandlePatternContext["pattern"] = "NONE";
  if (!zeroRange && bodyRatio !== null && lowerWickRatio !== null && upperWickRatio !== null) {
    if (bodyRatio <= 0.12 && upperWickRatio >= 0.25 && lowerWickRatio >= 0.25) {
      pattern = "DOJI";
    } else if (lowerWickRatio >= 0.55 && upperWickRatio <= 0.18 && bodyRatio <= 0.32) {
      pattern = "HAMMER";
    } else if (upperWickRatio >= 0.55 && lowerWickRatio <= 0.18 && bodyRatio <= 0.32) {
      pattern = "SHOOTING_STAR";
    } else if (prevBar) {
      const po = safeFiniteNumber(prevBar.open) ?? prevBar.close;
      const pc = prevBar.close;
      if (pc < po && c > o && c >= po && o <= pc) {
        pattern = "BULLISH_ENGULFING";
      } else if (pc > po && c < o && c <= po && o >= pc) {
        pattern = "BEARISH_ENGULFING";
      } else if (lowerWickRatio >= 0.5 || upperWickRatio >= 0.5) {
        pattern = "PIN_BAR";
      }
    }
  }

  // Contextual interpretation of pattern
  let contextSupported = false;
  let patternNote = "No distinct candlestick pattern detected.";
  if (pattern === "HAMMER") {
    contextSupported = srContext === "NEAR_SUPPORT" || location === "DISCOUNT";
    patternNote = contextSupported
      ? `HAMMER formed near support/discount (${round2(posPct ?? 0)}% range); context-supported observation awaiting next-bar confirmation.`
      : `HAMMER formed in ${srContext} (${round2(posPct ?? 0)}% range) without support context; weak evidential value only.`;
  } else if (pattern === "SHOOTING_STAR") {
    const inStrongUptrend = trendDir === "BULLISH" && input.marketRegime.primary_regime === "TRENDING_UP";
    contextSupported = srContext === "NEAR_RESISTANCE" && !inStrongUptrend;
    patternNote = inStrongUptrend
      ? "Long upper wick / shooting-star shape inside strong uptrend — NOT automatically bearish until follow-through failure or resistance rejection."
      : contextSupported
      ? `SHOOTING_STAR near resistance (${round2(posPct ?? 0)}% range); context-supported rejection candidate.`
      : `SHOOTING_STAR in ${srContext}; weak without resistance/follow-through.`;
  } else if (pattern === "BULLISH_ENGULFING" || pattern === "BEARISH_ENGULFING") {
    contextSupported =
      (pattern === "BULLISH_ENGULFING" && (location === "DISCOUNT" || trendDir === "BULLISH")) ||
      (pattern === "BEARISH_ENGULFING" && (location === "PREMIUM" || trendDir === "BEARISH"));
    patternNote = `${pattern} with rangeExpansion=${rangeExpansion ?? "UNKNOWN"}x ATR; contextualized by regime=${input.marketRegime.primary_regime}.`;
  } else if (pattern !== "NONE") {
    contextSupported = srContext === "NEAR_SUPPORT" || srContext === "NEAR_RESISTANCE";
    patternNote = `${pattern} in ${srContext}; requires regime & structure alignment.`;
  }

  // Primary psychological classification
  let classification: CandlePsychologyClassification = "INDECISION";
  let direction: CandlePsychologyResult["direction"] = "NEUTRAL";

  if (!isCompleted) {
    classification = "PROVISIONAL_FORMING";
    direction = "UNKNOWN";
    limitations.push("Candle is incomplete/forming; classification kept provisional and excluded from confirmed evidence.");
  } else if (zeroRange) {
    classification = "INDECISION";
    direction = "NEUTRAL";
    limitations.push("Zero-range candle (H == L); wick/body ratios reported as null to prevent divide-by-zero.");
  } else if (
    rvol !== null &&
    rvol >= 1.6 &&
    (rangeExpansion === null || rangeExpansion <= 0.75) &&
    (bodyRatio ?? 1) <= 0.35
  ) {
    classification = "ABSORPTION_CANDIDATE";
    direction = (closeLocation ?? 0.5) >= 0.55 ? "BULLISH" : (closeLocation ?? 0.5) <= 0.45 ? "BEARISH" : "NEUTRAL";
  } else if ((bodyRatio ?? 0) >= 0.58 && (rangeExpansion ?? 1) >= 1.15 && (closeLocation ?? 0.5) >= 0.72) {
    classification = "INITIATIVE_BUYING";
    direction = "BULLISH";
  } else if ((bodyRatio ?? 0) >= 0.58 && (rangeExpansion ?? 1) >= 1.15 && (closeLocation ?? 0.5) <= 0.28) {
    classification = "INITIATIVE_SELLING";
    direction = "BEARISH";
  } else if ((lowerWickRatio ?? 0) >= 0.48 && (closeLocation ?? 0) >= 0.58) {
    classification = "RESPONSIVE_BUYING";
    direction = "BULLISH";
  } else if ((upperWickRatio ?? 0) >= 0.48 && (closeLocation ?? 1) <= 0.42) {
    // Critical rule: Long upper wick in strong uptrend is NOT automatically bearish!
    if (trendDir === "BULLISH" && followThroughStatus !== "FAILED") {
      classification = "ACCEPTANCE";
      direction = "NEUTRAL";
      limitations.push("Long upper wick in strong uptrend held neutral/acceptance rather than automatic bearish signal.");
    } else {
      classification = "RESPONSIVE_SELLING";
      direction = "BEARISH";
    }
  } else if (
    prior2Bar &&
    prevBar &&
    consecutiveCount >= 3 &&
    rangeExpansion !== null &&
    rangeExpansion < 0.7 &&
    followThroughStatus === "FAILED"
  ) {
    classification = "EXHAUSTION_CANDIDATE";
    direction = consecutiveDir === "BULLISH" ? "BEARISH" : consecutiveDir === "BEARISH" ? "BULLISH" : "NEUTRAL";
  } else if ((overlapRatio ?? 0) >= 0.55 && (bodyRatio ?? 1) <= 0.35) {
    classification = "INDECISION";
    direction = "NEUTRAL";
  } else if (followThroughStatus === "CONFIRMED" && consecutiveCount >= 2) {
    classification = "ACCEPTANCE";
    direction = consecutiveDir;
  } else if (followThroughStatus === "FAILED") {
    classification = "REJECTION";
    direction = c >= o ? "BULLISH" : "BEARISH";
  } else {
    classification = "INDECISION";
    direction = "NEUTRAL";
  }

  const state: PsychologyObservationState = !isCompleted
    ? "PROVISIONAL"
    : input.dataContract.overall_status === "AVAILABLE"
    ? "ACTIVE"
    : "UNKNOWN";

  const evidenceItem: PsychologyEvidence = {
    evidenceId: makeEvidenceId([
      "CandlePsychologyEngine",
      input.instrument,
      input.timeframe,
      lastBar.timestamp,
      classification,
      methodVer,
    ]),
    engineId: "CandlePsychologyEngine",
    instrumentId: input.instrument,
    assetClass: String(input.assetClass),
    timeframe: input.timeframe,
    eventTime: lastBar.timestamp,
    observationTime: evalIso,
    category: "CANDLE",
    label: classification,
    direction,
    provenance: !isCompleted ? "HYPOTHESIS" : "DERIVED",
    quality: input.dataContract.overall_status,
    state,
    isProvisional: !isCompleted,
    replayMode,
    supportingEvidenceIds: [],
    contradictingEvidenceIds: [],
    independenceGroup: `CANDLE_RESPONSE_${input.timeframe}_${lastBar.timestamp}`,
    invalidationCondition:
      direction === "BULLISH"
        ? `Close below candle low ${round2(l)}`
        : direction === "BEARISH"
        ? `Close above candle high ${round2(h)}`
        : null,
    expiryCondition: "Next 2 completed bars without follow-through",
    methodologyVersion: methodVer,
    summary: `${classification} (${direction}) bodyRatio=${bodyRatio ?? "null"} upperWick=${upperWickRatio ?? "null"} lowerWick=${lowerWickRatio ?? "null"} rvol=${rvol ?? "UNKNOWN"} pattern=${pattern}`,
    metrics: {
      body_ratio: bodyRatio,
      upper_wick_ratio: upperWickRatio,
      lower_wick_ratio: lowerWickRatio,
      close_location: closeLocation,
      range_expansion_atr: rangeExpansion,
      relative_volume: rvol,
      pattern,
      context_supported: contextSupported,
    },
  };

  return {
    engine_id: "CandlePsychologyEngine",
    methodology_version: methodVer,
    instrument: input.instrument,
    asset_class: String(input.assetClass),
    timeframe: input.timeframe,
    bar_timestamp: lastBar.timestamp,
    is_completed_bar: isCompleted,
    status: input.dataContract.overall_status,
    classification,
    direction,
    provenance: !isCompleted ? "HYPOTHESIS" : "DERIVED",
    metrics: {
      body_ratio: bodyRatio,
      upper_wick_ratio: upperWickRatio,
      lower_wick_ratio: lowerWickRatio,
      close_location: closeLocation,
      range_expansion_atr: rangeExpansion,
      relative_volume: rvol,
      candle_overlap_ratio: overlapRatio,
      consecutive_direction_count: consecutiveCount,
      consecutive_direction: consecutiveDir,
      gap_response: gapResponse,
      bar_structure: barStructure,
      follow_through_status: followThroughStatus,
      zero_range_bar: zeroRange,
    },
    pattern_context: {
      pattern,
      context_supported: contextSupported,
      market_regime: input.marketRegime.primary_regime,
      sr_context: srContext,
      trend_direction: trendDir,
      volume_context: volumeContext,
      relative_range_atr: rangeExpansion,
      location,
      follow_through: followThroughStatus,
      standalone_signal_blocked: true,
      interpretation_note: patternNote,
    },
    evidence_items: [evidenceItem],
    limitations,
    signal_authority: false,
  };
}

// =====================================================================
// P2 — BigPlayerBehaviourEngine
// =====================================================================

export function evaluateBigPlayerBehaviour(
  input: PsychologyEvaluationInput,
  candleRes?: CandlePsychologyResult
): BigPlayerBehaviourResult {
  const methodVer = PSYCHOLOGY_METHOD_VERSIONS.BigPlayerBehaviourEngine;
  const bars = input.bars;
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const evalIso = lastBar?.timestamp || new Date().toISOString();
  const replayMode = input.replayMode ?? (input.dataContract.mode === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY");
  const isSpot = String(input.assetClass).toUpperCase() === "SPOT";
  const scientificBoundary =
    "HYPOTHESIS ONLY: Observable volume, depth, OI and price impact cannot identify any specific institution or confirm participant intent.";

  const hasSourceAggressor =
    input.aggressorSource === "SOURCE_PROVIDED" &&
    safeFiniteNumber(input.aggressorBuyVolume) !== null &&
    safeFiniteNumber(input.aggressorSellVolume) !== null;
  const hasProxyAggressor =
    input.aggressorSource === "PROXY" &&
    (safeFiniteNumber(input.aggressorBuyVolume) !== null ||
      safeFiniteNumber(input.aggressorSellVolume) !== null ||
      safeFiniteNumber(input.cvdSlope) !== null);

  const aggressorStatus: BigPlayerBehaviourResult["aggressor_classification_status"] = hasSourceAggressor
    ? "SOURCE_PROVIDED"
    : hasProxyAggressor
    ? "PROXY"
    : "UNKNOWN";
  const deltaStatus: BigPlayerBehaviourResult["delta_status"] = hasSourceAggressor
    ? "OBSERVED"
    : hasProxyAggressor
    ? "PROXY"
    : "UNKNOWN";

  const depthSnapshots = input.depthSnapshots || [];
  const depthSummary = depthSnapshots.length >= 2 ? evaluateDepthResiliency(depthSnapshots) : null;
  const depthStatus: BigPlayerBehaviourResult["depth_status"] = isSpot
    ? "NOT_SUPPORTED"
    : input.hasDepth && (depthSummary?.state === "AVAILABLE" || input.depthImbalance != null)
    ? input.depthAgeSec != null && input.depthAgeSec > 120
      ? "STALE"
      : "AVAILABLE"
    : "UNKNOWN";

  const oiStatus: BigPlayerBehaviourResult["oi_positioning_status"] =
    isSpot || String(input.assetClass).toUpperCase() === "EQUITY"
      ? "NOT_SUPPORTED"
      : safeFiniteNumber(input.futOi) !== null || input.oiRegime
      ? "AVAILABLE"
      : "UNKNOWN";

  const observations: BigPlayerObservationItem[] = [];
  const evidenceItems: PsychologyEvidence[] = [];
  const limitations: string[] = [scientificBoundary];

  if (aggressorStatus === "UNKNOWN") {
    limitations.push("Bid/ask aggressor-side classification unavailable; order-flow delta kept strictly UNKNOWN (never invented from candle volume).");
  } else if (aggressorStatus === "PROXY") {
    limitations.push("Aggressor/order-flow metric derived from PROXY source; proxy provenance preserved.");
  }

  if (!lastBar || bars.length < 4) {
    return {
      engine_id: "BigPlayerBehaviourEngine",
      methodology_version: methodVer,
      instrument: input.instrument,
      asset_class: String(input.assetClass),
      timeframe: input.timeframe,
      evaluated_at: evalIso,
      status: "UNKNOWN",
      provenance: "UNKNOWN",
      aggressor_classification_status: aggressorStatus,
      delta_status: deltaStatus,
      depth_status: depthStatus,
      oi_positioning_status: oiStatus,
      hypothesis_headline: "INSUFFICIENT_OBSERVATIONS — UNKNOWN",
      scientific_boundary_note: scientificBoundary,
      observations: [],
      evidence_items: [],
      limitations,
      signal_authority: false,
    };
  }

  const atr = computeTrueRangeAtr(bars, Math.min(20, bars.length), bars.length - 1);
  const lastRange = Math.abs((safeFiniteNumber(lastBar.high) ?? lastBar.close) - (safeFiniteNumber(lastBar.low) ?? lastBar.close));
  const lastMove = Math.abs(lastBar.close - (safeFiniteNumber(lastBar.open) ?? lastBar.close));
  const rvol = candleRes?.metrics.relative_volume ?? (() => {
    if (isSpot) return null;
    const curV = safeFiniteNumber(lastBar.volume);
    const prevVs = bars
      .slice(-21, -1)
      .map((b) => safeFiniteNumber(b.volume))
      .filter((v): v is number => v !== null && v > 0);
    if (curV !== null && curV > 0 && prevVs.length >= 3) {
      const m = prevVs.reduce((a, b) => a + b, 0) / prevVs.length;
      return m > 0 ? round2(curV / m) : null;
    }
    return null;
  })();

  const pushObs = (
    item: BigPlayerObservationItem,
    indepGroup: string
  ) => {
    observations.push(item);
    const evId = makeEvidenceId([
      "BigPlayerBehaviourEngine",
      input.instrument,
      input.timeframe,
      lastBar.timestamp,
      item.signal_type,
      item.label,
      methodVer,
    ]);
    evidenceItems.push({
      evidenceId: evId,
      engineId: "BigPlayerBehaviourEngine",
      instrumentId: input.instrument,
      assetClass: String(input.assetClass),
      timeframe: input.timeframe,
      eventTime: lastBar.timestamp,
      observationTime: evalIso,
      category: "BIG_PLAYER_BEHAVIOUR",
      label: item.label,
      direction: item.direction,
      provenance: item.provenance,
      quality: item.status,
      state: item.provenance === "UNKNOWN" ? "UNKNOWN" : "ACTIVE",
      isProvisional: false,
      replayMode,
      supportingEvidenceIds: [],
      contradictingEvidenceIds: [],
      independenceGroup: indepGroup,
      invalidationCondition: "Subsequent break of absorbed/contested range without resting liquidity support",
      expiryCondition: "Next 3 completed bars or regime shift",
      methodologyVersion: methodVer,
      summary: `${item.label} [${item.provenance}]: ${item.observed_condition}`,
      metrics: {
        signal_type: item.signal_type,
        rvol,
        aggressor_status: aggressorStatus,
        depth_status: depthStatus,
        oi_status: oiStatus,
      },
    });
  };

  // 1. Large Activity Detector
  if (rvol !== null && rvol >= 1.8) {
    pushObs(
      {
        signal_type: "LARGE_ACTIVITY",
        label: "LARGE_ACTIVITY",
        observed_condition: `Relative volume ${rvol}x baseline (${lastBar.volume} units)`,
        provenance: aggressorStatus === "PROXY" ? "PROXY" : "DERIVED",
        status: input.dataContract.overall_status,
        direction: lastBar.close >= (lastBar.open ?? lastBar.close) ? "BULLISH" : "BEARISH",
        supporting_observations: [`RVOL=${rvol}x`],
        limitations: "Elevated volume reflects cluster activity only, not institutional identity.",
      },
      `VOLUME_ACTIVITY_${input.timeframe}_${lastBar.timestamp}`
    );
  }

  // 2. Price Impact Detector & 3. Absorption Candidate
  const lowProgress = atr > 0 ? lastMove <= atr * 0.45 && lastRange <= atr * 0.85 : lastMove <= lastRange * 0.3;
  const highVolume = rvol !== null && rvol >= 1.65;
  if (rvol !== null) {
    if (highVolume && lowProgress) {
      const priorDown = bars.length >= 3 && bars[bars.length - 2].close < (bars[bars.length - 2].open ?? bars[bars.length - 2].close);
      const absDir: BigPlayerObservationItem["direction"] = priorDown ? "BULLISH" : "BEARISH";
      const label = priorDown
        ? "SELLING_PRESSURE_WITH_LIMITED_DOWNSIDE_PROGRESS — ABSORPTION_HYPOTHESIS"
        : "BUYING_PRESSURE_WITH_LIMITED_UPSIDE_PROGRESS — ABSORPTION_HYPOTHESIS";
      pushObs(
        {
          signal_type: "ABSORPTION_CANDIDATE",
          label,
          observed_condition: `High relative volume (${rvol}x) produced limited net price progress (${round2(lastMove)} pts vs ATR ${round2(atr)})`,
          provenance: aggressorStatus === "PROXY" ? "PROXY" : "HYPOTHESIS",
          status: input.dataContract.overall_status,
          direction: absDir,
          supporting_observations: [
            `RVOL=${rvol}x`,
            `NetMove=${round2(lastMove)} <= 0.45x ATR`,
            depthStatus === "AVAILABLE" ? `DepthImbalance=${input.depthImbalance ?? "observed"}` : "Depth unavailable",
          ],
          limitations: "Absorption candidate hypothesis only — never treated as confirmed institutional buying/selling.",
        },
        `ABSORPTION_HYPOTHESIS_${input.timeframe}_${lastBar.timestamp}`
      );
      pushObs(
        {
          signal_type: "PRICE_IMPACT_LOW",
          label: "PRICE_IMPACT_LOW",
          observed_condition: `Low price displacement per unit volume (RVOL=${rvol}x, progress=${round2(lastMove)})`,
          provenance: "DERIVED",
          status: input.dataContract.overall_status,
          direction: "NEUTRAL",
          supporting_observations: [`RVOL=${rvol}x`],
          limitations: "Other market participants and liquidity resting on opposite side also affect impact.",
        },
        `ABSORPTION_HYPOTHESIS_${input.timeframe}_${lastBar.timestamp}`
      );
    } else if (highVolume && atr > 0 && lastMove >= atr * 1.25) {
      pushObs(
        {
          signal_type: "PRICE_IMPACT_HIGH",
          label: "PRICE_IMPACT_HIGH",
          observed_condition: `High volume (${rvol}x) accompanied by strong directional displacement (${round2(lastMove)} pts)`,
          provenance: "DERIVED",
          status: input.dataContract.overall_status,
          direction: lastBar.close >= (lastBar.open ?? lastBar.close) ? "BULLISH" : "BEARISH",
          supporting_observations: [`RVOL=${rvol}x`, `Move=${round2(lastMove)}`],
          limitations: "High impact reflects thin opposing liquidity or aggressive participation, not named actor intent.",
        },
        `VOLUME_ACTIVITY_${input.timeframe}_${lastBar.timestamp}`
      );
    }
  }

  // 4. Depth Replenishment & Liquidity Withdrawal
  if (depthSummary && depthSummary.state === "AVAILABLE") {
    if (depthSummary.replenishment_events > 0) {
      pushObs(
        {
          signal_type: "REPLENISHMENT_OBSERVED",
          label: "REPLENISHMENT_OBSERVED",
          observed_condition: `${depthSummary.replenishment_events} visible resting depth replenishment event(s) across ${depthSummary.snapshots_analyzed} snapshots`,
          provenance: "HYPOTHESIS",
          status: depthStatus === "STALE" ? "STALE" : "AVAILABLE",
          direction: (input.depthImbalance ?? 0) >= 0 ? "BULLISH" : "BEARISH",
          supporting_observations: [`Replenishments=${depthSummary.replenishment_events}`],
          limitations: "Hidden iceberg/reserve orders are invisible; participant identity unknown.",
        },
        `DEPTH_MICROSTRUCTURE_${lastBar.timestamp}`
      );
    }
    if (depthSummary.withdrawal_events > 0) {
      pushObs(
        {
          signal_type: "LIQUIDITY_WITHDRAWAL",
          label: "LIQUIDITY_WITHDRAWAL",
          observed_condition: `${depthSummary.withdrawal_events} visible depth withdrawal/cancellation event(s)`,
          provenance: "HYPOTHESIS",
          status: depthStatus === "STALE" ? "STALE" : "AVAILABLE",
          direction: "NEUTRAL",
          supporting_observations: [`Withdrawals=${depthSummary.withdrawal_events}`],
          limitations: "Cancellation intent (spoofing vs risk re-quoting) cannot be determined from L1-L5 depth.",
        },
        `DEPTH_MICROSTRUCTURE_${lastBar.timestamp}`
      );
    }
  }

  // 5. Positioning Context (OI + Price + Options IV/PCR)
  if (oiStatus === "AVAILABLE" && input.oiRegime) {
    const dir: BigPlayerObservationItem["direction"] =
      input.oiRegime === "LONG_BUILDUP" || input.oiRegime === "SHORT_COVERING"
        ? "BULLISH"
        : input.oiRegime === "SHORT_BUILDUP" || input.oiRegime === "LONG_UNWINDING"
        ? "BEARISH"
        : "NEUTRAL";
    pushObs(
      {
        signal_type: "POSITIONING_CONTEXT",
        label: `POSITIONING_CONTEXT:${input.oiRegime}`,
        observed_condition: `OI regime=${input.oiRegime}, oiDelta=${input.oiDelta ?? "UNKNOWN"}, basis=${input.basis ?? "UNKNOWN"}, PCR=${input.oiPcr ?? "UNKNOWN"}`,
        provenance: "DERIVED",
        status: "AVAILABLE",
        direction: dir,
        supporting_observations: [`OI_REGIME=${input.oiRegime}`],
        limitations: "OI changes aggregate long/short opening/closing and cannot isolate individual traders.",
      },
      `DERIVATIVES_POSITIONING_${lastBar.timestamp}`
    );
  }

  // 6. Proxy Order-Flow Delta (never labeled OBSERVED!)
  if (aggressorStatus === "PROXY") {
    const proxyDir: BigPlayerObservationItem["direction"] =
      (input.cvdSlope ?? 0) > 0 || (input.aggressorBuyVolume ?? 0) > (input.aggressorSellVolume ?? 0)
        ? "BULLISH"
        : (input.cvdSlope ?? 0) < 0 || (input.aggressorSellVolume ?? 0) > (input.aggressorBuyVolume ?? 0)
        ? "BEARISH"
        : "NEUTRAL";
    pushObs(
      {
        signal_type: "EXHAUSTION_CANDIDATE",
        label: "PROXY_FLOW_CONTEXT",
        observed_condition: `Proxy order-flow metric evaluated (cvdSlope=${input.cvdSlope ?? "null"}) without native tick aggressor feed`,
        provenance: "PROXY",
        status: "AVAILABLE",
        direction: proxyDir,
        supporting_observations: ["PROXY_ORDER_FLOW_INPUT"],
        limitations: "Proxy order flow is approximated and explicitly marked PROXY.",
      },
      `PROXY_FLOW_${input.timeframe}_${lastBar.timestamp}`
    );
  }

  // 7. Combined Institutional Behaviour Hypothesis (only when >= 2 independent observations align)
  const uniqueGroups = new Set(evidenceItems.map((e) => e.independenceGroup));
  if (uniqueGroups.size >= 2) {
    const bullCount = observations.filter((o) => o.direction === "BULLISH").length;
    const bearCount = observations.filter((o) => o.direction === "BEARISH").length;
    const hypDir: BigPlayerObservationItem["direction"] =
      bullCount > bearCount ? "BULLISH" : bearCount > bullCount ? "BEARISH" : "NEUTRAL";
    pushObs(
      {
        signal_type: "INSTITUTIONAL_BEHAVIOUR_HYPOTHESIS",
        label: "INSTITUTIONAL_BEHAVIOUR_HYPOTHESIS",
        observed_condition: `${uniqueGroups.size} independent observable clues aligned (${observations.map((o) => o.signal_type).join(", ")})`,
        provenance: "HYPOTHESIS",
        status: "AVAILABLE",
        direction: hypDir,
        supporting_observations: evidenceItems.map((e) => e.evidenceId),
        limitations: scientificBoundary,
      },
      `BIG_PLAYER_SYNTHESIS_${input.timeframe}_${lastBar.timestamp}`
    );
  }

  const headline = observations.length
    ? observations[observations.length - 1].label
    : aggressorStatus === "UNKNOWN" && depthStatus === "UNKNOWN"
    ? "AGGRESSOR_AND_DEPTH_UNAVAILABLE — UNKNOWN"
    : "NO_ANOMALOUS_ACTIVITY — NEUTRAL_HYPOTHESIS";

  const overallProvenance: BigPlayerBehaviourResult["provenance"] =
    aggressorStatus === "PROXY"
      ? "PROXY"
      : observations.length > 0
      ? "HYPOTHESIS"
      : "UNKNOWN";

  return {
    engine_id: "BigPlayerBehaviourEngine",
    methodology_version: methodVer,
    instrument: input.instrument,
    asset_class: String(input.assetClass),
    timeframe: input.timeframe,
    evaluated_at: evalIso,
    status: observations.length > 0 ? input.dataContract.overall_status : "UNKNOWN",
    provenance: overallProvenance,
    aggressor_classification_status: aggressorStatus,
    delta_status: deltaStatus,
    depth_status: depthStatus,
    oi_positioning_status: oiStatus,
    hypothesis_headline: headline,
    scientific_boundary_note: scientificBoundary,
    observations,
    evidence_items: evidenceItems,
    limitations,
    signal_authority: false,
  };
}

// =====================================================================
// P3 — ChartPsychologyEngine (10-Step Integrated Auction Reading)
// =====================================================================

export function evaluateChartPsychology(
  input: PsychologyEvaluationInput,
  candleRes?: CandlePsychologyResult
): ChartPsychologySnapshot {
  const methodVer = PSYCHOLOGY_METHOD_VERSIONS.ChartPsychologyEngine;
  const bars = input.bars;
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const evalIso = lastBar?.timestamp || new Date().toISOString();
  const replayMode = input.replayMode ?? (input.dataContract.mode === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY");
  const lb = Math.max(2, input.swingLookback ?? 3);
  const bosMaxAge = input.bosMaxAgeBars ?? 25;
  const limitations: string[] = [];

  if (!lastBar || bars.length < 8 || !input.dataContract.ohlc_valid) {
    return {
      engine_id: "ChartPsychologyEngine",
      methodology_version: methodVer,
      snapshot_type: "CHART_CONTEXT_SNAPSHOT",
      instrument: input.instrument,
      asset_class: String(input.assetClass),
      timeframe: input.timeframe,
      evaluated_at: evalIso,
      status: !input.dataContract.ohlc_valid ? "INVALID" : "UNKNOWN",
      analysis_sequence: [],
      htf_context: {
        alignment: "UNKNOWN",
        htf_bias: "UNKNOWN",
        ltf_bias: "UNKNOWN",
        conflict_detected: false,
        conflict_detail: null,
      },
      market_regime: input.marketRegime.primary_regime,
      swing_structure: {
        bias: "UNKNOWN",
        latest_break_event: null,
        latest_break_age_bars: null,
        bos_freshness: "UNKNOWN",
        protected_high: null,
        protected_low: null,
      },
      price_location: {
        zone: "UNKNOWN",
        range_position_pct: null,
        dealing_high: null,
        dealing_low: null,
      },
      liquidity_map: {
        eqh_count: 0,
        eql_count: 0,
        pdh: input.pdh ?? null,
        pdl: input.pdl ?? null,
        nearest_bsl: null,
        nearest_ssl: null,
      },
      auction_context: {
        poc: input.poc ?? null,
        vah: input.vah ?? null,
        val: input.val ?? null,
        acceptance_state: "UNKNOWN",
        session_phase: input.sessionPhase ?? "CLOSED",
      },
      correlated_groups_used: [],
      invalidation_and_alternative: {
        invalidation_level: null,
        invalidation_reason: "Insufficient OHLC bars for chart context.",
        alternative_scenario: "WAIT for minimum 8 valid bars.",
      },
      evidence_items: [],
      limitations: ["Fewer than 8 valid OHLC bars available."],
      signal_authority: false,
    };
  }

  const tailBars = bars.slice(-180);
  const structRes = evaluateStructureWithProtectedSwings(tailBars, lb);
  const liqLevels = evaluateLiquidityLevels(
    tailBars,
    0.001,
    String(input.assetClass).toUpperCase() === "FUTURES" ? "FUTURES" : "SPOT"
  );
  const zones = evaluateZoneLifecycles(tailBars, 60);

  // Step 1: HTF Context & LTF comparison
  const mtf = input.mtfRows || [];
  const htfRows = mtf.filter((r) => r.role === "HTF_CONFIRMATION" && r.timeframe !== "1M" && r.trend !== "UNAVAILABLE");
  const htfBull = htfRows.filter((r) => r.trend === "BULLISH").length;
  const htfBear = htfRows.filter((r) => r.trend === "BEARISH").length;
  const htfBias: ChartPsychologySnapshot["htf_context"]["htf_bias"] =
    htfRows.length === 0
      ? "UNKNOWN"
      : htfBull > 0 && htfBear > 0 && Math.abs(htfBull - htfBear) <= 1
      ? "MIXED"
      : htfBull > htfBear
      ? "BULLISH"
      : htfBear > htfBull
      ? "BEARISH"
      : "NEUTRAL";

  const ltfRows = mtf.filter((r) => (r.role === "EXECUTION" || r.role === "CORE_SETUP") && r.trend !== "UNAVAILABLE");
  const ltfBiasFromMtf =
    ltfRows.length > 0
      ? ltfRows[0].trend === "BULLISH" || ltfRows[0].trend === "BEARISH"
        ? ltfRows[0].trend
        : "NEUTRAL"
      : null;
  const ltfBias: ChartPsychologySnapshot["htf_context"]["ltf_bias"] =
    ltfBiasFromMtf ??
    (structRes.structure_bias !== "NEUTRAL" ? structRes.structure_bias : "NEUTRAL");

  const htfLtfConflict =
    (htfBias === "BULLISH" && ltfBias === "BEARISH") ||
    (htfBias === "BEARISH" && ltfBias === "BULLISH") ||
    htfBias === "MIXED";

  const alignment: ChartPsychologySnapshot["htf_context"]["alignment"] =
    htfBias === "UNKNOWN"
      ? "UNKNOWN"
      : htfLtfConflict
      ? "CONFLICTED"
      : htfBias === "BULLISH" && ltfBias === "BULLISH"
      ? "ALIGNED_BULLISH"
      : htfBias === "BEARISH" && ltfBias === "BEARISH"
      ? "ALIGNED_BEARISH"
      : "NEUTRAL";

  const conflictDetail = htfLtfConflict
    ? `HTF=${htfBias} conflicts with LTF=${ltfBias}; conflict preserved transparently.`
    : null;
  if (conflictDetail) limitations.push(conflictDetail);

  // Step 3: Swing structure & BOS freshness proof
  const latestBreak = structRes.breaks[structRes.breaks.length - 1] ?? null;
  let breakAgeBars: number | null = null;
  if (latestBreak) {
    const bIdx = tailBars.findIndex((b) => b.timestamp === latestBreak.time);
    if (bIdx >= 0) breakAgeBars = tailBars.length - 1 - bIdx;
  }
  const bosFreshness: ChartPsychologySnapshot["swing_structure"]["bos_freshness"] = !latestBreak
    ? "UNKNOWN"
    : breakAgeBars !== null && breakAgeBars <= bosMaxAge
    ? "FRESH"
    : "EXPIRED";

  if (bosFreshness === "EXPIRED") {
    limitations.push(
      `Latest structure break (${latestBreak?.event}) is ${breakAgeBars} bars old (>${bosMaxAge}); marked EXPIRED without freshness proof.`
    );
  }

  // Step 5: Price location (Premium / Discount / Equilibrium)
  const dealWindow = tailBars.slice(-40);
  const dealHigh = Math.max(...dealWindow.map((b) => safeFiniteNumber(b.high) ?? b.close));
  const dealLow = Math.min(...dealWindow.map((b) => safeFiniteNumber(b.low) ?? b.close));
  const span = dealHigh - dealLow;
  const posPct = span > 0 ? round2(((lastBar.close - dealLow) / span) * 100) : null;
  const locZone: ChartPsychologySnapshot["price_location"]["zone"] =
    posPct === null ? "UNKNOWN" : posPct >= 62 ? "PREMIUM" : posPct <= 38 ? "DISCOUNT" : "EQUILIBRIUM";

  // Step 6: Liquidity map
  const eqhCount = liqLevels.filter((l) => l.liquidity_type === "EQH").length;
  const eqlCount = liqLevels.filter((l) => l.liquidity_type === "EQL").length;
  const bslLevels = liqLevels.filter((l) => l.liquidity_type === "BSL" || l.liquidity_type === "EQH").map((l) => l.price);
  const sslLevels = liqLevels.filter((l) => l.liquidity_type === "SSL" || l.liquidity_type === "EQL").map((l) => l.price);
  const nearestBsl = bslLevels.filter((p) => p >= lastBar.close).sort((a, b) => a - b)[0] ?? dealHigh;
  const nearestSsl = sslLevels.filter((p) => p <= lastBar.close).sort((a, b) => b - a)[0] ?? dealLow;

  // Step 7: Auction acceptance/rejection
  let acceptanceState: ChartPsychologySnapshot["auction_context"]["acceptance_state"] = "UNKNOWN";
  if (input.vah != null && input.val != null) {
    if (lastBar.close > input.vah) acceptanceState = "ACCEPTING_ABOVE_VA";
    else if (lastBar.close < input.val) acceptanceState = "ACCEPTING_BELOW_VA";
    else acceptanceState = "INSIDE_VALUE";
  }

  // Step 10: Invalidation & alternative
  const invLevel =
    structRes.structure_bias === "BULLISH"
      ? structRes.latest_protected_low?.price ?? dealLow
      : structRes.structure_bias === "BEARISH"
      ? structRes.latest_protected_high?.price ?? dealHigh
      : null;

  const structureGroup = `PRICE_STRUCTURE_${input.timeframe}_${lastBar.timestamp}`;
  const htfGroup = `HTF_CONTEXT_${input.timeframe}`;
  const auctionGroup = `AUCTION_CONTEXT_${input.timeframe}_${lastBar.timestamp}`;
  const openZonesCount = zones.filter((z) => z.lifecycle_state !== "INVALIDATED" && z.lifecycle_state !== "EXPIRED").length;

  const analysisSequence: ChartPsychologySnapshot["analysis_sequence"] = [
    {
      step: 1,
      stage: "Higher Timeframe Context",
      finding: `HTF=${htfBias}, LTF=${ltfBias}, alignment=${alignment}`,
      status: htfLtfConflict ? "CONFLICTED" : htfBias === "UNKNOWN" ? "UNKNOWN" : "AVAILABLE",
      independence_group: htfGroup,
    },
    {
      step: 2,
      stage: "Market Regime",
      finding: `${input.marketRegime.primary_regime} (${input.marketRegime.transition_state})`,
      status: input.marketRegime.primary_regime === "UNKNOWN_REGIME" ? "UNKNOWN" : "AVAILABLE",
      independence_group: structureGroup,
    },
    {
      step: 3,
      stage: "Major Swing Structure",
      finding: `Bias=${structRes.structure_bias}, Break=${latestBreak?.event ?? "NONE"} (${bosFreshness})`,
      status: bosFreshness === "EXPIRED" ? "STALE" : "AVAILABLE",
      independence_group: structureGroup,
    },
    {
      step: 4,
      stage: "Important Levels & Zones",
      finding: `Open zones=${openZonesCount}, PDH=${input.pdh ?? "N/A"}, PDL=${input.pdl ?? "N/A"}`,
      status: "AVAILABLE",
      independence_group: structureGroup,
    },
    {
      step: 5,
      stage: "Price Location",
      finding: `${locZone} (${posPct ?? "N/A"}% of dealing range ${round2(dealLow)}–${round2(dealHigh)})`,
      status: locZone === "UNKNOWN" ? "UNKNOWN" : "AVAILABLE",
      independence_group: structureGroup,
    },
    {
      step: 6,
      stage: "Liquidity Map",
      finding: `EQH=${eqhCount}, EQL=${eqlCount}, Nearest BSL=${round2(nearestBsl)}, SSL=${round2(nearestSsl)}`,
      status: "AVAILABLE",
      independence_group: structureGroup,
    },
    {
      step: 7,
      stage: "Volume & Participation",
      finding: candleRes?.metrics.relative_volume != null ? `RVOL=${candleRes.metrics.relative_volume}x` : "Volume/RVOL unavailable or NOT_SUPPORTED",
      status: candleRes?.metrics.relative_volume != null ? "AVAILABLE" : "UNKNOWN",
      independence_group: `VOLUME_ACTIVITY_${input.timeframe}_${lastBar.timestamp}`,
    },
    {
      step: 8,
      stage: "Candle Response",
      finding: candleRes ? `${candleRes.classification} (${candleRes.direction})` : "Candle module not evaluated",
      status: candleRes?.status ?? "UNKNOWN",
      independence_group: `CANDLE_RESPONSE_${input.timeframe}_${lastBar.timestamp}`,
    },
    {
      step: 9,
      stage: "Lower Timeframe Confirmation",
      finding: `LTF bias=${ltfBias}${htfLtfConflict ? " (CONFLICTS with HTF)" : ""}`,
      status: htfLtfConflict ? "CONFLICTED" : "AVAILABLE",
      independence_group: htfGroup,
    },
    {
      step: 10,
      stage: "Invalidation & Alternative",
      finding: `Invalidation=${invLevel !== null ? round2(invLevel) : "NONE"}; Alt=${htfLtfConflict ? "Wait for HTF/LTF alignment" : "Monitor opposite boundary"}`,
      status: "AVAILABLE",
      independence_group: auctionGroup,
    },
  ];

  const evidenceItems: PsychologyEvidence[] = [];

  // Evidence 1: Structure/Location snapshot (grouped under PRICE_STRUCTURE so BOS + location + swings don't double-count)
  evidenceItems.push({
    evidenceId: makeEvidenceId([
      "ChartPsychologyEngine",
      "STRUCTURE_CONTEXT",
      input.instrument,
      input.timeframe,
      lastBar.timestamp,
      structRes.structure_bias,
      bosFreshness,
      methodVer,
    ]),
    engineId: "ChartPsychologyEngine",
    instrumentId: input.instrument,
    assetClass: String(input.assetClass),
    timeframe: input.timeframe,
    eventTime: latestBreak?.time || lastBar.timestamp,
    observationTime: evalIso,
    category: "CHART_CONTEXT",
    label: bosFreshness === "EXPIRED" ? "STALE_BOS_EXPIRED" : `CHART_CONTEXT_${structRes.structure_bias}_${locZone}`,
    direction: bosFreshness === "EXPIRED" ? "UNKNOWN" : structRes.structure_bias,
    provenance: "DERIVED",
    quality: bosFreshness === "EXPIRED" ? "STALE" : input.dataContract.overall_status,
    state: bosFreshness === "EXPIRED" ? "EXPIRED" : "ACTIVE",
    isProvisional: false,
    replayMode,
    supportingEvidenceIds: [],
    contradictingEvidenceIds: [],
    independenceGroup: structureGroup,
    invalidationCondition: invLevel !== null ? `Break beyond ${round2(invLevel)}` : null,
    expiryCondition: `BOS age > ${bosMaxAge} bars without fresh structural break`,
    methodologyVersion: methodVer,
    summary: `Structure=${structRes.structure_bias} (BOS freshness=${bosFreshness}), Location=${locZone} (${posPct ?? "N/A"}%), Regime=${input.marketRegime.primary_regime}`,
  });

  // Evidence 2: HTF/LTF Alignment or Conflict
  evidenceItems.push({
    evidenceId: makeEvidenceId([
      "ChartPsychologyEngine",
      "HTF_ALIGNMENT",
      input.instrument,
      input.timeframe,
      lastBar.timestamp,
      alignment,
      methodVer,
    ]),
    engineId: "ChartPsychologyEngine",
    instrumentId: input.instrument,
    assetClass: String(input.assetClass),
    timeframe: input.timeframe,
    eventTime: lastBar.timestamp,
    observationTime: evalIso,
    category: "CHART_CONTEXT",
    label: htfLtfConflict ? "HTF_LTF_CONFLICT" : `HTF_ALIGNMENT_${alignment}`,
    direction: htfLtfConflict ? "MIXED" : htfBias === "BULLISH" ? "BULLISH" : htfBias === "BEARISH" ? "BEARISH" : "UNKNOWN",
    provenance: htfBias === "UNKNOWN" ? "UNKNOWN" : "DERIVED",
    quality: htfBias === "UNKNOWN" ? "UNKNOWN" : "AVAILABLE",
    state: htfBias === "UNKNOWN" ? "UNKNOWN" : "ACTIVE",
    isProvisional: false,
    replayMode,
    supportingEvidenceIds: [],
    contradictingEvidenceIds: [],
    independenceGroup: htfGroup,
    invalidationCondition: "HTF structure reversal",
    expiryCondition: "Next HTF bar close",
    methodologyVersion: methodVer,
    summary: conflictDetail || `HTF=${htfBias}, LTF=${ltfBias} (${alignment})`,
  });

  return {
    engine_id: "ChartPsychologyEngine",
    methodology_version: methodVer,
    snapshot_type: "CHART_CONTEXT_SNAPSHOT",
    instrument: input.instrument,
    asset_class: String(input.assetClass),
    timeframe: input.timeframe,
    evaluated_at: evalIso,
    status: input.dataContract.overall_status,
    analysis_sequence: analysisSequence,
    htf_context: {
      alignment,
      htf_bias: htfBias,
      ltf_bias: ltfBias,
      conflict_detected: htfLtfConflict,
      conflict_detail: conflictDetail,
    },
    market_regime: input.marketRegime.primary_regime,
    swing_structure: {
      bias: bosFreshness === "EXPIRED" ? "UNKNOWN" : structRes.structure_bias,
      latest_break_event: latestBreak?.event ?? null,
      latest_break_age_bars: breakAgeBars,
      bos_freshness: bosFreshness,
      protected_high: structRes.latest_protected_high?.price ?? null,
      protected_low: structRes.latest_protected_low?.price ?? null,
    },
    price_location: {
      zone: locZone,
      range_position_pct: posPct,
      dealing_high: round2(dealHigh),
      dealing_low: round2(dealLow),
    },
    liquidity_map: {
      eqh_count: eqhCount,
      eql_count: eqlCount,
      pdh: input.pdh ?? null,
      pdl: input.pdl ?? null,
      nearest_bsl: round2(nearestBsl),
      nearest_ssl: round2(nearestSsl),
    },
    auction_context: {
      poc: input.poc ?? null,
      vah: input.vah ?? null,
      val: input.val ?? null,
      acceptance_state: acceptanceState,
      session_phase: input.sessionPhase ?? "CLOSED",
    },
    correlated_groups_used: Array.from(new Set([structureGroup, htfGroup, auctionGroup])),
    invalidation_and_alternative: {
      invalidation_level: invLevel !== null ? round2(invLevel) : null,
      invalidation_reason:
        invLevel !== null
          ? `Structure invalidates on close beyond ${round2(invLevel)}`
          : "Range-bound without clear protected swing invalidation",
      alternative_scenario: htfLtfConflict
        ? "Preserve conflict; abstain or wait for HTF/LTF alignment"
        : structRes.structure_bias === "BULLISH"
        ? "Watch for failed high sweep / bearish CHoCH"
        : "Watch for failed low sweep / bullish CHoCH",
    },
    evidence_items: evidenceItems,
    limitations,
    signal_authority: false,
  };
}

// =====================================================================
// P4 — TrapPsychologyEngine (Event-Driven Lifecycle & Reclaim/Follow-Through)
// =====================================================================

export function evaluateTrapPsychology(
  input: PsychologyEvaluationInput,
  candleRes?: CandlePsychologyResult
): TrapPsychologyResult {
  const methodVer = PSYCHOLOGY_METHOD_VERSIONS.TrapPsychologyEngine;
  const bars = input.bars;
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const evalIso = lastBar?.timestamp || new Date().toISOString();
  const replayMode = input.replayMode ?? (input.dataContract.mode === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY");
  const lb = Math.max(2, input.swingLookback ?? 3);
  const limitations: string[] = [
    "Liquidity sweeps without reclaim/rejection are never labeled confirmed traps; breakouts with sustained acceptance are never labeled false breakouts.",
  ];

  if (!lastBar || bars.length < 10 || !input.dataContract.ohlc_valid) {
    return {
      engine_id: "TrapPsychologyEngine",
      methodology_version: methodVer,
      instrument: input.instrument,
      asset_class: String(input.assetClass),
      timeframe: input.timeframe,
      evaluated_at: evalIso,
      status: !input.dataContract.ohlc_valid ? "INVALID" : "UNKNOWN",
      active_traps: [],
      invalidated_or_expired_traps: [],
      sweep_without_reclaim_blocked_count: 0,
      acceptance_not_labeled_false_breakout_count: 0,
      evidence_items: [],
      limitations,
      signal_authority: false,
    };
  }

  const tailBars = bars.slice(-140);
  const sweeps = evaluateSweepLifecycle(tailBars, lb, 10);
  const atr = computeTrueRangeAtr(tailBars, Math.min(20, tailBars.length), tailBars.length - 1);
  const activeTraps: TrapLifecycleRecord[] = [];
  const invalidatedTraps: TrapLifecycleRecord[] = [];
  const evidenceItems: PsychologyEvidence[] = [];
  let sweepWithoutReclaimBlocked = 0;
  let acceptanceCount = 0;

  // 1. Evaluate Sweep Lifecycles (BSL/SSL sweeps + Bull/Bear traps + Invalidation)
  for (const sw of sweeps) {
    const breachIdx = tailBars.findIndex((b) => b.timestamp === sw.breach_time);
    if (breachIdx < 0) continue;
    const afterBreach = tailBars.slice(breachIdx);
    const refLvl = sw.reference_level;
    const isBearishTrapSetup = sw.direction === "BEARISH"; // BSL sweep above high -> Bull Trap Candidate
    const trapType: TrapCategory = isBearishTrapSetup ? "BULL_TRAP_CANDIDATE" : "BEAR_TRAP_CANDIDATE";
    const sweepCategory: TrapCategory = isBearishTrapSetup ? "BUY_SIDE_LIQUIDITY_SWEEP" : "SELL_SIDE_LIQUIDITY_SWEEP";

    const extreme = isBearishTrapSetup
      ? Math.max(...afterBreach.slice(0, 3).map((b) => safeFiniteNumber(b.high) ?? b.close))
      : Math.min(...afterBreach.slice(0, 3).map((b) => safeFiniteNumber(b.low) ?? b.close));

    const transitions: TrapLifecycleRecord["state_transitions"] = [
      {
        from_stage: null,
        to_stage: "LEVEL_IDENTIFIED",
        timestamp: sw.breach_time,
        reason: `Reference liquidity level ${round2(refLvl)} identified`,
      },
      {
        from_stage: "LEVEL_IDENTIFIED",
        to_stage: "LEVEL_BREACHED_UNCONFIRMED",
        timestamp: sw.breach_time,
        reason: `${sweepCategory} breached ${round2(refLvl)}`,
      },
    ];

    // Check if there was a reclaim/rejection back inside the level
    let reclaimTime: string | null = null;
    let reclaimIdx = -1;
    for (let k = 0; k < Math.min(afterBreach.length, 5); k++) {
      const bk = afterBreach[k];
      if (isBearishTrapSetup ? bk.close < refLvl : bk.close > refLvl) {
        reclaimTime = bk.timestamp;
        reclaimIdx = k;
        break;
      }
    }

    // Check sustained acceptance beyond the level (2+ closes holding outside) -> NOT a false breakout!
    const sustainedOutside =
      afterBreach.length >= 2 &&
      afterBreach.slice(0, 3).filter((bk) => (isBearishTrapSetup ? bk.close > refLvl : bk.close < refLvl)).length >= 2 &&
      reclaimIdx === -1;

    if (sustainedOutside) {
      acceptanceCount++;
      transitions.push({
        from_stage: "LEVEL_BREACHED_UNCONFIRMED",
        to_stage: "CONTINUATION_ACCEPTANCE",
        timestamp: afterBreach[Math.min(2, afterBreach.length - 1)].timestamp,
        reason: `Sustained acceptance beyond ${round2(refLvl)}; NOT labeled false breakout.`,
      });
      continue;
    }

    if (!reclaimTime) {
      sweepWithoutReclaimBlocked++;
      const ageBars = tailBars.length - 1 - breachIdx;
      const trapId = `TRAP_${sw.sweep_id}`;
      const unconfirmedRecord: TrapLifecycleRecord = {
        trap_id: trapId,
        trap_type: sweepCategory,
        lifecycle_stage: "LEVEL_BREACHED_UNCONFIRMED",
        reference_level_name: isBearishTrapSetup ? "BSL / Prior High" : "SSL / Prior Low",
        reference_level: round2(refLvl),
        breach_time: sw.breach_time,
        reclaim_time: null,
        follow_through_status: "PENDING",
        supporting_evidence_ids: [],
        contradictory_evidence_ids: [],
        invalidation_level: round2(extreme),
        invalidation_time: null,
        evidence_age_bars: ageBars,
        calibration_status: "UNKNOWN",
        hypothesis_label: "UNCONFIRMED_BREACH_NO_RECLAIM",
        provenance: "DERIVED",
        state_transitions: transitions,
      };
      activeTraps.push(unconfirmedRecord);
      evidenceItems.push({
        evidenceId: makeEvidenceId(["TrapPsychologyEngine", trapId, "UNCONFIRMED", sw.breach_time, methodVer]),
        engineId: "TrapPsychologyEngine",
        instrumentId: input.instrument,
        assetClass: String(input.assetClass),
        timeframe: input.timeframe,
        eventTime: sw.breach_time,
        observationTime: evalIso,
        category: "TRAP",
        label: "SWEEP_WITHOUT_RECLAIM_UNCONFIRMED",
        direction: "UNKNOWN",
        provenance: "DERIVED",
        quality: input.dataContract.overall_status,
        state: "PROVISIONAL",
        isProvisional: true,
        replayMode,
        supportingEvidenceIds: [],
        contradictingEvidenceIds: [],
        independenceGroup: `TRAP_SWEEP_${sw.breach_time}`,
        invalidationCondition: `Sustained close beyond ${round2(refLvl)}`,
        expiryCondition: "2 bars without reclaim",
        methodologyVersion: methodVer,
        summary: `${sweepCategory} at ${round2(refLvl)} has NOT reclaimed yet; trap confirmation blocked.`,
      });
      continue;
    }

    transitions.push({
      from_stage: "LEVEL_BREACHED_UNCONFIRMED",
      to_stage: "RECLAIM_OR_REJECTION_OBSERVED",
      timestamp: reclaimTime,
      reason: `Price reclaimed back ${isBearishTrapSetup ? "below" : "above"} ${round2(refLvl)}`,
    });

    // Check subsequent bars for follow-through OR later invalidation!
    const postReclaim = afterBreach.slice(reclaimIdx + 1);
    let invalidatedAt: string | null = null;
    let followThroughConfirmed = false;
    const invBuffer = atr > 0 ? atr * 0.05 : 0;

    const reclaimBar = afterBreach[reclaimIdx];
    const reclaimLow = reclaimBar ? (safeFiniteNumber(reclaimBar.low) ?? reclaimBar.close) : refLvl;
    const reclaimHigh = reclaimBar ? (safeFiniteNumber(reclaimBar.high) ?? reclaimBar.close) : refLvl;
    for (const pb of postReclaim) {
      if (isBearishTrapSetup ? pb.close > extreme + invBuffer : pb.close < extreme - invBuffer) {
        invalidatedAt = pb.timestamp;
        break;
      }
      if (isBearishTrapSetup ? pb.close < reclaimLow : pb.close > reclaimHigh) {
        followThroughConfirmed = true;
      }
    }

    const ageBars = tailBars.length - 1 - breachIdx;
    let stage: TrapLifecycleStage = followThroughConfirmed
      ? "TRAP_HYPOTHESIS_SUPPORTED"
      : "TRAP_CANDIDATE_AWAITING_FOLLOW_THROUGH";
    let ftStatus: TrapLifecycleRecord["follow_through_status"] = followThroughConfirmed
      ? "FAILED_TRAP_SUPPORTED"
      : "PENDING";

    if (invalidatedAt) {
      stage = "INVALIDATED";
      ftStatus = "INVALIDATED";
      transitions.push({
        from_stage: "RECLAIM_OR_REJECTION_OBSERVED",
        to_stage: "INVALIDATED",
        timestamp: invalidatedAt,
        reason: `Trap invalidated after close breached extreme ${round2(extreme)}`,
      });
    } else if (followThroughConfirmed) {
      transitions.push({
        from_stage: "RECLAIM_OR_REJECTION_OBSERVED",
        to_stage: "TRAP_HYPOTHESIS_SUPPORTED",
        timestamp: postReclaim[0]?.timestamp || reclaimTime,
        reason: `Follow-through failure confirmed after reclaim of ${round2(refLvl)}`,
      });
    } else if (ageBars > 15) {
      stage = "EXPIRED";
      transitions.push({
        from_stage: "RECLAIM_OR_REJECTION_OBSERVED",
        to_stage: "EXPIRED",
        timestamp: evalIso,
        reason: `Trap candidate expired after ${ageBars} bars without follow-through`,
      });
    }

    const supIds = candleRes?.evidence_items.map((e) => e.evidenceId) ?? [];
    const trapRec: TrapLifecycleRecord = {
      trap_id: `TRAP_${sw.sweep_id}`,
      trap_type: trapType,
      lifecycle_stage: stage,
      reference_level_name: isBearishTrapSetup ? "BSL / Resistance" : "SSL / Support",
      reference_level: round2(refLvl),
      breach_time: sw.breach_time,
      reclaim_time: reclaimTime,
      follow_through_status: ftStatus,
      supporting_evidence_ids: supIds,
      contradictory_evidence_ids: [],
      invalidation_level: round2(extreme),
      invalidation_time: invalidatedAt,
      evidence_age_bars: ageBars,
      calibration_status: "UNKNOWN",
      hypothesis_label:
        stage === "INVALIDATED"
          ? `${trapType}_INVALIDATED`
          : stage === "TRAP_HYPOTHESIS_SUPPORTED"
          ? `${trapType}_HYPOTHESIS`
          : `${trapType}_CANDIDATE`,
      provenance: "HYPOTHESIS",
      state_transitions: transitions,
    };

    if (stage === "INVALIDATED" || stage === "EXPIRED") {
      invalidatedTraps.push(trapRec);
    } else {
      activeTraps.push(trapRec);
    }

    evidenceItems.push({
      evidenceId: makeEvidenceId(["TrapPsychologyEngine", trapRec.trap_id, stage, reclaimTime, methodVer]),
      engineId: "TrapPsychologyEngine",
      instrumentId: input.instrument,
      assetClass: String(input.assetClass),
      timeframe: input.timeframe,
      eventTime: reclaimTime,
      observationTime: evalIso,
      category: "TRAP",
      label: trapRec.hypothesis_label,
      direction: stage === "INVALIDATED" || stage === "EXPIRED" ? "UNKNOWN" : isBearishTrapSetup ? "BEARISH" : "BULLISH",
      provenance: "HYPOTHESIS",
      quality: input.dataContract.overall_status,
      state: stage === "INVALIDATED" ? "INVALIDATED" : stage === "EXPIRED" ? "EXPIRED" : "ACTIVE",
      isProvisional: stage === "TRAP_CANDIDATE_AWAITING_FOLLOW_THROUGH",
      replayMode,
      supportingEvidenceIds: supIds,
      contradictingEvidenceIds: [],
      independenceGroup: `TRAP_SWEEP_${sw.breach_time}`,
      invalidationCondition: `Close beyond extreme ${round2(extreme)}`,
      expiryCondition: "15 bars without directional follow-through",
      methodologyVersion: methodVer,
      summary: `${trapRec.hypothesis_label} @ ${round2(refLvl)} (stage=${stage}, ft=${ftStatus})`,
      metrics: {
        trap_type: trapType,
        lifecycle_stage: stage,
        reference_level: round2(refLvl),
        invalidation_level: round2(extreme),
        transitions_count: transitions.length,
      },
    });
  }

  // 2. Check Opening Range / Prior Range Breakout or Breakdown Failures & Auction Failure
  if (input.orHigh != null || input.orLow != null || (input.vah != null && input.val != null)) {
    const last = tailBars[tailBars.length - 1];
    const prev = tailBars[tailBars.length - 2];
    if (input.orHigh != null && prev.high != null && prev.high > input.orHigh && last.close < input.orHigh) {
      const id = `TRAP_BO_FAIL_${last.timestamp}`;
      activeTraps.push({
        trap_id: id,
        trap_type: "BREAKOUT_FAILURE",
        lifecycle_stage: "RECLAIM_OR_REJECTION_OBSERVED",
        reference_level_name: "Opening Range High",
        reference_level: round2(input.orHigh),
        breach_time: prev.timestamp,
        reclaim_time: last.timestamp,
        follow_through_status: "PENDING",
        supporting_evidence_ids: [],
        contradictory_evidence_ids: [],
        invalidation_level: round2(Math.max(prev.high, last.high ?? last.close)),
        invalidation_time: null,
        evidence_age_bars: 1,
        calibration_status: "UNKNOWN",
        hypothesis_label: "BREAKOUT_FAILURE_HYPOTHESIS",
        provenance: "HYPOTHESIS",
        state_transitions: [
          { from_stage: null, to_stage: "LEVEL_IDENTIFIED", timestamp: prev.timestamp, reason: "ORH identified" },
          { from_stage: "LEVEL_IDENTIFIED", to_stage: "LEVEL_BREACHED_UNCONFIRMED", timestamp: prev.timestamp, reason: "ORH breached" },
          { from_stage: "LEVEL_BREACHED_UNCONFIRMED", to_stage: "RECLAIM_OR_REJECTION_OBSERVED", timestamp: last.timestamp, reason: "Closed back below ORH" },
        ],
      });
    }
    if (input.vah != null && prev.high != null && prev.high > input.vah && last.close < input.vah) {
      activeTraps.push({
        trap_id: `TRAP_FA_VAH_${last.timestamp}`,
        trap_type: "FAILED_AUCTION",
        lifecycle_stage: "RECLAIM_OR_REJECTION_OBSERVED",
        reference_level_name: "Value Area High",
        reference_level: round2(input.vah),
        breach_time: prev.timestamp,
        reclaim_time: last.timestamp,
        follow_through_status: "PENDING",
        supporting_evidence_ids: [],
        contradictory_evidence_ids: [],
        invalidation_level: round2(Math.max(prev.high, last.high ?? last.close)),
        invalidation_time: null,
        evidence_age_bars: 1,
        calibration_status: "UNKNOWN",
        hypothesis_label: "FAILED_AUCTION_VAH_HYPOTHESIS",
        provenance: "HYPOTHESIS",
        state_transitions: [
          { from_stage: null, to_stage: "LEVEL_IDENTIFIED", timestamp: prev.timestamp, reason: "VAH identified" },
          { from_stage: "LEVEL_IDENTIFIED", to_stage: "RECLAIM_OR_REJECTION_OBSERVED", timestamp: last.timestamp, reason: "Rejected back inside Value Area" },
        ],
      });
    }
  }

  return {
    engine_id: "TrapPsychologyEngine",
    methodology_version: methodVer,
    instrument: input.instrument,
    asset_class: String(input.assetClass),
    timeframe: input.timeframe,
    evaluated_at: evalIso,
    status: input.dataContract.overall_status,
    active_traps: activeTraps,
    invalidated_or_expired_traps: invalidatedTraps,
    sweep_without_reclaim_blocked_count: sweepWithoutReclaimBlocked,
    acceptance_not_labeled_false_breakout_count: acceptanceCount,
    evidence_items: evidenceItems,
    limitations,
    signal_authority: false,
  };
}
