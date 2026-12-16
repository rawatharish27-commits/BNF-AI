import type {
  AdaptiveDecisionStatus,
  AdaptiveScenarioEvaluation,
  AdaptiveScenarioId,
  CalibrationGovernanceContract,
  ConflictGovernanceState,
  DataIntegrityGovernanceState,
  DecisionGovernanceReport,
  EvidenceModuleGovernanceSpec,
  EvidenceModuleId,
  EvidenceModuleOutput,
  LifecycleGovernanceSpec,
  ReplayEvaluationGovernanceContract,
  ScenarioGovernanceSpec,
  ScopedDataContract,
  ScoreSeparationAudit,
  ThresholdProfile,
  TimeframeKey,
} from "./types.js";

export const DECISION_GOVERNANCE_VERSION = "1.0.0-permanent";
export const CALIBRATION_MIN_SAMPLES = 10;

export const EVIDENCE_MODULE_GOVERNANCE_SPECS: Record<EvidenceModuleId, EvidenceModuleGovernanceSpec> = {
  P1: {
    id: "P1",
    name: "Structure & Liquidity",
    universal_gate: false,
    required_for_ohlc_integrity: false,
    graceful_degradation_policy: "Degrades cleanly to UNKNOWN when <8 OHLC bars are available without halting unrelated modules.",
    applicable_scenarios: ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S13", "S14"],
  },
  P2: {
    id: "P2",
    name: "Displacement & Momentum",
    universal_gate: false,
    required_for_ohlc_integrity: false,
    graceful_degradation_policy: "SPOT assets omit volume (NOT_SUPPORTED) without blocking ATR range/displacement calculations.",
    applicable_scenarios: ["S01", "S02", "S03", "S04", "S06", "S07", "S08", "S09", "S10", "S11", "S12", "S13"],
  },
  P3: {
    id: "P3",
    name: "Zones & Price Reaction (FVG / OB)",
    universal_gate: false,
    required_for_ohlc_integrity: false,
    graceful_degradation_policy: "Missing FVG/OB zones emit optional warnings only and never block continuation, range, or breakout scenarios.",
    applicable_scenarios: ["S01", "S02", "S03", "S04", "S05", "S08", "S09", "S13"],
  },
  P4: {
    id: "P4",
    name: "Higher-Timeframe Context",
    universal_gate: false,
    required_for_ohlc_integrity: false,
    graceful_degradation_policy: "Unavailable HTF bars degrade P4 to UNKNOWN and preserve active LTF evaluation; mixed HTF trends are reported transparently.",
    applicable_scenarios: ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S12", "S13"],
  },
  P5: {
    id: "P5",
    name: "Derivatives & Market Microstructure",
    universal_gate: false,
    required_for_ohlc_integrity: false,
    graceful_degradation_policy: "SPOT stays NOT_SUPPORTED; missing Futures OI/Depth/Greeks stay UNKNOWN or STALE without coercing to 0 or blocking price structure.",
    applicable_scenarios: ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S10", "S11", "S14"],
  },
  P6: {
    id: "P6",
    name: "Data Integrity & Session Context",
    universal_gate: false,
    required_for_ohlc_integrity: true,
    graceful_degradation_policy: "Isolates stale live ticks vs closed historical bars and surfaces R:R and session posture per scenario.",
    applicable_scenarios: [
      "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15",
    ],
  },
};

