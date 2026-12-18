import crypto from "node:crypto";
import { computeTrueRangeAtr } from "./engines_core.js";
import {
  evaluateBigPlayerBehaviour,
  evaluateCandlePsychology,
  evaluateChartPsychology,
  evaluateTrapPsychology,
  PSYCHOLOGY_METHOD_VERSIONS,
  type PsychologyEvaluationInput,
} from "./psychology_engines.js";
import type {
  BaselineVsPsychologyComparison,
  ContractFailureCategory,
  EvidenceIndependenceAudit,
  FailureAttributionReport,
  FailureCategory,
  FailureRootCauseClass,
  PsychologyAuditorFinding,
  PsychologyEmpiricalMetrics,
  PsychologyEngineId,
  PsychologyEventValidation,
  PsychologyEvidence,
  PsychologyGovernanceSummary,
  PsychologyIntelligenceReport,
  PsychologyMathValidation,
  PsychologySupervisorReport,
  PsychologyValidationSuite,
  RawRow,
  ThreePartConfidence,
  TimeframeKey,
  UnderlyingSymbol,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export const ALL_14_SUPERVISOR_DOMAINS = [
  "Data Guardian",
  "Engine Auditor",
  "Candle Psychology Auditor",
  "Big Player Behaviour Auditor",
  "Chart Psychology Auditor",
  "Trap Psychology Auditor",
  "Evidence Governance Auditor",
  "Scenario Auditor",
  "Decision Auditor",
  "Risk and Target Auditor",
  "Trade Ledger Auditor",
  "Simulation Auditor",
  "Calibration Auditor",
  "Operations & Code Quality Guardian",
];

// =====================================================================
// Evidence Independence Auditor
// =====================================================================

export function auditEvidenceIndependence(
  items: PsychologyEvidence[]
): EvidenceIndependenceAudit {
  // Collapse observations derived from the same candle/price-event root
  // (e.g. Bearish BOS + Lower close + Long upper wick + Bearish candle on same bar)
  const bucketMap = new Map<
    string,
    {
      groupKey: string;
      evidenceIds: string[];
      engines: Set<PsychologyEngineId>;
      directions: Set<string>;
      reasons: Set<string>;
    }
  >();

  for (const ev of items) {
    // Normalize candle-derived groups on the same timeframe + eventTime so
    // same-bar Candle Response and Price Structure aren't double-counted as independent
    const isSameBarCandleOrStruct =
      ev.independenceGroup.startsWith("CANDLE_RESPONSE_") ||
      ev.independenceGroup.startsWith("PRICE_STRUCTURE_");
    const canonicalGroup = isSameBarCandleOrStruct
      ? `SAME_BAR_PRICE_ACTION_${ev.timeframe}_${ev.eventTime}`
      : ev.independenceGroup;

    const existing = bucketMap.get(canonicalGroup) || {
      groupKey: canonicalGroup,
      evidenceIds: [],
      engines: new Set<PsychologyEngineId>(),
      directions: new Set<string>(),
      reasons: new Set<string>(),
    };
    existing.evidenceIds.push(ev.evidenceId);
    existing.engines.add(ev.engineId);
    existing.directions.add(ev.direction);
    if (isSameBarCandleOrStruct) {
      existing.reasons.add("Derived from same OHLC candle/price-action event — collapsed to 1 independent group.");
    } else {
      existing.reasons.add(`Independent domain group (${canonicalGroup}).`);
    }
    bucketMap.set(canonicalGroup, existing);
  }

  const hasVolume = items.some((e) => e.independenceGroup.startsWith("VOLUME_ACTIVITY_"));
  const hasProxyFlow = items.some((e) => e.independenceGroup.startsWith("PROXY_FLOW_"));

  const groups = Array.from(bucketMap.values()).map((b) => ({
    independence_group: b.groupKey,
    evidence_ids: b.evidenceIds,
    engines: Array.from(b.engines),
    directions: Array.from(b.directions),
    collapsed_reason: Array.from(b.reasons).join(" "),
  }));

  return {
    raw_evidence_count: items.length,
    independent_group_count: groups.length,
    collapsed_duplicate_count: Math.max(0, items.length - groups.length),
    groups,
    volume_delta_coupled: hasVolume && hasProxyFlow,
    same_candle_multi_signal_prevented: groups.some((g) => g.evidence_ids.length > 1),
  };
}

// =====================================================================
// Three Independent Validators (A, B, C)
// =====================================================================

export function runValidatorAMath(
  input: PsychologyEvaluationInput,
  candle: ReturnType<typeof evaluateCandlePsychology>
): PsychologyMathValidation {
  const failures: string[] = [];
  const m = candle.metrics;
  let checks = 0;

  // 1. Ratios bounded in [0, 1]
  checks++;
  const ratios = [m.body_ratio, m.upper_wick_ratio, m.lower_wick_ratio, m.close_location];
  const ratiosBounded = ratios.every((r) => r === null || (Number.isFinite(r) && r >= -0.0001 && r <= 1.0001));
  if (!ratiosBounded) failures.push("Candle geometry ratio outside [0, 1] bound.");

  // 2. Zero-range safety
  checks++;
  const zeroRangeSafe = !m.zero_range_bar || (m.body_ratio === null && m.upper_wick_ratio === null && m.lower_wick_ratio === null);
  if (!zeroRangeSafe) failures.push("Zero-range bar produced non-null wick/body ratio.");

  // 3. ATR non-negative
  checks++;
  const atr = input.bars.length ? computeTrueRangeAtr(input.bars, Math.min(20, input.bars.length), input.bars.length - 1) : 0;
  const atrOk = Number.isFinite(atr) && atr >= 0;
  if (!atrOk) failures.push("Negative or non-finite ATR detected.");

  // 4. Missing volume / SPOT never coerced to 0
  checks++;
  const lastBar = input.bars[input.bars.length - 1];
  const missingVol = !lastBar || lastBar.volume == null || String(input.assetClass).toUpperCase() === "SPOT";
  const missingVolSafe = !missingVol || m.relative_volume === null;
  if (!missingVolSafe) failures.push("Missing or SPOT volume was coerced to numeric relative_volume.");

  // 5. Monotonic timestamps
  checks++;
  const tsOk = input.dataContract.timestamps_monotonic;
  if (!tsOk) failures.push("Input bar timestamps are not monotonically increasing.");

  return {
    validator: "Validator A — Mathematical Validator",
    passed: failures.length === 0,
    checks_run: checks,
    failures,
    checked_values: {
      ratios_bounded_0_1: ratiosBounded,
      zero_range_safe: zeroRangeSafe,
      atr_non_negative: atrOk,
      missing_volume_not_zero_coerced: missingVolSafe,
      timestamps_monotonic: tsOk,
    },
  };
}

export function runValidatorBEventBehaviour(
  input: PsychologyEvaluationInput,
  allEvidence: PsychologyEvidence[],
  candle: ReturnType<typeof evaluateCandlePsychology>,
  trap: ReturnType<typeof evaluateTrapPsychology>
): PsychologyEventValidation {
  const failures: string[] = [];
  const lastBarMs = input.bars.length ? Date.parse(input.bars[input.bars.length - 1].timestamp) : NaN;
  let lookaheadViolations = 0;
  let provisionalLeakCount = 0;
  let unrecordedTrapTransitions = 0;

  for (const ev of allEvidence) {
    const evMs = Date.parse(ev.eventTime);
    if (Number.isFinite(lastBarMs) && Number.isFinite(evMs) && evMs > lastBarMs) {
      lookaheadViolations++;
      failures.push(`Lookahead violation: evidence ${ev.evidenceId} eventTime ${ev.eventTime} > latest visible bar.`);
    }
    if (!candle.is_completed_bar && ev.engineId === "CandlePsychologyEngine" && !ev.isProvisional) {
      provisionalLeakCount++;
      failures.push(`Incomplete candle leaked as confirmed evidence (${ev.evidenceId}).`);
    }
  }

  for (const t of [...trap.active_traps, ...trap.invalidated_or_expired_traps]) {
    if (!t.state_transitions || t.state_transitions.length === 0) {
      unrecordedTrapTransitions++;
      failures.push(`Trap ${t.trap_id} missing state_transitions history.`);
    }
  }

  const expectedReplay = input.replayMode ?? (input.dataContract.mode === "LIVE" ? "LIVE" : "HISTORICAL_REPLAY");
  const replayTagVerified = allEvidence.every((e) => e.replayMode === expectedReplay);
  if (!replayTagVerified) {
    failures.push("Replay vs live provenance tag mismatch detected.");
  }

  return {
    validator: "Validator B — Event and Behaviour Validator",
    passed: failures.length === 0,
    lookahead_violations: lookaheadViolations,
    provisional_leak_count: provisionalLeakCount,
    unrecorded_trap_transitions: unrecordedTrapTransitions,
    replay_tag_verified: replayTagVerified,
    failures,
  };
}

// =====================================================================
// Central AI Supervisor — 4 Psychology Auditors
// =====================================================================

export function runPsychologySupervisorAuditors(params: {
  candle: ReturnType<typeof evaluateCandlePsychology>;
  bigPlayer: ReturnType<typeof evaluateBigPlayerBehaviour>;
  chart: ReturnType<typeof evaluateChartPsychology>;
  trap: ReturnType<typeof evaluateTrapPsychology>;
  validatorA: PsychologyMathValidation;
  validatorB: PsychologyEventValidation;
}): PsychologySupervisorReport {
  const { candle, bigPlayer, chart, trap, validatorA, validatorB } = params;

  const candleWarnings: string[] = [];
  if (!candle.is_completed_bar) candleWarnings.push("Forming bar held strictly PROVISIONAL.");
  if (candle.metrics.zero_range_bar) candleWarnings.push("Zero-range bar handled safely without divide-by-zero.");
  if (candle.pattern_context.pattern !== "NONE" && !candle.pattern_context.context_supported) {
    candleWarnings.push(`Pattern ${candle.pattern_context.pattern} lacks S/R or trend context — weakened.`);
  }
  if (!validatorA.passed) candleWarnings.push(...validatorA.failures);

  const bigPlayerWarnings: string[] = [];
  if (bigPlayer.aggressor_classification_status === "UNKNOWN") {
    bigPlayerWarnings.push("Aggressor bid/ask feed unavailable — delta kept UNKNOWN.");
  }
  if (bigPlayer.aggressor_classification_status === "PROXY") {
    bigPlayerWarnings.push("Order-flow relies on PROXY feed — proxy provenance preserved.");
  }
  if (bigPlayer.depth_status === "STALE") {
    bigPlayerWarnings.push("Mode 3 depth feed is STALE.");
  }

  const chartWarnings: string[] = [];
  if (chart.htf_context.conflict_detected && chart.htf_context.conflict_detail) {
    chartWarnings.push(chart.htf_context.conflict_detail);
  }
  if (chart.swing_structure.bos_freshness === "EXPIRED") {
    chartWarnings.push("Latest BOS expired without freshness proof.");
  }

  const trapWarnings: string[] = [];
  if (trap.sweep_without_reclaim_blocked_count > 0) {
    trapWarnings.push(
      `${trap.sweep_without_reclaim_blocked_count} sweep(s) without reclaim held unconfirmed.`
    );
  }
  if (trap.invalidated_or_expired_traps.length > 0) {
    trapWarnings.push(
      `${trap.invalidated_or_expired_traps.length} trap hypothesis(es) transitioned to INVALIDATED/EXPIRED.`
    );
  }
  if (!validatorB.passed) trapWarnings.push(...validatorB.failures);

  const auditors: PsychologyAuditorFinding[] = [
    {
      auditor: "Candle Psychology Auditor",
      status: !validatorA.passed ? "BLOCKED" : candle.status === "UNKNOWN" ? "UNKNOWN" : candleWarnings.length ? "WARNING" : "HEALTHY",
      checks_performed: ["wick/body ratios", "zero-range guard", "incomplete bar provisional guard", "pattern context check"],
      warnings: candleWarnings,
      unknown_boundaries: candle.limitations,
      proposed_correction: !validatorA.passed ? "Repair invalid OHLC input geometry before trusting candle ratios." : null,
      auto_mutation_allowed: false,
      human_approval_required: true,
    },
    {
      auditor: "Big Player Behaviour Auditor",
      status: bigPlayer.status === "UNKNOWN" ? "UNKNOWN" : bigPlayerWarnings.length ? "WARNING" : "HEALTHY",
      checks_performed: ["proxy misuse guard", "no-institutional-identity claim check", "aggressor delta UNKNOWN check"],
      warnings: bigPlayerWarnings,
      unknown_boundaries: bigPlayer.limitations,
      proposed_correction:
        bigPlayer.aggressor_classification_status === "UNKNOWN"
          ? "Connect Mode 3 depth & tick aggressor feed to upgrade from UNKNOWN/HYPOTHESIS."
          : null,
      auto_mutation_allowed: false,
      human_approval_required: true,
    },
    {
      auditor: "Chart Psychology Auditor",
      status: chart.htf_context.conflict_detected ? "WARNING" : chart.status === "UNKNOWN" ? "UNKNOWN" : "HEALTHY",
      checks_performed: ["HTF/LTF conflict preservation", "BOS freshness proof", "correlated feature grouping"],
      warnings: chartWarnings,
      unknown_boundaries: chart.limitations,
      proposed_correction: chart.htf_context.conflict_detected
        ? "Hold conflicting directional setups until HTF and LTF re-align."
        : null,
      auto_mutation_allowed: false,
      human_approval_required: true,
    },
    {
      auditor: "Trap Psychology Auditor",
      status: !validatorB.passed ? "BLOCKED" : trap.status === "UNKNOWN" ? "UNKNOWN" : trapWarnings.length ? "WARNING" : "HEALTHY",
      checks_performed: ["sweep-without-reclaim guard", "acceptance vs false breakout check", "trap invalidation state transition"],
      warnings: trapWarnings,
      unknown_boundaries: trap.limitations,
      proposed_correction: null,
      auto_mutation_allowed: false,
      human_approval_required: true,
    },
  ];

  return {
    evaluated_at: new Date().toISOString(),
    auditors,
    all_14_supervisor_domains: ALL_14_SUPERVISOR_DOMAINS,
    production_mutation_blocked: true,
  };
}

// =====================================================================
// Main Psychology Layer Orchestrator
// =====================================================================

export function evaluatePsychologyLayer(
  input: PsychologyEvaluationInput,
  options?: {
    enablePsychology?: boolean;
    empiricalCalibration?: PsychologyEmpiricalMetrics | null;
    baselineComparison?: BaselineVsPsychologyComparison | null;
  }
): PsychologyIntelligenceReport {
  const enabled = options?.enablePsychology ?? true;
  const evalIso = input.bars[input.bars.length - 1]?.timestamp || new Date().toISOString();

  if (!enabled) {
    const disabledInput: PsychologyEvaluationInput = { ...input, bars: [] };
    const candle = evaluateCandlePsychology(disabledInput);
    const bigPlayer = evaluateBigPlayerBehaviour(disabledInput, candle);
    const chart = evaluateChartPsychology(disabledInput, candle);
    const trap = evaluateTrapPsychology(disabledInput, candle);
    const valA = runValidatorAMath(disabledInput, candle);
    const valB = runValidatorBEventBehaviour(disabledInput, [], candle, trap);
    return {
      enabled: false,
      generated_at: evalIso,
      instrument: input.instrument,
      asset_class: String(input.assetClass),
      timeframe: input.timeframe,
      candle_psychology: candle,
      big_player_behaviour: bigPlayer,
      chart_psychology: chart,
      trap_psychology: trap,
      governance: {
        enabled: false,
        methodology_versions: { ...PSYCHOLOGY_METHOD_VERSIONS },
        total_observations: 0,
        provisional_count: 0,
        hypothesis_only_count: 0,
        unknown_count: 0,
        contradiction_count: 0,
        htf_ltf_conflict: false,
        decision_roles: [],
        independence_audit: auditEvidenceIndependence([]),
        confidence_breakdown: {
          evidence_completeness_pct: 0,
          scenario_support_pct: null,
          empirical_reliability_pct: null,
          empirical_status: "UNKNOWN",
          sample_size: 0,
          disclosure: "Psychology layer disabled — baseline engine runs unaffected.",
        },
        direct_signal_authority: false,
      },
      validators: {
        evaluated_at: evalIso,
        validator_a: valA,
        validator_b: valB,
        validator_c: {
          validator: "Validator C — Empirical Performance Validator",
          detection_precision: null,
          detection_recall: null,
          false_positive_rate: null,
          false_negative_rate: null,
          avg_time_to_detection_bars: null,
          invalidation_rate: null,
          sample_size: 0,
          calibration_status: "UNKNOWN",
          regime_breakdown: [],
          timeframe_breakdown: [],
        },
        baseline_vs_psychology: null,
        overall_passed: true,
      },
      supervisor_audit: runPsychologySupervisorAuditors({
        candle,
        bigPlayer,
        chart,
        trap,
        validatorA: valA,
        validatorB: valB,
      }),
    };
  }

  const candle = evaluateCandlePsychology(input);
  const bigPlayer = evaluateBigPlayerBehaviour(input, candle);
  const chart = evaluateChartPsychology(input, candle);
  const trap = evaluateTrapPsychology(input, candle);

  const allEvidence: PsychologyEvidence[] = [
    ...candle.evidence_items,
    ...bigPlayer.evidence_items,
    ...chart.evidence_items,
    ...trap.evidence_items,
  ];

  const independenceAudit = auditEvidenceIndependence(allEvidence);

  // Map Psychology Evidence to strictly non-authoritative Decision Governance Roles
  const decisionRoles: PsychologyGovernanceSummary["decision_roles"] = allEvidence.map((ev) => {
    if (ev.isProvisional || ev.state === "PROVISIONAL") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "PROVISIONAL_IGNORED",
        detail: "Provisional or unconfirmed observation excluded from decision confirmation.",
      };
    }
    if (ev.category === "TRAP" && ev.direction === "BEARISH" && ev.state === "ACTIVE") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "CONTRADICTING_BULL_SCENARIO",
        detail: ev.summary,
      };
    }
    if (ev.category === "TRAP" && ev.direction === "BULLISH" && ev.state === "ACTIVE") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "CONTRADICTING_BEAR_SCENARIO",
        detail: ev.summary,
      };
    }
    if (ev.label === "HTF_LTF_CONFLICT") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "CONFLICT_PRESERVED",
        detail: ev.summary,
      };
    }
    if (ev.label === "INDECISION" || ev.label === "STALE_BOS_EXPIRED") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "NO_TRADE_OR_DELAY_CONTEXT",
        detail: ev.summary,
      };
    }
    if (ev.provenance === "HYPOTHESIS" || ev.provenance === "PROXY") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "HYPOTHESIS_CONTEXT",
        detail: ev.summary,
      };
    }
    if (ev.category === "CHART_CONTEXT") {
      return {
        evidence_id: ev.evidenceId,
        category: ev.category,
        label: ev.label,
        provenance: ev.provenance,
        role: "DIRECTIONAL_CONTEXT",
        detail: ev.summary,
      };
    }
    return {
      evidence_id: ev.evidenceId,
      category: ev.category,
      label: ev.label,
      provenance: ev.provenance,
      role: "SUPPORTING_CANDIDATE",
      detail: ev.summary,
    };
  });

  // Three-Part Confidence (never collapsed into a single percentage!)
  const availableDomains = [
    candle.status === "AVAILABLE" && candle.is_completed_bar,
    bigPlayer.status === "AVAILABLE",
    chart.status === "AVAILABLE",
    trap.status === "AVAILABLE",
  ].filter(Boolean).length;
  const completenessPct = round2((availableDomains / 4) * 100);
  const directionalVotes = independenceAudit.groups.filter((g) =>
    g.directions.some((d) => d === "BULLISH" || d === "BEARISH")
  ).length;
  const scenarioSupportPct =
    independenceAudit.independent_group_count > 0
      ? round2((directionalVotes / independenceAudit.independent_group_count) * 100)
      : null;

  const empCal = options?.empiricalCalibration ?? null;
  const confidenceBreakdown: ThreePartConfidence = {
    evidence_completeness_pct: completenessPct,
    scenario_support_pct: scenarioSupportPct,
    empirical_reliability_pct:
      empCal && empCal.calibration_status === "CALIBRATED" && empCal.detection_precision != null
        ? round2(empCal.detection_precision * 100)
        : null,
    empirical_status: empCal?.calibration_status ?? "UNKNOWN",
    sample_size: empCal?.sample_size ?? 0,
    disclosure:
      empCal?.calibration_status === "CALIBRATED"
        ? `Calibrated OOS empirical precision=${round2((empCal.detection_precision ?? 0) * 100)}% (n=${empCal.sample_size}).`
        : "Empirical reliability remains UNKNOWN until sufficient calibrated historical OOS samples (>=10) are validated.",
  };

  const valA = runValidatorAMath(input, candle);
  const valB = runValidatorBEventBehaviour(input, allEvidence, candle, trap);
  const valC: PsychologyEmpiricalMetrics = empCal ?? {
    validator: "Validator C — Empirical Performance Validator",
    detection_precision: null,
    detection_recall: null,
    false_positive_rate: null,
    false_negative_rate: null,
    avg_time_to_detection_bars: null,
    invalidation_rate: null,
    sample_size: 0,
    calibration_status: "UNKNOWN",
    regime_breakdown: [],
    timeframe_breakdown: [],
  };

  const supervisor = runPsychologySupervisorAuditors({
    candle,
    bigPlayer,
    chart,
    trap,
    validatorA: valA,
    validatorB: valB,
  });

  return {
    enabled: true,
    generated_at: evalIso,
    instrument: input.instrument,
    asset_class: String(input.assetClass),
    timeframe: input.timeframe,
    candle_psychology: candle,
    big_player_behaviour: bigPlayer,
    chart_psychology: chart,
    trap_psychology: trap,
    governance: {
      enabled: true,
      methodology_versions: { ...PSYCHOLOGY_METHOD_VERSIONS },
      total_observations: allEvidence.length,
      provisional_count: allEvidence.filter((e) => e.isProvisional || e.state === "PROVISIONAL").length,
      hypothesis_only_count: allEvidence.filter((e) => e.provenance === "HYPOTHESIS").length,
      unknown_count: allEvidence.filter((e) => e.provenance === "UNKNOWN" || e.state === "UNKNOWN").length,
      contradiction_count: decisionRoles.filter(
        (r) => r.role === "CONTRADICTING_BULL_SCENARIO" || r.role === "CONTRADICTING_BEAR_SCENARIO"
      ).length,
      htf_ltf_conflict: chart.htf_context.conflict_detected,
      decision_roles: decisionRoles,
      independence_audit: independenceAudit,
      confidence_breakdown: confidenceBreakdown,
      direct_signal_authority: false,
    },
    validators: {
      evaluated_at: evalIso,
      validator_a: valA,
      validator_b: valB,
      validator_c: valC,
      baseline_vs_psychology: options?.baselineComparison ?? null,
      overall_passed: valA.passed && valB.passed,
    },
    supervisor_audit: supervisor,
  };
}

