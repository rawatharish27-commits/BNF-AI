import {
  computeTrueRangeAtr,
  evaluateLiquidityLevels,
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
  splitSeparatedZones,
} from "./engines_core.js";
import { assessScopedDataContract, safeFiniteNumber } from "./data_contract.js";
import type {
  AdaptiveScenarioId,
  EvidenceModuleOutput,
  FieldQualityStatus,
  MarketRegimeState,
  MultiTimeframeRow,
  RawRow,
  ScopedDataContract,
  ThresholdProfile,
  TimeframeKey,
} from "./types.js";

function clampScore(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface EvidenceEvaluationContext {
  underlying: "BANKNIFTY" | "NIFTY";
  instrument: string;
  assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | string;
  timeframe: TimeframeKey;
  bars: RawRow[];
  ltfBars?: RawRow[];
  ltfTimeframe?: TimeframeKey;
  mtfRows: MultiTimeframeRow[];
  dataContract: ScopedDataContract;
  thresholdProfile: ThresholdProfile;
  marketRegime: MarketRegimeState;
  marketState: string;
  swingLookback?: number;
  fvgMinGap?: number;
  obMinimumBody?: number;
  // Derivatives & Auction Context (optional; may be UNKNOWN or NOT_SUPPORTED)
  vwap?: number | null;
  poc?: number | null;
  vah?: number | null;
  val?: number | null;
  futOi?: number | null;
  oiDelta?: number | null;
  oiRegime?: string | null;
  oiPcr?: number | null;
  volPcr?: number | null;
  depthImbalance?: number | null;
  hasDepth?: boolean;
  depthAgeSec?: number | null;
  hasGreeks?: boolean;
  atmIv?: number | null;
  indiaVix?: number | null;
  basis?: number | null;
  cvdSlope?: number | null;
  quoteAgeSec?: number | null;
  staleAfterSec?: number;
  streamConnected?: boolean;
  modeTag?: "LIVE" | "HISTORICAL" | "UNKNOWN";
  rrCandidate?: number | null;
}

/**
 * P1: Structure & Liquidity Evidence Module (standalone, never a universal gate).
 */
export function evaluateP1StructureLiquidity(ctx: EvidenceEvaluationContext): EvidenceModuleOutput {
  const applicable: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S13", "S14",
  ];
  const lastTs = ctx.bars.length ? ctx.bars[ctx.bars.length - 1].timestamp : null;
  if (ctx.bars.length < 8) {
    return {
      id: "P1",
      name: "Structure & Liquidity",
      status: "UNKNOWN",
      value: { bars_count: ctx.bars.length },
      score: 0,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: lastTs,
      timeframe: ctx.timeframe,
      methodology: "Protected Swing HH/HL/LH/LL, BOS/CHoCH, EQH/EQL & Sweep Lifecycle (E04/E06/E07)",
      confidence: 0,
      reasons: ["Fewer than 8 bars available for structure & liquidity derivation."],
      contradictory_evidence: [],
      missing_dependencies: ["min_8_ohlc_bars"],
      missing_data_reason: "Insufficient OHLC bars",
      data_quality: ctx.dataContract.overall_status,
      applicable_scenarios: applicable,
    };
  }

  const lb = Math.max(2, ctx.swingLookback ?? 3);
  const tailBars = ctx.bars.slice(-180);
  const structRes = evaluateStructureWithProtectedSwings(tailBars, lb);
  const sweeps = evaluateSweepLifecycle(tailBars, lb, 6);
  const liqLevels = evaluateLiquidityLevels(
    tailBars,
    0.001,
    ctx.assetClass === "FUTURES" ? "FUTURES" : "SPOT"
  );

  const latestBreak = structRes.breaks[structRes.breaks.length - 1] ?? null;
  const latestSweep = sweeps[sweeps.length - 1] ?? null;
  const recentSwings = structRes.external_swings.slice(-8);
  const hhCount = recentSwings.filter((s) => s.type === "HH" || s.type === "HL").length;
  const lhllCount = recentSwings.filter((s) => s.type === "LH" || s.type === "LL").length;
  const eqhCount = liqLevels.filter((l) => l.liquidity_type === "EQH").length;
  const eqlCount = liqLevels.filter((l) => l.liquidity_type === "EQL").length;

  const breakEvt = latestBreak ? String(latestBreak.event) : "";
  const isBullBreak = breakEvt.startsWith("BULLISH");
  const isBearBreak = breakEvt.startsWith("BEARISH");
  const sweepDir =
    latestSweep && (latestSweep.lifecycle_state === "RECLAIM_OR_REJECTION" || latestSweep.lifecycle_state === "RESOLVED")
      ? latestSweep.direction
      : null;

  let direction: EvidenceModuleOutput["direction"] = "NEUTRAL";
  if (isBullBreak && (!sweepDir || sweepDir === "BULLISH")) direction = "BULLISH";
  else if (isBearBreak && (!sweepDir || sweepDir === "BEARISH")) direction = "BEARISH";
  else if ((isBullBreak && sweepDir === "BEARISH") || (isBearBreak && sweepDir === "BULLISH")) direction = "MIXED";
  else if (structRes.structure_bias === "BULLISH" || structRes.structure_bias === "BEARISH") {
    direction = structRes.structure_bias;
  } else if (sweepDir === "BULLISH" || sweepDir === "BEARISH") {
    direction = sweepDir;
  }

  let rawScore = 25;
  const reasons: string[] = [];
  if (latestBreak) {
    rawScore += 30;
    reasons.push(`Latest structure event: ${breakEvt.replace(/_/g, " ")} at ${round2(latestBreak.reference)}`);
  }
  if (structRes.structure_bias !== "NEUTRAL") {
    rawScore += 18;
    reasons.push(`External swing bias: ${structRes.structure_bias} (HH/HL=${hhCount}, LH/LL=${lhllCount})`);
  }
  if (direction === "NEUTRAL" && !latestBreak && sweepDir === null) {
    const core15m = ctx.mtfRows.find(
      (r) =>
        r.timeframe === "15m" &&
        r.role === "CORE_SETUP" &&
        r.freshness !== "UNAVAILABLE" &&
        (r.trend === "BULLISH" || r.trend === "BEARISH") &&
        /BOS|CHoCH|HH\s*\/\s*HL|LH\s*\/\s*LL/i.test(`${r.structure} ${r.last_break}`)
    );
    if (core15m) {
      direction = core15m.trend as "BULLISH" | "BEARISH";
      rawScore += 22;
      reasons.push(`15m CORE_SETUP structure: ${core15m.structure} (${core15m.trend})`);
    }
  }
  if (latestSweep) {
    rawScore += latestSweep.lifecycle_state === "RESOLVED" || latestSweep.lifecycle_state === "RECLAIM_OR_REJECTION" ? 22 : 8;
    reasons.push(`Latest ${latestSweep.direction} sweep state: ${latestSweep.lifecycle_state} @ ${latestSweep.reference_level}`);
  }
  if (eqhCount > 0 || eqlCount > 0) {
    rawScore += 5;
    reasons.push(`Equal pools mapped: EQH=${eqhCount}, EQL=${eqlCount}`);
  }
  if (!reasons.length) reasons.push("Consolidating swings with no active BOS/CHoCH or reclaimed sweep.");

  const p1Contras: string[] = [];
  if (isBullBreak && sweepDir === "BEARISH") p1Contras.push("BULLISH_BREAK_OPPOSES_BSL_SWEEP_REJECTION");
  if (isBearBreak && sweepDir === "BULLISH") p1Contras.push("BEARISH_BREAK_OPPOSES_SSL_SWEEP_RECLAIM");

  const dqStatus: FieldQualityStatus = ctx.dataContract.ohlc_valid ? ctx.dataContract.overall_status : "INVALID";
  return {
    id: "P1",
    name: "Structure & Liquidity",
    status: dqStatus,
    value: {
      structure_bias: structRes.structure_bias,
      hh_hl_count: hhCount,
      lh_ll_count: lhllCount,
      latest_break: latestBreak,
      all_breaks_recent: structRes.breaks.slice(-6),
      latest_sweep: latestSweep,
      sweeps_recent: sweeps.slice(-6),
      eqh_count: eqhCount,
      eql_count: eqlCount,
      protected_high: structRes.latest_protected_high?.price ?? null,
      protected_low: structRes.latest_protected_low?.price ?? null,
      liquidity_levels_count: liqLevels.length,
    },
    score: clampScore(rawScore),
    direction,
    source: ctx.instrument,
    timestamp: lastTs,
    timeframe: ctx.timeframe,
    methodology: "Protected Swing HH/HL/LH/LL, BOS/CHoCH, EQH/EQL & Sweep Lifecycle (E04/E06/E07)",
    confidence: dqStatus === "AVAILABLE" ? 0.9 : dqStatus === "STALE" ? 0.55 : 0.25,
    reasons,
    contradictory_evidence: p1Contras,
    missing_dependencies: dqStatus === "AVAILABLE" ? [] : ["fresh_valid_ohlc"],
    missing_data_reason: dqStatus === "AVAILABLE" ? null : `OHLC status is ${dqStatus}`,
    data_quality: dqStatus,
    applicable_scenarios: applicable,
  };
}

