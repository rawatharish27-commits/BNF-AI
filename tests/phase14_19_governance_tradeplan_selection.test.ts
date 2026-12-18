import assert from "node:assert/strict";
import test from "node:test";
import { runCandidateSelectionLayer, validateAssetResearchPath } from "../src/candidate_selection.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import { buildValidatedTradePlan, validateTradePlanMath } from "../src/trade_plan.js";
import type { AdaptiveScenarioEvaluation, RawRow } from "../src/types.js";

function makeBullTrendBars(count = 60, instrument = "NIFTY-FUT", assetClass: "FUTURES" | "SPOT" | "COMMODITY" = "FUTURES"): RawRow[] {
  const startMs = Date.now() - count * 5 * 60_000;
  const bars: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const base = 24400 + i * 5 + Math.sin(i / 2) * 3;
    const o = Math.round(base * 100) / 100;
    const c = Math.round((base + 6) * 100) / 100;
    bars.push({
      instrument,
      asset_class: assetClass,
      timestamp: new Date(startMs + i * 5 * 60_000).toISOString(),
      open: o,
      high: Math.round((Math.max(o, c) + 8) * 100) / 100,
      low: Math.round((Math.min(o, c) - 6) * 100) / 100,
      close: c,
      volume: assetClass === "SPOT" ? null : 18000 + i * 200,
      oi: assetClass === "SPOT" ? null : 500000 + i * 1500,
    });
  }
  return bars;
}

test("Phase 16 & 17: 12-stage decision_trace, canonical research_decision, and independent trade-plan math validation", () => {
  const bars = makeBullTrendBars(65, "NIFTY-FUT", "FUTURES");
  const report = runAdaptiveDecisionEngine({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    mtfRows: [],
    marketState: "OPEN",
    configVersion: "2.6.0-test",
    isExpired: false,
    tickSize: 0.05,
    lotSize: 75,
    capital: 500000,
    riskPercent: 0.5,
  });

  assert.ok(report.decision_trace && report.decision_trace.length === 12, "Must emit all 12 pipeline stages");
  const traceIds = report.decision_trace!.map((s) => s.stage);
  assert.deepEqual(traceIds, [
    "DATA_VALIDITY",
    "INSTRUMENT_ASSET_ELIGIBILITY",
    "REGIME_DETECTION",
    "CORE_ENGINES",
    "EVIDENCE_MODULES",
    "PSYCHOLOGY_INTELLIGENCE",
    "CONFLICT_CONTRADICTION",
    "SCENARIO_EVALUATION",
    "CALIBRATION_GATE",
    "TRADE_PLAN_MATH",
    "PORTFOLIO_CANDIDATE_SELECTION",
    "RESEARCH_DECISION",
  ]);
  assert.ok(report.research_decision);
  assert.equal(report.research_decision!.math_validation_passed, true);
  assert.ok(typeof report.research_decision!.decision_id === "string" && report.research_decision!.decision_id.length > 4);

  const bullScenario: AdaptiveScenarioEvaluation = {
    scenario_id: "S03",
    scenario_name: "BULLISH_CONTINUATION",
    category: "CONTINUATION",
    status: "CONFIRMED_AS_RESEARCH",
    direction: "BULLISH",
    applicable: true,
    prerequisites_met: true,
    evidence_score: 78,
    ranking_score: 82,
    supporting_evidence: ["P1_BULLISH_BOS", "P2_BULLISH_DISPLACEMENT"],
    contradicting_evidence: [],
    missing_dependencies: [],
    optional_warnings: [],
    risk_reward_estimate: 2.0,
    invalidation_level: 24610,
    invalidation_condition: "Confirmed close below HL structure",
    expiry_bars: 12,
    confidence_calibration: {
      calibrated_win_rate: null,
      sample_size: 0,
      calibration_status: "UNKNOWN",
      confidence_band: "LOW",
    },
    explanation: "Bullish trend continuation",
    blockers: [],
    warnings: [],
  };

  const validPlan = buildValidatedTradePlan({
    instrument: "NIFTY-FUT",
    assetClass: "FUTURES",
    scenario: bullScenario,
    entryReferencePrice: 24700.05,
    atr20: 45,
    tickSize: 0.05,
    lotSize: 75,
    capital: 500000,
    riskPercent: 2.0,
    slippagePoints: 2,
    spreadPoints: 1,
  });
  assert.ok(validPlan);
  assert.equal(validPlan!.status, "VALIDATED");
  assert.equal(validPlan!.validation.passed, true);
  assert.equal(validPlan!.quantity % 75, 0);
  assert.ok(validPlan!.targets[0].actual_r_multiple >= validPlan!.min_rr_required);

  // Independently corrupt stop_loss above planned_entry on a LONG plan -> must reject as MATH_REJECTED
  const corruptedPlan = { ...validPlan!, stop_loss: validPlan!.planned_entry + 25 };
  const badCheck = validateTradePlanMath(corruptedPlan);
  assert.equal(badCheck.passed, false);
  assert.equal(badCheck.checks.directional_order_ok, false);
  assert.ok(badCheck.rejection_reasons.length > 0);
});

