import type {
  AdaptiveScenarioEvaluation,
  TradePlanEntryMethodology,
  TradePlanMathValidation,
  TradePlanStopBasis,
  TradePlanTargetDetail,
  ValidatedTradePlan,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function roundToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || !Number.isFinite(tickSize) || tickSize <= 0) return round2(price);
  return round2(Math.round(price / tickSize) * tickSize);
}

export function inferTickSize(assetClass: string, instrument?: string, explicitTick?: number | null): number {
  if (explicitTick != null && Number.isFinite(explicitTick) && explicitTick > 0) {
    return explicitTick;
  }
  const ac = String(assetClass || "").toUpperCase();
  const inst = String(instrument || "").toUpperCase();
  if (ac === "COMMODITY") {
    if (inst.includes("NATURALGAS")) return 0.1;
    if (inst.includes("SILVER")) return 1;
    if (inst.includes("GOLD") || inst.includes("CRUDEOIL") || inst.includes("COPPER")) return 1;
    return 0.05;
  }
  return 0.05;
}

export function inferEntryMethodology(scenario: AdaptiveScenarioEvaluation): TradePlanEntryMethodology {
  const id = scenario.scenario_id;
  if (id === "S08" || id === "S09" || id === "S14") return "FAILED_BREAKOUT_REVERSAL";
  if (id === "S06" || id === "S07") return "BREAKOUT_RETEST";
  if (id === "S01" || id === "S02" || id === "S13") return "RECLAIM_CONFIRMATION";
  if (id === "S05") return "RANGE_BOUND_MEAN_REVERT";
  if (id === "S03" || id === "S04" || id === "S10" || id === "S12") return "BREAKOUT_RETEST";
  return "CLOSE_CONFIRMATION";
}

export function inferStopBasis(scenario: AdaptiveScenarioEvaluation, usedAtrFallback: boolean): TradePlanStopBasis {
  if (usedAtrFallback) return "ATR_FALLBACK";
  const cond = String(scenario.invalidation_condition || "").toUpperCase();
  if (cond.includes("SWEEP") || cond.includes("SSL") || cond.includes("BSL")) return "SWEEP_EXTREME";
  if (cond.includes("RANGE") || cond.includes("ORH") || cond.includes("ORL")) return "RANGE_BOUNDARY";
  if (cond.includes("HL") || cond.includes("LH") || cond.includes("STRUCTURE")) return "STRUCTURE_PROTECTED";
  return "SWING_INVALIDATION";
}

export interface BuildTradePlanInput {
  instrument: string;
  assetClass: string;
  scenario: AdaptiveScenarioEvaluation;
  entryReferencePrice: number | null;
  atr20: number | null;
  tickSize?: number | null;
  lotSize?: number | null;
  capital?: number;
  riskPercent?: number;
  estimatedCostPerLot?: number;
  slippagePoints?: number;
  spreadPoints?: number;
  minRr?: number;
  maxNotionalAmount?: number | null;
  maxLiquidityUnits?: number | null;
  structuralTargets?: number[] | null;
}

/**
 * Independently re-validates every arithmetic, tick-alignment, directional-ordering,
 * R:R, and sizing invariant on a candidate trade plan before it may be emitted as valid.
 */