/**
 * P2: Displacement & Momentum Evidence Module.
 */
export function evaluateP2DisplacementMomentum(ctx: EvidenceEvaluationContext): EvidenceModuleOutput {
  const applicable: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S06", "S07", "S08", "S09", "S10", "S11", "S12", "S13",
  ];
  const bars = ctx.bars.slice(-60);
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  if (bars.length < 6 || !lastBar) {
    return {
      id: "P2",
      name: "Displacement & Momentum",
      status: "UNKNOWN",
      value: { bars_count: bars.length },
      score: 0,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: lastBar?.timestamp ?? null,
      timeframe: ctx.timeframe,
      methodology: "Adaptive ATR Range Expansion, 2-Bar Impulse Follow-Through & Relative Volume (E09)",
      confidence: 0,
      reasons: ["Fewer than 6 bars available for displacement evaluation."],
      contradictory_evidence: [],
      missing_dependencies: ["min_6_ohlc_bars"],
      missing_data_reason: "Insufficient bars for ATR displacement",
      data_quality: ctx.dataContract.overall_status,
      applicable_scenarios: applicable,
    };
  }

  const atr = computeTrueRangeAtr(bars, 20, bars.length - 1);
  const mult = ctx.thresholdProfile.displacement_atr_mult || 1.4;
  const recent = bars.slice(-6);

  let latestDispDir: "BULLISH" | "BEARISH" | null = null;
  let maxRatio = 0;
  let dispRange = 0;
  let dispTime: string | null = null;
  let followThrough = false;
  let failedDisp = false;

  for (let i = recent.length - 1; i >= 0; i--) {
    const b = recent[i];
    const rng = (b.high ?? b.close) - (b.low ?? b.close);
    const ratio = atr > 0 ? round2(rng / atr) : 0;
    if (ratio >= mult) {
      latestDispDir = b.close >= (b.open ?? b.close) ? "BULLISH" : "BEARISH";
      maxRatio = ratio;
      dispRange = round2(rng);
      dispTime = b.timestamp;
      if (i < recent.length - 1) {
        const nextB = recent[i + 1];
        if (latestDispDir === "BULLISH") {
          followThrough = nextB.close >= b.close * 0.9995;
          failedDisp = nextB.close < (b.open ?? b.close);
        } else {
          followThrough = nextB.close <= b.close * 1.0005;
          failedDisp = nextB.close > (b.open ?? b.close);
        }
      }
      break;
    }
  }

  // Also check 2-bar consecutive impulse
  let twoBarImpulseDir: "BULLISH" | "BEARISH" | null = null;
  let twoBarMove = 0;
  if (!latestDispDir && atr > 0 && bars.length >= 3) {
    for (let i = bars.length - 1; i >= Math.max(1, bars.length - 5); i--) {
      const b1 = bars[i - 1];
      const b2 = bars[i];
      const move = b2.close - (b1.open ?? b1.close);
      if (Math.abs(move) >= atr * (mult * 1.25)) {
        twoBarImpulseDir = move >= 0 ? "BULLISH" : "BEARISH";
        twoBarMove = round2(Math.abs(move));
        break;
      }
    }
  }

  // Relative volume (strictly NOT_SUPPORTED on SPOT, UNKNOWN when volume absent)
  const isSpot = String(ctx.assetClass).toUpperCase() === "SPOT";
  const missingDeps: string[] = [];
  let rvol: number | null = null;
  if (isSpot) {
    missingDeps.push("volume_not_supported_for_spot");
  } else {
    const prevVols = bars
      .slice(-21, -1)
      .map((b) => safeFiniteNumber(b.volume))
      .filter((v): v is number => v !== null && v > 0);
    const curVol = safeFiniteNumber(lastBar.volume);
    if (curVol !== null && prevVols.length >= 5) {
      const meanV = prevVols.reduce((a, b) => a + b, 0) / prevVols.length;
      if (meanV > 0) rvol = round2(curVol / meanV);
    } else {
      missingDeps.push("volume");
    }
  }

  const effectiveDir = latestDispDir ?? twoBarImpulseDir ?? "NEUTRAL";
  let score = 20;
  const reasons: string[] = [];
  if (latestDispDir) {
    score += 48 + Math.min(18, Math.round((maxRatio - mult) * 20));
    reasons.push(`${latestDispDir} expansion bar ${dispRange} pts (${maxRatio}x ATR >= ${mult}x threshold)`);
  } else if (twoBarImpulseDir) {
    score += 42;
    reasons.push(`${twoBarImpulseDir} 2-bar impulse (${twoBarMove} pts vs ${round2(atr)} ATR)`);
  } else {
    reasons.push(`No bar exceeded ${mult}x adaptive ATR (${round2(atr)} pts) in recent 6 bars`);
  }
  if (followThrough) {
    score += 12;
    reasons.push("Next-bar follow-through confirmed expansion direction");
  }
  if (failedDisp) {
    score = Math.max(15, score - 22);
    reasons.push("Expansion candle suffered immediate opposing close rejection (failed displacement)");
  }
  if (rvol !== null) {
    if (rvol >= 1.4) {
      score += 10;
      reasons.push(`Relative volume expansion (${rvol}x 20-bar avg)`);
    } else {
      reasons.push(`Relative volume ${rvol}x`);
    }
  }

  return {
    id: "P2",
    name: "Displacement & Momentum",
    status: ctx.dataContract.ohlc_valid ? ctx.dataContract.overall_status : "INVALID",
    value: {
      atr_20: round2(atr),
      adaptive_multiplier: mult,
      displacement_direction: latestDispDir ?? twoBarImpulseDir,
      max_range_ratio: maxRatio || null,
      displacement_time: dispTime,
      follow_through: followThrough,
      failed_displacement: failedDisp,
      rvol,
    },
    score: clampScore(score),
    direction: failedDisp ? "MIXED" : effectiveDir,
    source: ctx.instrument,
    timestamp: lastBar.timestamp,
    timeframe: ctx.timeframe,
    methodology: "Adaptive ATR Range Expansion, 2-Bar Impulse Follow-Through & Relative Volume (E09)",
    confidence: ctx.dataContract.overall_status === "AVAILABLE" ? (rvol !== null ? 0.92 : 0.78) : 0.5,
    reasons,
    contradictory_evidence: failedDisp ? ["OPPOSING_CLOSE_REJECTION_FAILED_DISPLACEMENT"] : [],
    missing_dependencies: missingDeps,
    missing_data_reason: missingDeps.includes("volume") ? "Bar volume unavailable for RVOL weighting" : null,
    data_quality: ctx.dataContract.overall_status,
    applicable_scenarios: applicable,
  };
}

