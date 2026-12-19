import crypto from "node:crypto";
import { assessScopedDataContract } from "./data_contract.js";
import { CODE_VERSION } from "./engines_core.js";
import { compileDecisionGovernanceReport } from "./decision_governance.js";
import { evaluateAllEvidenceModules, type EvidenceEvaluationContext } from "./evidence_modules.js";
import { detectAdaptiveMarketRegime } from "./regime_engine.js";
import { evaluateParallelScenarios } from "./scenario_evaluators.js";
import {
  deriveIstSessionPhase,
  resolveThresholdProfile,
  resolveVolatilityBucket,
} from "./threshold_profiles.js";
import { evaluatePsychologyLayer } from "./psychology_governance.js";
import { buildValidatedTradePlan, validateTradePlanMath } from "./trade_plan.js";
import type {
  AdaptiveDecisionReport,
  AdaptiveDecisionStatus,
  AdaptiveScenarioEvaluation,
  AdaptiveScenarioId,
  AdaptiveSignalContract,
  DecisionPipelineStageTrace,
  DepthSnapshot,
  MarketRegimeState,
  MultiTimeframeRow,
  ProbabilityCalibrationSummary,
  RawRow,
  ResearchDecisionContract,
  ScopedBlockerEntry,
  ScopedDataContract,
  ThresholdProfile,
  TimeframeKey,
  UnderlyingSymbol,
  ValidatedTradePlan,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface AdaptiveDecisionCompileInput {
  underlying: UnderlyingSymbol;
  instrument: string;
  exchange?: string;
  assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | string;
  timeframe: TimeframeKey;
  bars: RawRow[];
  ltfBars?: RawRow[];
  ltfTimeframe?: TimeframeKey;
  mtfRows?: MultiTimeframeRow[];
  dataContract?: ScopedDataContract;
  marketState?: string;
  configVersion?: string;
  swingLookback?: number;
  fvgMinGap?: number;
  obMinimumBody?: number;
  vwap?: number | null;
  poc?: number | null;
  vah?: number | null;
  val?: number | null;
  ibHigh?: number | null;
  ibLow?: number | null;
  orHigh?: number | null;
  orLow?: number | null;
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
  calibrations?: Map<string, ProbabilityCalibrationSummary>;
  customThresholdOverrides?: Partial<ThresholdProfile>[];
  slippagePoints?: number;
  spreadPoints?: number;
  rrCandidate?: number | null;
  marketRegimeOverride?: MarketRegimeState;
  enablePsychology?: boolean;
  isCompletedBar?: boolean;
  aggressorBuyVolume?: number | null;
  aggressorSellVolume?: number | null;
  aggressorSource?: "SOURCE_PROVIDED" | "PROXY" | "UNKNOWN";
  depthSnapshots?: DepthSnapshot[];
  lotSize?: number | null;
  tickSize?: number | null;
  capital?: number;
  riskPercent?: number;
  estimatedCostPerLot?: number;
  maxNotionalAmount?: number | null;
  maxLiquidityUnits?: number | null;
  isContractExpired?: boolean;
}

function buildSignalContract(
  sc: AdaptiveScenarioEvaluation,
  ctx: {
    instrument: string;
    exchange: string;
    assetClass: string;
    timeframe: TimeframeKey;
    regime: MarketRegimeState;
    dataContract: ScopedDataContract;
    profile: ThresholdProfile;
    configVersion: string;
    lastClose: number | null;
    atr20: number | null;
    timestamp: string;
    slippagePts: number;
    spreadPts: number;
    rrCandidate?: number | null;
    scenarioProfiles?: Partial<Record<AdaptiveScenarioId, ThresholdProfile>>;
  }
): AdaptiveSignalContract {
  const scProfile = ctx.scenarioProfiles?.[sc.scenario_id] ?? ctx.profile;
  const refPrice = ctx.lastClose != null ? round2(ctx.lastClose) : null;
  const invRef = sc.invalidation_level;
  const riskDist =
    refPrice != null && invRef != null && Math.abs(refPrice - invRef) > 0
      ? Math.abs(refPrice - invRef)
      : ctx.atr20 != null && ctx.atr20 > 0
      ? ctx.atr20 * 1.3
      : null;

  const targets: number[] = [];
  if (refPrice != null && riskDist != null && sc.direction !== "NEUTRAL") {
    const sign = sc.direction === "BULLISH" ? 1 : -1;
    targets.push(
      round2(refPrice + sign * riskDist * 1.5),
      round2(refPrice + sign * riskDist * 2.0),
      round2(refPrice + sign * riskDist * 2.5)
    );
  }

  // Strictly distinguish simulated paper fill assumption vs chart reference price
  const halfCost = (ctx.spreadPts + ctx.slippagePts) * 0.5;
  const simFill =
    refPrice == null || sc.direction === "NEUTRAL"
      ? null
      : round2(refPrice + (sc.direction === "BULLISH" ? halfCost : -halfCost));

  const sigId = `SIG_${sc.scenario_id}_${ctx.instrument}_${crypto
    .createHash("sha1")
    .update(`${ctx.instrument}:${sc.scenario_id}:${ctx.timestamp}:${sc.direction}`)
    .digest("hex")
    .slice(0, 8)}`;

  const resolvedRr =
    ctx.rrCandidate != null
      ? round2(ctx.rrCandidate)
      : sc.direction !== "NEUTRAL" && targets.length >= 2 && riskDist != null && riskDist > 0
      ? 2.0
      : null;

  return {
    signal_id: sigId,
    instrument: ctx.instrument,
    exchange: ctx.exchange,
    asset_class: ctx.assetClass,
    timeframe: ctx.timeframe,
    detected_regime: ctx.regime.primary_regime,
    secondary_regimes: ctx.regime.secondary_regimes,
    scenario_id: sc.scenario_id,
    scenario_name: sc.name,
    direction: sc.direction,
    status: sc.status,
    evidence_score: sc.evidence_score,
    calibrated_probability_if_validated: sc.calibrated_probability_if_validated,
    calibration_status: sc.calibration_status,
    source_data_quality: ctx.dataContract.overall_status,
    confirmed_evidence: sc.confirmations,
    missing_evidence: [...sc.missing_prerequisites, ...sc.missing_optional_evidence],
    contradictory_evidence: sc.contradictions,
    entry_reference_price: refPrice,
    entry_price_note:
      "CHART_REFERENCE_PRICE only (last bar close/reference level; simulated_fill_price models conservative spread+slippage and is NOT a broker order fill)",
    simulated_fill_price: simFill,
    invalidation_reference: invRef,
    invalidation_condition: sc.invalidation_condition,
    target_reference_levels_if_supported: targets,
    scenario_expiry: sc.expiry_condition,
    timestamp: ctx.timestamp,
    engine_version: CODE_VERSION,
    configuration_version: ctx.configVersion,
    threshold_profile_id: sc.threshold_profile_id || scProfile.profile_id,
    risk_reward_ratio: resolvedRr,
    rr_min_threshold: scProfile.rr_min,
    explanation: sc.explanation,
    blockers: sc.blockers,
    warnings: sc.warnings,
  };
}

/**
 * Evaluates all independent scenarios in parallel, applies scoped blockers,
 * ranks candidates without collapsing competing directional hypotheses, and builds Signal Output Contracts.
 */
export function runAdaptiveDecisionEngine(input: AdaptiveDecisionCompileInput): AdaptiveDecisionReport {
  const lastTs = input.bars.length ? input.bars[input.bars.length - 1].timestamp : new Date().toISOString();
  const lastClose = input.bars.length ? input.bars[input.bars.length - 1].close : null;
  const exchange = input.exchange || (input.assetClass === "FUTURES" || input.assetClass === "OPTIONS" ? "NFO" : "NSE");
  const mtfRows = input.mtfRows ?? [];
  const marketState = input.marketState ?? "OPEN";
  const configVersion = input.configVersion ?? CODE_VERSION;
  const dataContract =
    input.dataContract ??
    assessScopedDataContract({
      instrument: input.instrument,
      assetClass: input.assetClass,
      timeframe: input.timeframe,
      bars: input.bars,
      hasDepth: input.hasDepth,
      hasGreeks: input.hasGreeks,
      mode: input.modeTag === "LIVE" ? "LIVE" : "HISTORICAL",
      staleAfterSeconds: input.staleAfterSec,
    });

  const marketRegime =
    input.marketRegimeOverride ||
    detectAdaptiveMarketRegime({
      instrument: input.instrument,
      timeframe: input.timeframe,
      bars: input.bars,
      thresholds: { swing_lookback: input.swingLookback ?? 3 },
      vwap: input.vwap,
      poc: input.poc,
      vah: input.vah,
      val: input.val,
      indiaVix: input.indiaVix,
      oiRegime: input.oiRegime,
    });

  const volBucket = resolveVolatilityBucket(marketRegime.all_regimes);
  const sessionPhase = deriveIstSessionPhase(lastTs);
  const thresholdProfile = resolveThresholdProfile({
    instrument: input.instrument,
    timeframe: input.timeframe,
    volatility_regime: volBucket,
    market_regime: marketRegime.primary_regime,
    session_phase: sessionPhase,
    customOverrides: input.customThresholdOverrides,
  });

  const scenarioIds: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S06", "S07",
    "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15",
  ];
  const scenarioThresholdProfiles = Object.fromEntries(
    scenarioIds.map((sid) => [
      sid,
      resolveThresholdProfile({
        instrument: input.instrument,
        timeframe: input.timeframe,
        volatility_regime: volBucket,
        market_regime: marketRegime.primary_regime,
        session_phase: sessionPhase,
        scenario_id: sid,
        customOverrides: input.customThresholdOverrides,
      }),
    ])
  ) as Record<AdaptiveScenarioId, ThresholdProfile>;

  const evCtx: EvidenceEvaluationContext = {
    underlying: input.underlying,
    instrument: input.instrument,
    assetClass: input.assetClass,
    timeframe: input.timeframe,
    bars: input.bars,
    ltfBars: input.ltfBars,
    ltfTimeframe: input.ltfTimeframe,
    mtfRows,
    dataContract,
    thresholdProfile,
    marketRegime,
    marketState,
    swingLookback: input.swingLookback,
    fvgMinGap: input.fvgMinGap,
    obMinimumBody: input.obMinimumBody,
    vwap: input.vwap,
    poc: input.poc,
    vah: input.vah,
    val: input.val,
    futOi: input.futOi,
    oiDelta: input.oiDelta,
    oiRegime: input.oiRegime,
    oiPcr: input.oiPcr,
    volPcr: input.volPcr,
    depthImbalance: input.depthImbalance,
    hasDepth: input.hasDepth,
    depthAgeSec: input.depthAgeSec,
    hasGreeks: input.hasGreeks,
    atmIv: input.atmIv,
    indiaVix: input.indiaVix,
    basis: input.basis,
    cvdSlope: input.cvdSlope,
    quoteAgeSec: input.quoteAgeSec,
    staleAfterSec: input.staleAfterSec,
    streamConnected: input.streamConnected,
    modeTag: input.modeTag,
    rrCandidate: input.rrCandidate ?? null,
  };

  const evidenceModules = evaluateAllEvidenceModules(evCtx);
  const p2 = evidenceModules.find((m) => m.id === "P2");
  const atr20 = p2 && typeof p2.value.atr_20 === "number" ? p2.value.atr_20 : null;
  const liveFeedStale = Boolean(
    (input.modeTag === "LIVE" || input.streamConnected) &&
      (input.quoteAgeSec == null ||
        input.quoteAgeSec > (input.staleAfterSec ?? 120) ||
        dataContract.overall_status === "STALE")
  );

  const scenarios = evaluateParallelScenarios({
    underlying: input.underlying,
    instrument: input.instrument,
    timeframe: input.timeframe,
    bars: input.bars,
    dataContract,
    marketRegime,
    evidenceModules,
    thresholdProfile,
    scenarioThresholdProfiles,
    calibrations: input.calibrations,
    ibHigh: input.ibHigh,
    ibLow: input.ibLow,
    orHigh: input.orHigh,
    orLow: input.orLow,
    liveFeedStale,
  });

  const ranked = [...scenarios]
    .filter((s) => s.scenario_id !== "S15")
    .sort((a, b) => b.ranking_score - a.ranking_score || b.evidence_score - a.evidence_score);

  const eligibleStatuses = new Set<AdaptiveDecisionStatus>(["CONFIRMED_AS_RESEARCH", "CANDIDATE", "DATA_WARNING"]);
  const activeScenarios = ranked.filter(
    (s) => eligibleStatuses.has(s.status) || s.status === "WATCH"
  );
  const blockedScenarios = ranked.filter((s) => s.status === "BLOCKED");
  const invalidatedScenarios = ranked.filter((s) => s.status === "INVALIDATED" || s.status === "EXPIRED");

  const directionalOrStructureEligible = ranked.filter((s) => !s.regime_only && eligibleStatuses.has(s.status));
  const bullTop = directionalOrStructureEligible.find((s) => s.direction === "BULLISH");
  const bearTop = directionalOrStructureEligible.find((s) => s.direction === "BEARISH");

  const conflicts: AdaptiveDecisionReport["conflicts"] = [];
  if (bullTop && bearTop) {
    conflicts.push({
      bull_scenario_id: bullTop.scenario_id,
      bear_scenario_id: bearTop.scenario_id,
      bull_score: bullTop.ranking_score,
      bear_score: bearTop.ranking_score,
      summary: `${bullTop.name} (score ${bullTop.evidence_score}, rank ${bullTop.ranking_score}) vs ${bearTop.name} (score ${bearTop.evidence_score}, rank ${bearTop.ranking_score}) — both preserved side-by-side.`,
    });
  }

  const allBlockers: ScopedBlockerEntry[] = [];
  const seenBlockerKey = new Set<string>();
  const allWarnings: ScopedBlockerEntry[] = [];
  const seenWarnKey = new Set<string>();
  for (const sc of scenarios) {
    for (const b of sc.blockers) {
      const k = `${b.scenario_id}:${b.blocker_type}:${b.exact_reason}`;
      if (!seenBlockerKey.has(k)) {
        seenBlockerKey.add(k);
        allBlockers.push(b);
      }
    }
    for (const w of sc.warnings) {
      const k = `${w.scenario_id}:${w.blocker_type}:${w.exact_reason}`;
      if (!seenWarnKey.has(k)) {
        seenWarnKey.add(k);
        allWarnings.push(w);
      }
    }
  }

  const hardDataBlocked = scenarios.some((s) =>
    s.blockers.some((b) => b.blocker_type === "DATA_INTEGRITY_BLOCK")
  );

  const statusTier = (st: AdaptiveDecisionStatus): number =>
    st === "CONFIRMED_AS_RESEARCH" ? 3 : st === "CANDIDATE" ? 2 : st === "DATA_WARNING" ? 1 : 0;
  const sortedDirectional = [...directionalOrStructureEligible].sort(
    (a, b) =>
      statusTier(b.status) - statusTier(a.status) ||
      b.ranking_score - a.ranking_score ||
      b.evidence_score - a.evidence_score
  );
  const qualifiedDirectionalOrRange = sortedDirectional.length
    ? sortedDirectional
    : ranked.filter((s) => eligibleStatuses.has(s.status));
  const topQualified = qualifiedDirectionalOrRange[0] ?? null;
  const s15 = scenarios.find((s) => s.scenario_id === "S15")!;

  let overallStatus: AdaptiveDecisionStatus = "NO_VALID_SIGNAL";
  if (hardDataBlocked) {
    overallStatus = "BLOCKED";
  } else if (
    bullTop &&
    bearTop &&
    Math.abs(bullTop.ranking_score - bearTop.ranking_score) <= thresholdProfile.conflict_delta_threshold
  ) {
    overallStatus = "CONFLICTED";
  } else if (topQualified) {
    overallStatus = topQualified.status;
  } else if (activeScenarios.some((s) => s.status === "WATCH")) {
    overallStatus = "WATCH";
  }

  const signalBaseCtx = {
    instrument: input.instrument,
    exchange,
    assetClass: input.assetClass,
    timeframe: input.timeframe,
    regime: marketRegime,
    dataContract,
    profile: thresholdProfile,
    configVersion,
    lastClose,
    atr20,
    timestamp: lastTs,
    slippagePts: input.slippagePoints ?? 2,
    spreadPts: input.spreadPoints ?? 2.5,
    rrCandidate: input.rrCandidate ?? null,
    scenarioProfiles: scenarioThresholdProfiles,
  };

  const primaryEval = topQualified ?? s15;
  const primarySignal = hardDataBlocked
    ? null
    : buildSignalContract(
        overallStatus === "CONFLICTED" && topQualified
          ? { ...topQualified, status: "CONFLICTED" }
          : primaryEval,
        signalBaseCtx
      );

  // Preserve ALL credible competing scenarios (up to top 6 qualified/watch) so both bull & bear remain visible
  const competingSignals = activeScenarios
    .slice(0, 6)
    .map((sc) => buildSignalContract(sc, signalBaseCtx));

  const explanation = hardDataBlocked
    ? `Data integrity block on ${input.instrument} (${input.timeframe}): ${allBlockers.filter((b) => b.blocker_type === "DATA_INTEGRITY_BLOCK").map((b) => b.exact_reason).join("; ")}`
    : overallStatus === "CONFLICTED" && conflicts.length
    ? `Conflicting credible scenarios coexist without forced lock: ${conflicts[0].summary}`
    : topQualified
    ? `Top ranked scenario ${topQualified.scenario_id} (${topQualified.name}, ${topQualified.direction}) [${topQualified.status}] under regime ${marketRegime.primary_regime}; ${qualifiedDirectionalOrRange.length} total qualified scenario(s).`
    : `No directional/breakout scenario cleared minimum threshold; status=${overallStatus}.`;

  const governance = compileDecisionGovernanceReport({
    instrument: input.instrument,
    assetClass: input.assetClass,
    timeframe: input.timeframe,
    dataContract,
    barsCount: input.bars.length,
    modeTag: input.modeTag,
    liveFeedStale,
    evidenceModules,
    scenarios,
    baseThresholdProfile: thresholdProfile,
    scenarioThresholdProfiles,
    overallStatus,
    conflicts,
  });

  const psychologyIntelligence = evaluatePsychologyLayer(
    {
      instrument: input.instrument,
      assetClass: input.assetClass,
      timeframe: input.timeframe,
      bars: input.bars,
      ltfBars: input.ltfBars,
      ltfTimeframe: input.ltfTimeframe,
      mtfRows,
      dataContract,
      marketRegime,
      evidenceModules,
      sessionPhase,
      isCompletedBar: input.isCompletedBar,
      replayMode: input.modeTag === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY",
      swingLookback: input.swingLookback,
      depthSnapshots: input.depthSnapshots,
      depthImbalance: input.depthImbalance,
      hasDepth: input.hasDepth,
      depthAgeSec: input.depthAgeSec,
      aggressorBuyVolume: input.aggressorBuyVolume,
      aggressorSellVolume: input.aggressorSellVolume,
      aggressorSource: input.aggressorSource,
      cvdSlope: input.cvdSlope,
      futOi: input.futOi,
      oiDelta: input.oiDelta,
      oiRegime: input.oiRegime,
      oiPcr: input.oiPcr,
      atmIv: input.atmIv,
      basis: input.basis,
      vwap: input.vwap,
      poc: input.poc,
      vah: input.vah,
      val: input.val,
      orHigh: input.orHigh,
      orLow: input.orLow,
    },
    { enablePsychology: input.enablePsychology !== false }
  );

  const selectedTopForPlan =
    topQualified && (topQualified.direction === "BULLISH" || topQualified.direction === "BEARISH")
      ? topQualified
      : primaryEval.direction === "BULLISH" || primaryEval.direction === "BEARISH"
      ? primaryEval
      : null;

  let validatedTradePlan: ValidatedTradePlan | null = null;
  if (!hardDataBlocked && selectedTopForPlan) {
    validatedTradePlan = buildValidatedTradePlan({
      instrument: input.instrument,
      assetClass: input.assetClass,
      scenario: selectedTopForPlan,
      entryReferencePrice: lastClose,
      atr20,
      tickSize: input.tickSize,
      lotSize: input.lotSize,
      capital: input.capital,
      riskPercent: input.riskPercent,
      estimatedCostPerLot: input.estimatedCostPerLot,
      slippagePoints: input.slippagePoints ?? 2,
      spreadPoints: input.spreadPoints ?? 2.5,
      minRr: thresholdProfile.rr_min,
      maxNotionalAmount: input.maxNotionalAmount,
      maxLiquidityUnits: input.maxLiquidityUnits,
      structuralTargets: primarySignal?.target_reference_levels_if_supported,
    });
    if (validatedTradePlan) {
      const recheck = validateTradePlanMath(validatedTradePlan);
      validatedTradePlan.validation = recheck;
      validatedTradePlan.status = !recheck.passed
        ? "MATH_REJECTED"
        : validatedTradePlan.quantity > 0
        ? "VALIDATED"
        : "NO_SIZE";
    }
  }

  const mathRejected = Boolean(validatedTradePlan && !validatedTradePlan.validation.passed);
  const contractExpired = Boolean(input.isContractExpired);

  const calibratedCount = scenarios.filter((s) => s.scenario_id !== "S15" && s.calibration_status === "CALIBRATED").length;
  const activeCandidateCount = activeScenarios.filter((s) => s.status === "CONFIRMED_AS_RESEARCH" || s.status === "CANDIDATE" || s.status === "DATA_WARNING").length;

  const decisionTrace: DecisionPipelineStageTrace[] = [
    {
      stage: "DATA_VALIDITY",
      order: 1,
      status: hardDataBlocked ? "BLOCKED" : dataContract.overall_status === "AVAILABLE" ? "PASS" : "WARN",
      summary: `Data status=${dataContract.overall_status}; bars=${input.bars.length}`,
      details: { overall_status: dataContract.overall_status, live_stale: liveFeedStale },
    },
    {
      stage: "INSTRUMENT_ASSET_ELIGIBILITY",
      order: 2,
      status: contractExpired ? "BLOCKED" : "PASS",
      summary: `${input.instrument} (${input.assetClass}) ${contractExpired ? "EXPIRED" : "ACTIVE"}`,
      details: { exchange, asset_class: input.assetClass, expired: contractExpired },
    },
    {
      stage: "REGIME_DETECTION",
      order: 3,
      status: marketRegime.primary_regime === "UNKNOWN_REGIME" ? "WARN" : "PASS",
      summary: `Regime=${marketRegime.primary_regime}`,
      details: { primary_regime: marketRegime.primary_regime, secondary_regimes: marketRegime.secondary_regimes },
    },
    {
      stage: "CORE_ENGINES",
      order: 4,
      status: input.bars.length >= 20 ? "PASS" : input.bars.length >= 8 ? "WARN" : "BLOCKED",
      summary: `ATR=${atr20 ?? "UNKNOWN"}; MTF rows=${mtfRows.length}`,
      details: { atr20, mtf_count: mtfRows.length },
    },
    {
      stage: "EVIDENCE_MODULES",
      order: 5,
      status: evidenceModules.some((m) => m.status === "AVAILABLE") ? "PASS" : "WARN",
      summary: `P1-P6 evaluated (${evidenceModules.filter((m) => m.status === "AVAILABLE").length}/6 available)`,
      details: Object.fromEntries(evidenceModules.map((m) => [m.id, m.status])),
    },
    {
      stage: "PSYCHOLOGY_INTELLIGENCE",
      order: 6,
      status: psychologyIntelligence.enabled ? "PASS" : "UNKNOWN",
      summary: psychologyIntelligence.enabled
        ? `${psychologyIntelligence.candle_psychology.classification} | ${psychologyIntelligence.big_player_behaviour.hypothesis_headline} | Traps=${psychologyIntelligence.trap_psychology.active_traps.length}`
        : "Psychology disabled",
      details: {
        candle: psychologyIntelligence.candle_psychology.classification,
        big_player: psychologyIntelligence.big_player_behaviour.hypothesis_headline,
        chart: psychologyIntelligence.chart_psychology.htf_context.alignment,
        active_traps: psychologyIntelligence.trap_psychology.active_traps.length,
      },
    },
    {
      stage: "CONFLICT_CONTRADICTION",
      order: 7,
      status: conflicts.length > 0 ? "WARN" : "PASS",
      summary: conflicts.length > 0 ? conflicts[0].summary : "No active directional conflict",
      details: { conflict_count: conflicts.length },
    },
    {
      stage: "SCENARIO_EVALUATION",
      order: 8,
      status: topQualified ? "PASS" : activeScenarios.length ? "WARN" : "UNKNOWN",
      summary: topQualified
        ? `${topQualified.scenario_id} (${topQualified.name}) status=${topQualified.status} score=${topQualified.ranking_score}`
        : `No qualified S01-S14 scenario (${overallStatus})`,
      details: { qualified_count: qualifiedDirectionalOrRange.length, top_id: topQualified?.scenario_id ?? null },
    },
    {
      stage: "CALIBRATION_GATE",
      order: 9,
      status: calibratedCount > 0 ? "PASS" : "UNKNOWN",
      summary: calibratedCount > 0 ? `${calibratedCount} scenarios calibrated` : "Calibration UNKNOWN (<10 resolved samples)",
      details: { calibrated_count: calibratedCount },
    },
    {
      stage: "TRADE_PLAN_MATH",
      order: 10,
      status: mathRejected
        ? "BLOCKED"
        : validatedTradePlan?.validation.passed
        ? "PASS"
        : "UNKNOWN",
      summary: validatedTradePlan
        ? validatedTradePlan.validation.passed
          ? `${validatedTradePlan.direction} Entry ${validatedTradePlan.planned_entry} / SL ${validatedTradePlan.stop_loss} / TP1 ${validatedTradePlan.targets[0]?.target_price ?? "--"} (${validatedTradePlan.risk_reward_tp1}R) qty=${validatedTradePlan.quantity}`
          : `MATH_REJECTED: ${validatedTradePlan.validation.rejection_reasons.join("; ")}`
        : "No directional trade plan built",
      details: validatedTradePlan ? { status: validatedTradePlan.status, rr1: validatedTradePlan.risk_reward_tp1 } : {},
    },
    {
      stage: "PORTFOLIO_CANDIDATE_SELECTION",
      order: 11,
      status: hardDataBlocked || mathRejected || contractExpired ? "BLOCKED" : activeCandidateCount > 0 ? "PASS" : "WARN",
      summary: `${activeCandidateCount} eligible candidate(s) before portfolio cap`,
      details: { active_candidate_count: activeCandidateCount },
    },
    {
      stage: "RESEARCH_DECISION",
      order: 12,
      status: hardDataBlocked || mathRejected || contractExpired ? "BLOCKED" : overallStatus === "CONFLICTED" ? "WARN" : "PASS",
      summary: mathRejected ? "MATH_REJECTED" : explanation,
      details: { overall_status: overallStatus },
    },
  ];

  let decisionState: ResearchDecisionContract["decision_state"] = "NO_TRADE_ABSTAIN";
  if (hardDataBlocked || contractExpired) {
    decisionState = "DATA_BLOCKED";
  } else if (mathRejected) {
    decisionState = "MATH_REJECTED";
  } else if (overallStatus === "CONFLICTED") {
    decisionState = "CONFLICTED";
  } else if (overallStatus === "INVALIDATED" || overallStatus === "EXPIRED") {
    decisionState = "INVALIDATED";
  } else if (overallStatus === "CONFIRMED_AS_RESEARCH" || overallStatus === "CANDIDATE" || overallStatus === "DATA_WARNING") {
    if (topQualified?.direction === "BULLISH") decisionState = "BULLISH_BIAS";
    else if (topQualified?.direction === "BEARISH") decisionState = "BEARISH_BIAS";
    else decisionState = "WAIT_WATCH";
  } else if (overallStatus === "WATCH") {
    decisionState = "WAIT_WATCH";
  }

  const evidenceSummaryParts = evidenceModules
    .filter((m) => m.status === "AVAILABLE")
    .map((m) => `${m.id}:${m.direction}`);

  const psySummary = psychologyIntelligence.enabled
    ? `${psychologyIntelligence.candle_psychology.classification}; HTF/LTF=${psychologyIntelligence.chart_psychology.htf_context.alignment}; Traps=${psychologyIntelligence.trap_psychology.active_traps.length}`
    : "Psychology disabled";

  const researchDecision: ResearchDecisionContract = {
    decision_id: `DEC_${input.instrument}_${crypto
      .createHash("sha1")
      .update(`${input.instrument}:${input.timeframe}:${lastTs}:${decisionState}`)
      .digest("hex")
      .slice(0, 10)}`,
    timestamp: lastTs,
    instrument: input.instrument,
    asset_class: input.assetClass,
    timeframe: input.timeframe,
    decision_state: decisionState,
    winning_scenario_id: topQualified?.scenario_id ?? s15.scenario_id,
    winning_scenario_name: topQualified?.name ?? s15.name,
    direction: topQualified?.direction ?? "NEUTRAL",
    confidence_raw: topQualified?.evidence_score ?? 0,
    calibrated_probability: topQualified?.calibrated_probability_if_validated ?? null,
    calibration_status: topQualified?.calibration_status ?? "UNKNOWN",
    regime: marketRegime.primary_regime,
    evidence_summary: evidenceSummaryParts.join(" | ") || "Insufficient confirmed evidence",
    psychology_summary: psySummary,
    conflict_summary: conflicts.length ? conflicts[0].summary : null,
    blocker_reasons: allBlockers.map((b) => b.exact_reason),
    math_validation_passed: validatedTradePlan ? validatedTradePlan.validation.passed : !hardDataBlocked && !selectedTopForPlan,
    invalidation_condition: topQualified?.invalidation_condition ?? s15.invalidation_condition,
    expiry_rule: topQualified?.expiry_condition ?? s15.expiry_condition,
    explanation: mathRejected
      ? `Trade plan math failed validation: ${validatedTradePlan?.validation.rejection_reasons.join("; ")}`
      : explanation,
  };

  return {
    generated_at: new Date().toISOString(),
    underlying: input.underlying,
    instrument: input.instrument,
    exchange,
    asset_class: input.assetClass,
    timeframe: input.timeframe,
    engine_version: CODE_VERSION,
    configuration_version: configVersion,
    threshold_profile: thresholdProfile,
    market_regime: marketRegime,
    overall_status: overallStatus,
    primary_signal: primarySignal,
    competing_signals: competingSignals,
    ranked_scenarios: [...ranked, s15],
    active_scenarios: activeScenarios,
    blocked_scenarios: blockedScenarios,
    invalidated_scenarios: invalidatedScenarios,
    evidence_modules: evidenceModules,
    blockers: allBlockers,
    warnings: allWarnings,
    conflicts,
    data_contract: dataContract,
    explanation,
    governance,
    psychology_intelligence: psychologyIntelligence,
    decision_trace: decisionTrace,
    research_decision: researchDecision,
    validated_trade_plan: validatedTradePlan,
  };
}
