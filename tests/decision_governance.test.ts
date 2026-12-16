import assert from "node:assert/strict";
import test from "node:test";
import { assessScopedDataContract } from "../src/data_contract.js";
import { runAdaptiveDecisionEngine } from "../src/decision_engine.js";
import {
  ADAPTIVE_LIFECYCLE_POLICY,
  ADAPTIVE_SCENARIO_GOVERNANCE_REGISTRY,
  CALIBRATION_MIN_SAMPLES,
  DECISION_GOVERNANCE_VERSION,
  EVIDENCE_MODULE_GOVERNANCE_SPECS,
  REPLAY_EVALUATION_CONTRACT,
} from "../src/decision_governance.js";
import type { AdaptiveScenarioId, EvidenceModuleId, RawRow } from "../src/types.js";

function makeBars(
  count: number,
  builder: (i: number) => Partial<RawRow> & { close: number }
): RawRow[] {
  const startMs = Date.parse("2026-12-10T04:00:00.000Z");
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const partial = builder(i);
    const close = partial.close;
    const open = partial.open ?? close;
    const high = partial.high ?? Math.max(open, close) + 8;
    const low = partial.low ?? Math.min(open, close) - 8;
    rows.push({
      instrument: partial.instrument ?? "BANKNIFTY-FUT-I",
      asset_class: partial.asset_class ?? "FUTURES",
      timestamp: partial.timestamp ?? new Date(startMs + i * 5 * 60_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: partial.volume === undefined ? 4500 : partial.volume,
    });
  }
  return rows;
}

test("Phase B.1: Governance registries define all P1-P6 modules (no universal gate) and all S01-S15 scenarios", () => {
  const modules: EvidenceModuleId[] = ["P1", "P2", "P3", "P4", "P5", "P6"];
  for (const id of modules) {
    const spec = EVIDENCE_MODULE_GOVERNANCE_SPECS[id];
    assert.ok(spec, `Missing module governance spec for ${id}`);
    assert.equal(spec.universal_gate, false, `${id} must never act as a universal sequential gate`);
  }

  const scenarios: AdaptiveScenarioId[] = [
    "S01", "S02", "S03", "S04", "S05", "S06", "S07",
    "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15",
  ];
  for (const sid of scenarios) {
    const spec = ADAPTIVE_SCENARIO_GOVERNANCE_REGISTRY[sid];
    assert.ok(spec, `Missing scenario governance spec for ${sid}`);
    assert.ok(spec.invalidation_policy.length > 0);
    assert.ok(spec.expiry_policy.length > 0);
    assert.ok(spec.linked_blueprint_ids.length > 0);
  }

  assert.equal(CALIBRATION_MIN_SAMPLES, 10);
  assert.equal(ADAPTIVE_LIFECYCLE_POLICY.requires_prerequisites_before_confirmation, true);
  assert.equal(ADAPTIVE_LIFECYCLE_POLICY.data_integrity_blocks_only_affected_instrument, true);
  assert.equal(REPLAY_EVALUATION_CONTRACT.htf_causality_required, true);
  assert.deepEqual(REPLAY_EVALUATION_CONTRACT.walk_forward_splits, ["TRAIN", "VALIDATION", "TEST"]);
});