export function validateTradePlanMath(plan: ValidatedTradePlan): TradePlanMathValidation {
  const reasons: string[] = [];
  const tick = plan.tick_size;

  const isTickAligned = (val: number): boolean => {
    if (!Number.isFinite(val) || !Number.isFinite(tick) || tick <= 0) return false;
    const steps = val / tick;
    return Math.abs(steps - Math.round(steps)) < 1e-3;
  };

  const positiveInputs =
    Number.isFinite(plan.planned_entry) &&
    plan.planned_entry > 0 &&
    Number.isFinite(plan.stop_loss) &&
    plan.stop_loss > 0 &&
    Number.isFinite(tick) &&
    tick > 0 &&
    Number.isFinite(plan.actual_risk) &&
    plan.actual_risk > 0;
  if (!positiveInputs) {
    reasons.push("NON_POSITIVE_ENTRY_SL_TICK_OR_RISK");
  }

  const tickAlignmentOk =
    isTickAligned(plan.planned_entry) &&
    isTickAligned(plan.stop_loss) &&
    plan.targets.every((t) => isTickAligned(t.target_price));
  if (!tickAlignmentOk) {
    reasons.push("PRICE_NOT_ALIGNED_TO_TICK_SIZE");
  }

  let directionalOrderOk = true;
  if (plan.direction === "LONG") {
    if (!(plan.stop_loss < plan.planned_entry)) directionalOrderOk = false;
    let prev = plan.planned_entry;
    for (const t of plan.targets) {
      if (!(t.target_price > prev)) {
        directionalOrderOk = false;
        break;
      }
      prev = t.target_price;
    }
  } else {
    if (!(plan.stop_loss > plan.planned_entry)) directionalOrderOk = false;
    let prev = plan.planned_entry;
    for (const t of plan.targets) {
      if (!(t.target_price < prev)) {
        directionalOrderOk = false;
        break;
      }
      prev = t.target_price;
    }
  }
  if (!directionalOrderOk) {
    reasons.push("DIRECTIONAL_LEVEL_ORDER_INVALID");
  }

  const recomputedRawRisk = round2(Math.abs(plan.planned_entry - plan.stop_loss));
  const rawRiskMatches = Math.abs(recomputedRawRisk - plan.raw_risk) <= Math.max(0.02, tick);
  if (!rawRiskMatches) {
    reasons.push(`RAW_RISK_MISMATCH (expected=${recomputedRawRisk}, got=${plan.raw_risk})`);
  }

  const recomputedActualRisk = round2(recomputedRawRisk + Math.max(0, plan.slippage_buffer));
  const actualRiskMatches = Math.abs(recomputedActualRisk - plan.actual_risk) <= Math.max(0.02, tick);
  if (!actualRiskMatches) {
    reasons.push(`ACTUAL_RISK_MISMATCH (expected=${recomputedActualRisk}, got=${plan.actual_risk})`);
  }

  let targetsRrValid = plan.targets.length > 0;
  for (const t of plan.targets) {
    const reward = Math.abs(t.target_price - plan.planned_entry);
    const expectedR = recomputedActualRisk > 0 ? round2(reward / recomputedActualRisk) : 0;
    if (Math.abs(expectedR - t.actual_r_multiple) > 0.1 || expectedR <= 0) {
      targetsRrValid = false;
      reasons.push(`TARGET_${t.label}_R_MISMATCH (expected=${expectedR}, got=${t.actual_r_multiple})`);
    }
  }
  if (plan.targets.length > 0 && plan.targets[0].actual_r_multiple < plan.min_rr_required) {
    targetsRrValid = false;
    reasons.push(
      `TP1_BELOW_MIN_RR (${plan.targets[0].actual_r_multiple} < ${plan.min_rr_required})`
    );
  }

  const lotSize = Math.max(1, Math.round(plan.lot_size || 1));
  const quantityLotOk = Number.isInteger(plan.quantity) && plan.quantity >= 0 && plan.quantity % lotSize === 0;
  if (!quantityLotOk) {
    reasons.push(`QUANTITY_NOT_LOT_ALIGNED (qty=${plan.quantity}, lot=${lotSize})`);
  }

  const riskBudgetTolerance = Math.max(plan.actual_risk * lotSize, plan.allowed_risk_amount * 0.05) + 1;
  const riskBudgetOk =
    plan.quantity * recomputedActualRisk <= plan.allowed_risk_amount + riskBudgetTolerance ||
    plan.quantity === 0;
  if (!riskBudgetOk) {
    reasons.push(
      `MAX_RISK_BUDGET_EXCEEDED (pos_risk=${round2(plan.quantity * recomputedActualRisk)}, allowed=${plan.allowed_risk_amount})`
    );
  }

  return {
    passed: reasons.length === 0,
    checks: {
      positive_prices_and_risk: positiveInputs,
      tick_alignment_ok: tickAlignmentOk,
      directional_order_ok: directionalOrderOk,
      raw_risk_matches: rawRiskMatches,
      actual_risk_matches: actualRiskMatches,
      targets_rr_valid: targetsRrValid,
      quantity_lot_ok: quantityLotOk,
      risk_budget_ok: riskBudgetOk,
    },
    rejection_reasons: reasons,
  };
}

