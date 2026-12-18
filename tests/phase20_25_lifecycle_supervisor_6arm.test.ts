import assert from "node:assert/strict";
import test from "node:test";
import { buildSignalDuplicateIdentity, isValidSignalLifecycleTransition } from "../src/candidate_selection.js";
import { db } from "../src/db.js";
import { attributeSetupFailure } from "../src/psychology_governance.js";
import { compareBaselineVsPsychologyReplay } from "../src/replay_harness.js";
import { store } from "../src/store.js";
import { CentralAiSupervisor, SUPERVISOR_17_AGENTS } from "../src/supervisor.js";
import { validateTelegramAlertPayload } from "../src/telegram_validator.js";
import type { RawRow } from "../src/types.js";

function makeReplayBars(count = 45): RawRow[] {
  const start = Date.UTC(2026, 11, 16, 3, 45, 0);
  const rows: RawRow[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.45) * 45 + i * 2.5;
    const o = Math.round((24500 + wave) * 100) / 100;
    const c = Math.round((o + Math.cos(i * 0.6) * 22) * 100) / 100;
    rows.push({
      instrument: "NIFTY-FUT",
      asset_class: "FUTURES",
      timestamp: new Date(start + i * 5 * 60_000).toISOString(),
      open: o,
      high: Math.round((Math.max(o, c) + 12) * 100) / 100,
      low: Math.round((Math.min(o, c) - 12) * 100) / 100,
      close: c,
      volume: 15000 + (i % 5) * 3000,
      oi: 400000 + i * 500,
    });
  }
  return rows;
}

test("Phase 20 & 21: 8-stage signal lifecycle state machine, 6-field duplicate hash, and Telegram math gate", () => {
  assert.equal(isValidSignalLifecycleTransition("GENERATED", "MATH_VALIDATED"), true);
  assert.equal(isValidSignalLifecycleTransition("MATH_VALIDATED", "SELECTED"), true);
  assert.equal(isValidSignalLifecycleTransition("SELECTED", "PUBLISHED_ALERT"), true);
  assert.equal(isValidSignalLifecycleTransition("PUBLISHED_ALERT", "PAPER_OPEN"), true);
  assert.equal(isValidSignalLifecycleTransition("PAPER_OPEN", "TP_PARTIAL"), true);
  assert.equal(isValidSignalLifecycleTransition("TP_PARTIAL", "CLOSED_WIN"), true);
  // Disallow illegal terminal -> active rewind
  assert.equal(isValidSignalLifecycleTransition("CLOSED_WIN", "PAPER_OPEN"), false);
  assert.equal(isValidSignalLifecycleTransition("GENERATED", "PAPER_OPEN"), false);

  const id1 = buildSignalDuplicateIdentity({
    instrument: "NIFTY-FUT",
    asset_class: "FUTURES",
    timeframe: "5m",
    scenario_id: "S03",
    direction: "BULLISH",
    candle_timestamp: "2026-12-18T05:00:00.000Z",
  });
  const id2 = buildSignalDuplicateIdentity({
    instrument: "NIFTY-FUT",
    asset_class: "FUTURES",
    timeframe: "5m",
    scenario_id: "S03",
    direction: "BULLISH",
    candle_timestamp: "2026-12-18T05:00:00.000Z",
  });
  assert.equal(id1.dedupe_hash, id2.dedupe_hash);

  const blockedMath = validateTelegramAlertPayload({
    alert_category: "RESEARCH_EVENT",
    verdict: "BUY",
    direction: "BULLISH",
    asset_class: "FUTURES",
    instrument: "NIFTY-FUT",
    lots: 1,
    sizing_status: "SIZED",
    math_validation_passed: false,
    require_math_validation: true,
    lifecycle_stage: "GENERATED",
    rationale: "NIFTY-FUT long setup",
  });
  assert.equal(blockedMath.valid, false);
  assert.ok(blockedMath.blocked_reasons.some((r) => r.includes("MATH_VALIDATION_FAILED")));

  const validAlert = validateTelegramAlertPayload({
    alert_category: "RESEARCH_EVENT",
    verdict: "BUY",
    direction: "BULLISH",
    asset_class: "FUTURES",
    instrument: "NIFTY-FUT",
    lots: 1,
    sizing_status: "SIZED",
    math_validation_passed: true,
    require_math_validation: true,
    lifecycle_stage: "SELECTED",
    entry_price: 24500,
    stop_loss: 24420,
    target_price: 24660,
    rationale: "Validated NIFTY-FUT S03 setup",
  });
  assert.equal(validAlert.valid, true);
});