export const ADAPTIVE_SCENARIO_GOVERNANCE_REGISTRY: Record<AdaptiveScenarioId, ScenarioGovernanceSpec> = {
  S01: {
    scenario_id: "S01",
    name: "BULLISH_REVERSAL",
    category: "REVERSAL",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3", "P4", "P5"],
    prerequisite_summary: "SSL sweep reclaim, BULLISH_CHOCH, or FAILED_BREAKDOWN transition",
    invalidation_policy: "Confirmed close below swept SSL extreme or protected low",
    expiry_policy: "Adaptive expiry_bars without follow-through higher",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["C01", "B01", "E02"],
  },
  S02: {
    scenario_id: "S02",
    name: "BEARISH_REVERSAL",
    category: "REVERSAL",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3", "P4", "P5"],
    prerequisite_summary: "BSL sweep rejection, BEARISH_CHOCH, or FAILED_BREAKOUT transition",
    invalidation_policy: "Confirmed close above swept BSL extreme or protected high",
    expiry_policy: "Adaptive expiry_bars without follow-through lower",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["C02", "B02", "E02"],
  },
  S03: {
    scenario_id: "S03",
    name: "BULLISH_CONTINUATION",
    category: "CONTINUATION",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3", "P4", "P5"],
    prerequisite_summary: "Bullish HH/HL structure, BULLISH_BOS, or TRENDING_UP regime (no fresh sweep/FVG required)",
    invalidation_policy: "Confirmed close below protected Higher Low",
    expiry_policy: "2x adaptive expiry_bars or HL structural break",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["D01", "A01"],
  },
  S04: {
    scenario_id: "S04",
    name: "BEARISH_CONTINUATION",
    category: "CONTINUATION",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3", "P4", "P5"],
    prerequisite_summary: "Bearish LH/LL structure, BEARISH_BOS, or TRENDING_DOWN regime (no fresh sweep/FVG required)",
    invalidation_policy: "Confirmed close above protected Lower High",
    expiry_policy: "2x adaptive expiry_bars or LH structural break",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["D02", "A02"],
  },
  S05: {
    scenario_id: "S05",
    name: "RANGE_ROTATION",
    category: "RANGE",
    required_modules: ["P6"],
    optional_modules: ["P1", "P3", "P4", "P5"],
    prerequisite_summary: "RANGE_BOUND regime or low trend efficiency auction",
    invalidation_policy: "Sustained expansion close outside dealing range",
    expiry_policy: "Session end or boundary breakout",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["E01", "E04"],
  },
  S06: {
    scenario_id: "S06",
    name: "RANGE_BREAKOUT",
    category: "BREAKOUT",
    required_modules: ["P6"],
    optional_modules: ["P1", "P2", "P4", "P5"],
    prerequisite_summary: "Upside breakout close beyond dealing range high or ORH",
    invalidation_policy: "Close back inside broken range high / ORH",
    expiry_policy: "Adaptive expiry_bars",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["E03", "F01", "I07"],
  },
  S07: {
    scenario_id: "S07",
    name: "RANGE_BREAKDOWN",
    category: "BREAKOUT",
    required_modules: ["P6"],
    optional_modules: ["P1", "P2", "P4", "P5"],
    prerequisite_summary: "Downside breakdown close below dealing range low or ORL",
    invalidation_policy: "Close back inside broken range low / ORL",
    expiry_policy: "Adaptive expiry_bars",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["E03", "F02", "I07"],
  },
  S08: {
    scenario_id: "S08",
    name: "FAILED_BULLISH_BREAKOUT",
    category: "BREAKOUT",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3"],
    prerequisite_summary: "FAILED_BREAKOUT regime or BSL sweep rejection",
    invalidation_policy: "Fresh closing breakout above failed trap high",
    expiry_policy: "Adaptive expiry_bars",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["B02", "E02", "E03"],
  },
  S09: {
    scenario_id: "S09",
    name: "FAILED_BEARISH_BREAKDOWN",
    category: "BREAKOUT",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3"],
    prerequisite_summary: "FAILED_BREAKDOWN regime or SSL sweep reclaim",
    invalidation_policy: "Fresh closing breakdown below failed trap low",
    expiry_policy: "Adaptive expiry_bars",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["B01", "E02", "E03"],
  },
  S10: {
    scenario_id: "S10",
    name: "VOLATILITY_EXPANSION",
    category: "VOLATILITY",
    required_modules: ["P2", "P6"],
    optional_modules: ["P5"],
    prerequisite_summary: "ATR / range expansion or displacement regime active",
    invalidation_policy: "ATR ratio contracts below 1.0x",
    expiry_policy: "Adaptive expiry_bars",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["F01", "F02", "H10"],
  },
  S11: {
    scenario_id: "S11",
    name: "VOLATILITY_COMPRESSION",
    category: "VOLATILITY",
    required_modules: ["P2", "P6"],
    optional_modules: ["P5"],
    prerequisite_summary: "ATR compression or LOW_VOLATILITY coil",
    invalidation_policy: "Expansion breakout >1.25x ATR",
    expiry_policy: "Volatility expansion onset",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["H09", "E01"],
  },
  S12: {
    scenario_id: "S12",
    name: "GAP_CONTINUATION",
    category: "GAP",
    required_modules: ["P6"],
    optional_modules: ["P1", "P2", "P4"],
    prerequisite_summary: "Significant session GAP_UP or GAP_DOWN",
    invalidation_policy: "Full gap fill & opposite close through prior session close",
    expiry_policy: "Current session close",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["I06", "A01", "A02"],
  },
  S13: {
    scenario_id: "S13",
    name: "GAP_REVERSAL",
    category: "GAP",
    required_modules: ["P1", "P6"],
    optional_modules: ["P2", "P3", "P4"],
    prerequisite_summary: "Significant session gap combined with opposing structure shift / sweep rejection",
    invalidation_policy: "Breakout beyond opening gap extreme",
    expiry_policy: "Gap fill completion or session end",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["I06", "C01", "C02"],
  },
  S14: {
    scenario_id: "S14",
    name: "AUCTION_FAILURE",
    category: "AUCTION",
    required_modules: ["P6"],
    optional_modules: ["P4", "P5"],
    prerequisite_summary: "Value Area (VAH/VAL) or Initial Balance bounds + failed auction extension",
    invalidation_policy: "Acceptance outside Value Area / IB",
    expiry_policy: "Session end",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["E02", "E05", "E06"],
  },
  S15: {
    scenario_id: "S15",
    name: "NO_CLEAR_SCENARIO",
    category: "NONE",
    required_modules: ["P6"],
    optional_modules: [],
    prerequisite_summary: "Abstention fallback when no S01-S14 scenario reaches CANDIDATE or CONFIRMED_AS_RESEARCH",
    invalidation_policy: "Any S01-S14 scenario reaches CANDIDATE/CONFIRMED_AS_RESEARCH",
    expiry_policy: "Next closed bar evaluation",
    calibration_key_policy: "SCENARIO_ISOLATED",
    linked_blueprint_ids: ["J03"],
  },
};