/**
 * P3: Zones & Price Reaction (FVG / Order Block Lifecycle) Evidence Module.
 * Missing FVG never blocks unrelated scenarios.
 */
export function evaluateP3ZonesReaction(ctx: EvidenceEvaluationContext): EvidenceModuleOutput {
  const applicable: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S08", "S09", "S13",
  ];
  const zoneBars = (ctx.ltfBars && ctx.ltfBars.length >= 10 ? ctx.ltfBars : ctx.bars).slice(-160);
  const tf = ctx.ltfBars && ctx.ltfBars.length >= 10 ? (ctx.ltfTimeframe || "3m") : ctx.timeframe;
  const lastBar = zoneBars.length ? zoneBars[zoneBars.length - 1] : null;
  if (zoneBars.length < 6 || !lastBar) {
    return {
      id: "P3",
      name: "Zones & Price Reaction (FVG / OB)",
      status: "UNKNOWN",
      value: { zones_count: 0, fvg_count: 0, ob_count: 0 },
      score: 0,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: lastBar?.timestamp ?? null,
      timeframe: tf,
      methodology: "7-Stage FVG & Order-Block Lifecycle Tracking (E08)",
      confidence: 0,
      reasons: ["Insufficient bars to construct FVG/OB zones."],
      contradictory_evidence: [],
      missing_dependencies: ["min_6_bars_for_zones"],
      missing_data_reason: "Insufficient bars",
      data_quality: ctx.dataContract.overall_status,
      applicable_scenarios: applicable,
    };
  }

  const zones = evaluateZoneLifecycles(zoneBars, ctx.thresholdProfile.expiry_bars || 60, {
    fvgMinGap: ctx.fvgMinGap ?? 0,
    obMinimumBody: ctx.obMinimumBody ?? 0,
  });
  const separated = splitSeparatedZones(zones as unknown as Array<Record<string, unknown>>);
  const openZones = zones.filter((z) => z.lifecycle_state !== "INVALIDATED" && z.lifecycle_state !== "EXPIRED");
  const lastPrice = lastBar.close;

  const bullOpen = openZones
    .filter((z) => z.zone_type.startsWith("BULLISH"))
    .slice(-1)[0];
  const bearOpen = openZones
    .filter((z) => z.zone_type.startsWith("BEARISH"))
    .slice(-1)[0];

  const isRetestingBull = Boolean(
    bullOpen && lastPrice >= bullOpen.lower * 0.998 && lastPrice <= bullOpen.upper * 1.003
  );
  const isRetestingBear = Boolean(
    bearOpen && lastPrice <= bearOpen.upper * 1.002 && lastPrice >= bearOpen.lower * 0.997
  );
  const invalidatedCount = zones.filter((z) => z.lifecycle_state === "INVALIDATED").length;

  let direction: EvidenceModuleOutput["direction"] = "NEUTRAL";
  let score = 20;
  const reasons: string[] = [];

  if (isRetestingBull && isRetestingBear) {
    direction = "MIXED";
    score = 52;
    reasons.push("Price testing overlapping Bullish & Bearish zones simultaneously");
  } else if (isRetestingBull && bullOpen) {
    direction = "BULLISH";
    score = 78;
    reasons.push(`Active retest inside ${bullOpen.zone_type} (${bullOpen.lower}–${bullOpen.upper}) [${bullOpen.lifecycle_state}]`);
  } else if (isRetestingBear && bearOpen) {
    direction = "BEARISH";
    score = 78;
    reasons.push(`Active retest inside ${bearOpen.zone_type} (${bearOpen.lower}–${bearOpen.upper}) [${bearOpen.lifecycle_state}]`);
  } else if (bullOpen || bearOpen) {
    const newest =
      bullOpen && (!bearOpen || Date.parse(bullOpen.origin_time) >= Date.parse(bearOpen.origin_time))
        ? bullOpen
        : bearOpen!;
    direction = newest.zone_type.startsWith("BULLISH") ? "BULLISH" : "BEARISH";
    score = 45;
    reasons.push(`Open nearby ${newest.zone_type} (${newest.lower}–${newest.upper}); awaiting zone touch/reaction`);
  } else {
    reasons.push("No open unmitigated FVG or OB zones present on active lookback (non-blocking for range/continuation).");
  }

  const missingDeps: string[] = [];
  if (separated.fvg_zones.length === 0) missingDeps.push("no_active_fvg");

  return {
    id: "P3",
    name: "Zones & Price Reaction (FVG / OB)",
    status: ctx.dataContract.ohlc_valid ? ctx.dataContract.overall_status : "INVALID",
    value: {
      total_zones: zones.length,
      open_zones_count: openZones.length,
      fvg_count: separated.fvg_zones.length,
      ob_count: separated.ob_zones.length,
      invalidated_count: invalidatedCount,
      retesting_bull_zone: isRetestingBull,
      retesting_bear_zone: isRetestingBear,
      nearest_bull_zone: bullOpen ?? null,
      nearest_bear_zone: bearOpen ?? null,
    },
    score: clampScore(score),
    direction,
    source: ctx.instrument,
    timestamp: lastBar.timestamp,
    timeframe: tf,
    methodology: "7-Stage FVG & Order-Block Lifecycle Tracking (E08)",
    confidence: zones.length > 0 ? 0.85 : 0.65,
    reasons,
    contradictory_evidence: isRetestingBull && isRetestingBear ? ["OVERLAPPING_OPPOSING_BULL_AND_BEAR_ZONES"] : [],
    missing_dependencies: missingDeps,
    missing_data_reason: separated.fvg_zones.length === 0 ? "No qualifying FVG detected in recent bars" : null,
    data_quality: ctx.dataContract.overall_status,
    applicable_scenarios: applicable,
  };
}

