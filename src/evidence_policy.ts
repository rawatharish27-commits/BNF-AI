import type {
  AdaptiveScenarioId,
  EvidenceModuleOutput,
  ScopedDataContract,
} from "./types.js";

export type EvidenceGroupId =
  | "E1_STRUCTURE_LIQUIDITY"
  | "E2_DISPLACEMENT_MOMENTUM"
  | "E3_ZONE_REACTION"
  | "E4_HTF_AUCTION"
  | "E5_DERIVATIVES_FLOW";

export interface ScenarioEvidencePolicy {
  scenario_id: AdaptiveScenarioId;
  applicable_groups: EvidenceGroupId[];
  mandatory_groups: EvidenceGroupId[];
  min_affirmative_groups: number;
  neutral_regime_only: boolean;
  policy_note: string;
}

export interface EvidenceGroupEvaluation {
  group_id: EvidenceGroupId;
  module_id: "P1" | "P2" | "P3" | "P4" | "P5";
  state: "PASS" | "NEUTRAL" | "FAIL_CONTRADICTION" | "MISSING" | "NOT_APPLICABLE";
  direction: EvidenceModuleOutput["direction"];
  detail: string;
}

export interface ScenarioPolicyEvaluation {
  policy_version: string;
  threshold_required: number;
  effective_threshold: number;
  required_groups: EvidenceGroupId[];
  applicable_groups: EvidenceGroupId[];
  not_applicable_groups: EvidenceGroupId[];
  passed_groups: EvidenceGroupId[];
  failed_groups: EvidenceGroupId[];
  contradicted_groups: EvidenceGroupId[];
  missing_groups: EvidenceGroupId[];
  missing_groups_count: number;
  groups_applicable: number;
  groups_passed: number;
  groups_contradicted: number;
  mandatory_met: boolean;
  p6_integrity_passed: boolean;
  policy_exception_applied: string | null;
  no_trade_reason: string | null;
  passed: boolean;
  group_results: EvidenceGroupEvaluation[];
  summary: string;
}