test("Phase 23 & 24: 11-class failure attribution & 6-arm psychology comparison replay", () => {
  const attr = attributeSetupFailure({
    signalId: "SIG_FAIL_1",
    instrument: "NIFTY-FUT",
    timeframe: "5m",
    outcome: "STOP_LOSS",
    pnlPoints: -45,
    dataQualityStatus: "INVALID",
    quoteStale: true,
    engineMissingInputs: true,
    riskPoints: -5,
    entrySlippagePoints: 20,
  });
  assert.ok(attr.contract_failure_category);
  const categories = attr.findings.map((f) => f.contract_category);
  assert.ok(categories.includes("DATA_FAILURE"));
  assert.ok(categories.includes("ENGINE_FAILURE"));
  assert.ok(categories.includes("RISK_MODEL_FAILURE"));
  assert.ok(categories.includes("SIMULATION_ARTIFACT"));

  const bars = makeReplayBars(45);
  const res = compareBaselineVsPsychologyReplay({
    underlying: "NIFTY",
    instrument: "NIFTY-FUT",
    assetClass: "FUTURES",
    timeframe: "5m",
    bars,
    configVersion: "2.6.0-test",
    warmupBars: 15,
    horizonBars: 5,
  });
  assert.ok(res.comparison.six_arm_comparison, "Six-arm comparison object must be returned");
  assert.equal(res.comparison.six_arm_comparison!.arms.length, 6);
  const armNames = res.comparison.six_arm_comparison!.arms.map((a) => a.arm_id);
  assert.deepEqual(armNames, [
    "BASELINE_NO_PSYCHOLOGY",
    "CANDLE_PSYCHOLOGY_ONLY",
    "BIG_PLAYER_ONLY",
    "CHART_PSYCHOLOGY_ONLY",
    "TRAP_PSYCHOLOGY_ONLY",
    "ALL_FOUR_COMBINED",
  ]);
  for (const arm of res.comparison.six_arm_comparison!.arms) {
    assert.ok(typeof arm.filtered_signals === "number");
    assert.ok(typeof arm.losses === "number");
    assert.ok(arm.wilson_ci_95 && "lower" in arm.wilson_ci_95 && "upper" in arm.wilson_ci_95);
    assert.ok(["ADDED_VALUE", "NO_MEASURABLE_GAIN", "INSUFFICIENT_SAMPLE_UNKNOWN"].includes(arm.status));
  }
});

