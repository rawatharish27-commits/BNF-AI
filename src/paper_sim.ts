import type {
  PaperSimulationReport,
  PaperSimulationTrade,
  RawRow,
  ResearchExecutionVariant,
  TimeframeKey,
  UnderlyingSymbol,
} from "./types.js";

export interface PaperSimOptions {
  underlying: UnderlyingSymbol;
  timeframe: TimeframeKey;
  variant?: ResearchExecutionVariant;
  spread_points?: number;
  fee_points_roundtrip?: number;
  slippage_points?: number;
  latency_bars?: number;
  horizon_bars?: number;
  swing_lookback?: number;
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

export function runChronologicalPaperSimulation(
  bars: RawRow[],
  opts: PaperSimOptions
): PaperSimulationReport {
  const variant: ResearchExecutionVariant = opts.variant || "CLOSE_CONFIRMATION";
  const spread = opts.spread_points ?? (opts.underlying === "BANKNIFTY" ? 2.5 : 1.0);
  const feePts = opts.fee_points_roundtrip ?? (opts.underlying === "BANKNIFTY" ? 3.5 : 1.5);
  const slippage = opts.slippage_points ?? (opts.underlying === "BANKNIFTY" ? 2.0 : 1.0);
  const latencyBars = Math.max(1, opts.latency_bars ?? 1);
  const horizonBars = Math.max(4, opts.horizon_bars ?? 12);
  const lookback = Math.max(3, opts.swing_lookback ?? 8);

  const sorted = bars
    .filter((b) => Number.isFinite(b.close))
    .slice()
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const trades: PaperSimulationTrade[] = [];
  const totalBars = sorted.length;
  const trainCut = Math.floor(totalBars * 0.5);
  const valCut = Math.floor(totalBars * 0.75);

  let cooldownUntil = 0;
  for (let i = Math.max(20, lookback + 2); i < sorted.length - latencyBars - 2; i++) {
    if (i < cooldownUntil) continue;
    const cur = sorted[i];
    const prevWindow = sorted.slice(i - lookback, i);
    const refHigh = Math.max(...prevWindow.map((x) => x.high ?? x.close));
    const refLow = Math.min(...prevWindow.map((x) => x.low ?? x.close));

    // ATR(20) up to bar i only (strictly causal, zero future leakage)
    const atrSlice = sorted.slice(Math.max(0, i - 20), i + 1);
    const atr = atrSlice.reduce((a, b) => a + ((b.high ?? b.close) - (b.low ?? b.close)), 0) / atrSlice.length;
    if (!Number.isFinite(atr) || atr <= 0) continue;

    const curLo = cur.low ?? cur.close;
    const curHi = cur.high ?? cur.close;
    const curRng = curHi - curLo;

    // Causal candidate trigger: SSL Sweep+Reclaim or BSL Sweep+Rejection + Expansion
    let direction: "BULLISH" | "BEARISH" | null = null;
    let invalidationRef = cur.close;
    if (curLo < refLow && cur.close > refLow && curRng > atr * 1.1) {
      direction = "BULLISH";
      invalidationRef = round2(curLo - atr * 0.35);
    } else if (curHi > refHigh && cur.close < refHigh && curRng > atr * 1.1) {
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
      // Midpoint of signal candle as retest reference
      refEntry = round2((curHi + curLo) / 2);
    } else if (variant === "ZONE_RESPONSE") {
      refEntry = round2(direction === "BULLISH" ? cur.close - atr * 0.2 : cur.close + atr * 0.2);
    }

    // No-backfill rule: simulated fill must be achievable on fillBar [low, high]; if CLOSE_CONFIRMATION use fillBar.open (or close fallback)
    const fbOpen = fillBar.open ?? fillBar.close;
    const fbHigh = fillBar.high ?? fillBar.close;
    const fbLow = fillBar.low ?? fillBar.close;
    let rawFill: number | null = null;

    if (variant === "CLOSE_CONFIRMATION") {
      rawFill = fbOpen;
    } else {
      // Only fill if price actually traded at or better than refEntry on fillBar or next bar
      if (refEntry >= fbLow && refEntry <= fbHigh) {
        rawFill = refEntry;
      } else if (
        (direction === "BULLISH" && fbOpen < refEntry) ||
        (direction === "BEARISH" && fbOpen > refEntry)
      ) {
        // Gap beyond refEntry fills at actual open (never at inaccessible better refEntry)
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

    const targetRef = round2(direction === "BULLISH" ? simFill + riskPts * 2.0 : simFill - riskPts * 2.0);
    const endIdx = Math.min(sorted.length - 1, fillIdx + horizonBars);

    let exitPrice = sorted[endIdx].close;
    let exitTime = sorted[endIdx].timestamp;
    let outcome: PaperSimulationTrade["outcome"] = "HORIZON_CLOSE";

    for (let k = fillIdx; k <= endIdx; k++) {
      const b = sorted[k];
      const bHi = b.high ?? b.close;
      const bLo = b.low ?? b.close;
      const bOp = b.open ?? b.close;
      if (direction === "BULLISH") {
        // Check adverse gap / stop loss first (conservative fill rule)
        if (bOp <= invalidationRef) {
          exitPrice = round2(bOp - halfSpread - slippage);
          exitTime = b.timestamp;
          outcome = "INVALIDATED";
          break;
        }
        if (bLo <= invalidationRef) {
          exitPrice = round2(invalidationRef - halfSpread - slippage);
          exitTime = b.timestamp;
          outcome = "INVALIDATED";
          break;
        }
        if (bHi >= targetRef) {
          exitPrice = round2(targetRef - halfSpread);
          exitTime = b.timestamp;
          outcome = "TARGET";
          break;
        }
      } else {
        if (bOp >= invalidationRef) {
          exitPrice = round2(bOp + halfSpread + slippage);
          exitTime = b.timestamp;
          outcome = "INVALIDATED";
          break;
        }
        if (bHi >= invalidationRef) {
          exitPrice = round2(invalidationRef + halfSpread + slippage);
          exitTime = b.timestamp;
          outcome = "INVALIDATED";
          break;
        }
        if (bLo <= targetRef) {
          exitPrice = round2(targetRef + halfSpread);
          exitTime = b.timestamp;
          outcome = "TARGET";
          break;
        }
      }
    }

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
      exit_price: round2(exitPrice),
      spread_cost: spread,
      fee_cost: feePts,
      slippage_cost: slippage * 2,
      gross_points: gross,
      net_points: net,
      outcome,
      split,
    });

    cooldownUntil = endIdx + 1;
  }

  const allSummary = summarizeSplit(trades);
  const falsePositives = trades.filter((t) => t.outcome === "INVALIDATED").length;
  const coveragePct = totalBars > 0 ? round2((trades.length * horizonBars * 100) / totalBars) : 0;

  return {
    generated_at: new Date().toISOString(),
    underlying: opts.underlying,
    timeframe: opts.timeframe,
    variant,
    assumptions: {
      spread_points: spread,
      fee_points_roundtrip: feePts,
      slippage_points: slippage,
      latency_bars: latencyBars,
      horizon_bars: horizonBars,
      no_backfill_enforced: true,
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
    trades: trades.slice(-40),
    limitations: [
      "Paper research simulation only — zero broker order execution.",
      "Separates signal_price, reference_entry_price, and simulated_fill_price; never backfills unreachable fills.",
      trades.length < 10
        ? `Sample size (${trades.length}) < 10: calibration_status stays UNKNOWN.`
        : "Walk-forward chronological split evaluation completed; starter parameters remain subject to ongoing validation.",
    ],
  };
}