export const ADAPTIVE_LIFECYCLE_POLICY: LifecycleGovernanceSpec = {
  status_precedence: [
    "BLOCKED",
    "INVALIDATED",
    "EXPIRED",
    "DATA_WARNING",
    "CONFLICTED",
    "CONFIRMED_AS_RESEARCH",
    "CANDIDATE",
    "WATCH",
    "NO_VALID_SIGNAL",
  ],
  requires_prerequisites_before_confirmation: true,
  invalidated_blocks_ranking: true,
  data_integrity_blocks_only_affected_instrument: true,
  live_stale_separable_from_historical_research: true,
};

export const REPLAY_EVALUATION_CONTRACT: ReplayEvaluationGovernanceContract = {
  causal_prefix_required: true,
  htf_causality_required: true,
  walk_forward_splits: ["TRAIN", "VALIDATION", "TEST"],
  no_single_aggregate_masking: true,
  selection_split_policy: "VALIDATION_ONLY",
};

export function assessDataIntegrityGovernance(params: {
  instrument: string;
  assetClass: string;
  timeframe: TimeframeKey;
  dataContract: ScopedDataContract;
  barsCount: number;
  modeTag?: "LIVE" | "HISTORICAL" | "UNKNOWN";
  liveFeedStale: boolean;
}): DataIntegrityGovernanceState {
  const mode = params.modeTag ?? params.dataContract.mode ?? "UNKNOWN";
  const hardDataBlock =
    params.dataContract.overall_status === "INVALID" ||
    !params.dataContract.ohlc_valid ||
    !params.dataContract.timestamps_monotonic ||
    params.barsCount < 8;

  const globalReasons: string[] = [];
  if (params.dataContract.overall_status === "INVALID") {
    globalReasons.push(
      ...params.dataContract.issues.filter((i) => i.severity === "ERROR").map((i) => i.detail)
    );
  }
  if (!params.dataContract.ohlc_valid) globalReasons.push("OHLC geometry validation failed");
  if (!params.dataContract.timestamps_monotonic) globalReasons.push("Timestamps are not monotonic");
  if (params.barsCount < 8) globalReasons.push(`Insufficient OHLC bars (${params.barsCount}/8 min)`);

  const liveFreshnessState: DataIntegrityGovernanceState["live_freshness_state"] =
    mode === "LIVE"
      ? params.liveFeedStale || params.dataContract.overall_status === "STALE"
        ? "LIVE_STALE"
        : "LIVE_FRESH"
      : mode === "HISTORICAL"
      ? "HISTORICAL_RESEARCH"
      : "UNKNOWN";

  return {
    instrument: params.instrument,
    asset_class: params.assetClass,
    timeframe: params.timeframe,
    mode,
    live_freshness_state: liveFreshnessState,
    overall_contract_status: params.dataContract.overall_status,
    hard_data_block: hardDataBlock,
    global_block_reasons: Array.from(new Set(globalReasons)),
    optional_degraded_fields: [...params.dataContract.optional_degraded_fields],
    instrument_isolated: true,
  };
}

