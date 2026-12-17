import { evaluateScenarioEvidencePolicy } from "./evidence_policy.js";
import type {
  AdaptiveDecisionStatus,
  AdaptiveScenarioEvaluation,
  AdaptiveScenarioId,
  EvidenceModuleOutput,
  MarketRegimeState,
  ProbabilityCalibrationSummary,
  RawRow,
  ScopedBlockerEntry,
  ScopedDataContract,
  ThresholdProfile,
} from "./types.js";

function clamp(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface ParallelScenarioInput {
  underlying: "BANKNIFTY" | "NIFTY";
  instrument: string;
  timeframe: ThresholdProfile["timeframe"];
  bars: RawRow[];
  dataContract: ScopedDataContract;
  marketRegime: MarketRegimeState;
  evidenceModules: EvidenceModuleOutput[];
  thresholdProfile: ThresholdProfile;
  scenarioThresholdProfiles?: Partial<Record<AdaptiveScenarioId, ThresholdProfile>>;
  calibrations?: Map<string, ProbabilityCalibrationSummary>;
  ibHigh?: number | null;
  ibLow?: number | null;
  orHigh?: number | null;
  orLow?: number | null;
  liveFeedRequired?: boolean;
  liveFeedStale?: boolean;
}

function mkBlocker(
  scenarioId: AdaptiveScenarioId,
  type: ScopedBlockerEntry["blocker_type"],
  reason: string,
  affectedData: string[],
  timeframe: string,
  ts: string,
  recovery: string
): ScopedBlockerEntry {
  return {
    scenario_id: scenarioId,
    blocker_type: type,
    exact_reason: reason,
    affected_data: affectedData,
    affected_timeframe: timeframe,
    timestamp: ts,
    recovery_condition: recovery,
  };
}

function resolveCalibration(
  calMap: Map<string, ProbabilityCalibrationSummary> | undefined,
  scenarioId: AdaptiveScenarioId
): { prob: number | null; status: "CALIBRATED" | "UNKNOWN"; sampleSize: number } {
  if (!calMap) return { prob: null, status: "UNKNOWN", sampleSize: 0 };
  // Strictly resolve by the scenario's own isolated scenario_id (never borrow shared blueprint samples)
  const c = calMap.get(scenarioId);
  if (!c || c.sample_size < 10 || c.probability_status !== "CALIBRATED") {
    return { prob: null, status: "UNKNOWN", sampleSize: c?.sample_size ?? 0 };
  }
  return {
    prob: c.calibrated_probability ?? c.empirical_frequency,
    status: "CALIBRATED",
    sampleSize: c.sample_size,
  };
}

function statusFromScore(
  prereqsMet: boolean,
  hardInvalidated: boolean,
  hardDataBlock: boolean,
  hasDataWarning: boolean,
  score: number,
  profile: ThresholdProfile
): AdaptiveDecisionStatus {
  if (hardDataBlock) return "BLOCKED";
  if (hardInvalidated) return "INVALIDATED";
  if (!prereqsMet) return "BLOCKED";
  if (score >= profile.min_confirm_score) {
    return hasDataWarning ? "DATA_WARNING" : "CONFIRMED_AS_RESEARCH";
  }
  if (score >= profile.min_candidate_score) {
    return hasDataWarning ? "DATA_WARNING" : "CANDIDATE";
  }
  if (score >= profile.min_watch_score) return "WATCH";
  return "NO_VALID_SIGNAL";
}

function makeWarningList(
  scenarioId: AdaptiveScenarioId,
  timeframe: string,
  ts: string,
  p3: EvidenceModuleOutput,
  p4: EvidenceModuleOutput,
  p5: EvidenceModuleOutput,
  liveFeedStale: boolean,
  needsFvg = false
): ScopedBlockerEntry[] {
  const w: ScopedBlockerEntry[] = [];
  if (p5.status === "UNKNOWN" || p5.status === "STALE") {
    w.push(
      mkBlocker(
        scenarioId,
        "EVIDENCE_WARNING",
        `Derivatives/Microstructure (OI/Depth/PCR) status=${p5.status}; price-structure evaluation continues cleanly.`,
        p5.missing_dependencies.length ? p5.missing_dependencies : ["derivatives_context"],
        "Tick",
        ts,
        "Restore live Futures OI, Mode 3 Depth & Options chain stream."
      )
    );
  }
  if (p4.status === "UNKNOWN") {
    w.push(
      mkBlocker(
        scenarioId,
        "EVIDENCE_WARNING",
        "Higher-Timeframe (30m–1W) series unavailable; operating on active timeframe structure only.",
        p4.missing_dependencies,
        "30m–1W",
        ts,
        "Sync historical HTF candles for multi-timeframe context."
      )
    );
  }
  if (needsFvg && p3.missing_dependencies.includes("no_active_fvg")) {
    w.push(
      mkBlocker(
        scenarioId,
        "EVIDENCE_WARNING",
        "No open FVG detected; zone score relies on OB/price structure if present.",
        ["fvg_zones"],
        p3.timeframe,
        ts,
        "Wait for impulse creating qualifying FVG."
      )
    );
  }
  if (liveFeedStale) {
    w.push(
      mkBlocker(
        scenarioId,
        "EVIDENCE_WARNING",
        "Live WebSocket stream is stale/disconnected; evaluation reflects latest closed OHLC history only.",
        ["live_websocket_ticks"],
        timeframe,
        ts,
        "Reconnect Angel One WebSocket feed."
      )
    );
  }
  return w;
}

/**
 * Evaluates all 15 scenarios (S01..S15) completely independently and in parallel.
 * No universal P1->P6 chain is allowed; missing optional fields never block unrelated scenarios.
 */
export function evaluateParallelScenarios(input: ParallelScenarioInput): AdaptiveScenarioEvaluation[] {
  const { bars, dataContract, marketRegime, evidenceModules, thresholdProfile, calibrations } = input;
  const p1 = evidenceModules.find((m) => m.id === "P1")!;
  const p2 = evidenceModules.find((m) => m.id === "P2")!;
  const p3 = evidenceModules.find((m) => m.id === "P3")!;
  const p4 = evidenceModules.find((m) => m.id === "P4")!;
  const p5 = evidenceModules.find((m) => m.id === "P5")!;
  const p6 = evidenceModules.find((m) => m.id === "P6")!;

  const ts = bars[bars.length - 1]?.timestamp ?? new Date().toISOString();
  const lastClose = bars.length ? bars[bars.length - 1].close : null;
  const hardDataBlock =
    dataContract.overall_status === "INVALID" ||
    !dataContract.ohlc_valid ||
    !dataContract.timestamps_monotonic ||
    bars.length < 8;

  const p1Val = p1.value as Record<string, unknown>;
  const p2Val = p2.value as Record<string, unknown>;
  const p3Val = p3.value as Record<string, unknown>;
  const p4Val = p4.value as Record<string, unknown>;
  const p5Val = p5.value as Record<string, unknown>;
  const p6Val = p6.value as Record<string, unknown>;

  const latestBreak = p1Val.latest_break as { event?: string; reference?: number; time?: string } | null;
  const allBreaks = (Array.isArray(p1Val.all_breaks_recent) ? p1Val.all_breaks_recent : []) as Array<{ event?: string; reference?: number }>;
  const latestSweep = p1Val.latest_sweep as { direction?: string; lifecycle_state?: string; reference_level?: number } | null;
  const allSweeps = (Array.isArray(p1Val.sweeps_recent) ? p1Val.sweeps_recent : []) as Array<{ direction?: string; lifecycle_state?: string; reference_level?: number }>;
  const structureBias = String(p1Val.structure_bias || "NEUTRAL");
  const protectedHigh = typeof p1Val.protected_high === "number" ? p1Val.protected_high : null;
  const protectedLow = typeof p1Val.protected_low === "number" ? p1Val.protected_low : null;

  const breakEvt = String(latestBreak?.event || "");
  const hasBullChoch = allBreaks.some((b) => b.event === "BULLISH_CHOCH");
  const hasBearChoch = allBreaks.some((b) => b.event === "BEARISH_CHOCH");
  const hasBullBos = allBreaks.some((b) => b.event === "BULLISH_BOS") || breakEvt === "BULLISH_BOS";
  const hasBearBos = allBreaks.some((b) => b.event === "BEARISH_BOS") || breakEvt === "BEARISH_BOS";

  const activeSslSweep = [...allSweeps].reverse().find((s) => s.direction === "BULLISH");
  const activeBslSweep = [...allSweeps].reverse().find((s) => s.direction === "BEARISH");
  const sslReclaimed = Boolean(
    activeSslSweep && (activeSslSweep.lifecycle_state === "RECLAIM_OR_REJECTION" || activeSslSweep.lifecycle_state === "RESOLVED")
  );
  const bslRejected = Boolean(
    activeBslSweep && (activeBslSweep.lifecycle_state === "RECLAIM_OR_REJECTION" || activeBslSweep.lifecycle_state === "RESOLVED")
  );
  const sslFailedDown = Boolean(activeSslSweep && activeSslSweep.lifecycle_state === "FAILED");
  const bslFailedUp = Boolean(activeBslSweep && activeBslSweep.lifecycle_state === "FAILED");

  const dispDir = p2Val.displacement_direction as "BULLISH" | "BEARISH" | null;
  const atr20 = typeof p2Val.atr_20 === "number" ? p2Val.atr_20 : null;
  const failedDisp = Boolean(p2Val.failed_displacement);

  const bullZoneRetest = Boolean(p3Val.retesting_bull_zone);
  const bearZoneRetest = Boolean(p3Val.retesting_bear_zone);

  const regimeTags = marketRegime.all_regimes;
  const liveStale = Boolean(input.liveFeedStale || p6.status === "STALE");

  const buildGlobalIntegrityBlock = (scenarioId: AdaptiveScenarioId): ScopedBlockerEntry[] =>
    hardDataBlock
      ? [
          mkBlocker(
            scenarioId,
            "DATA_INTEGRITY_BLOCK",
            `Core OHLC data contract invalid (${dataContract.overall_status}; issues=${dataContract.issues.map((i) => i.code).join(",") || "insufficient_bars"})`,
            dataContract.missing_required_fields.length ? dataContract.missing_required_fields : ["ohlc_bars"],
            input.timeframe,
            ts,
            "Supply valid, monotonically timestamped OHLC bars."
          ),
        ]
      : [];

  const results: AdaptiveScenarioEvaluation[] = [];
  const profFor = (id: AdaptiveScenarioId): ThresholdProfile =>
    input.scenarioThresholdProfiles?.[id] ?? thresholdProfile;

  // Helper to finalize each scenario score + ranking
  const pushScenario = (cfg: {
    scenario_id: AdaptiveScenarioId;
    name: AdaptiveScenarioEvaluation["name"];
    category: AdaptiveScenarioEvaluation["category"];
    direction: "BULLISH" | "BEARISH" | "NEUTRAL";
    prerequisites_met: string[];
    missing_prerequisites: string[];
    confirmations: string[];
    missing_optional: string[];
    contradictions: string[];
    hardInvalidated: boolean;
    invalidation_level: number | null;
    invalidation_condition: string;
    expiry_condition: string;
    raw_score: number;
    regime_compat: number;
    linked_blueprint_ids: string[];
    needsFvg?: boolean;
    extraBlockers?: ScopedBlockerEntry[];
    explanation: string;
  }) => {
    const scProfile = input.scenarioThresholdProfiles?.[cfg.scenario_id] ?? thresholdProfile;
    const cal = resolveCalibration(calibrations, cfg.scenario_id);
    const warnings = makeWarningList(
      cfg.scenario_id,
      input.timeframe,
      ts,
      p3,
      p4,
      p5,
      liveStale,
      Boolean(cfg.needsFvg)
    );
    const rrCandidate = typeof p6Val.rr_candidate === "number" ? p6Val.rr_candidate : null;
    const rrDeficient = Boolean(
      cfg.direction !== "NEUTRAL" && rrCandidate != null && rrCandidate < scProfile.rr_min
    );
    if (rrDeficient && rrCandidate != null) {
      warnings.push(
        mkBlocker(
          cfg.scenario_id,
          "EVIDENCE_WARNING",
          `Candidate R:R ${rrCandidate} is below scenario threshold ${scProfile.rr_min}; confirmation capped until R:R clears minimum.`,
          ["risk_reward_ratio"],
          input.timeframe,
          ts,
          `Require R:R >= ${scProfile.rr_min}`
        )
      );
    }
    const dataBlockers = buildGlobalIntegrityBlock(cfg.scenario_id);
    const prereqBlockers: ScopedBlockerEntry[] =
      !hardDataBlock && cfg.missing_prerequisites.length > 0
        ? [
            mkBlocker(
              cfg.scenario_id,
              "SCENARIO_PREREQUISITE_FAILURE",
              `Missing prerequisites for ${cfg.name}: ${cfg.missing_prerequisites.join(", ")}`,
              cfg.missing_prerequisites,
              input.timeframe,
              ts,
              `Satisfy ${cfg.missing_prerequisites.join(" & ")}`
            ),
          ]
        : [];
    const allBlockers = [...dataBlockers, ...prereqBlockers, ...(cfg.extraBlockers || [])];
    const prereqsOk = cfg.missing_prerequisites.length === 0;

    // Ranking incorporates: evidence quality + structure/displacement + regime compat + P6 reliability + OOS bonus - contradictions
    const contradictionPenalty = cfg.contradictions.length * 14;
    const evidenceScore = hardDataBlock ? 0 : clamp(cfg.raw_score - contradictionPenalty);
    const oosAdj =
      cal.status === "CALIBRATED" && cal.prob !== null
        ? (cal.prob - 50) * 0.25
        : 0;
    const reliabilityFactor = dataContract.overall_status === "AVAILABLE" ? 1 : dataContract.overall_status === "STALE" ? 0.85 : 0.4;
    const rankingScore =
      hardDataBlock || !prereqsOk || cfg.hardInvalidated
        ? 0
        : round2((evidenceScore * 0.65 + cfg.regime_compat * 0.25 + p6.score * 0.1) * reliabilityFactor + oosAdj);

    const policyRes = evaluateScenarioEvidencePolicy({
      scenarioId: cfg.scenario_id,
      targetDirection: cfg.direction,
      modules: evidenceModules,
      dataContract,
    });

    const hasLiveStaleWarning = warnings.some((w) => w.affected_data.includes("live_websocket_ticks"));
    let status = statusFromScore(
      prereqsOk,
      cfg.hardInvalidated,
      hardDataBlock,
      hasLiveStaleWarning,
      evidenceScore,
      scProfile
    );
    if (rrDeficient && status === "CONFIRMED_AS_RESEARCH") {
      status = "CANDIDATE";
    }
    if (
      cfg.scenario_id !== "S15" &&
      status === "CONFIRMED_AS_RESEARCH" &&
      !policyRes.passed
    ) {
      status = "CANDIDATE";
    }

    results.push({
      scenario_id: cfg.scenario_id,
      name: cfg.name,
      category: cfg.category,
      status,
      direction: cfg.direction,
      evidence_score: evidenceScore,
      ranking_score: rankingScore,
      calibrated_probability_if_validated: cal.prob,
      calibration_status: cal.status,
      sample_size: cal.sampleSize,
      prerequisites_met: cfg.prerequisites_met,
      missing_prerequisites: cfg.missing_prerequisites,
      confirmations: cfg.confirmations,
      missing_optional_evidence: cfg.missing_optional,
      contradictions: cfg.contradictions,
      invalidation_level: cfg.invalidation_level,
      invalidation_condition: cfg.invalidation_condition,
      expiry_condition: cfg.expiry_condition,
      blockers: allBlockers,
      warnings,
      explanation: cfg.explanation,
      linked_blueprint_ids: cfg.linked_blueprint_ids,
      regime_compatibility_score: cfg.regime_compat,
      threshold_profile_id: scProfile.profile_id,
      policy_result: {
        policy_version: policyRes.policy_version,
        threshold_required: policyRes.threshold_required,
        effective_threshold: policyRes.effective_threshold,
        groups_applicable: policyRes.groups_applicable,
        groups_passed: policyRes.groups_passed,
        groups_contradicted: policyRes.groups_contradicted,
        missing_groups_count: policyRes.missing_groups_count,
        missing_groups: policyRes.missing_groups,
        contradicted_groups: policyRes.contradicted_groups,
        not_applicable_groups: policyRes.not_applicable_groups,
        no_trade_reason: policyRes.no_trade_reason,
        mandatory_met: policyRes.mandatory_met,
        p6_integrity_passed: policyRes.p6_integrity_passed,
        passed: policyRes.passed,
        summary: policyRes.summary,
      },
      regime_only: cfg.category === "VOLATILITY" || cfg.scenario_id === "S15",
    });
  };

  // S01 BULLISH_REVERSAL
  {
    const prereqMet: string[] = [];
    const missingPrereq: string[] = [];
    const revTrigger = sslReclaimed || hasBullChoch || regimeTags.includes("FAILED_BREAKDOWN");
    if (revTrigger) {
      if (sslReclaimed) prereqMet.push("SSL_SWEEP_RECLAIM");
      if (hasBullChoch) prereqMet.push("BULLISH_CHOCH");
      if (regimeTags.includes("FAILED_BREAKDOWN")) prereqMet.push("FAILED_BEARISH_BREAKDOWN_TRANSITION");
    } else {
      missingPrereq.push("bullish_reversal_trigger (SSL reclaim, BULLISH_CHOCH, or FAILED_BREAKDOWN)");
    }

    const confirms: string[] = [];
    const missingOpt: string[] = [];
    const contras: string[] = [];
    let score = 38;
    if (sslReclaimed) { score += 16; confirms.push("SSL_RECLAIM"); }
    if (hasBullChoch) { score += 20; confirms.push("BULLISH_CHOCH"); }
    if (dispDir === "BULLISH") { score += 14; confirms.push("BULLISH_DISPLACEMENT"); } else missingOpt.push("bullish_displacement");
    if (bullZoneRetest) { score += 12; confirms.push("BULL_ZONE_RETEST"); } else missingOpt.push("bull_zone_retest");
    if (p5.direction === "BULLISH") { score += 8; confirms.push("P5_BULLISH_FLOW"); } else missingOpt.push("p5_bullish_flow");

    if (p4.direction === "BEARISH") contras.push("HTF_BEARISH_TREND_INTACT");
    if (sslFailedDown) contras.push("POST_SSL_BEARISH_CONTINUATION");
    if (structureBias === "BEARISH" && !hasBullChoch) contras.push("HTF_OR_STRUCTURAL_LH_LL_STILL_DOMINANT");

    const invLvl = activeSslSweep?.reference_level ?? protectedLow ?? (lastClose && atr20 ? round2(lastClose - atr20 * 1.5) : null);
    const compat = regimeTags.includes("REVERSAL_TRANSITION") || regimeTags.includes("FAILED_BREAKDOWN") ? 88 : regimeTags.includes("TRENDING_DOWN") ? 55 : 65;

    pushScenario({
      scenario_id: "S01",
      name: "BULLISH_REVERSAL",
      category: "REVERSAL",
      direction: "BULLISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: missingOpt,
      contradictions: contras,
      hardInvalidated: sslFailedDown && !hasBullChoch,
      invalidation_level: invLvl,
      invalidation_condition: "Confirmed close below swept SSL extreme or protected Low",
      expiry_condition: `${profFor("S01").expiry_bars} bars without follow-through break higher`,
      raw_score: score,
      regime_compat: compat,
      linked_blueprint_ids: ["C01", "B01", "E02"],
      needsFvg: true,
      explanation: prereqMet.length
        ? `Bullish Reversal evaluated independently (${prereqMet.join(" + ")}), with ${confirms.length} confirmations${contras.length ? ` and ${contras.length} noted contradiction(s)` : ""}.`
        : "No bullish reversal trigger (SSL reclaim / CHoCH / failed breakdown) present yet.",
    });
  }

  // S02 BEARISH_REVERSAL
  {
    const prereqMet: string[] = [];
    const missingPrereq: string[] = [];
    const revTrigger = bslRejected || hasBearChoch || regimeTags.includes("FAILED_BREAKOUT");
    if (revTrigger) {
      if (bslRejected) prereqMet.push("BSL_SWEEP_REJECTION");
      if (hasBearChoch) prereqMet.push("BEARISH_CHOCH");
      if (regimeTags.includes("FAILED_BREAKOUT")) prereqMet.push("FAILED_BULLISH_BREAKOUT_TRANSITION");
    } else {
      missingPrereq.push("bearish_reversal_trigger (BSL rejection, BEARISH_CHOCH, or FAILED_BREAKOUT)");
    }

    const confirms: string[] = [];
    const missingOpt: string[] = [];
    const contras: string[] = [];
    let score = 38;
    if (bslRejected) { score += 16; confirms.push("BSL_REJECTION"); }
    if (hasBearChoch) { score += 20; confirms.push("BEARISH_CHOCH"); }
    if (dispDir === "BEARISH") { score += 14; confirms.push("BEARISH_DISPLACEMENT"); } else missingOpt.push("bearish_displacement");
    if (bearZoneRetest) { score += 12; confirms.push("BEAR_ZONE_RETEST"); } else missingOpt.push("bear_zone_retest");
    if (p5.direction === "BEARISH") { score += 8; confirms.push("P5_BEARISH_FLOW"); } else missingOpt.push("p5_bearish_flow");

    if (p4.direction === "BULLISH") contras.push("HTF_BULLISH_TREND_INTACT");
    if (bslFailedUp) contras.push("POST_BSL_BULLISH_CONTINUATION");
    if (structureBias === "BULLISH" && !hasBearChoch) contras.push("HH_HL_STRUCTURE_STILL_INTACT");

    const invLvl = activeBslSweep?.reference_level ?? protectedHigh ?? (lastClose && atr20 ? round2(lastClose + atr20 * 1.5) : null);
    const compat = regimeTags.includes("REVERSAL_TRANSITION") || regimeTags.includes("FAILED_BREAKOUT") ? 88 : regimeTags.includes("TRENDING_UP") ? 55 : 65;

    pushScenario({
      scenario_id: "S02",
      name: "BEARISH_REVERSAL",
      category: "REVERSAL",
      direction: "BEARISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: missingOpt,
      contradictions: contras,
      hardInvalidated: bslFailedUp && !hasBearChoch,
      invalidation_level: invLvl,
      invalidation_condition: "Confirmed close above swept BSL extreme or protected High",
      expiry_condition: `${profFor("S02").expiry_bars} bars without follow-through break lower`,
      raw_score: score,
      regime_compat: compat,
      linked_blueprint_ids: ["C02", "B02", "E02"],
      needsFvg: true,
      explanation: prereqMet.length
        ? `Bearish Reversal evaluated independently (${prereqMet.join(" + ")}), with ${confirms.length} confirmations.`
        : "No bearish reversal trigger (BSL rejection / CHoCH / failed breakout) present yet.",
    });
  }

  // S03 BULLISH_CONTINUATION (NEVER requires fresh liquidity sweep!)
  {
    const prereqMet: string[] = [];
    const missingPrereq: string[] = [];
    const bullStructOk =
      structureBias === "BULLISH" ||
      hasBullBos ||
      regimeTags.includes("TRENDING_UP");
    if (bullStructOk) {
      if (structureBias === "BULLISH") prereqMet.push("HH_HL_STRUCTURE");
      if (hasBullBos) prereqMet.push("BULLISH_BOS");
      if (regimeTags.includes("TRENDING_UP")) prereqMet.push("TRENDING_UP_REGIME");
    } else {
      missingPrereq.push("bullish_continuation_structure (HH/HL, BULLISH_BOS, or TRENDING_UP)");
    }

    const confirms: string[] = [];
    const missingOpt: string[] = [];
    const contras: string[] = [];
    let score = 40;
    if (hasBullBos) { score += 18; confirms.push("BULLISH_BOS"); }
    if (dispDir === "BULLISH") { score += 15; confirms.push("BULLISH_DISPLACEMENT"); } else missingOpt.push("bullish_displacement");
    if (bullZoneRetest) { score += 12; confirms.push("BULL_PULLBACK_ZONE_RETEST"); } else missingOpt.push("bull_zone_retest");
    if (p4.direction === "BULLISH") { score += 12; confirms.push("HTF_BULLISH_ALIGNED"); } else if (p4.direction === "BEARISH") contras.push("HTF_BEARISH_OPPOSITION");
    if (p5.direction === "BULLISH") { score += 8; confirms.push("P5_BULLISH_FLOW"); }

    if (hasBearChoch) contras.push("RECENT_BEARISH_CHOCH");

    const invLvl = protectedLow ?? (lastClose && atr20 ? round2(lastClose - atr20 * 1.4) : null);
    const hardInv = Boolean(protectedLow != null && lastClose != null && lastClose < protectedLow);
    const compat = regimeTags.includes("TRENDING_UP") ? 92 : regimeTags.includes("BREAKOUT") ? 78 : 52;

    pushScenario({
      scenario_id: "S03",
      name: "BULLISH_CONTINUATION",
      category: "CONTINUATION",
      direction: "BULLISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: missingOpt,
      contradictions: contras,
      hardInvalidated: hardInv,
      invalidation_level: invLvl,
      invalidation_condition: "Confirmed close below protected Higher Low",
      expiry_condition: `${profFor("S03").expiry_bars * 2} bars or HL structural break`,
      raw_score: score,
      regime_compat: compat,
      linked_blueprint_ids: ["D01", "A01"],
      needsFvg: false, // Missing FVG does NOT penalize/block continuation
      explanation: prereqMet.length
        ? `Bullish Continuation runs without requiring fresh liquidity sweep (${prereqMet.join(" + ")}).`
        : "Bullish structure (HH/HL, BOS, or TRENDING_UP) not established.",
    });
  }

  // S04 BEARISH_CONTINUATION (NEVER requires fresh liquidity sweep or FVG!)
  {
    const prereqMet: string[] = [];
    const missingPrereq: string[] = [];
    const bearStructOk =
      structureBias === "BEARISH" ||
      hasBearBos ||
      regimeTags.includes("TRENDING_DOWN");
    if (bearStructOk) {
      if (structureBias === "BEARISH") prereqMet.push("LH_LL_STRUCTURE");
      if (hasBearBos) prereqMet.push("BEARISH_BOS");
      if (regimeTags.includes("TRENDING_DOWN")) prereqMet.push("TRENDING_DOWN_REGIME");
    } else {
      missingPrereq.push("bearish_continuation_structure (LH/LL, BEARISH_BOS, or TRENDING_DOWN)");
    }

    const confirms: string[] = [];
    const missingOpt: string[] = [];
    const contras: string[] = [];
    let score = 40;
    if (hasBearBos) { score += 18; confirms.push("BEARISH_BOS"); }
    if (dispDir === "BEARISH") { score += 15; confirms.push("BEARISH_DISPLACEMENT"); } else missingOpt.push("bearish_displacement");
    if (bearZoneRetest) { score += 12; confirms.push("BEAR_PULLBACK_ZONE_RETEST"); } else missingOpt.push("bear_zone_retest");
    if (p4.direction === "BEARISH") { score += 12; confirms.push("HTF_BEARISH_ALIGNED"); } else if (p4.direction === "BULLISH") contras.push("HTF_BULLISH_OPPOSITION");
    if (p5.direction === "BEARISH") { score += 8; confirms.push("P5_BEARISH_FLOW"); }

    if (hasBullChoch) contras.push("RECENT_BULLISH_CHOCH");

    const invLvl = protectedHigh ?? (lastClose && atr20 ? round2(lastClose + atr20 * 1.4) : null);
    const hardInv = Boolean(protectedHigh != null && lastClose != null && lastClose > protectedHigh);
    const compat = regimeTags.includes("TRENDING_DOWN") ? 92 : regimeTags.includes("BREAKDOWN") ? 78 : 52;

    pushScenario({
      scenario_id: "S04",
      name: "BEARISH_CONTINUATION",
      category: "CONTINUATION",
      direction: "BEARISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: missingOpt,
      contradictions: contras,
      hardInvalidated: hardInv,
      invalidation_level: invLvl,
      invalidation_condition: "Confirmed close above protected Lower High",
      expiry_condition: `${profFor("S04").expiry_bars * 2} bars or LH structural break`,
      raw_score: score,
      regime_compat: compat,
      linked_blueprint_ids: ["D02", "A02"],
      needsFvg: false,
      explanation: prereqMet.length
        ? `Bearish Continuation active without requiring fresh BSL sweep or FVG (${prereqMet.join(" + ")}).`
        : "Bearish structure (LH/LL, BEARISH_BOS, or TRENDING_DOWN) not established.",
    });
  }

  // S05 RANGE_ROTATION (never requires trend confirmation or FVG)
  {
    const rangePct = marketRegime.feature_snapshot.range_position_pct;
    const isRange = regimeTags.includes("RANGE_BOUND") || (marketRegime.feature_snapshot.trend_efficiency ?? 1) <= 0.34;
    const prereqMet: string[] = [];
    const missingPrereq: string[] = [];
    if (isRange) prereqMet.push("RANGE_BOUND_AUCTION");
    else missingPrereq.push("range_bound_structure");

    const confirms: string[] = [];
    const contras: string[] = [];
    let score = 46;
    if (regimeTags.includes("RANGE_BOUND")) { score += 20; confirms.push("BALANCED_AUCTION"); }
    if (rangePct != null && (rangePct <= 25 || rangePct >= 75)) {
      score += 12;
      confirms.push(rangePct >= 75 ? "RANGE_UPPER_BOUNDARY" : "RANGE_LOWER_BOUNDARY");
    }
    if (regimeTags.includes("VOLATILITY_COMPRESSION")) { score += 8; confirms.push("COMPRESSION_IN_RANGE"); }
    if (regimeTags.includes("BREAKOUT") || regimeTags.includes("BREAKDOWN")) contras.push("ACTIVE_BOUNDARY_BREAKOUT");

    const dir: "BULLISH" | "BEARISH" | "NEUTRAL" =
      rangePct != null && rangePct <= 22 ? "BULLISH" : rangePct != null && rangePct >= 78 ? "BEARISH" : "NEUTRAL";

    pushScenario({
      scenario_id: "S05",
      name: "RANGE_ROTATION",
      category: "RANGE",
      direction: dir,
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: contras,
      hardInvalidated: regimeTags.includes("BREAKOUT") || regimeTags.includes("BREAKDOWN"),
      invalidation_level: null,
      invalidation_condition: "Sustained expansion close outside dealing range",
      expiry_condition: "Session end or boundary breakout",
      raw_score: score,
      regime_compat: isRange ? 90 : 35,
      linked_blueprint_ids: ["E01", "E04"],
      explanation: isRange
        ? `Range Rotation active (range position=${rangePct ?? "--"}%, trend efficiency=${marketRegime.feature_snapshot.trend_efficiency ?? "--"}).`
        : "Market currently directional or breaking out rather than range-bound.",
    });
  }

  // S06 RANGE_BREAKOUT (no mandatory OB/FVG retest)
  {
    const bo = regimeTags.includes("BREAKOUT") || (input.orHigh != null && lastClose != null && lastClose > input.orHigh);
    const prereqMet = bo ? ["UPSIDE_RANGE_EXIT"] : [];
    const missingPrereq = bo ? [] : ["upside_breakout_close_beyond_range_or_ORH"];
    const confirms: string[] = [];
    const contras: string[] = [];
    let score = 46;
    if (bo) confirms.push("RANGE_HIGH_BREAKOUT");
    if (dispDir === "BULLISH") { score += 18; confirms.push("BULLISH_DISPLACEMENT"); }
    if (p2Val.rvol != null && Number(p2Val.rvol) >= 1.35) { score += 10; confirms.push("VOLUME_EXPANSION"); }
    if (p5.direction === "BULLISH") { score += 10; confirms.push("BULLISH_OI_OR_FLOW"); }
    if (regimeTags.includes("FAILED_BREAKOUT")) contras.push("FAILED_BREAKOUT_REJECTION");

    pushScenario({
      scenario_id: "S06",
      name: "RANGE_BREAKOUT",
      category: "BREAKOUT",
      direction: "BULLISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: contras,
      hardInvalidated: regimeTags.includes("FAILED_BREAKOUT"),
      invalidation_level: input.orHigh ?? protectedLow ?? null,
      invalidation_condition: "Close back inside broken range high / ORH",
      expiry_condition: `${profFor("S06").expiry_bars} bars`,
      raw_score: score,
      regime_compat: bo ? 92 : 30,
      linked_blueprint_ids: ["E03", "F01", "I07"],
      explanation: bo ? "Upside Breakout confirmed by price acceptance above prior boundary (OB/FVG retest optional)." : "No upside range/ORH breakout observed.",
    });
  }

  // S07 RANGE_BREAKDOWN
  {
    const bd = regimeTags.includes("BREAKDOWN") || (input.orLow != null && lastClose != null && lastClose < input.orLow);
    const prereqMet = bd ? ["DOWNSIDE_RANGE_EXIT"] : [];
    const missingPrereq = bd ? [] : ["downside_breakdown_close_below_range_or_ORL"];
    const confirms: string[] = [];
    const contras: string[] = [];
    let score = 46;
    if (bd) confirms.push("RANGE_LOW_BREAKDOWN");
    if (dispDir === "BEARISH") { score += 18; confirms.push("BEARISH_DISPLACEMENT"); }
    if (p2Val.rvol != null && Number(p2Val.rvol) >= 1.35) { score += 10; confirms.push("VOLUME_EXPANSION"); }
    if (p5.direction === "BEARISH") { score += 10; confirms.push("BEARISH_OI_OR_FLOW"); }
    if (regimeTags.includes("FAILED_BREAKDOWN")) contras.push("FAILED_BREAKDOWN_RECLAIM");

    pushScenario({
      scenario_id: "S07",
      name: "RANGE_BREAKDOWN",
      category: "BREAKOUT",
      direction: "BEARISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: contras,
      hardInvalidated: regimeTags.includes("FAILED_BREAKDOWN"),
      invalidation_level: input.orLow ?? protectedHigh ?? null,
      invalidation_condition: "Close back inside broken range low / ORL",
      expiry_condition: `${profFor("S07").expiry_bars} bars`,
      raw_score: score,
      regime_compat: bd ? 92 : 30,
      linked_blueprint_ids: ["E03", "F02", "I07"],
      explanation: bd ? "Downside Breakdown confirmed by price acceptance below prior boundary." : "No downside range/ORL breakdown observed.",
    });
  }

  // S08 FAILED_BULLISH_BREAKOUT
  {
    const fbo = regimeTags.includes("FAILED_BREAKOUT") || bslRejected;
    const prereqMet = fbo ? [regimeTags.includes("FAILED_BREAKOUT") ? "FAILED_BREAKOUT" : "BSL_REJECTION"] : [];
    const missingPrereq = fbo ? [] : ["failed_upside_breakout_or_bsl_rejection"];
    const confirms: string[] = [];
    let score = 48;
    if (regimeTags.includes("FAILED_BREAKOUT")) { score += 18; confirms.push("RANGE_HIGH_TRAP"); }
    if (bslRejected) { score += 12; confirms.push("BSL_WICK_REJECTION"); }
    if (dispDir === "BEARISH" || failedDisp) { score += 12; confirms.push("BEARISH_REJECTION_IMPULSE"); }
    if (hasBearChoch) { score += 12; confirms.push("BEARISH_CHOCH"); }

    pushScenario({
      scenario_id: "S08",
      name: "FAILED_BULLISH_BREAKOUT",
      category: "BREAKOUT",
      direction: "BEARISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: dispDir === "BULLISH" ? ["BULLISH_EXPANSION_PRESENT"] : [],
      hardInvalidated: false,
      invalidation_level: activeBslSweep?.reference_level ?? protectedHigh ?? null,
      invalidation_condition: "Fresh closing breakout above failed trap high",
      expiry_condition: `${profFor("S08").expiry_bars} bars`,
      raw_score: score,
      regime_compat: fbo ? 94 : 25,
      linked_blueprint_ids: ["B02", "E02", "E03"],
      explanation: fbo ? "Failed Bullish Breakout trap detected with price rejecting back inside value/range." : "No failed bullish breakout observed.",
    });
  }

  // S09 FAILED_BEARISH_BREAKDOWN
  {
    const fbd = regimeTags.includes("FAILED_BREAKDOWN") || sslReclaimed;
    const prereqMet = fbd ? [regimeTags.includes("FAILED_BREAKDOWN") ? "FAILED_BREAKDOWN" : "SSL_RECLAIM"] : [];
    const missingPrereq = fbd ? [] : ["failed_downside_breakdown_or_ssl_reclaim"];
    const confirms: string[] = [];
    let score = 48;
    if (regimeTags.includes("FAILED_BREAKDOWN")) { score += 18; confirms.push("RANGE_LOW_TRAP"); }
    if (sslReclaimed) { score += 12; confirms.push("SSL_WICK_RECLAIM"); }
    if (dispDir === "BULLISH") { score += 12; confirms.push("BULLISH_RECLAIM_IMPULSE"); }
    if (hasBullChoch) { score += 12; confirms.push("BULLISH_CHOCH"); }

    pushScenario({
      scenario_id: "S09",
      name: "FAILED_BEARISH_BREAKDOWN",
      category: "BREAKOUT",
      direction: "BULLISH",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: dispDir === "BEARISH" ? ["BEARISH_EXPANSION_PRESENT"] : [],
      hardInvalidated: false,
      invalidation_level: activeSslSweep?.reference_level ?? protectedLow ?? null,
      invalidation_condition: "Fresh closing breakdown below failed trap low",
      expiry_condition: `${profFor("S09").expiry_bars} bars`,
      raw_score: score,
      regime_compat: fbd ? 94 : 25,
      linked_blueprint_ids: ["B01", "E02", "E03"],
      explanation: fbd ? "Failed Bearish Breakdown trap detected with price reclaiming above broken low." : "No failed bearish breakdown observed.",
    });
  }

  // S10 VOLATILITY_EXPANSION (pure volatility regime tag — strictly separated from directional bias)
  {
    const exp = regimeTags.includes("VOLATILITY_EXPANSION") || regimeTags.includes("HIGH_VOLATILITY") || dispDir !== null;
    const prereqMet = exp ? ["ATR_OR_RANGE_EXPANSION"] : [];
    const missingPrereq = exp ? [] : ["atr_expansion_ratio_or_displacement"];
    let score = 46;
    const confirms: string[] = [];
    if (regimeTags.includes("VOLATILITY_EXPANSION")) { score += 22; confirms.push("ATR_EXPANSION_REGIME"); }
    if (dispDir) { score += 18; confirms.push(`EXPANSION_IMPULSE_DETECTED (${dispDir})`); }
    if (p5Val.india_vix != null && Number(p5Val.india_vix) >= 18) { score += 8; confirms.push("ELEVATED_INDIA_VIX"); }

    pushScenario({
      scenario_id: "S10",
      name: "VOLATILITY_EXPANSION",
      category: "VOLATILITY",
      direction: "NEUTRAL",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: regimeTags.includes("VOLATILITY_COMPRESSION") ? ["COMPRESSION_STILL_ACTIVE"] : [],
      hardInvalidated: false,
      invalidation_level: null,
      invalidation_condition: "ATR ratio contracts below 1.0x",
      expiry_condition: `${profFor("S10").expiry_bars} bars`,
      raw_score: score,
      regime_compat: exp ? 88 : 30,
      linked_blueprint_ids: ["F01", "F02", "H10"],
      explanation: exp
        ? `Volatility Expansion regime detected (isolated from directional bias; impulse=${dispDir ?? "NONE"}).`
        : "Volatility currently normal or compressed.",
    });
  }

  // S11 VOLATILITY_COMPRESSION
  {
    const comp = regimeTags.includes("VOLATILITY_COMPRESSION") || regimeTags.includes("LOW_VOLATILITY");
    const prereqMet = comp ? ["VOLATILITY_COMPRESSION"] : [];
    const missingPrereq = comp ? [] : ["atr_compression_below_threshold"];
    let score = 50;
    const confirms: string[] = [];
    if (regimeTags.includes("VOLATILITY_COMPRESSION")) { score += 20; confirms.push("ATR_COMPRESSION"); }
    if (regimeTags.includes("LOW_VOLATILITY")) { score += 12; confirms.push("LOW_REALIZED_VOL_PERCENTILE"); }
    if (regimeTags.includes("RANGE_BOUND")) { score += 10; confirms.push("TIGHT_RANGE_BALANCE"); }

    pushScenario({
      scenario_id: "S11",
      name: "VOLATILITY_COMPRESSION",
      category: "VOLATILITY",
      direction: "NEUTRAL",
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: dispDir !== null ? ["ACTIVE_DISPLACEMENT_BAR"] : [],
      hardInvalidated: regimeTags.includes("VOLATILITY_EXPANSION"),
      invalidation_level: null,
      invalidation_condition: "Expansion breakout >1.25x ATR",
      expiry_condition: "Volatility expansion onset",
      raw_score: score,
      regime_compat: comp ? 90 : 25,
      linked_blueprint_ids: ["H09", "E01"],
      explanation: comp ? "Volatility compression / narrow range coil detected; prepare for breakout/breakdown watch." : "Market not currently compressed.",
    });
  }

  // S12 GAP_CONTINUATION
  {
    const gapUp = regimeTags.includes("GAP_UP");
    const gapDown = regimeTags.includes("GAP_DOWN");
    const hasGap = gapUp || gapDown;
    const gapDir: "BULLISH" | "BEARISH" | "NEUTRAL" = gapUp ? "BULLISH" : gapDown ? "BEARISH" : "NEUTRAL";
    const gapAligned =
      (gapUp && (p1.direction === "BULLISH" || dispDir === "BULLISH" || regimeTags.includes("TRENDING_UP") || regimeTags.includes("BREAKOUT"))) ||
      (gapDown && (p1.direction === "BEARISH" || dispDir === "BEARISH" || regimeTags.includes("TRENDING_DOWN") || regimeTags.includes("BREAKDOWN")));
    const prereqMet = hasGap ? [gapUp ? "SESSION_GAP_UP" : "SESSION_GAP_DOWN"] : [];
    const missingPrereq = hasGap ? [] : ["significant_session_gap"];

    const confirms: string[] = [];
    const contras: string[] = [];
    let score = 44;
    if (gapAligned) { score += 26; confirms.push("GAP_DIRECTION_HOLD"); }
    if (gapUp && dispDir === "BEARISH") contras.push("GAP_UP_FADING_LOWER");
    if (gapDown && dispDir === "BULLISH") contras.push("GAP_DOWN_RECOVERING_HIGHER");

    pushScenario({
      scenario_id: "S12",
      name: "GAP_CONTINUATION",
      category: "GAP",
      direction: gapDir,
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: confirms,
      missing_optional: [],
      contradictions: contras,
      hardInvalidated: false,
      invalidation_level: null,
      invalidation_condition: "Full gap fill & opposite close through prior session close",
      expiry_condition: "Current session close",
      raw_score: score,
      regime_compat: hasGap && gapAligned ? 90 : hasGap ? 58 : 20,
      linked_blueprint_ids: ["I06", "A01", "A02"],
      explanation: hasGap
        ? `Session ${gapUp ? "Gap-Up" : "Gap-Down"} continuation evaluated (${marketRegime.feature_snapshot.gap_points ?? "--"} pts).`
        : "No meaningful opening session gap present.",
    });
  }

  // S13 GAP_REVERSAL
  {
    const gapUp = regimeTags.includes("GAP_UP");
    const gapDown = regimeTags.includes("GAP_DOWN");
    const hasGap = gapUp || gapDown;
    const revDir: "BULLISH" | "BEARISH" | "NEUTRAL" = gapUp ? "BEARISH" : gapDown ? "BULLISH" : "NEUTRAL";
    const gapOpposingShift =
      (gapUp && (hasBearChoch || bslRejected || dispDir === "BEARISH")) ||
      (gapDown && (hasBullChoch || sslReclaimed || dispDir === "BULLISH"));
    const prereqMet = hasGap && gapOpposingShift ? ["SESSION_GAP_WITH_OPPOSING_REVERSAL"] : [];
    const missingPrereq = !hasGap ? ["significant_session_gap"] : !gapOpposingShift ? ["opposing_structure_shift_against_gap"] : [];

    pushScenario({
      scenario_id: "S13",
      name: "GAP_REVERSAL",
      category: "GAP",
      direction: revDir,
      prerequisites_met: prereqMet,
      missing_prerequisites: missingPrereq,
      confirmations: gapOpposingShift ? ["OPPOSING_SHIFT_TOWARD_GAP_FILL"] : [],
      missing_optional: [],
      contradictions: [],
      hardInvalidated: false,
      invalidation_level: null,
      invalidation_condition: "Breakout beyond opening gap extreme",
      expiry_condition: "Gap fill completion or session end",
      raw_score: gapOpposingShift ? 72 : 30,
      regime_compat: gapOpposingShift ? 85 : 25,
      linked_blueprint_ids: ["I06", "C01", "C02"],
      explanation: prereqMet.length
        ? "Gap fade / reversal shift observed against opening gap direction."
        : "Gap reversal requires both opening gap and opposing rejection/CHoCH shift.",
    });
  }

  // S14 AUCTION_FAILURE
  {
    const vah = typeof p4Val.vah === "number" ? p4Val.vah : null;
    const val = typeof p4Val.val === "number" ? p4Val.val : null;
    const boundHigh = vah ?? input.ibHigh ?? null;
    const boundLow = val ?? input.ibLow ?? null;
    const hasBounds = boundHigh !== null && boundLow !== null && boundHigh > boundLow;
    const failedUp = regimeTags.includes("FAILED_BREAKOUT") && hasBounds;
    const failedDn = regimeTags.includes("FAILED_BREAKDOWN") && hasBounds;
    const auctFail = failedUp || failedDn;

    pushScenario({
      scenario_id: "S14",
      name: "AUCTION_FAILURE",
      category: "AUCTION",
      direction: failedUp ? "BEARISH" : failedDn ? "BULLISH" : "NEUTRAL",
      prerequisites_met: hasBounds && auctFail ? ["VALUE_AREA_OR_IB_FAILED_AUCTION"] : hasBounds ? ["AUCTION_BOUNDS_ACTIVE"] : [],
      missing_prerequisites: !hasBounds ? ["value_area_or_initial_balance_bounds"] : !auctFail ? ["failed_auction_rejection_beyond_VAH_VAL_or_IB"] : [],
      confirmations: auctFail ? [failedUp ? "VAH_OR_IBH_REJECTION" : "VAL_OR_IBL_RECLAIM"] : [],
      missing_optional: vah == null ? ["futures_volume_profile_VAH_VAL"] : [],
      contradictions: [],
      hardInvalidated: false,
      invalidation_level: failedUp ? boundHigh : failedDn ? boundLow : null,
      invalidation_condition: "Acceptance outside Value Area / IB",
      expiry_condition: "Session end",
      raw_score: auctFail ? 70 : 25,
      regime_compat: auctFail ? 88 : 25,
      linked_blueprint_ids: ["E02", "E05", "E06"],
      explanation: !hasBounds
        ? "Value Area & Initial Balance bounds unavailable (scoped to S14 only)."
        : auctFail
        ? `Auction failure detected (${failedUp ? "Upper" : "Lower"} extension rejected back inside value).`
        : "No Value Area / IB auction failure active.",
    });
  }

  // S15 NO_CLEAR_SCENARIO
  const anyStrong = results.some(
    (r) => r.status === "CONFIRMED_AS_RESEARCH" || r.status === "CANDIDATE" || r.status === "DATA_WARNING"
  );
  results.push({
    scenario_id: "S15",
    name: "NO_CLEAR_SCENARIO",
    category: "NONE",
    status: hardDataBlock ? "BLOCKED" : !anyStrong ? "CONFIRMED_AS_RESEARCH" : "NO_VALID_SIGNAL",
    direction: "NEUTRAL",
    evidence_score: !anyStrong && !hardDataBlock ? 75 : 10,
    ranking_score: !anyStrong && !hardDataBlock ? 60 : 5,
    calibrated_probability_if_validated: null,
    calibration_status: "UNKNOWN",
    sample_size: 0,
    prerequisites_met: !anyStrong ? ["NO_QUALIFYING_DIRECTIONAL_OR_RANGE_SCENARIO"] : [],
    missing_prerequisites: [],
    confirmations: !anyStrong ? ["HONEST_ABSTENTION_PRESERVED"] : [],
    missing_optional_evidence: [],
    contradictions: anyStrong ? ["ACTIVE_COMPETING_SCENARIOS_EXIST"] : [],
    invalidation_level: null,
    invalidation_condition: "Any S01-S14 scenario reaches CANDIDATE/CONFIRMED_AS_RESEARCH",
    expiry_condition: "Next closed bar evaluation",
    blockers: buildGlobalIntegrityBlock("S15"),
    warnings: [],
    explanation: hardDataBlock
      ? "Blocked by core OHLC data integrity error."
      : !anyStrong
      ? "No scenario reached sufficient multi-factor evidence; abstaining rather than forcing BUY/SELL."
      : "Standby — one or more concrete S01-S14 scenarios are currently active.",
    linked_blueprint_ids: ["J03"],
    regime_compatibility_score: !anyStrong ? 85 : 15,
    policy_result: {
      policy_version: "1.1.0",
      threshold_required: 0,
      effective_threshold: 0,
      groups_applicable: 0,
      groups_passed: 0,
      groups_contradicted: 0,
      missing_groups_count: 0,
      missing_groups: [],
      contradicted_groups: [],
      not_applicable_groups: [],
      no_trade_reason: !anyStrong && !hardDataBlock ? null : "ABSTENTION_STANDBY",
      mandatory_met: true,
      p6_integrity_passed: !hardDataBlock,
      passed: !anyStrong && !hardDataBlock,
      summary: !anyStrong ? "Abstention sentinel active" : "Standby",
    },
    regime_only: true,
  });

  return results;
}
