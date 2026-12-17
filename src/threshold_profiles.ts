import type {
  AdaptiveScenarioId,
  CalibrationCohort,
  MarketRegimeTag,
  MarketSessionPhase,
  RawRow,
  ThresholdProfile,
  TimeframeKey,
} from "./types.js";
import { detectAdaptiveMarketRegime } from "./regime_engine.js";
import { runChronologicalPaperSimulation, sanitizePaperBars } from "./paper_sim.js";

export const THRESHOLD_PROFILE_VERSION = "2.8.0-adaptive";

export function deriveIstSessionPhase(isoTs?: string | null): MarketSessionPhase {
  if (!isoTs) return "MID_SESSION";
  const ms = Date.parse(isoTs);
  if (!Number.isFinite(ms)) return "MID_SESSION";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const hhmm = `${map.hour}:${map.minute}`;
  if (hhmm < "09:15") return "PRE_OPEN";
  if (hhmm >= "09:15" && hhmm < "09:45") return "OPENING_RANGE";
  if (hhmm >= "09:45" && hhmm < "14:30") return "MID_SESSION";
  if (hhmm >= "14:30" && hhmm <= "15:30") return "CLOSING_HOUR";
  return "CLOSED";
}

export function resolveVolatilityBucket(
  allRegimes: MarketRegimeTag[]
): "LOW" | "NORMAL" | "HIGH" {
  if (allRegimes.includes("HIGH_VOLATILITY") || allRegimes.includes("VOLATILITY_EXPANSION")) {
    return "HIGH";
  }
  if (allRegimes.includes("LOW_VOLATILITY") || allRegimes.includes("VOLATILITY_COMPRESSION")) {
    return "LOW";
  }
  return "NORMAL";
}

export interface ThresholdResolutionContext {
  instrument: string;
  timeframe: TimeframeKey;
  volatility_regime?: "LOW" | "NORMAL" | "HIGH" | "ANY";
  market_regime?: MarketRegimeTag | "ANY";
  session_phase?: MarketSessionPhase | "ANY";
  scenario_id?: AdaptiveScenarioId | "ANY";
  customOverrides?: Partial<ThresholdProfile>[];
}

export function resolveThresholdProfile(ctx: ThresholdResolutionContext): ThresholdProfile {
  const tf = ctx.timeframe || "5m";
  const vol = ctx.volatility_regime || "NORMAL";
  const regime = ctx.market_regime || "ANY";
  const session = ctx.session_phase || "MID_SESSION";
  const scenarioId = ctx.scenario_id || "ANY";

  // Adaptive defaults adjusted by timeframe, volatility, session, and market regime
  let dispMult = tf === "1m" || tf === "3m" ? 1.55 : tf === "5m" ? 1.4 : tf === "15m" ? 1.3 : 1.25;
  let minConfirm = 65;
  let minCandidate = 46;
  const minWatch = 28;
  let gapMinPct = ctx.instrument.includes("BANKNIFTY") ? 0.35 : 0.25;
  let rrMin = tf === "1m" || tf === "3m" ? 1.4 : 1.5;
  let conflictDelta = 12;
  let expiryBars = tf === "1m" ? 24 : tf === "3m" ? 18 : tf === "5m" ? 14 : 10;

  if (vol === "HIGH") {
    dispMult = Number((dispMult + 0.15).toFixed(2));
    minConfirm += 4;
    conflictDelta += 3;
  } else if (vol === "LOW") {
    dispMult = Number(Math.max(1.15, dispMult - 0.15).toFixed(2));
    gapMinPct = Number((gapMinPct * 0.85).toFixed(2));
  }

  if (session === "OPENING_RANGE") {
    minConfirm += 2;
    expiryBars += 4;
  } else if (session === "CLOSING_HOUR") {
    expiryBars = Math.max(6, expiryBars - 3);
  }

  if (regime === "RANGE_BOUND") {
    rrMin = 1.25;
  } else if (regime === "REVERSAL_TRANSITION" || regime === "FAILED_BREAKOUT" || regime === "FAILED_BREAKDOWN") {
    minConfirm += 3;
  }

  // Scenario-specific baseline adjustments (for caller lookup with explicit scenario_id)
  if (scenarioId === "S05" || scenarioId === "S11") {
    rrMin = 1.2;
  } else if (scenarioId === "S10") {
    dispMult = Number((dispMult + 0.1).toFixed(2));
  }

  let base: ThresholdProfile = {
    profile_id: `PROF_${ctx.instrument}_${tf}_${vol}_${regime}_${session}_${scenarioId}`,
    profile_version: THRESHOLD_PROFILE_VERSION,
    instrument: ctx.instrument,
    timeframe: tf,
    volatility_regime: vol,
    market_regime: regime,
    session_phase: session,
    scenario_id: scenarioId,
    displacement_atr_mult: dispMult,
    min_confirm_score: minConfirm,
    min_candidate_score: minCandidate,
    min_watch_score: minWatch,
    gap_min_pct: gapMinPct,
    rr_min: rrMin,
    conflict_delta_threshold: conflictDelta,
    expiry_bars: expiryBars,
    calibration_source: "DEFAULT",
    validation_note:
      "Adaptive baseline profile scaled by instrument, timeframe, volatility & session; awaiting >=10 OOS samples to mark WALK_FORWARD_VALIDATED.",
  };

  if (ctx.customOverrides?.length) {
    const match = ctx.customOverrides.find(
      (o) =>
        (!o.instrument || o.instrument === ctx.instrument) &&
        (!o.timeframe || o.timeframe === tf) &&
        (!o.volatility_regime || o.volatility_regime === "ANY" || o.volatility_regime === vol) &&
        (!o.scenario_id || o.scenario_id === "ANY" || o.scenario_id === scenarioId)
    );
    if (match) {
      base = { ...base, ...match, profile_version: match.profile_version || THRESHOLD_PROFILE_VERSION };
    }
  }

  return base;
}