test("Phase 25 & 28: 17-agent Central AI Supervisor safety, sandbox verify, self-heal actions, multi-asset scan & 8GB budget", () => {
  assert.equal(SUPERVISOR_17_AGENTS.length, 17);
  const sup = new CentralAiSupervisor();
  const evalRes = sup.evaluateAgents({
    underlying: "NIFTY",
    dataHealthy: false,
    expiredContractsCount: 0,
    enginesActiveCount: 37,
    sqliteOk: true,
    rssMb: 310,
    ramBudgetMb: 8192,
    quarantinedCount: 0,
    dbWriteErrors: 0,
    calibratedScenariosCount: 0,
  });
  assert.equal(evalRes.agents.length, 17);
  assert.ok(evalRes.detectedIncidents.some((i) => i.category === "DATA_FRESHNESS"));
  assert.ok(evalRes.proposedImprovements.some((p) => p.permission_level === "LEVEL_3_PROPOSE_ONLY" && p.human_approval_required));

  // Persist a proposal and verify executable sandbox verification + audit trail
  const targetProp = evalRes.proposedImprovements[0];
  db.upsertSupervisorProposal(targetProp);
  const verifiedProp = sup.verifyProposalInSandbox(targetProp.proposal_id);
  assert.ok(verifiedProp, "Sandbox verify must find persisted proposal");
  assert.equal(verifiedProp!.sandbox_test_status, "PASSED");
  assert.ok(verifiedProp!.sandbox_test_output.includes("SQLiteIntegrity=PASS"));
  assert.ok(verifiedProp!.sandbox_test_output.includes("TradePlanMathGate=PASS"));
  assert.ok(verifiedProp!.sandbox_test_output.includes("TelegramGate=PASS"));
  assert.ok(verifiedProp!.sandbox_test_output.includes("ProductionWriteLock=PASS"));
  const recentAudit = db.loadSupervisorAudit(20);
  assert.ok(recentAudit.some((a) => a.action === "PROPOSAL_SANDBOX_VERIFY" && a.target === targetProp.proposal_id));

  const statusReport = sup.getStatusReport(evalRes.agents, "DETERMINISTIC_FALLBACK");
  assert.equal(statusReport.production_mutation_blocked, true);
  assert.equal(statusReport.agent_count, 17);

  const heal = sup.runSelfHeal("VERIFY_BACKUP_INTEGRITY", { onCacheRebuild: () => {} });
  assert.equal(heal.integrity_ok, true);
  assert.ok(heal.audit_id.startsWith("AUD_"));

  const healAlerts = sup.runSelfHeal("SAFE_RETRY_ALERTS", {
    onCacheRebuild: () => {},
    onSafeRetryAlerts: () => ({ attempted: 1, retried: 0, skipped_reason: "NOT_CONFIGURED" }),
  });
  assert.deepEqual(healAlerts.alert_retry, { attempted: 1, retried: 0, skipped_reason: "NOT_CONFIGURED" });
  assert.ok(healAlerts.executed_actions.some((a) => a.startsWith("SAFE_RETRY_ALERTS")));

  const healStream = sup.runSelfHeal("SAFE_RECONNECT_STREAM", {
    onCacheRebuild: () => {},
    onSafeReconnectStream: () => ({ triggered: false, status: "SKIPPED_NOT_CONFIGURED" }),
  });
  assert.deepEqual(healStream.stream_reconnect, { triggered: false, status: "SKIPPED_NOT_CONFIGURED" });
  assert.ok(healStream.executed_actions.some((a) => a.startsWith("SAFE_RECONNECT_STREAM")));

  // Paper simulation persists simulated trades idempotently into paper_ledger
  const sim1 = store.getPaperSimulation("BANKNIFTY", "5m", "CLOSE_CONFIRMATION", false);
  const countAfterFirst = db.loadPaperLedger(100).length;
  const sim2 = store.getPaperSimulation("BANKNIFTY", "5m", "CLOSE_CONFIRMATION", false);
  const countAfterSecond = db.loadPaperLedger(100).length;
  assert.equal(sim1.trades.length, sim2.trades.length);
  assert.equal(countAfterFirst, countAfterSecond, "Repeated paper sim runs must not duplicate paper_ledger rows");

  // Multi-asset candidate selection scans registered universe beyond 5-stock cap
  const candReport = store.getCandidateSelectionReport("5m", 3, 2);
  assert.ok(candReport.scanned_count >= 2);
  assert.ok(candReport.universe_size >= candReport.scanned_count);
  assert.ok(candReport.selected_count <= 3);

  const sysRes = store.getSystemResources(true);
  assert.equal(sysRes.watermarks.windows_host_ram_budget_mb, 8192);
  assert.equal(sysRes.sqlite_integrity.ok, true);
  assert.ok(sysRes.sqlite_storage.total_sqlite_bytes > 0);
});
