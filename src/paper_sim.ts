import { computeTrueRangeAtr, deriveCalibrationStage } from "./engines_core.js";
import type {
  AdaptiveScenarioId,
  CalibrationCohort,
  PaperSimulationReport,
  PaperSimulationSplitSummary,
  PaperSimulationTargetCandidate,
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

export const TARGET_SELECTION_RULE_VERSION = "NEAREST_VALID_STRUCTURAL_OR_2R_v2";
export const COST_MODEL_VERSION = "CAUSAL_ENTRY_COST_MODEL_v2";

export interface PaperSimOptions {
  underlying: UnderlyingSymbol;
  instrument?: string;
  asset_class?: string;
  timeframe: TimeframeKey;
  variant?: ResearchExecutionVariant;
  spread_points?: number;
  fee_points_roundtrip?: number;
  slippage_points?: number;
  lot_size?: number | null;
  latency_bars?: number;
  horizon_bars?: number;
  embargo_bars?: number;
  swing_lookback?: number;
  displacement_atr_mult?: number;
  expiry_context?: string;
  include_variant_comparison?: boolean;
  split_boundaries?: {
    train_end: number;
    val_end: number;
    embargo_bars?: number;
  };
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

export function validateSingleOhlcvBar(b: RawRow): string | null {
  if (!b || typeof b.timestamp !== "string" || !Number.isFinite(Date.parse(b.timestamp))) {
    return "INVALID_TIMESTAMP";
  }
  if (!Number.isFinite(b.close) || b.close <= 0) {
    return "INVALID_CLOSE";
  }
  const op = b.open == null ? b.close : b.open;
  const hi = b.high == null ? b.close : b.high;
  const lo = b.low == null ? b.close : b.low;
  if (!Number.isFinite(op) || op <= 0 || !Number.isFinite(hi) || hi <= 0 || !Number.isFinite(lo) || lo <= 0) {
    return "INVALID_OHLC_VALUE";
  }
  if (hi < lo || hi < Math.max(op, b.close) || lo > Math.min(op, b.close)) {
    return "INVALID_OHLC_GEOMETRY";
  }
  if (b.volume != null && (!Number.isFinite(b.volume) || b.volume < 0)) {
    return "INVALID_VOLUME";
  }
  if (b.oi != null && (!Number.isFinite(b.oi) || b.oi < 0)) {
    return "INVALID_OI";
  }
  return null;
}

export function sanitizePaperBars(
  bars: RawRow[],
  opts?: { expected_instrument?: string }
): {
  validBars: RawRow[];
  quarantinedCount: number;
  reasons: Record<string, number>;
  outOfOrderBars: number;
  gapCandlesCount: number;
} {
  const reasons: Record<string, number> = {};
  const accepted: RawRow[] = [];
  let quarantinedCount = 0;
  let outOfOrderBars = 0;
  const addReason = (r: string) => {
    quarantinedCount++;
    reasons[r] = (reasons[r] || 0) + 1;
  };

  let baselineInst = opts?.expected_instrument || null;
  if (!baselineInst) {
    const instCounts = new Map<string, number>();
    for (const b of bars) {
      if (typeof b?.instrument === "string" && b.instrument.trim()) {
        const key = b.instrument.trim();
        instCounts.set(key, (instCounts.get(key) || 0) + 1);
      }
    }
    let bestCount = 0;
    for (const [k, cnt] of instCounts.entries()) {
      if (cnt > bestCount) {
        bestCount = cnt;
        baselineInst = k;
      }
    }
  }

  let prevInputMs = -Infinity;
  for (const b of bars) {
    const err = validateSingleOhlcvBar(b);
    if (err) {
      addReason(err);
      continue;
    }
    if (baselineInst && typeof b.instrument === "string" && b.instrument.trim() && b.instrument.trim() !== baselineInst) {
      addReason("MIXED_INSTRUMENT");
      continue;
    }
    const ms = Date.parse(b.timestamp);
    if (ms < prevInputMs) {
      outOfOrderBars++;
    } else {
      prevInputMs = ms;
    }
    accepted.push(b);
  }

  accepted.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const deduped: RawRow[] = [];
  const seenTs = new Set<number>();
  for (const b of accepted) {
    const ms = Date.parse(b.timestamp);
    if (seenTs.has(ms)) {
      addReason("DUPLICATE_TIMESTAMP");
      continue;
    }
    seenTs.add(ms);
    deduped.push(b);
  }

  const deltas: number[] = [];
  for (let i = 1; i < deduped.length; i++) {
    const d = Date.parse(deduped[i].timestamp) - Date.parse(deduped[i - 1].timestamp);
    if (d > 0) deltas.push(d);
  }
  let gapCandlesCount = 0;
  if (deltas.length >= 3) {
    const sortedDeltas = deltas.slice().sort((a, b) => a - b);
    const medianDt = sortedDeltas[Math.floor(sortedDeltas.length / 2)];
    if (medianDt > 0) {
      for (const d of deltas) {
        if (d > medianDt * 1.8) {
          gapCandlesCount++;
        }
      }
    }
  }

  return { validBars: deduped, quarantinedCount, reasons, outOfOrderBars, gapCandlesCount };
}

function resolveCausalTradeCosts(
  entryPrice: number,
  opts: PaperSimOptions,
  localAtr?: number
): {
  spread: number;
  feePts: number;
  slippage: number;
} {
  const px = Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : 10000;
  const isLowNominal = px < 10000;
  const volRatio = localAtr && px > 0 ? localAtr / px : 0;
  const volMult = volRatio > 0.01 ? 1.2 : 1.0;
  const expiryMult = String(opts.expiry_context || "").includes("EXPIRY_DAY") ? 1.15 : 1.0;
  const envMult = opts.spread_points != null ? 1.0 : volMult * expiryMult;
  const spread =
    opts.spread_points ??
    round2((isLowNominal ? Math.max(0.2, px * 0.0004) : opts.underlying === "BANKNIFTY" ? 2.5 : 1.0) * envMult);
  const feePts =
    opts.fee_points_roundtrip ??
    (isLowNominal ? Math.max(0.4, round2(px * 0.0006)) : opts.underlying === "BANKNIFTY" ? 3.5 : 1.5);
  const slippage =
    opts.slippage_points ??
    round2((isLowNominal ? Math.max(0.15, px * 0.0003) : opts.underlying === "BANKNIFTY" ? 2.0 : 1.0) * envMult);
  return { spread, feePts, slippage };
}

function selectCausalTarget(params: {
  direction: "BULLISH" | "BEARISH";
  simFill: number;
  riskPts: number;
  rawOppHigh: number | null;
  rawOppLow: number | null;
  rawHtfHigh: number | null;
  rawHtfLow: number | null;
  minStructuralRr?: number;
}): {
  targetRef: number;
  opposingLiquidityRef: number;
  nextStructuralRef: number;
  htfTargetRef: number;
  reason: string;
  candidates: PaperSimulationTargetCandidate[];
  rejected: PaperSimulationTargetCandidate[];
} {
  const minRr = params.minStructuralRr ?? 1.5;
  const twoRTarget = round2(
    params.direction === "BULLISH"
      ? params.simFill + params.riskPts * 2.0
      : params.simFill - params.riskPts * 2.0
  );
  const rawStructural: Array<{ label: string; price: number | null }> = [
    {
      label: "OPPOSING_LIQUIDITY",
      price: params.direction === "BULLISH" ? params.rawOppHigh : params.rawOppLow,
    },
    {
      label: "HTF_STRUCTURAL_REF",
      price: params.direction === "BULLISH" ? params.rawHtfHigh : params.rawHtfLow,
    },
  ];

  const candidates: PaperSimulationTargetCandidate[] = [];
  const rejected: PaperSimulationTargetCandidate[] = [];
  const validStructural: Array<{ label: string; price: number; rr: number }> = [];

  for (const cand of rawStructural) {
    if (cand.price == null || !Number.isFinite(cand.price)) {
      const entry: PaperSimulationTargetCandidate = {
        label: cand.label,
        price: null,
        rr: null,
        accepted: false,
        rejection_reason: "MISSING_LEVEL",
      };
      candidates.push(entry);
      rejected.push(entry);
      continue;
    }
    const dist =
      params.direction === "BULLISH" ? cand.price - params.simFill : params.simFill - cand.price;
    const rr = round2(dist / params.riskPts);
    if (dist <= 0) {
      const entry: PaperSimulationTargetCandidate = {
        label: cand.label,
        price: round2(cand.price),
        rr,
        accepted: false,
        rejection_reason: "WRONG_SIDE",
      };
      candidates.push(entry);
      rejected.push(entry);
      continue;
    }
    if (rr < minRr) {
      const entry: PaperSimulationTargetCandidate = {
        label: cand.label,
        price: round2(cand.price),
        rr,
        accepted: false,
        rejection_reason: "BELOW_MIN_RR",
      };
      candidates.push(entry);
      rejected.push(entry);
      continue;
    }
    validStructural.push({ label: cand.label, price: round2(cand.price), rr });
  }

  validStructural.sort((a, b) => a.rr - b.rr);
  let selectedTarget = twoRTarget;
  let reason = "DEFAULT_2R_FALLBACK";

  if (validStructural.length > 0) {
    const nearest = validStructural[0];
    selectedTarget = nearest.price;
    reason = `STRUCTURAL_${nearest.label}_RR_${nearest.rr}`;
    candidates.push({
      label: nearest.label,
      price: nearest.price,
      rr: nearest.rr,
      accepted: true,
    });
    for (let idx = 1; idx < validStructural.length; idx++) {
      const other = validStructural[idx];
      const rej: PaperSimulationTargetCandidate = {
        label: other.label,
        price: other.price,
        rr: other.rr,
        accepted: false,
        rejection_reason: "NOT_NEAREST",
      };
      candidates.push(rej);
      rejected.push(rej);
    }
    candidates.push({
      label: "TWO_R_FALLBACK",
      price: twoRTarget,
      rr: 2.0,
      accepted: false,
      rejection_reason: "NOT_NEAREST",
    });
  } else {
    candidates.push({
      label: "TWO_R_FALLBACK",
      price: twoRTarget,
      rr: 2.0,
      accepted: true,
    });
  }

  const opposingLiquidityRef = round2(
    params.rawOppHigh != null && params.direction === "BULLISH"
      ? params.rawOppHigh
      : params.rawOppLow != null && params.direction === "BEARISH"
      ? params.rawOppLow
      : params.direction === "BULLISH"
      ? params.simFill + params.riskPts * 1.5
      : params.simFill - params.riskPts * 1.5
  );
  const htfTargetRef = round2(
    params.rawHtfHigh != null && params.direction === "BULLISH"
      ? params.rawHtfHigh
      : params.rawHtfLow != null && params.direction === "BEARISH"
      ? params.rawHtfLow
      : params.direction === "BULLISH"
      ? params.simFill + params.riskPts * 3.0
      : params.simFill - params.riskPts * 3.0
  );

  return {
    targetRef: selectedTarget,
    opposingLiquidityRef,
    nextStructuralRef: twoRTarget,
    htfTargetRef,
    reason,
    candidates,
    rejected,
  };
}

function summarizeSplit(trades: PaperSimulationTrade[]): PaperSimulationSplitSummary {
  if (!trades.length) {
    return {
      trades: 0,
      split_status: "NO_SAMPLE",
      expectancy_pts: null,
      win_rate_pct: null,
      profit_factor: null,
      max_drawdown_pts: null,
    };
  }
  const wins = trades.filter((t) => t.net_points > 0).length;
  const totalNet = trades.reduce((a, t) => a + t.net_points, 0);
  const grossProfit = trades.filter((t) => t.net_points > 0).reduce((a, t) => a + t.net_points, 0);
  const grossLoss = trades.filter((t) => t.net_points < 0).reduce((a, t) => a + Math.abs(t.net_points), 0);
  const profitFactor = grossLoss > 0 ? round2(grossProfit / grossLoss) : null;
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
    split_status: "OK",
    expectancy_pts: round2(totalNet / trades.length),
    win_rate_pct: round2((wins / trades.length) * 100),
    profit_factor: profitFactor,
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
  barErrorByIndex?: Array<string | null>;
}): {
  rawExitPrice: number;
  exitPrice: number;
  exitTime: string;
  exitIdx: number;
  outcome: PaperSimulationTrade["outcome"];
  exitReason: "TARGET" | "INVALIDATED" | "HORIZON_CLOSE" | "GAP_EXIT";
  gapExit: boolean;
  gapEventsIncrement: number;
  ambiguousBarsIncrement: number;
  intrabarAmbiguous: boolean;
  unscorable: boolean;
  unscorableReason: string | null;
} {
  const {
    sorted,
    fillIdx,
    endIdx,
    direction,
    invalidationRef,
    targetRef,
    halfSpread,
    slippage,
    barErrorByIndex,
  } = params;
  let rawExitPrice = sorted[endIdx].close;
  let exitPrice = round2(
    direction === "BULLISH"
      ? rawExitPrice - halfSpread - slippage
      : rawExitPrice + halfSpread + slippage
  );
  let exitTime = sorted[endIdx].timestamp;
  let exitIdx = endIdx;
  let outcome: PaperSimulationTrade["outcome"] = "HORIZON_CLOSE";
  let exitReason: "TARGET" | "INVALIDATED" | "HORIZON_CLOSE" | "GAP_EXIT" = "HORIZON_CLOSE";
  let gapExit = false;
  let gapEventsIncrement = 0;
  let ambiguousBarsIncrement = 0;
  let intrabarAmbiguous = false;

  for (let k = fillIdx; k <= endIdx; k++) {
    const barErr = barErrorByIndex?.[k];
    if (barErr) {
      return {
        rawExitPrice: NaN,
        exitPrice: NaN,
        exitTime: sorted[k].timestamp,
        exitIdx: k,
        outcome: "HORIZON_CLOSE",
        exitReason: "HORIZON_CLOSE",
        gapExit: false,
        gapEventsIncrement,
        ambiguousBarsIncrement,
        intrabarAmbiguous,
        unscorable: true,
        unscorableReason: barErr,
      };
    }
    const b = sorted[k];
    const bHi = b.high ?? b.close;
    const bLo = b.low ?? b.close;
    const bOp = b.open ?? b.close;
    if (direction === "BULLISH") {
      if (bOp <= invalidationRef) {
        gapEventsIncrement++;
        gapExit = true;
        rawExitPrice = bOp;
        exitPrice = round2(bOp - halfSpread - slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        exitReason = "GAP_EXIT";
        break;
      }
      if (bOp >= targetRef) {
        gapEventsIncrement++;
        gapExit = true;
        rawExitPrice = bOp;
        exitPrice = round2(bOp - halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        exitReason = "GAP_EXIT";
        break;
      }
      const hitSl = bLo <= invalidationRef;
      const hitTarget = bHi >= targetRef;
      if (hitSl && hitTarget) {
        ambiguousBarsIncrement++;
        intrabarAmbiguous = true;
      }
      if (hitSl) {
        rawExitPrice = invalidationRef;
        exitPrice = round2(invalidationRef - halfSpread - slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        exitReason = "INVALIDATED";
        break;
      }
      if (hitTarget) {
        rawExitPrice = targetRef;
        exitPrice = round2(targetRef - halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        exitReason = "TARGET";
        break;
      }
    } else {
      if (bOp >= invalidationRef) {
        gapEventsIncrement++;
        gapExit = true;
        rawExitPrice = bOp;
        exitPrice = round2(bOp + halfSpread + slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        exitReason = "GAP_EXIT";
        break;
      }
      if (bOp <= targetRef) {
        gapEventsIncrement++;
        gapExit = true;
        rawExitPrice = bOp;
        exitPrice = round2(bOp + halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        exitReason = "GAP_EXIT";
        break;
      }
      const hitSl = bHi >= invalidationRef;
      const hitTarget = bLo <= targetRef;
      if (hitSl && hitTarget) {
        ambiguousBarsIncrement++;
        intrabarAmbiguous = true;
      }
      if (hitSl) {
        rawExitPrice = invalidationRef;
        exitPrice = round2(invalidationRef + halfSpread + slippage);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "INVALIDATED";
        exitReason = "INVALIDATED";
        break;
      }
      if (hitTarget) {
        rawExitPrice = targetRef;
        exitPrice = round2(targetRef + halfSpread);
        exitTime = b.timestamp;
        exitIdx = k;
        outcome = "TARGET";
        exitReason = "TARGET";
        break;
      }
    }
  }

  return {
    rawExitPrice,
    exitPrice,
    exitTime,
    exitIdx,
    outcome,
    exitReason,
    gapExit,
    gapEventsIncrement,
    ambiguousBarsIncrement,
    intrabarAmbiguous,
    unscorable: false,
    unscorableReason: null,
  };
}

export function runChronologicalPaperSimulation(
  bars: RawRow[],
  opts: PaperSimOptions
): PaperSimulationReport {
  const {
    validBars: sorted,
    quarantinedCount,
    reasons: quarantineReasons,
    outOfOrderBars,
    gapCandlesCount,
  } = sanitizePaperBars(bars);

  const variant: ResearchExecutionVariant = opts.variant || "CLOSE_CONFIRMATION";
  const latencyBars = Math.max(1, opts.latency_bars ?? 1);
  const horizonBars = Math.max(4, opts.horizon_bars ?? 12);
  const embargoBars = Math.max(horizonBars, opts.split_boundaries?.embargo_bars ?? opts.embargo_bars ?? horizonBars);
  const lookback = Math.max(3, opts.swing_lookback ?? 8);
  const expiryContext = opts.expiry_context || "EXPIRY_UNSPECIFIED";

  const trades: PaperSimulationTrade[] = [];
  let gapEventsCount = 0;
  let ambiguousBarsCount = 0;
  let embargoExcludedSignals = 0;
  let signalsDetected = 0;
  let signalsRejected = 0;

  const totalBars = sorted.length;
  const trainCut = opts.split_boundaries?.train_end ?? Math.floor(totalBars * 0.5);
  const valCut = opts.split_boundaries?.val_end ?? Math.floor(totalBars * 0.75);
  const startIdx = Math.max(20, lookback + 2);
  const endLoopIdx = sorted.length - latencyBars - 2;
  const eligibleBars = Math.max(0, endLoopIdx - startIdx);
  const coveredBarIndices = new Set<number>();

  let cooldownUntil = 0;
  for (let i = startIdx; i < endLoopIdx; i++) {
    if (i < cooldownUntil) continue;
    const cur = sorted[i];
    const prevWindow = sorted.slice(i - lookback, i);
    const widerWindow = sorted.slice(Math.max(0, i - 60), i);
    const refHigh = Math.max(...prevWindow.map((x) => x.high ?? x.close));
    const refLow = Math.min(...prevWindow.map((x) => x.low ?? x.close));
    const htfWindowHigh = Math.max(...widerWindow.map((x) => x.high ?? x.close));
    const htfWindowLow = Math.min(...widerWindow.map((x) => x.low ?? x.close));

    // Canonical True Range ATR(20) up to bar i only (strictly causal)
    const atr = computeTrueRangeAtr(sorted, 20, i);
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
    signalsDetected++;

    const split: PaperSimulationTrade["split"] =
      i < trainCut ? "TRAIN" : i < valCut ? "VALIDATION" : "TEST";
    const splitUpperBound =
      split === "TRAIN"
        ? Math.min(trainCut - 1, sorted.length - 1)
        : split === "VALIDATION"
        ? Math.min(valCut - 1, sorted.length - 1)
        : sorted.length - 1;

    // Causal latency & embargo: fill + exit must never cross into the next split!
    const fillIdx = i + latencyBars;
    if (fillIdx >= sorted.length - 1) {
      signalsRejected++;
      break;
    }
    if (fillIdx > splitUpperBound) {
      embargoExcludedSignals++;
      signalsRejected++;
      continue;
    }
    const enforceFullPreBoundaryEmbargo =
      Boolean(opts.split_boundaries) ||
      (split === "TRAIN" ? trainCut >= embargoBars + latencyBars + 22 : valCut - trainCut >= embargoBars + latencyBars + 4);
    if (enforceFullPreBoundaryEmbargo && fillIdx + embargoBars > splitUpperBound && split !== "TEST") {
      embargoExcludedSignals++;
      signalsRejected++;
      continue;
    }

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
    if (rawFill == null || !Number.isFinite(rawFill) || rawFill <= 0) {
      signalsRejected++;
      continue;
    }

    // Strictly causal entry-time cost scaling (never peeks at series final bar)
    const { spread, feePts, slippage } = resolveCausalTradeCosts(rawFill, opts, atr);
    const halfSpread = spread / 2;
    const simFill = round2(
      direction === "BULLISH" ? rawFill + halfSpread + slippage : rawFill - halfSpread - slippage
    );
    const riskPts = direction === "BULLISH" ? simFill - invalidationRef : invalidationRef - simFill;
    if (riskPts <= 0) {
      signalsRejected++;
      continue;
    }

    const targetDecision = selectCausalTarget({
      direction,
      simFill,
      riskPts,
      rawOppHigh: refHigh,
      rawOppLow: refLow,
      rawHtfHigh: htfWindowHigh,
      rawHtfLow: htfWindowLow,
      minStructuralRr: 1.5,
    });
    const endIdx = Math.min(splitUpperBound, fillIdx + horizonBars);

    const exitRes = resolveSimulatedTradeExit({
      sorted,
      fillIdx,
      endIdx,
      direction,
      invalidationRef,
      targetRef: targetDecision.targetRef,
      halfSpread,
      slippage,
    });
    gapEventsCount += exitRes.gapEventsIncrement;
    ambiguousBarsCount += exitRes.ambiguousBarsIncrement;
    for (let bIdx = fillIdx; bIdx <= exitRes.exitIdx; bIdx++) {
      coveredBarIndices.add(bIdx);
    }

    const exitPrice = exitRes.exitPrice;
    const gross = round2(direction === "BULLISH" ? exitRes.rawExitPrice - rawFill : rawFill - exitRes.rawExitPrice);
    const entryImpact = Math.abs(simFill - rawFill);
    const exitImpact = Math.abs(exitRes.rawExitPrice - exitPrice);
    const spreadCost = round2(spread);
    const slippageCost = round2(Math.max(0, entryImpact + exitImpact - spread));
    const net = round2(
      (direction === "BULLISH" ? exitPrice - simFill : simFill - exitPrice) - feePts
    );
    const totalCostPts = round2(spreadCost + slippageCost + feePts);

    trades.push({
      trade_id: `SIM_${opts.underlying}_${i}_${cur.timestamp.slice(11, 16)}`,
      underlying: opts.underlying,
      direction,
      variant,
      signal_time: cur.timestamp,
      fill_time: fillBar.timestamp,
      exit_time: exitRes.exitTime,
      signal_price: signalPrice,
      reference_entry_price: refEntry,
      simulated_fill_price: simFill,
      invalidation_ref: invalidationRef,
      target_ref: targetDecision.targetRef,
      opposing_liquidity_ref: targetDecision.opposingLiquidityRef,
      next_structural_ref: targetDecision.nextStructuralRef,
      htf_target_ref: targetDecision.htfTargetRef,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      target_selection_reason: targetDecision.reason,
      candidate_targets: targetDecision.candidates,
      rejected_targets: targetDecision.rejected,
      expiry_context: cur.expiry || expiryContext,
      exit_price: round2(exitPrice),
      spread_cost: spreadCost,
      fee_cost: feePts,
      slippage_cost: slippageCost,
      cost_pct_of_entry: simFill > 0 ? round4((totalCostPts / simFill) * 100) : null,
      gross_points: gross,
      net_points: net,
      outcome: exitRes.outcome,
      exit_reason: exitRes.exitReason,
      gap_exit: exitRes.gapExit,
      split,
      intrabar_ambiguous: exitRes.intrabarAmbiguous,
    });

    cooldownUntil = exitRes.exitIdx + 1;
  }

  const allSummary = summarizeSplit(trades);
  const trainSplit = summarizeSplit(trades.filter((t) => t.split === "TRAIN"));
  const valSplit = summarizeSplit(trades.filter((t) => t.split === "VALIDATION"));
  const testSplit = summarizeSplit(trades.filter((t) => t.split === "TEST"));
  const calTier = deriveCalibrationStage({
    totalSamples: trades.length,
    valSamples: valSplit.trades,
    testSamples: testSplit.trades,
    minRequired: 10,
  });

  const targetHits = trades.filter((t) => t.outcome === "TARGET").length;
  const invalidated = trades.filter((t) => t.outcome === "INVALIDATED").length;
  const horizonClose = trades.filter((t) => t.outcome === "HORIZON_CLOSE").length;
  const gapExits = trades.filter((t) => t.gap_exit).length;
  const coveragePct = totalBars > 0 ? round2((coveredBarIndices.size * 100) / totalBars) : 0;

  const nominalSeedPx = trades.length ? trades[0].reference_entry_price : sorted.length ? sorted[0].close : 10000;
  const assumptionCosts = resolveCausalTradeCosts(nominalSeedPx, opts);
  const avgCostPts = trades.length
    ? round2(trades.reduce((s, t) => s + t.spread_cost + t.fee_cost + t.slippage_cost, 0) / trades.length)
    : round2(assumptionCosts.spread + assumptionCosts.feePts + assumptionCosts.slippage * 2);
  const userConfiguredCosts =
    opts.spread_points != null || opts.fee_points_roundtrip != null || opts.slippage_points != null;

  let variantComparison: PaperSimulationVariantSummary[] | undefined;
  if (opts.include_variant_comparison) {
    const allVariants: ResearchExecutionVariant[] = ["CLOSE_CONFIRMATION", "RETEST_ZONE", "ZONE_RESPONSE"];
    variantComparison = allVariants.map((v) => {
      const sub =
        v === variant
          ? null
          : runChronologicalPaperSimulation(bars, {
              ...opts,
              variant: v,
              include_variant_comparison: false,
            });
      const sampleSize = sub ? sub.sample_size : trades.length;
      const expPts = sub ? sub.expectancy_pts : allSummary.expectancy_pts ?? 0;
      const fp = sub ? sub.false_positives : invalidated;
      const maxDd = sub ? sub.max_drawdown_pts : allSummary.max_drawdown_pts ?? 0;
      const winRate = sub ? summarizeSplit(sub.trades).win_rate_pct : allSummary.win_rate_pct;
      const testExp = sub ? sub.splits.test.expectancy_pts : testSplit.expectancy_pts;
      const subCalStatus = sub ? sub.calibration_status : calTier.calibration_status;
      const subCalStage = sub ? sub.calibration_stage : calTier.calibration_stage;
      return {
        variant: v,
        sample_size: sampleSize,
        expectancy_pts: expPts,
        false_positives: fp,
        max_drawdown_pts: maxDd,
        win_rate_pct: winRate,
        test_expectancy_pts: testExp,
        calibration_status: subCalStatus,
        calibration_stage: subCalStage,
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
      spread_points: assumptionCosts.spread,
      fee_points_roundtrip: assumptionCosts.feePts,
      slippage_points: assumptionCosts.slippage,
      latency_bars: latencyBars,
      horizon_bars: horizonBars,
      embargo_bars: embargoBars,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      no_backfill_enforced: true,
      intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    },
    cost_model: {
      version: COST_MODEL_VERSION,
      provenance: userConfiguredCosts ? "USER_CONFIGURED" : "MODEL_ESTIMATED",
      unit_basis: "POINTS",
      lot_size: opts.lot_size ?? null,
      future_price_leakage_removed: true,
      avg_cost_points_per_trade: avgCostPts,
      estimated_inr_per_lot: opts.lot_size && opts.lot_size > 0 ? round2(avgCostPts * opts.lot_size) : null,
    },
    splits: {
      train: trainSplit,
      validation: valSplit,
      test: testSplit,
    },
    sample_size: trades.length,
    expectancy_pts: allSummary.expectancy_pts ?? 0,
    win_rate_pct: allSummary.win_rate_pct,
    profit_factor: allSummary.profit_factor,
    false_positives: invalidated,
    max_drawdown_pts: allSummary.max_drawdown_pts ?? 0,
    calibration_status: calTier.calibration_status,
    calibration_stage: calTier.calibration_stage,
    coverage_pct: Math.min(100, coveragePct),
    coverage_funnel: {
      total_bars: bars.length,
      valid_bars: sorted.length,
      eligible_bars: eligibleBars,
      signals_detected: signalsDetected,
      signals_accepted: trades.length,
      signals_rejected: signalsRejected,
      embargo_excluded_signals: embargoExcludedSignals,
      unique_bars_covered: coveredBarIndices.size,
    },
    outcome_breakdown: {
      target_hits: targetHits,
      invalidated,
      horizon_close: horizonClose,
      gap_exits: gapExits,
      unresolved_excluded: 0,
      denominator_trades: trades.length,
    },
    quarantined_bars_count: quarantinedCount,
    quarantine_reasons: quarantineReasons,
    out_of_order_bars_detected: outOfOrderBars,
    gap_candles_detected: gapCandlesCount,
    embargo_excluded_signals: embargoExcludedSignals,
    gap_events_count: gapEventsCount,
    ambiguous_bars_count: ambiguousBarsCount,
    intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    ...(variantComparison ? { variant_comparison: variantComparison } : {}),
    trades: trades.slice(-40),
    limitations: [
      "Paper research simulation only — zero broker order execution.",
      "Separates signal_price, reference_entry_price, and simulated_fill_price; never backfills unreachable fills.",
      "Uses causal entry-time cost scaling and True Range ATR(20); enforces split embargo across Train/Validation/Test.",
      calTier.calibration_status !== "CALIBRATED"
        ? `Calibration stage ${calTier.calibration_stage}: sample=${trades.length}, val=${valSplit.trades}, test=${testSplit.trades}; calibration_status stays UNKNOWN.`
        : `Calibration stage ${calTier.calibration_stage}: ${trades.length} closed trades (${valSplit.trades} val / ${testSplit.trades} OOS test).`,
    ],
  };
}

export interface AdaptiveSimSnapshotInput {
  index: number;
  timestamp: string;
  instrument?: string;
  timeframe?: TimeframeKey;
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
  const latencyBars = Math.max(1, opts.latency_bars ?? 1);
  const horizonBars = Math.max(4, opts.horizon_bars ?? 12);
  const embargoBars = Math.max(horizonBars, opts.split_boundaries?.embargo_bars ?? opts.embargo_bars ?? horizonBars);
  const expiryContext = opts.expiry_context || "EXPIRY_UNSPECIFIED";

  // Validate bars in-place without shifting snapshot indices
  const barErrorByIndex: Array<string | null> = new Array(sortedBars.length).fill(null);
  const quarantineReasons: Record<string, number> = {};
  let quarantinedCount = 0;
  let outOfOrderBars = 0;
  let prevBarMs = -Infinity;
  const baseInstCounts = new Map<string, number>();
  for (const b of sortedBars) {
    if (typeof b?.instrument === "string" && b.instrument.trim()) {
      const k = b.instrument.trim();
      baseInstCounts.set(k, (baseInstCounts.get(k) || 0) + 1);
    }
  }
  let dominantBarInst: string | null = null;
  let dominantCount = 0;
  for (const [k, cnt] of baseInstCounts.entries()) {
    if (cnt > dominantCount) {
      dominantCount = cnt;
      dominantBarInst = k;
    }
  }

  for (let idx = 0; idx < sortedBars.length; idx++) {
    let err = validateSingleOhlcvBar(sortedBars[idx]);
    if (!err && dominantBarInst && typeof sortedBars[idx].instrument === "string" && sortedBars[idx].instrument.trim() && sortedBars[idx].instrument.trim() !== dominantBarInst) {
      err = "MIXED_INSTRUMENT";
    }
    if (!err) {
      const ms = Date.parse(sortedBars[idx].timestamp);
      if (ms <= prevBarMs) {
        if (ms < prevBarMs) outOfOrderBars++;
        err = ms === prevBarMs ? "DUPLICATE_TIMESTAMP" : "NON_MONOTONIC_TIMESTAMP";
      } else {
        prevBarMs = ms;
      }
    }
    barErrorByIndex[idx] = err;
    if (err) {
      quarantinedCount++;
      quarantineReasons[err] = (quarantineReasons[err] || 0) + 1;
    }
  }

  const totalBars = sortedBars.length;
  const validBarsCount = totalBars - quarantinedCount;
  const trainCut = opts.split_boundaries?.train_end ?? Math.floor(totalBars * 0.5);
  const valCut = opts.split_boundaries?.val_end ?? Math.floor(totalBars * 0.75);

  const trades: PaperSimulationTrade[] = [];
  const scenariosTradedSet = new Set<AdaptiveScenarioId>();
  const snapshotRejections: Record<string, number> = {};
  let rejectedSnapshotsCount = 0;
  const rejectSnapshot = (reason: string) => {
    rejectedSnapshotsCount++;
    snapshotRejections[reason] = (snapshotRejections[reason] || 0) + 1;
  };
  let blockedBarsCount = 0;
  let gapEventsCount = 0;
  let ambiguousBarsCount = 0;
  let embargoExcludedSignals = 0;
  let signalsDetected = 0;
  let unsortedSnapshotsReordered = 0;
  const coveredBarIndices = new Set<number>();

  // Validate, deduplicate, and chronologically sort snapshots before simulation
  const validIndexedSnapshots: AdaptiveSimSnapshotInput[] = [];
  const seenSnapIndices = new Set<number>();
  let prevRawIndex = -Infinity;
  for (const snap of signalSnapshots) {
    if (!Number.isInteger(snap.index) || snap.index < 0 || snap.index >= sortedBars.length) {
      rejectSnapshot(snap.index < 0 ? "NEGATIVE_SNAPSHOT_INDEX" : "OUT_OF_BOUNDS_INDEX");
      continue;
    }
    if (seenSnapIndices.has(snap.index)) {
      rejectSnapshot("DUPLICATE_SNAPSHOT_INDEX");
      continue;
    }
    seenSnapIndices.add(snap.index);
    if (snap.index < prevRawIndex) {
      unsortedSnapshotsReordered++;
    } else {
      prevRawIndex = snap.index;
    }
    validIndexedSnapshots.push(snap);
  }
  validIndexedSnapshots.sort((a, b) => a.index - b.index);

  let cooldownUntil = 0;
  for (const snap of validIndexedSnapshots) {
    const curBar = sortedBars[snap.index];
    if (barErrorByIndex[snap.index]) {
      rejectSnapshot("QUARANTINED_SIGNAL_BAR");
      continue;
    }
    if (snap.timestamp) {
      const snapMs = Date.parse(snap.timestamp);
      const barMs = Date.parse(curBar.timestamp);
      if (!Number.isFinite(snapMs)) {
        rejectSnapshot("INVALID_SNAPSHOT_TIMESTAMP");
        continue;
      }
      if (Number.isFinite(barMs) && snapMs > barMs) {
        rejectSnapshot("FUTURE_SNAPSHOT_TIMESTAMP");
        continue;
      }
      if (curBar.timestamp !== snap.timestamp) {
        rejectSnapshot("TIMESTAMP_MISMATCH");
        continue;
      }
    }
    if (snap.instrument && opts.instrument && snap.instrument !== opts.instrument) {
      rejectSnapshot("INSTRUMENT_MISMATCH");
      continue;
    }
    if (snap.timeframe && opts.timeframe && snap.timeframe !== opts.timeframe) {
      rejectSnapshot("TIMEFRAME_MISMATCH");
      continue;
    }
    if (!Number.isFinite(snap.atr20) || snap.atr20 <= 0) {
      rejectSnapshot("INVALID_ATR");
      continue;
    }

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

    signalsDetected++;
    const split: PaperSimulationTrade["split"] =
      snap.index < trainCut ? "TRAIN" : snap.index < valCut ? "VALIDATION" : "TEST";
    const splitUpperBound =
      split === "TRAIN"
        ? Math.min(trainCut - 1, sortedBars.length - 1)
        : split === "VALIDATION"
        ? Math.min(valCut - 1, sortedBars.length - 1)
        : sortedBars.length - 1;

    const fillIdx = snap.index + latencyBars;
    if (fillIdx >= sortedBars.length - 1) {
      rejectSnapshot("INSUFFICIENT_FORWARD_BARS");
      break;
    }
    if (barErrorByIndex[fillIdx]) {
      rejectSnapshot("QUARANTINED_FILL_BAR");
      continue;
    }
    if (fillIdx > splitUpperBound) {
      embargoExcludedSignals++;
      rejectSnapshot("EMBARGO_BOUNDARY");
      continue;
    }
    const enforceFullPreBoundaryEmbargo =
      Boolean(opts.split_boundaries) ||
      (split === "TRAIN" ? trainCut >= embargoBars + latencyBars + 22 : valCut - trainCut >= embargoBars + latencyBars + 4);
    if (enforceFullPreBoundaryEmbargo && fillIdx + embargoBars > splitUpperBound && split !== "TEST") {
      embargoExcludedSignals++;
      rejectSnapshot("EMBARGO_BOUNDARY");
      continue;
    }

    const fillBar = sortedBars[fillIdx];
    const rawFill = fillBar.open ?? fillBar.close;
    if (!Number.isFinite(rawFill) || rawFill <= 0) {
      rejectSnapshot("INVALID_FILL_PRICE");
      continue;
    }

    const { spread, feePts, slippage } = resolveCausalTradeCosts(rawFill, opts, snap.atr20);
    const halfSpread = spread / 2;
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
    if (riskPts <= 0) {
      rejectSnapshot("NON_POSITIVE_RISK");
      continue;
    }

    const targetDecision = selectCausalTarget({
      direction: dir,
      simFill,
      riskPts,
      rawOppHigh: Number.isFinite(snap.reference_high) ? snap.reference_high : null,
      rawOppLow: Number.isFinite(snap.reference_low) ? snap.reference_low : null,
      rawHtfHigh: null,
      rawHtfLow: null,
      minStructuralRr: 1.5,
    });
    const endIdx = Math.min(splitUpperBound, fillIdx + horizonBars);

    const exitRes = resolveSimulatedTradeExit({
      sorted: sortedBars,
      fillIdx,
      endIdx,
      direction: dir,
      invalidationRef: invalidationRef!,
      targetRef: targetDecision.targetRef,
      halfSpread,
      slippage,
      barErrorByIndex,
    });
    if (exitRes.unscorable) {
      rejectSnapshot(`QUARANTINED_HOLDING_BAR:${exitRes.unscorableReason || "INVALID"}`);
      cooldownUntil = exitRes.exitIdx + 1;
      continue;
    }
    gapEventsCount += exitRes.gapEventsIncrement;
    ambiguousBarsCount += exitRes.ambiguousBarsIncrement;
    for (let bIdx = fillIdx; bIdx <= exitRes.exitIdx; bIdx++) {
      coveredBarIndices.add(bIdx);
    }

    const gross = round2(dir === "BULLISH" ? exitRes.rawExitPrice - rawFill : rawFill - exitRes.rawExitPrice);
    const entryImpact = Math.abs(simFill - rawFill);
    const exitImpact = Math.abs(exitRes.rawExitPrice - exitRes.exitPrice);
    const spreadCost = round2(spread);
    const slippageCost = round2(Math.max(0, entryImpact + exitImpact - spread));
    const net = round2((dir === "BULLISH" ? exitRes.exitPrice - simFill : simFill - exitRes.exitPrice) - feePts);
    const totalCostPts = round2(spreadCost + slippageCost + feePts);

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
      target_ref: targetDecision.targetRef,
      opposing_liquidity_ref: targetDecision.opposingLiquidityRef,
      next_structural_ref: targetDecision.nextStructuralRef,
      htf_target_ref: targetDecision.htfTargetRef,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      target_selection_reason: targetDecision.reason,
      candidate_targets: targetDecision.candidates,
      rejected_targets: targetDecision.rejected,
      expiry_context: curBar.expiry || expiryContext,
      exit_price: round2(exitRes.exitPrice),
      spread_cost: spreadCost,
      fee_cost: feePts,
      slippage_cost: slippageCost,
      cost_pct_of_entry: simFill > 0 ? round4((totalCostPts / simFill) * 100) : null,
      gross_points: gross,
      net_points: net,
      outcome: exitRes.outcome,
      exit_reason: exitRes.exitReason,
      gap_exit: exitRes.gapExit,
      split,
      scenario_id: sid,
      intrabar_ambiguous: exitRes.intrabarAmbiguous,
    });
    cooldownUntil = exitRes.exitIdx + 1;
  }

  const allSummary = summarizeSplit(trades);
  const trainSplit = summarizeSplit(trades.filter((t) => t.split === "TRAIN"));
  const valSplit = summarizeSplit(trades.filter((t) => t.split === "VALIDATION"));
  const testSplit = summarizeSplit(trades.filter((t) => t.split === "TEST"));
  const calTier = deriveCalibrationStage({
    totalSamples: trades.length,
    valSamples: valSplit.trades,
    testSamples: testSplit.trades,
    minRequired: 10,
  });

  const targetHits = trades.filter((t) => t.outcome === "TARGET").length;
  const invalidated = trades.filter((t) => t.outcome === "INVALIDATED").length;
  const horizonClose = trades.filter((t) => t.outcome === "HORIZON_CLOSE").length;
  const gapExits = trades.filter((t) => t.gap_exit).length;
  const coveragePct = totalBars > 0 ? round2((coveredBarIndices.size * 100) / totalBars) : 0;

  const nominalSeedPx = trades.length
    ? trades[0].reference_entry_price
    : sortedBars.length && Number.isFinite(sortedBars[0].close)
    ? sortedBars[0].close
    : 10000;
  const assumptionCosts = resolveCausalTradeCosts(nominalSeedPx, opts);
  const avgCostPts = trades.length
    ? round2(trades.reduce((s, t) => s + t.spread_cost + t.fee_cost + t.slippage_cost, 0) / trades.length)
    : round2(assumptionCosts.spread + assumptionCosts.feePts + assumptionCosts.slippage * 2);
  const userConfiguredCosts =
    opts.spread_points != null || opts.fee_points_roundtrip != null || opts.slippage_points != null;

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
      spread_points: assumptionCosts.spread,
      fee_points_roundtrip: assumptionCosts.feePts,
      slippage_points: assumptionCosts.slippage,
      latency_bars: latencyBars,
      horizon_bars: horizonBars,
      embargo_bars: embargoBars,
      target_selection_rule: TARGET_SELECTION_RULE_VERSION,
      no_backfill_enforced: true,
      intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    },
    cost_model: {
      version: COST_MODEL_VERSION,
      provenance: userConfiguredCosts ? "USER_CONFIGURED" : "MODEL_ESTIMATED",
      unit_basis: "POINTS",
      lot_size: opts.lot_size ?? null,
      future_price_leakage_removed: true,
      avg_cost_points_per_trade: avgCostPts,
      estimated_inr_per_lot: opts.lot_size && opts.lot_size > 0 ? round2(avgCostPts * opts.lot_size) : null,
    },
    splits: {
      train: trainSplit,
      validation: valSplit,
      test: testSplit,
    },
    sample_size: trades.length,
    expectancy_pts: allSummary.expectancy_pts ?? 0,
    win_rate_pct: allSummary.win_rate_pct,
    profit_factor: allSummary.profit_factor,
    false_positives: invalidated,
    max_drawdown_pts: allSummary.max_drawdown_pts ?? 0,
    calibration_status: calTier.calibration_status,
    calibration_stage: calTier.calibration_stage,
    coverage_pct: Math.min(100, coveragePct),
    coverage_funnel: {
      total_bars: totalBars,
      valid_bars: validBarsCount,
      eligible_bars: signalSnapshots.length,
      signals_detected: signalsDetected,
      signals_accepted: trades.length,
      signals_rejected: rejectedSnapshotsCount,
      embargo_excluded_signals: embargoExcludedSignals,
      unique_bars_covered: coveredBarIndices.size,
    },
    outcome_breakdown: {
      target_hits: targetHits,
      invalidated,
      horizon_close: horizonClose,
      gap_exits: gapExits,
      unresolved_excluded: 0,
      denominator_trades: trades.length,
    },
    quarantined_bars_count: quarantinedCount,
    quarantine_reasons: quarantineReasons,
    out_of_order_bars_detected: outOfOrderBars,
    rejected_snapshots_count: rejectedSnapshotsCount,
    unsorted_snapshots_reordered: unsortedSnapshotsReordered,
    snapshot_rejections: snapshotRejections,
    embargo_excluded_signals: embargoExcludedSignals,
    gap_events_count: gapEventsCount,
    ambiguous_bars_count: ambiguousBarsCount,
    intrabar_tie_breaker: "CONSERVATIVE_SL_FIRST",
    trades: trades.slice(-40),
    scenarios_traded: Array.from(scenariosTradedSet),
    blocked_bars_count: blockedBarsCount,
    limitations: [
      "Chronological S01-S15 adaptive signal paper simulation only — zero broker order execution.",
      "Validates bar & snapshot integrity, chronologically sorts valid snapshots, rejects malformed/duplicate/future/mismatched inputs, and enforces split embargo.",
    ],
  };
}