export interface WalkForwardCalibrationResult {
  profile: ThresholdProfile;
  calibration_cohort: CalibrationCohort;
  calibrated: boolean;
  calibration_stage: import("./types.js").CalibrationStage;
  embargo_bars: number;
  split_boundaries: {
    train_bars: number;
    validation_bars: number;
    test_bars: number;
    train_end_idx?: number;
    val_end_idx?: number;
    train_start_time?: string | null;
    train_end_time?: string | null;
    val_start_time?: string | null;
    val_end_time?: string | null;
    test_start_time?: string | null;
    test_end_time?: string | null;
  };
  train_trades: number;
  validation_trades: number;
  test_trades: number;
  test_expectancy_pts: number | null;
  test_win_rate_pct: number | null;
  candidate_multiples_tested: number[];
  selected_displacement_mult: number;
  guard_reason: string;
}

export function inferCalibrationCohort(instrument: string): CalibrationCohort {
  const upper = String(instrument || "").toUpperCase();
  if (upper.startsWith("MCX-")) return "MCX_COMMODITY";
  if (upper.endsWith("-EQ")) return "NIFTY_500_EQUITY";
  return "INDEX";
}

/**
 * Walk-forward threshold validator (chronological Train -> Validation -> strictly untouched Test).
 * Prevents small-sample tuning & repeated test-set overfitting:
 * - Parameter selection AND regime estimation occur ONLY on Train+Validation splits [0..splitValEnd).
 * - Uses single authoritative split boundaries with holding-window embargo (never double-slices!).
 * - Test split [splitValEnd..n) is evaluated ONCE out-of-sample on the selected multiple.
 */