/**
 * P4: Higher-Timeframe Context Module (1m..1W + Auction Profile).
 */
export function evaluateP4HigherTimeframe(ctx: EvidenceEvaluationContext): EvidenceModuleOutput {
  const applicable: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S12", "S13",
  ];
  const htfRows = (ctx.mtfRows || []).filter((r) => r.role === "HTF_CONFIRMATION" && r.timeframe !== "1M");
  const availHtf = htfRows.filter((r) => r.trend !== "UNAVAILABLE");
  const unavailHtf = htfRows.filter((r) => r.trend === "UNAVAILABLE").map((r) => r.timeframe);

  if (availHtf.length === 0) {
    return {
      id: "P4",
      name: "Higher-Timeframe Context",
      status: "UNKNOWN",
      value: {
        available_timeframes: [],
        unavailable_timeframes: htfRows.map((r) => r.timeframe),
        poc: ctx.poc ?? null,
        vah: ctx.vah ?? null,
        val: ctx.val ?? null,
      },
      score: 10,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: ctx.bars[ctx.bars.length - 1]?.timestamp ?? null,
      timeframe: "30m–1W",
      methodology: "Multi-Timeframe Structure & Auction Value Area Alignment",
      confidence: 0.2,
      reasons: ["All Higher-Timeframe series (30m/1h/1D/1W) are UNAVAILABLE."],
      contradictory_evidence: [],
      missing_dependencies: htfRows.map((r) => `htf_${r.timeframe}`),
      missing_data_reason: "No HTF history bars loaded",
      data_quality: "UNKNOWN",
      applicable_scenarios: applicable,
    };
  }

  const bullCount = availHtf.filter((r) => r.trend === "BULLISH").length;
  const bearCount = availHtf.filter((r) => r.trend === "BEARISH").length;
  const neutralCount = availHtf.filter((r) => r.trend === "NEUTRAL").length;

  let direction: EvidenceModuleOutput["direction"] = "NEUTRAL";
  if (bullCount > 0 && bearCount > 0 && Math.abs(bullCount - bearCount) <= 1) direction = "MIXED";
  else if (bullCount > bearCount) direction = "BULLISH";
  else if (bearCount > bullCount) direction = "BEARISH";

  const agreementRatio = Math.max(bullCount, bearCount, neutralCount) / availHtf.length;
  const coverageRatio = availHtf.length / Math.max(1, htfRows.length);
  const score = 30 + agreementRatio * 45 + coverageRatio * 20;

  const reasons: string[] = [
    `HTF alignment across ${availHtf.length}/${htfRows.length} timeframes: ${bullCount} BULLISH, ${bearCount} BEARISH, ${neutralCount} NEUTRAL`,
  ];
  if (direction === "MIXED") {
    reasons.push("Conflicting Higher-Timeframe trends detected — preserved transparently without suppression.");
  }
  if (ctx.poc != null && ctx.val != null && ctx.vah != null) {
    reasons.push(`Auction profile POC=${round2(ctx.poc)} (VAL ${round2(ctx.val)} – VAH ${round2(ctx.vah)})`);
  }

  return {
    id: "P4",
    name: "Higher-Timeframe Context",
    status: "AVAILABLE",
    value: {
      available_timeframes: availHtf.map((r) => ({ tf: r.timeframe, trend: r.trend, structure: r.structure })),
      unavailable_timeframes: unavailHtf,
      bullish_count: bullCount,
      bearish_count: bearCount,
      neutral_count: neutralCount,
      poc: ctx.poc ?? null,
      vah: ctx.vah ?? null,
      val: ctx.val ?? null,
    },
    score: clampScore(score),
    direction,
    source: ctx.instrument,
    timestamp: availHtf[0]?.last_bar_time ?? ctx.bars[ctx.bars.length - 1]?.timestamp ?? null,
    timeframe: availHtf.map((r) => r.timeframe).join("/"),
    methodology: "Multi-Timeframe Structure & Auction Value Area Alignment",
    confidence: round2(Math.min(0.95, 0.35 + coverageRatio * 0.55)),
    reasons,
    contradictory_evidence: direction === "MIXED" ? ["HTF_MULTI_TIMEFRAME_DIRECTION_CONFLICT"] : [],
    missing_dependencies: unavailHtf.map((tf) => `htf_${tf}`),
    missing_data_reason: unavailHtf.length ? `Unavailable HTF windows: ${unavailHtf.join(", ")}` : null,
    data_quality: "AVAILABLE",
    applicable_scenarios: applicable,
  };
}

