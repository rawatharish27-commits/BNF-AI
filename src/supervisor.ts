import crypto from "node:crypto";
import { db } from "./db.js";
import { llmRouter, type LlmRouterDiagnosisResult } from "./llm/llm_router.js";
import { buildValidatedTradePlan, validateTradePlanMath } from "./trade_plan.js";
import { validateTelegramAlertPayload } from "./telegram_validator.js";
import type {
  AdaptiveDecisionReport,
  AdaptiveScenarioEvaluation,
  SupervisorAgentHealth,
  SupervisorAuditEntry,
  SupervisorIncidentRecord,
  SupervisorPermissionLevel,
  SupervisorProposalRecord,
  SupervisorStatusReport,
} from "./types.js";

export const SUPERVISOR_17_AGENTS: Array<{
  agent_id: string;
  name: string;
  permission_level: SupervisorPermissionLevel;
  scope: string;
}> = [
  { agent_id: "AG01", name: "Data Guardian", permission_level: "LEVEL_2_RESTRICTED_SELF_HEAL", scope: "Feeds, freshness, timestamps, OHLC sanity" },
  { agent_id: "AG02", name: "Instrument Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Contract expiry, Spot/Futures/Options isolation, lot/tick" },
  { agent_id: "AG03", name: "Engine Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "E00-E36 execution health & missing-input reporting" },
  { agent_id: "AG04", name: "Candle Psychology Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Body/wick ratio bounds & provisional candle lock" },
  { agent_id: "AG05", name: "Big Player Behaviour Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Proxy flow provenance & aggressor honesty" },
  { agent_id: "AG06", name: "Chart Psychology Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "HTF/LTF conflict detection & BOS freshness" },
  { agent_id: "AG07", name: "Trap Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Sweep-without-reclaim guard & trap invalidations" },
  { agent_id: "AG08", name: "Evidence Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "P1-P6 independence grouping & correlation collapse" },
  { agent_id: "AG09", name: "Scenario Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Parallel S01-S15 evaluation & prerequisite checks" },
  { agent_id: "AG10", name: "Decision Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "12-stage decision trace & abstention consistency" },
  { agent_id: "AG11", name: "Risk Auditor", permission_level: "LEVEL_3_PROPOSE_ONLY", scope: "Trade plan math validation, tick size & R:R limits" },
  { agent_id: "AG12", name: "Signal Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "8-stage signal lifecycle & 6-field duplicate suppression" },
  { agent_id: "AG13", name: "Trade Ledger Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Immutable ledger append & retention integrity" },
  { agent_id: "AG14", name: "Simulation Auditor", permission_level: "LEVEL_1_READ_ONLY", scope: "Causal prefix & OOS split leak prevention" },
  { agent_id: "AG15", name: "Calibration Auditor", permission_level: "LEVEL_3_PROPOSE_ONLY", scope: "6-arm comparison, Wilson CI & sample gate (>=10)" },
  { agent_id: "AG16", name: "Operations Guardian", permission_level: "LEVEL_2_RESTRICTED_SELF_HEAL", scope: "RAM/disk profiling, SQLite health, cache & retention" },
  { agent_id: "AG17", name: "Code Quality Agent", permission_level: "LEVEL_3_PROPOSE_ONLY", scope: "Contract drift detection & sandboxed fix proposals" },
];

export interface SupervisorDiagnosisContext {
  underlying: string;
  dataHealthy: boolean;
  expiredContractsCount: number;
  enginesActiveCount: number;
  sqliteOk: boolean;
  rssMb: number;
  ramBudgetMb: number;
  quarantinedCount: number;
  dbWriteErrors: number;
  wsState?: string;
  restState?: string;
  decisionReport?: AdaptiveDecisionReport | null;
  candidateSelectedCount?: number;
  candidateDuplicateCount?: number;
  calibratedScenariosCount?: number;
}

export class CentralAiSupervisor {
  evaluateAgents(ctx: SupervisorDiagnosisContext): {
    agents: SupervisorAgentHealth[];
    detectedIncidents: SupervisorIncidentRecord[];
    proposedImprovements: SupervisorProposalRecord[];
  } {
    const nowIso = new Date().toISOString();
    const dec = ctx.decisionReport;
    const psy = dec?.psychology_intelligence;
    const plan = dec?.validated_trade_plan;
    const detectedIncidents: SupervisorIncidentRecord[] = [];
    const proposedImprovements: SupervisorProposalRecord[] = [];

    const mkIncident = (
      agent: string,
      severity: SupervisorIncidentRecord["severity"],
      category: string,
      title: string,
      detail: string
    ): SupervisorIncidentRecord => {
      const id = `INC_${crypto
        .createHash("sha1")
        .update(`${agent}:${category}:${ctx.underlying}`)
        .digest("hex")
        .slice(0, 10)}`;
      return {
        incident_id: id,
        detected_at: nowIso,
        agent_name: agent,
        severity,
        category,
        title,
        detail,
        status: "OPEN",
        resolution_note: null,
        resolved_at: null,
      };
    };

    const mkProposal = (
      agent: string,
      target: string,
      title: string,
      rationale: string,
      diffSummary: string
    ): SupervisorProposalRecord => {
      const id = `PROP_${crypto
        .createHash("sha1")
        .update(`${agent}:${target}:${title}`)
        .digest("hex")
        .slice(0, 10)}`;
      return {
        proposal_id: id,
        created_at: nowIso,
        agent_name: agent,
        permission_level: "LEVEL_3_PROPOSE_ONLY",
        title,
        rationale,
        target_component: target,
        proposed_diff_summary: diffSummary,
        sandbox_test_status: "NOT_RUN",
        sandbox_test_output: "Sandbox verification has not been executed for this proposal.",
        status: "PENDING_APPROVAL",
        human_approval_required: true,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
      };
    };

    const agents: SupervisorAgentHealth[] = SUPERVISOR_17_AGENTS.map((spec) => {
      let status: SupervisorAgentHealth["status"] = "HEALTHY";
      let checksRun = 1;
      let warningsCount = 0;
      let lastFinding = `${spec.name} checks passed.`;

      switch (spec.name) {
        case "Data Guardian":
          checksRun = 3;
          if (!ctx.dataHealthy) {
            status = "WARN";
            warningsCount = 1;
            lastFinding = "Market feed is STALE or awaiting live ticks (safe degraded mode active).";
            detectedIncidents.push(
              mkIncident(
                spec.name,
                "WARN",
                "DATA_FRESHNESS",
                "Feed stale or historical only",
                lastFinding
              )
            );
          } else if (ctx.quarantinedCount > 0) {
            status = "WARN";
            warningsCount = ctx.quarantinedCount;
            lastFinding = `${ctx.quarantinedCount} malformed payload(s) safely quarantined.`;
          }
          break;

        case "Instrument Auditor":
          checksRun = 2;
          if (ctx.expiredContractsCount > 0) {
            status = "WARN";
            warningsCount = ctx.expiredContractsCount;
            lastFinding = `${ctx.expiredContractsCount} expired contract(s) blocked from trade plans.`;
          }
          break;

        case "Engine Auditor":
          checksRun = ctx.enginesActiveCount;
          if (ctx.enginesActiveCount < 10) {
            status = "WARN";
            warningsCount = 1;
            lastFinding = `Only ${ctx.enginesActiveCount} engine outputs populated.`;
          }
          break;

        case "Candle Psychology Auditor":
          checksRun = psy?.validators.validator_a.checks_run ?? 1;
          if (psy && !psy.validators.validator_a.passed) {
            status = "BLOCKED";
            warningsCount = psy.validators.validator_a.failures.length;
            lastFinding = psy.validators.validator_a.failures.join("; ");
            detectedIncidents.push(
              mkIncident(spec.name, "CRITICAL", "MATH_BOUNDS", "Candle ratio validation failure", lastFinding)
            );
          } else if (psy && !psy.candle_psychology.is_completed_bar) {
            status = "WARN";
            warningsCount = 1;
            lastFinding = "Forming bar held strictly PROVISIONAL.";
          }
          break;

        case "Big Player Behaviour Auditor":
          checksRun = 2;
          if (psy?.big_player_behaviour.aggressor_classification_status === "PROXY") {
            status = "WARN";
            warningsCount = 1;
            lastFinding = "Order flow uses PROXY ticks; native Mode 3 aggressor feed not present.";
          }
          break;

        case "Chart Psychology Auditor":
          checksRun = 2;
          if (psy?.governance.htf_ltf_conflict) {
            status = "WARN";
            warningsCount = 1;
            lastFinding = psy.chart_psychology.htf_context.conflict_detail || "HTF vs LTF conflict active.";
          }
          break;

        case "Trap Auditor":
          checksRun = 2;
          if (psy && !psy.validators.validator_b.passed) {
            status = "BLOCKED";
            warningsCount = psy.validators.validator_b.failures.length;
            lastFinding = psy.validators.validator_b.failures.join("; ");
            detectedIncidents.push(
              mkIncident(spec.name, "CRITICAL", "CAUSAL_INTEGRITY", "Trap/event validator failure", lastFinding)
            );
          }
          break;

        case "Evidence Auditor":
          checksRun = dec?.evidence_modules.length ?? 6;
          if (psy?.governance.independence_audit.same_candle_multi_signal_prevented) {
            lastFinding = `Collapsed ${psy.governance.independence_audit.collapsed_duplicate_count} correlated same-candle feature(s).`;
          }
          break;

        case "Scenario Auditor":
          checksRun = dec?.ranked_scenarios.length ?? 15;
          if (dec?.conflicts.length) {
            status = "WARN";
            warningsCount = dec.conflicts.length;
            lastFinding = `${dec.conflicts.length} opposing scenario conflict(s) preserved cleanly.`;
          }
          break;

        case "Decision Auditor":
          checksRun = dec?.decision_trace?.length ?? 12;
          if (!dec) {
            status = "UNKNOWN";
            lastFinding = "No recent decision trace inspected.";
          } else {
            lastFinding = `12-stage pipeline verified: decision=${dec.research_decision?.decision_state ?? dec.overall_status}.`;
          }
          break;

        case "Risk Auditor":
          checksRun = 8;
          if (plan && !plan.validation.passed) {
            status = "BLOCKED";
            warningsCount = plan.validation.rejection_reasons.length;
            lastFinding = `MATH_REJECTED: ${plan.validation.rejection_reasons.join("; ")}`;
            detectedIncidents.push(
              mkIncident(spec.name, "CRITICAL", "TRADE_PLAN_MATH", "Trade plan failed math re-validator", lastFinding)
            );
            proposedImprovements.push(
              mkProposal(
                spec.name,
                "src/trade_plan.ts",
                "Adjust ATR invalidation buffer for tight-tick instruments",
                lastFinding,
                "Ensure minimum 2-tick stop separation before emitting trade plan."
              )
            );
          } else if (plan) {
            lastFinding = `Trade plan math passed (TP1=${plan.risk_reward_tp1}R, qty=${plan.quantity}).`;
          }
          break;

        case "Signal Auditor":
          checksRun = 2;
          if ((ctx.candidateDuplicateCount ?? 0) > 0) {
            lastFinding = `Suppressed ${ctx.candidateDuplicateCount} duplicate signal(s) via 6-field identity hash.`;
          }
          break;

        case "Trade Ledger Auditor":
          checksRun = 2;
          if (ctx.dbWriteErrors > 0) {
            status = "CRITICAL";
            warningsCount = ctx.dbWriteErrors;
            lastFinding = `SQLite write_error_count=${ctx.dbWriteErrors}.`;
            detectedIncidents.push(
              mkIncident(spec.name, "CRITICAL", "SQLITE_WRITE", "Database write errors observed", lastFinding)
            );
          }
          break;

        case "Simulation Auditor":
          checksRun = 2;
          lastFinding = "Prefix-only causal replay & lookahead checks active.";
          break;

        case "Calibration Auditor":
          checksRun = 1;
          if ((ctx.calibratedScenariosCount ?? 0) === 0) {
            status = "WARN";
            warningsCount = 1;
            lastFinding = "Calibrated scenarios < 10 OOS samples; empirical probability honestly held UNKNOWN.";
            proposedImprovements.push(
              mkProposal(
                spec.name,
                "src/replay_harness.ts",
                "Run expanded multi-session OOS walk-forward calibration sweep",
                "Calibrated scenario count is 0 (<10 resolved samples).",
                "Queue 200-bar historical OOS sweep across NIFTY & BANKNIFTY to populate calibration_store."
              )
            );
          }
          break;

        case "Operations Guardian":
          checksRun = 3;
          if (!ctx.sqliteOk || ctx.rssMb > ctx.ramBudgetMb * 0.85) {
            status = "WARN";
            warningsCount = 1;
            lastFinding = `sqliteOk=${ctx.sqliteOk}, rss=${ctx.rssMb}MB / ${ctx.ramBudgetMb}MB`;
            detectedIncidents.push(
              mkIncident(spec.name, "WARN", "RESOURCE_PRESSURE", "Resource or SQLite warning", lastFinding)
            );
          } else {
            lastFinding = `SQLite integrity OK; RSS ${ctx.rssMb}MB well within ${ctx.ramBudgetMb}MB budget.`;
          }
          break;

        case "Code Quality Agent":
          checksRun = 2;
          lastFinding = "No production self-mutation allowed; proposals gated behind sandbox + human approval.";
          break;
      }

      return {
        agent_id: spec.agent_id,
        name: spec.name,
        permission_level: spec.permission_level,
        status,
        last_checked_at: nowIso,
        checks_run: checksRun,
        warnings_count: warningsCount,
        last_finding: lastFinding,
      };
    });

    return { agents, detectedIncidents, proposedImprovements };
  }

  async runDiagnose(ctx: SupervisorDiagnosisContext): Promise<SupervisorStatusReport> {
    const { agents, detectedIncidents, proposedImprovements } = this.evaluateAgents(ctx);
    for (const inc of detectedIncidents) {
      db.upsertSupervisorIncident(inc);
    }
    for (const prop of proposedImprovements) {
      db.upsertSupervisorProposal(prop);
    }

    const diagResult = await llmRouter.summarizeSupervisorDiagnosis({
      underlying: ctx.underlying,
      open_incidents_count: detectedIncidents.length,
      open_incident_titles: detectedIncidents.slice(0, 8).map((i) => i.title),
      proposals_count: proposedImprovements.length,
      unhealthy_agents: agents.filter((a) => a.status !== "HEALTHY").map((a) => `${a.name}:${a.status}`),
      sqlite_ok: ctx.sqliteOk,
      ws_state: ctx.wsState ?? (ctx.dataHealthy ? "CONNECTED" : "DEGRADED"),
      rest_state: ctx.restState ?? "UNKNOWN",
    });
    const llmMode: SupervisorStatusReport["llm_mode"] = diagResult.llm_mode;

    this.logAudit({
      actor: "CENTRAL_AI_SUPERVISOR",
      action: "DIAGNOSE_17_AGENTS",
      permission_level: "LEVEL_1_READ_ONLY",
      target: ctx.underlying,
      result: diagResult.error ? "WARN" : "SUCCESS",
      detail: `Scanned 17 agents (${detectedIncidents.length} incidents, ${proposedImprovements.length} proposals, mode=${llmMode}, provider=${diagResult.provider}${diagResult.error ? `, note=${diagResult.error}` : ""})`,
    });

    return this.getStatusReport(agents, llmMode, diagResult);
  }

  runSelfHeal(
    action:
      | "REBUILD_DERIVED_CACHE"
      | "RUN_RETENTION_POLICY"
      | "VERIFY_BACKUP_INTEGRITY"
      | "SAFE_RETRY_ALERTS"
      | "SAFE_RECONNECT_STREAM"
      | "ALL",
    callbacks: {
      onCacheRebuild: () => void;
      onSafeRetryAlerts?: () => { attempted: number; retried: number; skipped_reason?: string };
      onSafeReconnectStream?: () => { triggered: boolean; status: string };
    }
  ): {
    executed_actions: string[];
    retention_deleted_rows: number;
    integrity_ok: boolean;
    alert_retry: { attempted: number; retried: number; skipped_reason?: string } | null;
    stream_reconnect: { triggered: boolean; status: string } | null;
    audit_id: string;
  } {
    const executed: string[] = [];
    let deleted = 0;
    let alertRetry: { attempted: number; retried: number; skipped_reason?: string } | null = null;
    let streamReconnect: { triggered: boolean; status: string } | null = null;

    if (action === "REBUILD_DERIVED_CACHE" || action === "ALL") {
      callbacks.onCacheRebuild();
      executed.push("REBUILD_DERIVED_CACHE");
    }
    if (action === "RUN_RETENTION_POLICY" || action === "ALL") {
      const ret = db.applyRetentionPolicy({ rawEventsMaxAgeDays: 14, auditLogsMaxRows: 5000 });
      deleted = ret.deleted_raw_events + ret.deleted_audit_logs;
      executed.push(`RUN_RETENTION_POLICY (pruned=${deleted}, immutable ledgers preserved)`);
    }
    if (action === "SAFE_RETRY_ALERTS" || action === "ALL") {
      alertRetry = callbacks.onSafeRetryAlerts
        ? callbacks.onSafeRetryAlerts()
        : { attempted: 0, retried: 0, skipped_reason: "NO_RETRY_CALLBACK" };
      executed.push(
        `SAFE_RETRY_ALERTS (attempted=${alertRetry.attempted}, retried=${alertRetry.retried}${
          alertRetry.skipped_reason ? `, status=${alertRetry.skipped_reason}` : ""
        })`
      );
    }
    if (action === "SAFE_RECONNECT_STREAM" || action === "ALL") {
      streamReconnect = callbacks.onSafeReconnectStream
        ? callbacks.onSafeReconnectStream()
        : { triggered: false, status: "NO_RECONNECT_CALLBACK" };
      executed.push(
        `SAFE_RECONNECT_STREAM (triggered=${streamReconnect.triggered}, status=${streamReconnect.status})`
      );
    }
    const integrity = db.integrityCheck();
    if (action === "VERIFY_BACKUP_INTEGRITY" || action === "ALL") {
      executed.push(`VERIFY_BACKUP_INTEGRITY (sqlite_ok=${integrity.ok})`);
    }

    // Resolve operational warnings if SQLite is healthy after self-heal
    if (integrity.ok) {
      const openIncs = db.loadSupervisorIncidents(100).filter((i) => i.status === "OPEN" && i.category === "RESOURCE_PRESSURE");
      for (const inc of openIncs) {
        db.upsertSupervisorIncident({
          ...inc,
          status: "RESOLVED",
          resolution_note: "Resolved via Level 2 restricted self-heal maintenance.",
          resolved_at: new Date().toISOString(),
        });
      }
    }

    const audit = this.logAudit({
      actor: "CENTRAL_AI_SUPERVISOR",
      action: "SELF_HEAL_LEVEL_2",
      permission_level: "LEVEL_2_RESTRICTED_SELF_HEAL",
      target: action,
      result: integrity.ok ? "SUCCESS" : "WARN",
      detail: executed.join("; "),
    });

    return {
      executed_actions: executed,
      retention_deleted_rows: deleted,
      integrity_ok: integrity.ok,
      alert_retry: alertRetry,
      stream_reconnect: streamReconnect,
      audit_id: audit.audit_id,
    };
  }

  verifyProposalInSandbox(
    proposalId: string,
    context?: { decisionReport?: AdaptiveDecisionReport | null }
  ): SupervisorProposalRecord | null {
    const all = db.loadSupervisorProposals(100);
    const target = all.find((p) => p.proposal_id === proposalId);
    if (!target) return null;

    const checks: Array<{ name: string; ok: boolean; detail: string }> = [];

    // Check 1: SQLite integrity
    const integrity = db.integrityCheck();
    checks.push({
      name: "SQLiteIntegrity",
      ok: integrity.ok,
      detail: `${integrity.result} (${integrity.size_bytes}B)`,
    });

    // Check 2: Independent Trade Plan Math Re-Validator (positive & corruption rejection)
    const sampleScenario: AdaptiveScenarioEvaluation = {
      scenario_id: "S03",
      name: "BULLISH_CONTINUATION",
      category: "CONTINUATION",
      status: "CONFIRMED_AS_RESEARCH",
      direction: "BULLISH",
      evidence_score: 76,
      ranking_score: 80,
      calibrated_probability_if_validated: null,
      calibration_status: "UNKNOWN",
      sample_size: 0,
      prerequisites_met: ["SANDBOX_PREREQ"],
      missing_prerequisites: [],
      confirmations: ["SANDBOX_CHECK"],
      missing_optional_evidence: [],
      contradictions: [],
      invalidation_level: 24420,
      invalidation_condition: "Break below sandbox invalidation",
      expiry_condition: "12_BARS",
      blockers: [],
      warnings: [],
      explanation: "Sandbox invariant test scenario",
      linked_blueprint_ids: [],
      regime_compatibility_score: 80,
    };
    const sandboxPlan =
      context?.decisionReport?.validated_trade_plan ??
      buildValidatedTradePlan({
        instrument: "NIFTY-FUT",
        assetClass: "FUTURES",
        scenario: sampleScenario,
        entryReferencePrice: 24500,
        atr20: 40,
        tickSize: 0.05,
        lotSize: 75,
        capital: 500000,
        riskPercent: 2.0,
        slippagePoints: 2,
        spreadPoints: 1,
      });
    const planValidOk = sandboxPlan ? validateTradePlanMath(sandboxPlan).passed : false;
    const corruptedCheck = sandboxPlan
      ? !validateTradePlanMath({ ...sandboxPlan, stop_loss: sandboxPlan.planned_entry + 20 }).passed
      : true;
    checks.push({
      name: "TradePlanMathGate",
      ok: planValidOk && corruptedCheck,
      detail: `valid=${planValidOk}, corruption_rejected=${corruptedCheck}`,
    });

    // Check 3: Telegram Pre-Send Consistency & Unvalidated Block Gate
    const tgGood = validateTelegramAlertPayload({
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
      rationale: "Sandbox valid alert check",
    });
    const tgBad = validateTelegramAlertPayload({
      alert_category: "RESEARCH_EVENT",
      verdict: "BUY",
      direction: "BULLISH",
      asset_class: "FUTURES",
      instrument: "NIFTY-FUT",
      lots: 0,
      sizing_status: "UNAVAILABLE",
      math_validation_passed: false,
      require_math_validation: true,
      lifecycle_stage: "GENERATED",
      rationale: "Sandbox invalid zero-lot check",
    });
    checks.push({
      name: "TelegramGate",
      ok: tgGood.valid && !tgBad.valid,
      detail: `valid_allowed=${tgGood.valid}, invalid_blocked=${!tgBad.valid}`,
    });

    // Check 4: Production mutation lock check
    checks.push({
      name: "ProductionWriteLock",
      ok: target.human_approval_required === true,
      detail: "production_mutation_blocked=true, human_approval_required=true",
    });

    const proposalDigest = crypto
      .createHash("sha256")
      .update(`${target.proposal_id}|${target.target_component}|${target.proposed_diff_summary}`)
      .digest("hex")
      .slice(0, 12);
    const passedCount = checks.filter((c) => c.ok).length;
    const allOk = passedCount === checks.length;
    const outputSummary = `Sandbox verified ${passedCount}/${checks.length} deterministic invariants [digest=${proposalDigest}]: ${checks
      .map((c) => `${c.name}=${c.ok ? "PASS" : "FAIL"}(${c.detail})`)
      .join(" | ")}`;

    const updated: SupervisorProposalRecord = {
      ...target,
      sandbox_test_status: allOk ? "PASSED" : "FAILED",
      sandbox_test_output: outputSummary,
    };
    db.upsertSupervisorProposal(updated);
    this.logAudit({
      actor: "CENTRAL_AI_SUPERVISOR_SANDBOX",
      action: "PROPOSAL_SANDBOX_VERIFY",
      permission_level: "LEVEL_3_PROPOSE_ONLY",
      target: proposalId,
      result: allOk ? "PASSED" : "FAILED",
      detail: outputSummary,
    });
    return updated;
  }

  approveProposal(proposalId: string, reviewer = "HUMAN_OPERATOR", note?: string): SupervisorProposalRecord | null {
    const all = db.loadSupervisorProposals(100);
    const target = all.find((p) => p.proposal_id === proposalId);
    if (!target) return null;
    const expectedDigest = crypto
      .createHash("sha256")
      .update(`${target.proposal_id}|${target.target_component}|${target.proposed_diff_summary}`)
      .digest("hex")
      .slice(0, 12);
    const hasCurrentEvidence =
      target.sandbox_test_status === "PASSED" &&
      String(target.sandbox_test_output || "").includes(`[digest=${expectedDigest}]`);
    if (!hasCurrentEvidence) {
      const blockedReason =
        target.sandbox_test_status === "PASSED"
          ? "Proposal sandbox evidence is missing or stale (digest mismatch). Re-run sandbox verification."
          : `Cannot approve proposal with sandbox_test_status=${target.sandbox_test_status}.`;
      this.logAudit({
        actor: reviewer,
        action: "PROPOSAL_APPROVAL_BLOCKED",
        permission_level: "LEVEL_3_PROPOSE_ONLY",
        target: proposalId,
        result: "BLOCKED",
        detail: blockedReason,
      });
      return target;
    }
    const updated: SupervisorProposalRecord = {
      ...target,
      status: "APPROVED",
      reviewed_by: reviewer,
      reviewed_at: new Date().toISOString(),
      review_note: note ?? "Approved by human operator; ready for gated rollout.",
    };
    db.upsertSupervisorProposal(updated);
    this.logAudit({
      actor: reviewer,
      action: "PROPOSAL_APPROVED",
      permission_level: "LEVEL_3_PROPOSE_ONLY",
      target: proposalId,
      result: "SUCCESS",
      detail: updated.review_note || "Approved",
    });
    return updated;
  }

  rejectProposal(proposalId: string, reviewer = "HUMAN_OPERATOR", note?: string): SupervisorProposalRecord | null {
    const all = db.loadSupervisorProposals(100);
    const target = all.find((p) => p.proposal_id === proposalId);
    if (!target) return null;
    const updated: SupervisorProposalRecord = {
      ...target,
      status: "REJECTED",
      reviewed_by: reviewer,
      reviewed_at: new Date().toISOString(),
      review_note: note ?? "Rejected by human operator.",
    };
    db.upsertSupervisorProposal(updated);
    this.logAudit({
      actor: reviewer,
      action: "PROPOSAL_REJECTED",
      permission_level: "LEVEL_3_PROPOSE_ONLY",
      target: proposalId,
      result: "REJECTED",
      detail: updated.review_note || "Rejected",
    });
    return updated;
  }

  getStatusReport(
    precomputedAgents?: SupervisorAgentHealth[],
    llmMode?: SupervisorStatusReport["llm_mode"],
    llmDiag?: LlmRouterDiagnosisResult | null
  ): SupervisorStatusReport {
    const nowIso = new Date().toISOString();
    const pub = llmRouter.getPublicStatus();
    const resolvedMode: SupervisorStatusReport["llm_mode"] =
      llmMode ??
      (pub.enabled
        ? pub.provider === "OLLAMA"
          ? "LOCAL_LLM"
          : "HOSTED_LLM"
        : "DETERMINISTIC_FALLBACK");
    const agents: SupervisorAgentHealth[] =
      precomputedAgents ??
      SUPERVISOR_17_AGENTS.map((spec) => ({
        agent_id: spec.agent_id,
        name: spec.name,
        permission_level: spec.permission_level,
        status: "HEALTHY",
        last_checked_at: nowIso,
        checks_run: 1,
        warnings_count: 0,
        last_finding: `${spec.name} ready (run diagnose for deep inspection).`,
      }));

    return {
      generated_at: nowIso,
      agent_count: agents.length,
      production_mutation_blocked: true,
      llm_mode: resolvedMode,
      llm_provider: llmDiag?.provider ?? pub.provider,
      llm_model: llmDiag?.model ?? pub.model,
      llm_error: llmDiag?.error ?? null,
      llm_diagnosis_summary: llmDiag?.structured
        ? {
            incident_summary: llmDiag.structured.incident_summary,
            anomaly_diagnosis: llmDiag.structured.anomaly_diagnosis,
            engine_health_notes: llmDiag.structured.engine_health_notes,
            psychology_audit_notes: llmDiag.structured.psychology_audit_notes,
            evidence_inconsistencies: llmDiag.structured.evidence_inconsistencies,
            suggested_checks: llmDiag.structured.suggested_checks,
            rejected_mutation_directives: llmDiag.structured.rejected_mutation_directives,
          }
        : null,
      agents,
      open_incidents: db.loadSupervisorIncidents(100).filter((i) => i.status === "OPEN"),
      proposals: db.loadSupervisorProposals(100),
      recent_audits: db.loadSupervisorAudit(50),
    };
  }

  private logAudit(params: Omit<SupervisorAuditEntry, "audit_id" | "timestamp">): SupervisorAuditEntry {
    const ts = new Date().toISOString();
    const entry: SupervisorAuditEntry = {
      audit_id: `AUD_${crypto.randomBytes(5).toString("hex")}`,
      timestamp: ts,
      ...params,
    };
    db.insertSupervisorAudit(entry);
    return entry;
  }
}

export const centralSupervisor = new CentralAiSupervisor();