export const SCENARIO_EVIDENCE_POLICIES: Record<AdaptiveScenarioId, ScenarioEvidencePolicy> = {
  S01: {
    scenario_id: "S01",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 3,
    neutral_regime_only: false,
    policy_note: "Bullish Reversal requires SSL/CHoCH trigger (E1) + 3-of-5 affirmative evidence groups (SPOT omits E5 while preserving the strict 3-group affirmative bar).",
  },
  S02: {
    scenario_id: "S02",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 3,
    neutral_regime_only: false,
    policy_note: "Bearish Reversal requires BSL/CHoCH trigger (E1) + 3-of-5 affirmative evidence groups.",
  },
  S03: {
    scenario_id: "S03",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 3,
    neutral_regime_only: false,
    policy_note: "Bullish Continuation requires HH/HL/BOS (E1) without requiring sweep or FVG.",
  },
  S04: {
    scenario_id: "S04",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 3,
    neutral_regime_only: false,
    policy_note: "Bearish Continuation requires LH/LL/BOS (E1) without requiring sweep or FVG.",
  },
  S05: {
    scenario_id: "S05",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: [],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Range Rotation operates on balanced value bounds without requiring trend displacement.",
  },
  S06: {
    scenario_id: "S06",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E2_DISPLACEMENT_MOMENTUM"],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Range Breakout accepts range expansion without mandatory OB/FVG retest.",
  },
  S07: {
    scenario_id: "S07",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E2_DISPLACEMENT_MOMENTUM"],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Range Breakdown accepts downside range break + expansion without mandatory OB/FVG retest.",
  },
  S08: {
    scenario_id: "S08",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Failed Bullish Breakout requires trap/BSL rejection without requiring full HTF alignment.",
  },
  S09: {
    scenario_id: "S09",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Failed Bearish Breakdown requires trap/SSL reclaim without requiring full HTF alignment.",
  },
  S10: {
    scenario_id: "S10",
    applicable_groups: ["E2_DISPLACEMENT_MOMENTUM", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E2_DISPLACEMENT_MOMENTUM"],
    min_affirmative_groups: 1,
    neutral_regime_only: true,
    policy_note: "Volatility Expansion is a pure volatility regime tag (NEUTRAL bias), isolated from directional setups.",
  },
  S11: {
    scenario_id: "S11",
    applicable_groups: ["E2_DISPLACEMENT_MOMENTUM", "E4_HTF_AUCTION"],
    mandatory_groups: [],
    min_affirmative_groups: 1,
    neutral_regime_only: true,
    policy_note: "Volatility Compression is a pure volatility regime tag (NEUTRAL bias).",
  },
  S12: {
    scenario_id: "S12",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E4_HTF_AUCTION"],
    mandatory_groups: [],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Gap Continuation evaluates session open hold against structure/displacement.",
  },
  S13: {
    scenario_id: "S13",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E2_DISPLACEMENT_MOMENTUM", "E3_ZONE_REACTION", "E4_HTF_AUCTION"],
    mandatory_groups: ["E1_STRUCTURE_LIQUIDITY"],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Gap Reversal requires opposing CHoCH/rejection shift against opening gap.",
  },
  S14: {
    scenario_id: "S14",
    applicable_groups: ["E1_STRUCTURE_LIQUIDITY", "E4_HTF_AUCTION", "E5_DERIVATIVES_FLOW"],
    mandatory_groups: ["E4_HTF_AUCTION"],
    min_affirmative_groups: 2,
    neutral_regime_only: false,
    policy_note: "Auction Failure requires Value Area or IB boundary rejection back inside value.",
  },
  S15: {
    scenario_id: "S15",
    applicable_groups: [],
    mandatory_groups: [],
    min_affirmative_groups: 0,
    neutral_regime_only: true,
    policy_note: "Abstention sentinel when no scenario passes multi-group threshold.",
  },
};

const GROUP_TO_MODULE: Record<EvidenceGroupId, "P1" | "P2" | "P3" | "P4" | "P5"> = {
  E1_STRUCTURE_LIQUIDITY: "P1",
  E2_DISPLACEMENT_MOMENTUM: "P2",
  E3_ZONE_REACTION: "P3",
  E4_HTF_AUCTION: "P4",
  E5_DERIVATIVES_FLOW: "P5",
};

export function evaluateScenarioEvidencePolicy(params: {
  scenarioId: AdaptiveScenarioId;
  targetDirection: "BULLISH" | "BEARISH" | "NEUTRAL";
  modules: EvidenceModuleOutput[];
  dataContract: ScopedDataContract;
  overrideMinAffirmative?: number;
}): ScenarioPolicyEvaluation {
  const policy = SCENARIO_EVIDENCE_POLICIES[params.scenarioId];
  const modMap = new Map(params.modules.map((m) => [m.id, m]));
  const p6 = modMap.get("P6");
  const p6Ok =
    params.dataContract.ohlc_valid &&
    params.dataContract.timestamps_monotonic &&
    params.dataContract.overall_status !== "INVALID" &&
    (!p6 || p6.status !== "INVALID");

  const groupResults: EvidenceGroupEvaluation[] = [];
  let groupsApplicable = 0;
  let groupsPassed = 0;
  let groupsContradicted = 0;
  let mandatoryMet = true;

  for (const gId of policy.applicable_groups) {
    const modId = GROUP_TO_MODULE[gId];
    const mod = modMap.get(modId);
    if (mod?.status === "NOT_SUPPORTED") {
      groupResults.push({
        group_id: gId,
        module_id: modId,
        state: "NOT_APPLICABLE",
        direction: mod.direction ?? "UNKNOWN",
        detail: mod.missing_data_reason || `${modId} explicitly not supported on this instrument`,
      });
      if (policy.mandatory_groups.includes(gId)) {
        mandatoryMet = false;
      }
      continue;
    }

    // Missing (UNKNOWN or omitted) groups stay applicable so missing data never shrinks applicable pool or weakens policy
    groupsApplicable++;

    if (!mod || mod.status === "UNKNOWN") {
      groupResults.push({
        group_id: gId,
        module_id: modId,
        state: "MISSING",
        direction: "UNKNOWN",
        detail: mod?.missing_data_reason || `${modId} unavailable`,
      });
      if (policy.mandatory_groups.includes(gId)) mandatoryMet = false;
      continue;
    }

    let state: EvidenceGroupEvaluation["state"] = "NEUTRAL";
    const alignedMinScore = modId === "P5" ? 35 : 45;
    if (policy.neutral_regime_only || params.targetDirection === "NEUTRAL") {
      if (mod.score >= 55) state = "PASS";
      else if (mod.contradictory_evidence?.length) state = "FAIL_CONTRADICTION";
    } else if (mod.direction === params.targetDirection && mod.score >= alignedMinScore) {
      state = "PASS";
    } else if (
      mod.direction !== "NEUTRAL" &&
      mod.direction !== "UNKNOWN" &&
      mod.direction !== "MIXED" &&
      mod.direction !== params.targetDirection &&
      mod.score >= 55
    ) {
      state = "FAIL_CONTRADICTION";
    } else if (mod.direction === "MIXED" && mod.contradictory_evidence?.length) {
      state = "FAIL_CONTRADICTION";
    }

    if (state === "PASS") groupsPassed++;
    if (state === "FAIL_CONTRADICTION") groupsContradicted++;
    if (policy.mandatory_groups.includes(gId) && state !== "PASS") {
      if (!(params.targetDirection === "NEUTRAL" && mod.score >= 50)) {
        mandatoryMet = false;
      }
    }

    groupResults.push({
      group_id: gId,
      module_id: modId,
      state,
      direction: mod.direction,
      detail: mod.reasons[0] || `${modId} score=${mod.score}`,
    });
  }

  const targetReq = params.overrideMinAffirmative ?? policy.min_affirmative_groups;
  // Phase 1 Fix: Never silently lower effectiveThreshold when groupsApplicable <= 3 or market data is missing
  const effectiveThreshold = targetReq;
  const notApplicableGroups = groupResults
    .filter((g) => g.state === "NOT_APPLICABLE")
    .map((g) => g.group_id);
  const missingGroups = groupResults
    .filter((g) => g.state === "MISSING")
    .map((g) => g.group_id);

  const hasApplicableOrSentinel = policy.applicable_groups.length === 0 || groupsApplicable > 0;
  const passed =
    p6Ok &&
    hasApplicableOrSentinel &&
    mandatoryMet &&
    groupsPassed >= effectiveThreshold &&
    groupsContradicted === 0;

  let noTradeReason: string | null = null;
  if (!passed) {
    if (!p6Ok) noTradeReason = "NO_TRADE_P6_INTEGRITY_BLOCKED";
    else if (!hasApplicableOrSentinel) noTradeReason = "NO_TRADE_NO_USABLE_EVIDENCE";
    else if (groupsContradicted > 0) noTradeReason = "NO_TRADE_CONTRADICTORY_EVIDENCE";
    else if (!mandatoryMet) noTradeReason = "NO_TRADE_MANDATORY_GROUP_BLOCKED";
    else noTradeReason = `NO_TRADE_INSUFFICIENT_EVIDENCE (${groupsPassed}/${effectiveThreshold})`;
  }

  return {
    policy_version: "1.1.0",
    threshold_required: targetReq,
    effective_threshold: effectiveThreshold,
    required_groups: [...policy.mandatory_groups],
    applicable_groups: groupResults.filter((g) => g.state !== "NOT_APPLICABLE").map((g) => g.group_id),
    not_applicable_groups: notApplicableGroups,
    passed_groups: groupResults.filter((g) => g.state === "PASS").map((g) => g.group_id),
    failed_groups: groupResults.filter((g) => g.state === "NEUTRAL").map((g) => g.group_id),
    contradicted_groups: groupResults.filter((g) => g.state === "FAIL_CONTRADICTION").map((g) => g.group_id),
    missing_groups: missingGroups,
    missing_groups_count: missingGroups.length,
    groups_applicable: groupsApplicable,
    groups_passed: groupsPassed,
    groups_contradicted: groupsContradicted,
    mandatory_met: mandatoryMet,
    p6_integrity_passed: p6Ok,
    policy_exception_applied: notApplicableGroups.length
      ? `EXPLICIT_NOT_SUPPORTED_GROUPS_EXCLUDED:${notApplicableGroups.join(",")}`
      : null,
    no_trade_reason: noTradeReason,
    passed,
    group_results: groupResults,
    summary: `${groupsPassed}/${groupsApplicable} evidence groups aligned (req >=${effectiveThreshold}, contradicted=${groupsContradicted}, P6=${p6Ok ? "PASS" : "BLOCKED"})`,
  };
}