test("Phase 18 & 19: Asset research path enforcement & candidate selection funnel caps/dedup", () => {
  const eqPath = validateAssetResearchPath({
    instrument: "HDFCBANK-EQ",
    assetClass: "EQUITY",
    hasPriceBars: true,
    lotSize: 1,
    liquidityAvgTurnover: 50_000_000,
  });
  assert.equal(eqPath.asset_path, "CASH_EQUITY");
  assert.equal(eqPath.eligible, true);

  const expiredFutPath = validateAssetResearchPath({
    instrument: "NIFTY-EXP-FUT",
    assetClass: "FUTURES",
    hasPriceBars: true,
    isExpired: true,
    lotSize: 75,
  });
  assert.equal(expiredFutPath.eligible, false);
  assert.ok(expiredFutPath.failure_reasons.includes("FUTURES_CONTRACT_EXPIRED"));

  const optMissingRight = validateAssetResearchPath({
    instrument: "NIFTY24500XX",
    assetClass: "OPTIONS",
    hasPriceBars: true,
    lotSize: 75,
  });
  assert.equal(optMissingRight.eligible, false);

  const mcxValid = validateAssetResearchPath({
    instrument: "MCX-CRUDEOIL-FUT",
    assetClass: "COMMODITY",
    hasPriceBars: true,
    lotSize: 100,
    tickSize: 1,
    mcxSessionValid: true,
  });
  assert.equal(mcxValid.asset_path, "MCX");
  assert.equal(mcxValid.eligible, true);

  const baseBars = makeBullTrendBars(60, "HDFCBANK-EQ", "FUTURES").map((b) => ({ ...b, instrument: "HDFCBANK-EQ", asset_class: "EQUITY" }));
  const report1 = runAdaptiveDecisionEngine({
    underlying: "HDFCBANK" as any,
    instrument: "HDFCBANK-EQ",
    assetClass: "EQUITY",
    timeframe: "5m",
    bars: baseBars,
  });
  // Force an actionable deterministic mock decision state for funnel cap & dedupe testing
  const makeEligibleEntry = (inst: string, sector: string, score: number, conflict = false) => {
    const rep = structuredClone(report1);
    rep.instrument = inst;
    rep.overall_status = conflict ? "CONFLICTED" : "CONFIRMED_AS_RESEARCH";
    rep.research_decision = {
      ...rep.research_decision!,
      instrument: inst,
      decision_state: conflict ? "CONFLICTED" : "BULLISH_BIAS",
      direction: "BULLISH",
      confidence_raw: score,
      winning_scenario_id: "S03",
    };
    rep.primary_signal = {
      ...rep.primary_signal!,
      instrument: inst,
      direction: "BULLISH",
      scenario_id: "S03",
      evidence_score: score,
      risk_reward_ratio: 2.0,
    };
    if (rep.validated_trade_plan) {
      rep.validated_trade_plan.validation.passed = true;
      rep.validated_trade_plan.risk_reward_tp1 = 2.0;
    }
    return {
      report: rep,
      sector,
      spreadPct: 0.1,
      assetPath: validateAssetResearchPath({ instrument: inst, assetClass: "EQUITY", hasPriceBars: true, lotSize: 1 }),
    };
  };

  const e1 = makeEligibleEntry("HDFCBANK-EQ", "BANKING", 82);
  const e1Dup = makeEligibleEntry("HDFCBANK-EQ", "BANKING", 82);
  const e2 = makeEligibleEntry("ICICIBANK-EQ", "BANKING", 79);
  const e3 = makeEligibleEntry("INFY-EQ", "IT", 75);
  const eConf = makeEligibleEntry("SBIN-EQ", "BANKING", 85, true);

  const selection = runCandidateSelectionLayer({
    entries: [e1, e1Dup, e2, e3, eConf],
    universeSize: 5,
    maxPositions: 2,
    maxSectorExposure: 1,
    minScore: 45,
  });

  assert.equal(selection.scanned_count, 5);
  assert.equal(selection.conflicted_count, 1, "Conflicted candidate excluded cleanly");
  assert.equal(selection.duplicate_count, 1, "Duplicate 6-field identity hash suppressed");
  assert.equal(selection.selected_count, 2, "Respects maxPositions=2 & maxSectorExposure=1");
  assert.deepEqual(
    selection.selected_candidates.map((c) => c.instrument),
    ["HDFCBANK-EQ", "INFY-EQ"]
  );
});