// =====================================================================
// Section 11 — Failure Attribution Engine
// =====================================================================

export function mapToContractFailureCategory(
  legacyCat: FailureCategory,
  rootClass: FailureRootCauseClass,
  layer?: string
): ContractFailureCategory {
  const lay = String(layer || "").toUpperCase();
  if (legacyCat === "DATA_FAILURE" || rootClass === "DATA_FAILURE") return "DATA_FAILURE";
  if (legacyCat === "PAPER_SIMULATION_ARTIFACT" || rootClass === "SIMULATION_ARTIFACT") return "SIMULATION_ARTIFACT";
  if (legacyCat === "RISK_VALIDATION_FAILURE") return "RISK_MODEL_FAILURE";
  if (legacyCat === "EVIDENCE_GOVERNANCE_FAILURE") return "EVIDENCE_FAILURE";
  if (
    legacyCat === "CANDLE_PSYCHOLOGY_FAILURE" ||
    legacyCat === "CHART_CONTEXT_FAILURE" ||
    legacyCat === "TRAP_DETECTION_FAILURE" ||
    legacyCat === "BIG_PLAYER_HYPOTHESIS_FAILURE"
  ) {
    return "PSYCHOLOGY_FAILURE";
  }
  if (legacyCat === "LIFECYCLE_DUPLICATE_FAILURE") return "ENTRY_FAILURE";
  if (lay.includes("SCENARIO")) return "SCENARIO_FAILURE";
  if (lay.includes("DECISION")) return "DECISION_FAILURE";
  if (lay.includes("ENGINE")) return "ENGINE_FAILURE";
  if (rootClass === "MARKET_ADVERSE_OUTCOME") return "MARKET_ADVERSE_OUTCOME";
  return "UNKNOWN";
}