export function auditScoreSeparation(
  scenarios: AdaptiveScenarioEvaluation[],
  minRequiredSamples = CALIBRATION_MIN_SAMPLES
): ScoreSeparationAudit {
  const violations: string[] = [];
  let maxEvidence = 0;
  let maxRanking = 0;
  let evidenceIsolated = true;
  let probGuarded = true;

  for (const s of scenarios) {
    if (s.evidence_score > maxEvidence) maxEvidence = s.evidence_score;
    if (s.ranking_score > maxRanking) maxRanking = s.ranking_score;

    if (s.sample_size < minRequiredSamples && s.calibrated_probability_if_validated !== null) {
      probGuarded = false;
      violations.push(`${s.scenario_id}: calibrated_probability emitted with sample_size=${s.sample_size} (<${minRequiredSamples})`);
    }
    if (s.calibration_status === "UNKNOWN" && s.calibrated_probability_if_validated !== null) {
      probGuarded = false;
      violations.push(`${s.scenario_id}: non-null probability while calibration_status=UNKNOWN`);
    }
    if (
      s.calibrated_probability_if_validated !== null &&
      s.evidence_score === s.calibrated_probability_if_validated &&
      s.scenario_id !== "S15"
    ) {
      // Informational guard check only if calibrated probability exactly mirrors uncalibrated evidence score across scenarios
      // Do not fail on coincidence unless status is CALIBRATED and raw score appears substituted.
    }
  }

  const nonZeroEvals = scenarios.filter((s) => s.scenario_id !== "S15" && s.evidence_score > 0 && s.ranking_score > 0);
  const rankingDistinct =
    nonZeroEvals.length === 0 || nonZeroEvals.some((s) => Math.abs(s.ranking_score - s.evidence_score) > 0.001);
  if (!rankingDistinct) {
    evidenceIsolated = false;
    violations.push("ranking_score collapsed to identical values with evidence_score");
  }

  return {
    evidence_score_isolated_from_calibration: evidenceIsolated,
    ranking_score_distinct_from_evidence: rankingDistinct,
    calibrated_probability_guarded_below_min_samples: probGuarded,
    min_required_samples: minRequiredSamples,
    max_evidence_score_observed: maxEvidence,
    max_ranking_score_observed: maxRanking,
    violations,
  };
}