export function runWalkForwardThresholdCalibration(
  bars: RawRow[],
  underlying: "BANKNIFTY" | "NIFTY",
  instrument: string,
  timeframe: TimeframeKey,
  explicitCohort?: CalibrationCohort
): WalkForwardCalibrationResult {
  const calibration_cohort = explicitCohort || inferCalibrationCohort(instrument);
  const embargoBars = 12;

  const { validBars: sanitizedBars } = sanitizePaperBars(bars);
  const orderedBars = sanitizedBars.length >= bars.length * 0.5 ? sanitizedBars : bars;

  if (orderedBars.length < 90) {
    const regime = detectAdaptiveMarketRegime({ instrument, timeframe, bars: orderedBars });
    const vol = resolveVolatilityBucket(regime.all_regimes);
    const baseProfile = resolveThresholdProfile({
      instrument,
      timeframe,
      volatility_regime: vol,
      market_regime: regime.primary_regime,
    });
    const tCut = Math.floor(orderedBars.length * 0.5);
    const vCut = Math.floor(orderedBars.length * 0.75);
    return {
      profile: baseProfile,
      calibration_cohort,
      calibrated: false,
      calibration_stage: "INSUFFICIENT_SAMPLE",
      embargo_bars: embargoBars,
      split_boundaries: {
        train_bars: tCut,
        validation_bars: vCut - tCut,
        test_bars: orderedBars.length - vCut,
        train_end_idx: tCut,
        val_end_idx: vCut,
      },
      train_trades: 0,
      validation_trades: 0,
      test_trades: 0,
      test_expectancy_pts: null,
      test_win_rate_pct: null,
      candidate_multiples_tested: [],
      selected_displacement_mult: baseProfile.displacement_atr_mult,
      guard_reason: `Insufficient bars (${orderedBars.length}/90 minimum) for chronological Train/Validation/Test split (${calibration_cohort} cohort).`,
    };
  }

  const candidateMultiples = [1.2, 1.35, 1.5];
  const n = orderedBars.length;
  // Single authoritative split cuts used identically for optimization and OOS test evaluation
  const splitTrainEnd = Math.floor(n * 0.5);
  const splitValEnd = Math.floor(n * 0.75);
  if (!(splitTrainEnd > 0 && splitTrainEnd < splitValEnd && splitValEnd < n)) {
    throw new Error(`Invalid walk-forward split boundaries: train=${splitTrainEnd}, val=${splitValEnd}, n=${n}`);
  }
  const trainValBars = orderedBars.slice(0, splitValEnd);

  // Detect regime strictly on Train+Validation prefix — never peek at Test!
  const regime = detectAdaptiveMarketRegime({ instrument, timeframe, bars: trainValBars });
  const vol = resolveVolatilityBucket(regime.all_regimes);
  const baseProfile = resolveThresholdProfile({
    instrument,
    timeframe,
    volatility_regime: vol,
    market_regime: regime.primary_regime,
  });

  let bestMult = baseProfile.displacement_atr_mult;
  let bestValScore = -Infinity;

  // Select solely on Validation split inside Train+Validation slice with shared boundaries & embargo
  for (const mult of candidateMultiples) {
    const simTv = runChronologicalPaperSimulation(trainValBars, {
      underlying,
      instrument,
      timeframe,
      variant: "CLOSE_CONFIRMATION",
      displacement_atr_mult: mult,
      horizon_bars: embargoBars,
      embargo_bars: embargoBars,
      split_boundaries: {
        train_end: splitTrainEnd,
        val_end: splitValEnd,
        embargo_bars: embargoBars,
      },
    });
    if (simTv.splits.validation.trades < 2 || simTv.splits.validation.expectancy_pts == null) {
      continue;
    }
    const exp = simTv.splits.validation.expectancy_pts;
    const sampleSupport = simTv.splits.validation.trades >= 3 ? 1 : 0.4;
    const score = exp * sampleSupport - Math.abs(mult - baseProfile.displacement_atr_mult) * 2;
    if (score > bestValScore) {
      bestValScore = score;
      bestMult = mult;
    }
  }

  // Single OOS evaluation across full series with identical Train/Val boundaries and embargo
  const fullSim = runChronologicalPaperSimulation(orderedBars, {
    underlying,
    instrument,
    timeframe,
    variant: "CLOSE_CONFIRMATION",
    displacement_atr_mult: bestMult,
    horizon_bars: embargoBars,
    embargo_bars: embargoBars,
    split_boundaries: {
      train_end: splitTrainEnd,
      val_end: splitValEnd,
      embargo_bars: embargoBars,
    },
  });
  const totalTrades = fullSim.sample_size;
  const valTrades = fullSim.splits.validation.trades;
  const oosTrades = fullSim.splits.test.trades;
  const validated =
    totalTrades >= 10 &&
    valTrades >= 2 &&
    oosTrades >= 2 &&
    splitTrainEnd > 20 &&
    Number.isFinite(bestValScore);

  const stage = !validated
    ? totalTrades < 10
      ? "INSUFFICIENT_SAMPLE"
      : valTrades < 2
      ? "SAMPLE_THRESHOLD_MET"
      : "VALIDATION_COMPLETE"
    : oosTrades >= 5 && totalTrades >= 20
    ? "SUFFICIENT_OOS_EVIDENCE"
    : "PROVISIONALLY_CALIBRATED";

  const profile: ThresholdProfile = validated
    ? {
        ...baseProfile,
        displacement_atr_mult: bestMult,
        calibration_source: "WALK_FORWARD_VALIDATED",
        validation_note: `Walk-forward validated (${fullSim.splits.train.trades} train / ${valTrades} val / ${oosTrades} OOS test trades; embargo=${embargoBars} bars; stage=${stage}).`,
      }
    : {
        ...baseProfile,
        calibration_source: "DEFAULT",
        validation_note: `Retaining DEFAULT profile (${stage}): total sample_size=${totalTrades} (<10 min), validation=${valTrades} (<2 min), or OOS test=${oosTrades} (<2 min). Small-sample auto-tuning blocked.`,
      };

  return {
    profile,
    calibration_cohort,
    calibrated: validated,
    calibration_stage: stage,
    embargo_bars: embargoBars,
    split_boundaries: {
      train_bars: splitTrainEnd,
      validation_bars: splitValEnd - splitTrainEnd,
      test_bars: n - splitValEnd,
      train_end_idx: splitTrainEnd,
      val_end_idx: splitValEnd,
      train_start_time: orderedBars[0]?.timestamp ?? null,
      train_end_time: orderedBars[splitTrainEnd - 1]?.timestamp ?? null,
      val_start_time: orderedBars[splitTrainEnd]?.timestamp ?? null,
      val_end_time: orderedBars[splitValEnd - 1]?.timestamp ?? null,
      test_start_time: orderedBars[splitValEnd]?.timestamp ?? null,
      test_end_time: orderedBars[n - 1]?.timestamp ?? null,
    },
    train_trades: fullSim.splits.train.trades,
    validation_trades: fullSim.splits.validation.trades,
    test_trades: oosTrades,
    test_expectancy_pts: fullSim.splits.test.expectancy_pts,
    test_win_rate_pct: fullSim.splits.test.win_rate_pct,
    candidate_multiples_tested: candidateMultiples,
    selected_displacement_mult: profile.displacement_atr_mult,
    guard_reason: validated
      ? `Validated on untouched OOS test split (${calibration_cohort} cohort, ${stage})`
      : `Small sample guard active (${calibration_cohort} cohort, ${stage}): production defaults preserved without overfitting`,
  };
}