export function attributeSetupFailure(params: {
  signalId: string;
  instrument: string;
  timeframe: string;
  outcome: string;
  pnlPoints?: number | null;
  dataQualityStatus?: string;
  quoteStale?: boolean;
  engineMissingInputs?: boolean;
  entrySlippagePoints?: number | null;
  riskPoints?: number | null;
  rewardRatio?: number | null;
  duplicateSignalDetected?: boolean;
  psychologyReport?: PsychologyIntelligenceReport | null;
  scenarioPassed?: boolean;
  decisionAbstainedOrBlocked?: boolean;
}): FailureAttributionReport {
  const findings: FailureAttributionReport["findings"] = [];
  const evalIso = new Date().toISOString();

  if (params.dataQualityStatus === "INVALID" || params.quoteStale) {
    findings.push({
      layer: "Data Quality / Ingestion (E01-E02)",
      category: "DATA_FAILURE",
      contract_category: "DATA_FAILURE",
      root_cause_class: "DATA_FAILURE",
      evidence_detail: `Data quality=${params.dataQualityStatus || "UNKNOWN"}, stale=${Boolean(params.quoteStale)}`,
    });
  }

  if (params.engineMissingInputs) {
    findings.push({
      layer: "Core Market Engines (E04-E18)",
      category: "ENGINE_FAILURE" as FailureCategory,
      contract_category: "ENGINE_FAILURE",
      root_cause_class: "SYSTEM_DEFECT",
      evidence_detail: "Required core engine inputs were unavailable or invalid at setup time.",
    });
  }

  if (params.duplicateSignalDetected) {
    findings.push({
      layer: "Lifecycle / Telegram Deduplication",
      category: "LIFECYCLE_DUPLICATE_FAILURE",
      contract_category: "ENTRY_FAILURE",
      root_cause_class: "SYSTEM_DEFECT",
      evidence_detail: "Duplicate signal or outcome ledger entry detected.",
    });
  }

  if (params.riskPoints != null && params.riskPoints <= 0) {
    findings.push({
      layer: "Risk Validator",
      category: "RISK_VALIDATION_FAILURE",
      contract_category: "RISK_MODEL_FAILURE",
      root_cause_class: "SYSTEM_DEFECT",
      evidence_detail: `Invalid stop-loss geometry (riskPoints=${params.riskPoints}).`,
    });
  }

  if (params.entrySlippagePoints != null && params.entrySlippagePoints > 15) {
    findings.push({
      layer: "Paper Simulation",
      category: "PAPER_SIMULATION_ARTIFACT",
      contract_category: "SIMULATION_ARTIFACT",
      root_cause_class: "SIMULATION_ARTIFACT",
      evidence_detail: `Excessive simulated slippage (${params.entrySlippagePoints} pts).`,
    });
  }

  const psy = params.psychologyReport;
  if (psy) {
    if (!psy.validators.validator_a.passed) {
      findings.push({
        layer: "Candle Psychology Engine",
        category: "CANDLE_PSYCHOLOGY_FAILURE",
        contract_category: "PSYCHOLOGY_FAILURE",
        root_cause_class: "SYSTEM_DEFECT",
        evidence_detail: psy.validators.validator_a.failures.join("; "),
      });
    }
    if (psy.governance.htf_ltf_conflict) {
      findings.push({
        layer: "Chart Psychology Engine",
        category: "CHART_CONTEXT_FAILURE",
        contract_category: "PSYCHOLOGY_FAILURE",
        root_cause_class: "MODEL_LIMITATION",
        evidence_detail: psy.chart_psychology.htf_context.conflict_detail || "HTF/LTF conflict active at entry.",
      });
    }
    if (psy.trap_psychology.invalidated_or_expired_traps.length > 0) {
      findings.push({
        layer: "Trap Psychology Engine",
        category: "TRAP_DETECTION_FAILURE",
        contract_category: "PSYCHOLOGY_FAILURE",
        root_cause_class: "MODEL_LIMITATION",
        evidence_detail: `${psy.trap_psychology.invalidated_or_expired_traps.length} trap hypothesis(es) invalidated post-entry.`,
      });
    }
    if (psy.big_player_behaviour.aggressor_classification_status === "PROXY") {
      findings.push({
        layer: "Big Player Behaviour Engine",
        category: "BIG_PLAYER_HYPOTHESIS_FAILURE",
        contract_category: "PSYCHOLOGY_FAILURE",
        root_cause_class: "MODEL_LIMITATION",
        evidence_detail: "Absorption/flow hypothesis relied on PROXY feed rather than native tick aggressor.",
      });
    }
  }

  if (params.scenarioPassed === false) {
    findings.push({
      layer: "Evidence Governance (E20)",
      category: "EVIDENCE_GOVERNANCE_FAILURE",
      contract_category: "EVIDENCE_FAILURE",
      root_cause_class: "MODEL_LIMITATION",
      evidence_detail: "Setup entered despite incomplete or unaligned E20 evidence groups.",
    });
  }

  if (params.decisionAbstainedOrBlocked) {
    findings.push({
      layer: "Decision Compiler",
      category: "DECISION_FAILURE" as FailureCategory,
      contract_category: "DECISION_FAILURE",
      root_cause_class: "SYSTEM_DEFECT",
      evidence_detail: "Trade entered despite abstained/blocked research decision state.",
    });
  }

  // If no defect/model/data/sim failure was found on a losing trade, attribute honestly to normal market adverse outcome
  const isLoss =
    params.outcome === "LOSS" ||
    params.outcome === "SL_HIT" ||
    (params.pnlPoints != null && params.pnlPoints < 0);

  if (findings.length === 0) {
    if (isLoss) {
      findings.push({
        layer: "Market Uncertainty",
        category: "CALIBRATION_LIMITATION",
        contract_category: "MARKET_ADVERSE_OUTCOME",
        root_cause_class: "MARKET_ADVERSE_OUTCOME",
        evidence_detail: "All deterministic data, psychology, evidence, and risk gates passed; adverse market excursion occurred.",
      });
    } else {
      findings.push({
        layer: "Outcome Attribution",
        category: "NONE",
        contract_category: "UNKNOWN",
        root_cause_class: "UNKNOWN_CAUSE",
        evidence_detail: `Outcome=${params.outcome} with no defect detected.`,
      });
    }
  }

  const primary = findings[0];
  const primaryContractCat =
    primary.contract_category ??
    mapToContractFailureCategory(primary.category, primary.root_cause_class, primary.layer);

  return {
    attribution_id: `FATTR_${crypto.createHash("sha1").update(`${params.signalId}:${evalIso}`).digest("hex").slice(0, 10)}`,
    signal_id: params.signalId,
    instrument: params.instrument,
    timeframe: params.timeframe,
    evaluated_at: evalIso,
    outcome: params.outcome,
    pnl_points: params.pnlPoints ?? null,
    primary_category: primary.category,
    contract_failure_category: primaryContractCat,
    root_cause_class: primary.root_cause_class,
    responsible_layers: Array.from(new Set(findings.map((f) => f.layer))),
    findings,
    summary: `${primary.root_cause_class} (${primaryContractCat}): ${primary.evidence_detail}`,
  };
}