/**
 * P5: Derivatives & Market Microstructure Module (OI, Options PCR, Greeks/IV, Depth, Flow).
 */
export function evaluateP5DerivativesMicrostructure(ctx: EvidenceEvaluationContext): EvidenceModuleOutput {
  const applicable: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S10", "S11", "S14",
  ];
  const assetUp = String(ctx.assetClass).toUpperCase();
  const isSpot = assetUp === "SPOT";
  const isEquity = assetUp === "EQUITY";
  const isCommodity = assetUp === "COMMODITY";
  const lastTs = ctx.bars[ctx.bars.length - 1]?.timestamp ?? null;

  if (isSpot) {
    return {
      id: "P5",
      name: "Derivatives & Market Microstructure",
      status: "NOT_SUPPORTED",
      value: {
        asset_class: "SPOT",
        oi: null,
        depth_imbalance: null,
        oi_pcr: null,
        atm_iv: null,
      },
      score: 0,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: lastTs,
      timeframe: "Tick",
      methodology: "Futures OI Regime, Options PCR/IV Skew & Mode 3 Depth Imbalance (E11/E12/E15/E16)",
      confidence: 0,
      reasons: ["SPOT index series does not carry Futures OI, Options chain or exchange depth; non-blocking for price-structure scenarios."],
      contradictory_evidence: [],
      missing_dependencies: ["futures_oi", "market_depth", "options_chain"],
      missing_data_reason: "SPOT index lacks derivatives/depth fields (NOT_SUPPORTED)",
      data_quality: "NOT_SUPPORTED",
      applicable_scenarios: applicable,
    };
  }

  if (isEquity && (!ctx.hasDepth || ctx.depthImbalance == null)) {
    return {
      id: "P5",
      name: "Derivatives & Market Microstructure",
      status: "NOT_SUPPORTED",
      value: {
        asset_class: "EQUITY",
        oi: null,
        depth_imbalance: null,
        oi_pcr: null,
        atm_iv: null,
      },
      score: 0,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: lastTs,
      timeframe: "Tick",
      methodology: "NSE Cash Equity lacks OI & Options Chain; Mode 3 Depth unavailable",
      confidence: 0,
      reasons: ["Cash NSE equity does not carry Futures OI or Options chain, and Mode 3 depth is unavailable (NOT_SUPPORTED)."],
      contradictory_evidence: [],
      missing_dependencies: ["market_depth"],
      missing_data_reason: "Cash equity lacks OI/Options chain; Mode 3 depth unavailable",
      data_quality: "NOT_SUPPORTED",
      applicable_scenarios: applicable,
    };
  }

  const missingDeps: string[] = [];
  if (!isEquity && ctx.futOi == null) missingDeps.push("futures_oi");
  if (!ctx.hasDepth || ctx.depthImbalance == null) missingDeps.push("market_depth");
  if (!isEquity && !isCommodity && ctx.oiPcr == null) missingDeps.push("options_pcr");
  if (!isEquity && !isCommodity && (!ctx.hasGreeks || ctx.atmIv == null)) missingDeps.push("options_greeks_iv");

  const expectedSignals = isEquity ? 1 : isCommodity ? 2 : 4;
  const availableSignals = Math.max(0, expectedSignals - missingDeps.length);
  if (availableSignals === 0) {
    return {
      id: "P5",
      name: "Derivatives & Market Microstructure",
      status: "UNKNOWN",
      value: {
        oi: null,
        oi_regime: null,
        oi_pcr: null,
        vol_pcr: null,
        depth_imbalance: null,
        atm_iv: null,
        basis: ctx.basis ?? null,
      },
      score: 0,
      direction: "UNKNOWN",
      source: ctx.instrument,
      timestamp: lastTs,
      timeframe: "Tick",
      methodology: "Futures OI Regime, Options PCR/IV Skew & Mode 3 Depth Imbalance (E11/E12/E15/E16)",
      confidence: 0,
      reasons: [
        isCommodity
          ? "MCX Commodity Futures OI & Depth are currently unavailable (UNKNOWN — never defaulted to 0)."
          : "Futures OI, Depth & Options Greeks are currently unavailable (UNKNOWN — never defaulted to 0).",
      ],
      contradictory_evidence: [],
      missing_dependencies: missingDeps,
      missing_data_reason: "Live derivatives & depth streams unavailable",
      data_quality: "UNKNOWN",
      applicable_scenarios: applicable,
    };
  }

  let bullPoints = 0;
  let bearPoints = 0;
  const reasons: string[] = [];

  if (ctx.oiRegime === "LONG_BUILDUP" || ctx.oiRegime === "SHORT_COVERING") {
    bullPoints += 25;
    reasons.push(`Futures OI regime ${ctx.oiRegime.replace(/_/g, " ")} supports upside`);
  } else if (ctx.oiRegime === "SHORT_BUILDUP" || ctx.oiRegime === "LONG_UNWINDING") {
    bearPoints += 25;
    reasons.push(`Futures OI regime ${ctx.oiRegime.replace(/_/g, " ")} supports downside`);
  }

  if (ctx.depthImbalance != null) {
    if (ctx.depthImbalance > 0.12) {
      bullPoints += 25;
      reasons.push(`Bid-heavy L1–L5 depth imbalance (+${round2(ctx.depthImbalance * 100)}%)`);
    } else if (ctx.depthImbalance < -0.12) {
      bearPoints += 25;
      reasons.push(`Ask-heavy L1–L5 depth imbalance (${round2(ctx.depthImbalance * 100)}%)`);
    }
  }

  if (ctx.oiPcr != null) {
    if (ctx.oiPcr >= 1.15) {
      bullPoints += 22;
      reasons.push(`Put-heavy Options OI PCR (${ctx.oiPcr})`);
    } else if (ctx.oiPcr <= 0.85) {
      bearPoints += 22;
      reasons.push(`Call-heavy Options OI PCR (${ctx.oiPcr})`);
    }
  }

  if (ctx.cvdSlope != null && ctx.cvdSlope !== 0) {
    if (ctx.cvdSlope > 0) bullPoints += 12;
    else bearPoints += 12;
  }

  let direction: EvidenceModuleOutput["direction"] = "NEUTRAL";
  if (bullPoints > 0 && bearPoints > 0 && Math.abs(bullPoints - bearPoints) <= 10) direction = "MIXED";
  else if (bullPoints > bearPoints + 8) direction = "BULLISH";
  else if (bearPoints > bullPoints + 8) direction = "BEARISH";

  const staleDepth = ctx.depthAgeSec != null && ctx.depthAgeSec > (ctx.staleAfterSec ?? 120);
  const dq: FieldQualityStatus = staleDepth ? "STALE" : "AVAILABLE";

  return {
    id: "P5",
    name: "Derivatives & Market Microstructure",
    status: dq,
    value: {
      oi: ctx.futOi ?? null,
      oi_delta: ctx.oiDelta ?? null,
      oi_regime: ctx.oiRegime ?? null,
      oi_pcr: ctx.oiPcr ?? null,
      vol_pcr: ctx.volPcr ?? null,
      depth_imbalance: ctx.depthImbalance ?? null,
      atm_iv: ctx.atmIv ?? null,
      india_vix: ctx.indiaVix ?? null,
      basis: ctx.basis ?? null,
      cvd_slope_proxy: ctx.cvdSlope ?? null,
    },
    score: clampScore(Math.max(bullPoints, bearPoints) + availableSignals * 8),
    direction,
    source: ctx.instrument,
    timestamp: lastTs,
    timeframe: "Tick",
    methodology: "Futures OI Regime, Options PCR/IV Skew & Mode 3 Depth Imbalance (E11/E12/E15/E16)",
    confidence: round2(availableSignals / 4),
    reasons: reasons.length ? reasons : [`${availableSignals}/4 derivatives metrics active without strong directional skew`],
    contradictory_evidence: bullPoints > 0 && bearPoints > 0 && Math.abs(bullPoints - bearPoints) <= 10 ? ["OI_DEPTH_PCR_DIRECTIONAL_DIVERGENCE"] : [],
    missing_dependencies: missingDeps,
    missing_data_reason: missingDeps.length ? `Partial derivatives availability (missing: ${missingDeps.join(", ")})` : null,
    data_quality: dq,
    applicable_scenarios: applicable,
  };
}