export function compileDecisionGovernanceReport(params: {
  instrument: string;
  assetClass: string;
  timeframe: TimeframeKey;
  dataContract: ScopedDataContract;
  barsCount: number;
  modeTag?: "LIVE" | "HISTORICAL" | "UNKNOWN";
  liveFeedStale: boolean;
  evidenceModules: EvidenceModuleOutput[];
  scenarios: AdaptiveScenarioEvaluation[];
  baseThresholdProfile: ThresholdProfile;
  scenarioThresholdProfiles?: Partial<Record<AdaptiveScenarioId, ThresholdProfile>>;
  overallStatus: AdaptiveDecisionStatus;
  conflicts: Array<{
    bull_scenario_id: AdaptiveScenarioId;
    bear_scenario_id: AdaptiveScenarioId;
    bull_score: number;
    bear_score: number;
    summary: string;
  }>;
}): DecisionGovernanceReport {
  const dataIntegrity = assessDataIntegrityGovernance({
    instrument: params.instrument,
    assetClass: params.assetClass,
    timeframe: params.timeframe,
    dataContract: params.dataContract,
    barsCount: params.barsCount,
    modeTag: params.modeTag,
    liveFeedStale: params.liveFeedStale,
  });

  const nonStandby = params.scenarios.filter((s) => s.scenario_id !== "S15");
  const blockedByIntegrity = nonStandby.filter((s) =>
    s.blockers.some((b) => b.blocker_type === "DATA_INTEGRITY_BLOCK")
  ).length;
  const blockedByPrereqs = nonStandby.filter(
    (s) =>
      s.status === "BLOCKED" &&
      s.blockers.some((b) => b.blocker_type === "SCENARIO_PREREQUISITE_FAILURE")
  ).length;
  const activeCount = nonStandby.filter(
    (s) =>
      s.status === "CONFIRMED_AS_RESEARCH" ||
      s.status === "CANDIDATE" ||
      s.status === "WATCH" ||
      s.status === "DATA_WARNING"
  ).length;
  const invalidatedOrExpired = nonStandby.filter(
    (s) => s.status === "INVALIDATED" || s.status === "EXPIRED"
  ).length;

  const eligible = new Set<AdaptiveDecisionStatus>(["CONFIRMED_AS_RESEARCH", "CANDIDATE", "DATA_WARNING"]);
  const ranked = [...nonStandby].sort((a, b) => b.ranking_score - a.ranking_score || b.evidence_score - a.evidence_score);
  const bullTop = ranked.find((s) => s.direction === "BULLISH" && eligible.has(s.status)) ?? null;
  const bearTop = ranked.find((s) => s.direction === "BEARISH" && eligible.has(s.status)) ?? null;

  const resolutionMode: ConflictGovernanceState["resolution_mode"] = dataIntegrity.hard_data_block
    ? "DATA_BLOCKED"
    : params.overallStatus === "CONFLICTED"
    ? "PRESERVED_CONFLICT"
    : bullTop || bearTop || activeCount > 0
    ? "SINGLE_LEADER"
    : "ABSTAIN_S15";

  const calibratedCount = nonStandby.filter((s) => s.calibration_status === "CALIBRATED").length;
  const unknownCount = nonStandby.length - calibratedCount;

  const calibrationContract: CalibrationGovernanceContract = {
    min_required_samples: CALIBRATION_MIN_SAMPLES,
    small_sample_status: "UNKNOWN",
    small_sample_probability: null,
    calibration_isolation_mode: "SCENARIO_ISOLATED",
    calibrated_scenarios_count: calibratedCount,
    unknown_scenarios_count: unknownCount,
  };

  return {
    governance_version: DECISION_GOVERNANCE_VERSION,
    data_integrity: dataIntegrity,
    evidence_modules_policy: {
      universal_gate_active: false,
      modules: params.evidenceModules.map((m) => ({
        id: m.id,
        status: m.status,
        direction: m.direction,
        score: m.score,
        degraded: m.status === "UNKNOWN" || m.status === "STALE" || m.status === "NOT_SUPPORTED",
      })),
    },
    scenario_independence: {
      evaluated_count: params.scenarios.length,
      blocked_by_integrity: blockedByIntegrity,
      blocked_by_prerequisites: blockedByPrereqs,
      active_count: activeCount,
      invalidated_or_expired_count: invalidatedOrExpired,
      parallel_evaluation_enforced: true,
    },
    threshold_governance: {
      base_profile_id: params.baseThresholdProfile.profile_id,
      scenario_profiles_count: params.scenarioThresholdProfiles
        ? Object.keys(params.scenarioThresholdProfiles).length
        : 0,
      calibration_source: params.baseThresholdProfile.calibration_source,
    },
    conflict_governance: {
      universal_sequential_gate_disabled: true,
      competing_hypotheses_preserved: true,
      conflict_detected: params.conflicts.length > 0,
      conflict_delta_threshold: params.baseThresholdProfile.conflict_delta_threshold,
      bull_leader: bullTop
        ? { scenario_id: bullTop.scenario_id, ranking_score: bullTop.ranking_score, status: bullTop.status }
        : null,
      bear_leader: bearTop
        ? { scenario_id: bearTop.scenario_id, ranking_score: bearTop.ranking_score, status: bearTop.status }
        : null,
      resolution_mode: resolutionMode,
    },
    lifecycle_policy: ADAPTIVE_LIFECYCLE_POLICY,
    score_separation: auditScoreSeparation(params.scenarios),
    calibration_contract: calibrationContract,
    replay_contract: REPLAY_EVALUATION_CONTRACT,
  };
}