export function buildValidatedTradePlan(input: BuildTradePlanInput): ValidatedTradePlan | null {
  const { scenario } = input;
  if (scenario.direction !== "BULLISH" && scenario.direction !== "BEARISH") {
    return null;
  }
  if (input.entryReferencePrice == null || !Number.isFinite(input.entryReferencePrice) || input.entryReferencePrice <= 0) {
    return null;
  }

  const tickSize = inferTickSize(input.assetClass, input.instrument, input.tickSize);
  const direction: "LONG" | "SHORT" = scenario.direction === "BULLISH" ? "LONG" : "SHORT";
  const sign = direction === "LONG" ? 1 : -1;

  const plannedEntry = roundToTick(input.entryReferencePrice, tickSize);
  let stopLoss: number;
  let usedAtrFallback = false;

  const inv = scenario.invalidation_level;
  const validDirectionalInv =
    inv != null &&
    Number.isFinite(inv) &&
    inv > 0 &&
    ((direction === "LONG" && inv < plannedEntry - tickSize) ||
      (direction === "SHORT" && inv > plannedEntry + tickSize));

  if (validDirectionalInv && inv != null) {
    stopLoss = roundToTick(inv, tickSize);
  } else if (input.atr20 != null && Number.isFinite(input.atr20) && input.atr20 > 0) {
    usedAtrFallback = true;
    const dist = Math.max(tickSize * 2, input.atr20 * 1.3);
    stopLoss = roundToTick(plannedEntry - sign * dist, tickSize);
  } else {
    usedAtrFallback = true;
    const dist = Math.max(tickSize * 4, plannedEntry * 0.004);
    stopLoss = roundToTick(plannedEntry - sign * dist, tickSize);
  }

  if (direction === "LONG" && stopLoss >= plannedEntry) {
    stopLoss = roundToTick(plannedEntry - tickSize * 2, tickSize);
  } else if (direction === "SHORT" && stopLoss <= plannedEntry) {
    stopLoss = roundToTick(plannedEntry + tickSize * 2, tickSize);
  }

  const rawRisk = round2(Math.abs(plannedEntry - stopLoss));
  const slippagePts = Math.max(0, Number(input.slippagePoints ?? 0));
  const spreadPts = Math.max(0, Number(input.spreadPoints ?? 0));
  const slippageBuffer = round2(slippagePts + spreadPts * 0.5);
  const actualRisk = round2(rawRisk + slippageBuffer);
  const minRr = Math.max(1.0, Number(input.minRr ?? 1.4));

  const targetMultiples = [
    { label: "TP1" as const, mult: Math.max(1.5, minRr) },
    { label: "TP2" as const, mult: Math.max(2.2, minRr + 0.6) },
    { label: "TP3" as const, mult: Math.max(3.0, minRr + 1.4) },
  ];

  const targets: TradePlanTargetDetail[] = [];
  let prevTarget = plannedEntry;
  for (let i = 0; i < targetMultiples.length; i++) {
    const m = targetMultiples[i];
    const structCandidate = input.structuralTargets?.[i];
    let candidatePrice = roundToTick(plannedEntry + sign * actualRisk * m.mult, tickSize);
    if (
      structCandidate != null &&
      Number.isFinite(structCandidate) &&
      ((direction === "LONG" && structCandidate > prevTarget) ||
        (direction === "SHORT" && structCandidate < prevTarget))
    ) {
      const structTick = roundToTick(structCandidate, tickSize);
      const structR = actualRisk > 0 ? Math.abs(structTick - plannedEntry) / actualRisk : 0;
      if (structR >= minRr) {
        candidatePrice = structTick;
      }
    }
    // Enforce strictly monotonic spacing beyond prior target
    if (direction === "LONG" && candidatePrice <= prevTarget) {
      candidatePrice = roundToTick(prevTarget + tickSize * 2, tickSize);
    } else if (direction === "SHORT" && candidatePrice >= prevTarget) {
      candidatePrice = roundToTick(prevTarget - tickSize * 2, tickSize);
    }
    if (i === 0 && actualRisk > 0) {
      let guard = 0;
      while (round2(Math.abs(candidatePrice - plannedEntry) / actualRisk) < minRr && guard < 10) {
        candidatePrice = roundToTick(candidatePrice + sign * tickSize, tickSize);
        guard++;
      }
    }
    prevTarget = candidatePrice;
    const rewardPts = round2(Math.abs(candidatePrice - plannedEntry));
    const actualR = actualRisk > 0 ? round2(rewardPts / actualRisk) : 0;
    targets.push({
      label: m.label,
      target_price: candidatePrice,
      reward_points: rewardPts,
      actual_r_multiple: actualR,
      basis: structCandidate != null ? "STRUCTURAL_EXTENSION" : "FIXED_R_MULTIPLE",
    });
  }

  const capital = Math.max(0, Number(input.capital ?? 500000));
  const riskPercent = Math.max(0.05, Number(input.riskPercent ?? 0.5));
  const estimatedCostPerLot = Math.max(0, Number(input.estimatedCostPerLot ?? 40));
  const lotSize = Math.max(1, Math.round(Number(input.lotSize ?? 1)));
  const allowedRiskAmount = round2(capital * (riskPercent / 100));

  let rawUnits = actualRisk > 0 ? Math.floor(allowedRiskAmount / actualRisk) : 0;
  if (input.maxNotionalAmount != null && input.maxNotionalAmount > 0 && plannedEntry > 0) {
    rawUnits = Math.min(rawUnits, Math.floor(input.maxNotionalAmount / plannedEntry));
  }
  if (input.maxLiquidityUnits != null && input.maxLiquidityUnits >= 0) {
    rawUnits = Math.min(rawUnits, Math.floor(input.maxLiquidityUnits));
  }

  const lots = Math.max(0, Math.floor(rawUnits / lotSize));
  const quantity = lots * lotSize;
  const notionalValue = round2(quantity * plannedEntry);
  const estimatedCharges = round2(Math.max(1, lots) * estimatedCostPerLot);
  const maxLossAmount = round2(quantity * actualRisk + (quantity > 0 ? estimatedCharges : 0));

  const draft: ValidatedTradePlan = {
    instrument: input.instrument,
    asset_class: input.assetClass,
    scenario_id: scenario.scenario_id,
    direction,
    entry_methodology: inferEntryMethodology(scenario),
    stop_basis: inferStopBasis(scenario, usedAtrFallback),
    planned_entry: plannedEntry,
    stop_loss: stopLoss,
    tick_size: tickSize,
    raw_risk: rawRisk,
    slippage_buffer: slippageBuffer,
    actual_risk: actualRisk,
    targets,
    min_rr_required: round2(minRr),
    risk_reward_tp1: targets[0]?.actual_r_multiple ?? 0,
    risk_reward_tp2: targets[1]?.actual_r_multiple ?? 0,
    lot_size: lotSize,
    lots,
    quantity,
    capital,
    risk_percent: riskPercent,
    allowed_risk_amount: allowedRiskAmount,
    max_loss_amount: maxLossAmount,
    notional_value: notionalValue,
    estimated_charges: estimatedCharges,
    status: "VALIDATED",
    validation: {
      passed: true,
      checks: {
        positive_prices_and_risk: true,
        tick_alignment_ok: true,
        directional_order_ok: true,
        raw_risk_matches: true,
        actual_risk_matches: true,
        targets_rr_valid: true,
        quantity_lot_ok: true,
        risk_budget_ok: true,
      },
      rejection_reasons: [],
    },
  };

  const validation = validateTradePlanMath(draft);
  draft.validation = validation;
  draft.status = validation.passed ? "VALIDATED" : "MATH_REJECTED";
  return draft;
}