/**
 * P6: Data Integrity, Freshness & Session Risk Validation Module.
 */
export function evaluateP6DataSessionRisk(ctx: EvidenceEvaluationContext): EvidenceModuleOutput {
  const applicable: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15",
  ];
  const lastTs = ctx.bars[ctx.bars.length - 1]?.timestamp ?? null;
  const dqStatus = ctx.dataContract.overall_status;
  const isOpen = ctx.marketState === "OPEN";
  const staleLimit = ctx.staleAfterSec ?? 120;
  const isLiveMode = ctx.modeTag === "LIVE" || ctx.streamConnected === true;
  const quoteStale = isLiveMode && (ctx.quoteAgeSec == null || ctx.quoteAgeSec > staleLimit);

  const reasons: string[] = [
    `Data contract status: ${dqStatus} (${ctx.dataContract.bars_count} bars, mode=${ctx.dataContract.mode})`,
    `Exchange session state: ${ctx.marketState} (${ctx.thresholdProfile.session_phase})`,
  ];
  const missingDeps: string[] = [];
  if (!isOpen) missingDeps.push(`market_${ctx.marketState.toLowerCase()}`);
  if (quoteStale) {
    missingDeps.push("fresh_live_ticks");
    reasons.push(`Live stream ticks stale or disconnected (age=${ctx.quoteAgeSec ?? "UNKNOWN"}s > ${staleLimit}s)`);
  }
  if (!ctx.dataContract.ohlc_valid) missingDeps.push("valid_ohlc_bars");
  if (!ctx.dataContract.timestamps_monotonic) missingDeps.push("monotonic_timestamps");
  if (ctx.rrCandidate != null && ctx.rrCandidate < ctx.thresholdProfile.rr_min) {
    missingDeps.push("min_risk_reward");
    reasons.push(`Candidate R:R ${ctx.rrCandidate} < adaptive threshold ${ctx.thresholdProfile.rr_min}`);
  }

  let status: FieldQualityStatus = dqStatus;
  if (dqStatus === "AVAILABLE" && quoteStale) status = "STALE";

  let score = dqStatus === "AVAILABLE" ? 65 : dqStatus === "STALE" ? 40 : 10;
  if (isOpen && !quoteStale) score += 20;
  if (ctx.rrCandidate != null && ctx.rrCandidate >= ctx.thresholdProfile.rr_min) score += 15;

  return {
    id: "P6",
    name: "Data Integrity & Session Context",
    status,
    value: {
      data_overall_status: dqStatus,
      ohlc_valid: ctx.dataContract.ohlc_valid,
      timestamps_monotonic: ctx.dataContract.timestamps_monotonic,
      market_state: ctx.marketState,
      session_phase: ctx.thresholdProfile.session_phase,
      mode_tag: ctx.modeTag ?? ctx.dataContract.mode,
      quote_age_sec: ctx.quoteAgeSec ?? null,
      depth_age_sec: ctx.depthAgeSec ?? null,
      rr_candidate: ctx.rrCandidate ?? null,
      rr_min_threshold: ctx.thresholdProfile.rr_min,
      regime_confidence: ctx.marketRegime.confidence,
    },
    score: clampScore(score),
    direction: "NEUTRAL",
    source: ctx.instrument,
    timestamp: lastTs,
    timeframe: ctx.timeframe,
    methodology: "Scoped Data Quality Contract, IST Session State & Risk Boundary Audit (E00/E02)",
    confidence: dqStatus === "AVAILABLE" ? (isOpen && !quoteStale ? 0.95 : 0.75) : 0.2,
    reasons,
    contradictory_evidence: [
      ...(quoteStale ? ["LIVE_TICKS_STALE_OR_DISCONNECTED"] : []),
      ...(ctx.rrCandidate != null && ctx.rrCandidate < ctx.thresholdProfile.rr_min ? ["CANDIDATE_RR_BELOW_THRESHOLD"] : []),
    ],
    missing_dependencies: missingDeps,
    missing_data_reason: missingDeps.length ? missingDeps.join(", ") : null,
    data_quality: status,
    applicable_scenarios: applicable,
  };
}