test("Phase B.2: Decision engine attaches governance report enforcing score separation & no universal gate", () => {
  const trendBars = makeBars(44, (i) => {
    const base = 52000 + i * 24;
    return {
      instrument: "BANKNIFTY-SPOT",
      asset_class: "SPOT",
      open: base - 10,
      close: base + 12,
      high: base + 20,
      low: base - 16,
      volume: null,
    };
  });

  const dc = assessScopedDataContract({
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: trendBars,
    mode: "HISTORICAL",
    nowMs: Date.parse(trendBars[trendBars.length - 1].timestamp),
  });

  const rep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-SPOT",
    assetClass: "SPOT",
    timeframe: "5m",
    bars: trendBars,
    mtfRows: [], // Missing HTF (P4 UNKNOWN) + SPOT (P5 NOT_SUPPORTED)
    dataContract: dc,
    marketState: "OPEN",
    configVersion: "2.8.0-gov",
    modeTag: "HISTORICAL",
  });

  assert.ok(rep.governance, "AdaptiveDecisionReport must attach governance summary");
  assert.equal(rep.governance!.governance_version, DECISION_GOVERNANCE_VERSION);
  assert.equal(rep.governance!.evidence_modules_policy.universal_gate_active, false);
  assert.equal(rep.governance!.scenario_independence.parallel_evaluation_enforced, true);
  assert.equal(rep.governance!.scenario_independence.evaluated_count, 15);
  assert.equal(rep.governance!.data_integrity.live_freshness_state, "HISTORICAL_RESEARCH");
  assert.equal(rep.governance!.data_integrity.hard_data_block, false);
  assert.equal(rep.governance!.score_separation.calibrated_probability_guarded_below_min_samples, true);
  assert.equal(rep.governance!.score_separation.ranking_score_distinct_from_evidence, true);
  assert.deepEqual(rep.governance!.score_separation.violations, []);
});

test("Phase B.3: Governance preserves competing directional conflicts and isolates global integrity blocks", () => {
  // Reversal vs Continuation coexistence: steady downtrend followed by sharp SSL sweep + bullish reclaim
  const conflictBars = makeBars(44, (i) => {
    if (i < 42) {
      const wave = [0, -25, -55, -20, 5, -35, -75, -100][i % 8];
      const base = 54000 - Math.floor(i / 8) * 140;
      const close = base + wave;
      const open = close + 8;
      return { open, close, high: open + 10, low: close - 10 };
    }
    if (i === 42) {
      return { open: 53270, high: 53310, low: 53110, close: 53295 };
    }
    return { open: 53295, high: 53380, low: 53285, close: 53365 };
  });

  const dcGood = assessScopedDataContract({
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: conflictBars,
    mode: "HISTORICAL",
    nowMs: Date.parse(conflictBars[conflictBars.length - 1].timestamp),
  });

  const conflictRep = runAdaptiveDecisionEngine({
    underlying: "BANKNIFTY",
    instrument: "BANKNIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: conflictBars,
    mtfRows: [],
    dataContract: dcGood,
    marketState: "OPEN",
    configVersion: "2.8.0-gov",
    modeTag: "HISTORICAL",
  });

  assert.equal(conflictRep.governance!.conflict_governance.competing_hypotheses_preserved, true);
  assert.ok(conflictRep.conflicts.length >= 1, "Competing bull vs bear scenario conflict must be preserved");
  assert.equal(conflictRep.governance!.conflict_governance.conflict_detected, true);
  assert.ok(conflictRep.governance!.conflict_governance.bull_leader);
  assert.ok(conflictRep.governance!.conflict_governance.bear_leader);

  // Invalid OHLC block stays scoped strictly to broken instrument
  const brokenBars = conflictBars.slice(0, 15).map((b, i) =>
    i === 5 ? { ...b, high: b.low! - 100, close: -5 } : b
  );
  const dcBroken = assessScopedDataContract({
    instrument: "NIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: brokenBars,
    mode: "HISTORICAL",
  });
  const brokenRep = runAdaptiveDecisionEngine({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT-I",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars: brokenBars,
    mtfRows: [],
    dataContract: dcBroken,
    marketState: "OPEN",
    configVersion: "2.8.0-gov",
  });

  assert.equal(brokenRep.overall_status, "BLOCKED");
  assert.equal(brokenRep.governance!.data_integrity.hard_data_block, true);
  assert.equal(brokenRep.governance!.data_integrity.instrument, "NIFTY-FUT-I");
  assert.equal(brokenRep.governance!.conflict_governance.resolution_mode, "DATA_BLOCKED");
});