export function evaluateAllEvidenceModules(ctx: EvidenceEvaluationContext): EvidenceModuleOutput[] {
  const evalIso = new Date().toISOString();
  const prov = {
    source: ctx.instrument,
    asset_class: String(ctx.assetClass),
    timeframe: ctx.timeframe,
    mode_tag: ctx.modeTag ?? ctx.dataContract?.mode ?? "HISTORICAL",
  };
  return [
    evaluateP1StructureLiquidity(ctx),
    evaluateP2DisplacementMomentum(ctx),
    evaluateP3ZonesReaction(ctx),
    evaluateP4HigherTimeframe(ctx),
    evaluateP5DerivativesMicrostructure(ctx),
    evaluateP6DataSessionRisk(ctx),
  ].map((m) => ({
    ...m,
    evaluation_timestamp: evalIso,
    evidence_timestamp: m.timestamp,
    provenance: prov,
  }));
}

export interface ReusableEvidenceModulesInput
  extends Omit<EvidenceEvaluationContext, "dataContract" | "thresholdProfile" | "marketRegime" | "marketState" | "mtfRows"> {
  mtfRows?: MultiTimeframeRow[];
  dataContract?: ScopedDataContract;
  thresholdProfile?: ThresholdProfile;
  marketRegime?: MarketRegimeState;
  marketState?: string;
  ibHigh?: number | null;
  ibLow?: number | null;
  orHigh?: number | null;
  orLow?: number | null;
  calibrations?: Map<string, unknown>;
}

import { resolveThresholdProfile } from "./threshold_profiles.js";
import { detectAdaptiveMarketRegime } from "./regime_engine.js";

export function evaluateReusableEvidenceModules(input: ReusableEvidenceModulesInput): {
  modules: EvidenceModuleOutput[];
} {
  const evaluatedContract: ScopedDataContract =
    input.dataContract ??
    assessScopedDataContract({
      instrument: input.instrument,
      assetClass: String(input.assetClass),
      timeframe: input.timeframe,
      bars: input.bars,
      hasDepth: input.hasDepth,
      hasGreeks: input.hasGreeks,
      mode: input.modeTag === "LIVE" ? "LIVE" : "HISTORICAL",
      staleAfterSeconds: input.staleAfterSec ?? 120,
    });
  const fallbackRegime: MarketRegimeState =
    input.marketRegime ??
    detectAdaptiveMarketRegime({
      instrument: input.instrument,
      timeframe: input.timeframe,
      bars: input.bars,
    });
  const fallbackProfile: ThresholdProfile =
    input.thresholdProfile ??
    resolveThresholdProfile({
      instrument: input.instrument,
      timeframe: input.timeframe,
      market_regime: fallbackRegime.primary_regime,
    });
  const ctx: EvidenceEvaluationContext = {
    ...input,
    mtfRows: input.mtfRows ?? [],
    dataContract: evaluatedContract,
    thresholdProfile: fallbackProfile,
    marketRegime: fallbackRegime,
    marketState: input.marketState ?? "CLOSED",
  };
  return { modules: evaluateAllEvidenceModules(ctx) };
}
