import crypto from "node:crypto";
import type {
  AdaptiveDecisionReport,
  AssetResearchPathReport,
  AssetResearchPathType,
  CandidateSelectionItem,
  CandidateSelectionReport,
  SignalDuplicateIdentity,
  SignalLifecycleStage,
} from "./types.js";

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function normalizeAssetResearchPath(assetClass: string, instrument?: string): AssetResearchPathType {
  const ac = String(assetClass || "").toUpperCase();
  const inst = String(instrument || "").toUpperCase();
  if (ac === "COMMODITY" || inst.startsWith("MCX-")) return "MCX";
  if (ac === "OPTIONS" || inst.endsWith("-CE") || inst.endsWith("-PE")) return "OPTIONS";
  if (ac === "FUTURES" || inst.includes("-FUT")) return "FUTURES";
  return "CASH_EQUITY";
}

export function validateAssetResearchPath(params: {
  instrument: string;
  assetClass: string;
  isExpired?: boolean;
  hasPriceBars: boolean;
  lotSize?: number | null;
  tickSize?: number | null;
  hasOi?: boolean;
  hasGreeks?: boolean;
  isRolloverNear?: boolean;
  mcxSessionValid?: boolean;
  liquidityAvgTurnover?: number | null;
  spreadPct?: number | null;
}): AssetResearchPathReport {
  const pathType = normalizeAssetResearchPath(params.assetClass, params.instrument);
  const supported: string[] = [];
  const unsupported: string[] = [];
  const checks: string[] = [];
  const failures: string[] = [];

  if (!params.hasPriceBars) {
    failures.push("PRICE_BARS_MISSING");
  } else {
    checks.push("OHLC_SERIES_PRESENT");
  }

  if (pathType === "CASH_EQUITY") {
    supported.push("OHLC", "VOLUME", "VWAP", "DELIVERY_UNCONFIRMED_OPTIONAL");
    unsupported.push("OPTION_GREEKS", "FUTURES_OI", "EXPIRY_CONTRACT");
    const lot = params.lotSize ?? 1;
    if (lot !== 1) checks.push(`LOT_SIZE=${lot}`);
    else checks.push("EQUITY_LOT_SIZE=1");
    if (params.liquidityAvgTurnover != null && params.liquidityAvgTurnover < 1_000_000) {
      failures.push("EQUITY_LIQUIDITY_BELOW_THRESHOLD");
    }
  } else if (pathType === "FUTURES") {
    supported.push("OHLC", "VOLUME", "FUTURES_OI", "BASIS", "EXPIRY_TRACKING");
    unsupported.push("OPTION_GREEKS", "STRIKE_CHAIN");
    if (params.isExpired) failures.push("FUTURES_CONTRACT_EXPIRED");
    else checks.push("FUTURES_EXPIRY_ACTIVE");
    if (!params.lotSize || params.lotSize <= 0) failures.push("FUTURES_LOT_SIZE_MISSING");
    else checks.push(`FUTURES_LOT_SIZE=${params.lotSize}`);
    if (params.isRolloverNear) checks.push("NEAR_EXPIRY_ROLLOVER_WINDOW");
    if (params.hasOi) checks.push("FUTURES_OI_OBSERVED");
    else checks.push("FUTURES_OI_UNKNOWN");
  } else if (pathType === "OPTIONS") {
    supported.push("OHLC", "VOLUME", "OPTION_OI", "IV_GREEKS", "EXPIRY_STRIKE_TYPE");
    unsupported.push("SPOT_DELIVERY");
    const upper = params.instrument.toUpperCase();
    const hasSide = upper.includes("CE") || upper.includes("PE");
    if (!hasSide) failures.push("OPTION_RIGHT_CE_PE_MISSING");
    else checks.push("OPTION_RIGHT_VERIFIED");
    if (params.isExpired) failures.push("OPTION_CONTRACT_EXPIRED");
    else checks.push("OPTION_EXPIRY_ACTIVE");
    if (!params.lotSize || params.lotSize <= 0) failures.push("OPTION_LOT_SIZE_MISSING");
    else checks.push(`OPTION_LOT_SIZE=${params.lotSize}`);
    if (params.hasGreeks) checks.push("OPTION_GREEKS_OBSERVED");
    else checks.push("OPTION_GREEKS_UNKNOWN");
  } else if (pathType === "MCX") {
    supported.push("OHLC", "VOLUME", "COMMODITY_OI", "MCX_SESSION_CALENDAR", "LOT_MULTIPLIER");
    unsupported.push("NSE_EQUITY_BREADTH");
    if (params.isExpired) failures.push("MCX_CONTRACT_EXPIRED");
    if (params.mcxSessionValid === false) failures.push("MCX_HOLIDAY_OR_CLOSED_BLOCK");
    else checks.push("MCX_SESSION_ELIGIBLE");
    if (!params.lotSize || params.lotSize <= 0) failures.push("MCX_CONTRACT_MULTIPLIER_MISSING");
    else checks.push(`MCX_LOT_SIZE=${params.lotSize}`);
    if (!params.tickSize || params.tickSize <= 0) failures.push("MCX_TICK_SIZE_MISSING");
    else checks.push(`MCX_TICK_SIZE=${params.tickSize}`);
  }

  if (params.spreadPct != null && params.spreadPct > 1.5) {
    failures.push(`SPREAD_TOO_WIDE (${round2(params.spreadPct)}%)`);
  }

  return {
    instrument: params.instrument,
    asset_path: pathType,
    eligible: failures.length === 0,
    supported_fields: supported,
    unsupported_fields: unsupported,
    validation_checks: checks,
    failure_reasons: failures,
  };
}

export function buildSignalDuplicateIdentity(params: {
  instrument: string;
  asset_class: string;
  timeframe: string;
  scenario_id: string;
  direction: string;
  candle_timestamp: string;
}): SignalDuplicateIdentity {
  const raw = `${params.instrument}|${params.asset_class}|${params.timeframe}|${params.scenario_id}|${params.direction}|${params.candle_timestamp}`;
  const dedupe_hash = crypto.createHash("sha1").update(raw).digest("hex").slice(0, 16);
  return {
    instrument: params.instrument,
    asset_class: params.asset_class,
    timeframe: params.timeframe,
    scenario_id: params.scenario_id,
    direction: params.direction,
    candle_timestamp: params.candle_timestamp,
    dedupe_hash,
  };
}

const VALID_LIFECYCLE_TRANSITIONS: Record<SignalLifecycleStage, SignalLifecycleStage[]> = {
  GENERATED: ["MATH_VALIDATED", "INVALIDATED", "EXPIRED", "SUPPRESSED_DUPLICATE"],
  MATH_VALIDATED: ["SELECTED", "INVALIDATED", "EXPIRED", "SUPPRESSED_DUPLICATE"],
  SELECTED: ["PUBLISHED_ALERT", "PAPER_OPEN", "INVALIDATED", "EXPIRED", "SUPPRESSED_DUPLICATE"],
  PUBLISHED_ALERT: ["PAPER_OPEN", "INVALIDATED", "EXPIRED"],
  PAPER_OPEN: ["TP_PARTIAL", "CLOSED_WIN", "CLOSED_LOSS", "INVALIDATED", "EXPIRED"],
  TP_PARTIAL: ["CLOSED_WIN", "CLOSED_LOSS", "INVALIDATED", "EXPIRED"],
  CLOSED_WIN: [],
  CLOSED_LOSS: [],
  INVALIDATED: [],
  EXPIRED: [],
  SUPPRESSED_DUPLICATE: [],
};

export function isValidSignalLifecycleTransition(fromStage: SignalLifecycleStage, toStage: SignalLifecycleStage): boolean {
  if (fromStage === toStage) return true;
  return (VALID_LIFECYCLE_TRANSITIONS[fromStage] || []).includes(toStage);
}

export interface CandidateEvaluationEntry {
  report: AdaptiveDecisionReport;
  sector?: string | null;
  spreadPct?: number | null;
  assetPath: AssetResearchPathReport;
  rr?: number | null;
}

export function runCandidateSelectionLayer(params: {
  entries: CandidateEvaluationEntry[];
  universeSize?: number;
  existingDedupeHashes?: Set<string>;
  maxPositions?: number;
  maxSectorExposure?: number;
  maxSpreadPct?: number;
  minScore?: number;
}): CandidateSelectionReport {
  const maxPositions = Math.max(1, params.maxPositions ?? 3);
  const maxSectorExposure = Math.max(1, params.maxSectorExposure ?? 2);
  const maxSpreadPct = Math.max(0.05, params.maxSpreadPct ?? 1.0);
  const minScore = Math.max(0, params.minScore ?? 45);
  const seenHashes = new Set<string>(params.existingDedupeHashes || []);

  let invalidCount = 0;
  let eligibleCount = 0;
  let rejectedCount = 0;
  let conflictedCount = 0;
  let duplicateCount = 0;

  const evaluatedItems: CandidateSelectionItem[] = [];
  const reasons: string[] = [];

  for (const entry of params.entries) {
    const { report, assetPath } = entry;
    const dec = report.research_decision;
    const plan = report.validated_trade_plan;
    const sig = report.primary_signal;
    const dir = (sig?.direction ?? dec?.direction ?? "NEUTRAL") as "BULLISH" | "BEARISH" | "NEUTRAL";
    const scId = dec?.winning_scenario_id ?? sig?.scenario_id ?? "S15";
    const rawScore = dec?.confidence_raw ?? sig?.evidence_score ?? 0;
    const rr = plan?.risk_reward_tp1 ?? sig?.risk_reward_ratio ?? entry.rr ?? null;
    const ts = dec?.timestamp ?? sig?.timestamp ?? report.generated_at;

    const dupId = buildSignalDuplicateIdentity({
      instrument: report.instrument,
      asset_class: report.asset_class,
      timeframe: report.timeframe,
      scenario_id: scId,
      direction: dir,
      candle_timestamp: ts,
    });

    const isInvalid =
      report.overall_status === "BLOCKED" ||
      dec?.decision_state === "DATA_BLOCKED" ||
      dec?.decision_state === "MATH_REJECTED" ||
      !assetPath.eligible ||
      (plan != null && !plan.validation.passed);

    if (isInvalid) {
      invalidCount++;
      const why =
        dec?.decision_state === "MATH_REJECTED"
          ? "Rejected: trade plan failed independent math validation"
          : !assetPath.eligible
          ? `Rejected: asset path check failed (${assetPath.failure_reasons.join(", ")})`
          : "Rejected: data integrity block or expired contract";
      evaluatedItems.push({
        instrument: report.instrument,
        asset_class: report.asset_class,
        asset_path: assetPath.asset_path,
        timeframe: report.timeframe,
        scenario_id: scId,
        direction: dir,
        decision_state: dec?.decision_state ?? "DATA_BLOCKED",
        score: rawScore,
        rank_score: 0,
        rr_tp1: rr,
        sector: entry.sector ?? null,
        dedupe_hash: dupId.dedupe_hash,
        status: "INVALID",
        reason: why,
        trade_plan_passed: Boolean(plan?.validation.passed),
      });
      continue;
    }

    if (report.overall_status === "CONFLICTED" || dec?.decision_state === "CONFLICTED") {
      conflictedCount++;
      evaluatedItems.push({
        instrument: report.instrument,
        asset_class: report.asset_class,
        asset_path: assetPath.asset_path,
        timeframe: report.timeframe,
        scenario_id: scId,
        direction: dir,
        decision_state: "CONFLICTED",
        score: rawScore,
        rank_score: 0,
        rr_tp1: rr,
        sector: entry.sector ?? null,
        dedupe_hash: dupId.dedupe_hash,
        status: "CONFLICTED",
        reason: "Preserved directional conflict — excluded from automatic selection",
        trade_plan_passed: Boolean(plan?.validation.passed),
      });
      continue;
    }

    const actionableState =
      dec?.decision_state === "BULLISH_BIAS" ||
      dec?.decision_state === "BEARISH_BIAS" ||
      report.overall_status === "CONFIRMED_AS_RESEARCH" ||
      report.overall_status === "CANDIDATE" ||
      report.overall_status === "DATA_WARNING";

    if (!actionableState || dir === "NEUTRAL" || rawScore < minScore) {
      rejectedCount++;
      evaluatedItems.push({
        instrument: report.instrument,
        asset_class: report.asset_class,
        asset_path: assetPath.asset_path,
        timeframe: report.timeframe,
        scenario_id: scId,
        direction: dir,
        decision_state: dec?.decision_state ?? "NO_TRADE_ABSTAIN",
        score: rawScore,
        rank_score: 0,
        rr_tp1: rr,
        sector: entry.sector ?? null,
        dedupe_hash: dupId.dedupe_hash,
        status: "REJECTED",
        reason: !actionableState
          ? `Abstained (${dec?.decision_state ?? report.overall_status})`
          : `Evidence score ${rawScore} below threshold ${minScore}`,
        trade_plan_passed: Boolean(plan?.validation.passed),
      });
      continue;
    }

    if (entry.spreadPct != null && entry.spreadPct > maxSpreadPct) {
      rejectedCount++;
      evaluatedItems.push({
        instrument: report.instrument,
        asset_class: report.asset_class,
        asset_path: assetPath.asset_path,
        timeframe: report.timeframe,
        scenario_id: scId,
        direction: dir,
        decision_state: dec?.decision_state ?? "NO_TRADE_ABSTAIN",
        score: rawScore,
        rank_score: 0,
        rr_tp1: rr,
        sector: entry.sector ?? null,
        dedupe_hash: dupId.dedupe_hash,
        status: "REJECTED",
        reason: `Spread ${round2(entry.spreadPct)}% exceeds max ${maxSpreadPct}%`,
        trade_plan_passed: Boolean(plan?.validation.passed),
      });
      continue;
    }

    if (seenHashes.has(dupId.dedupe_hash)) {
      duplicateCount++;
      evaluatedItems.push({
        instrument: report.instrument,
        asset_class: report.asset_class,
        asset_path: assetPath.asset_path,
        timeframe: report.timeframe,
        scenario_id: scId,
        direction: dir,
        decision_state: dec?.decision_state ?? "NO_TRADE_ABSTAIN",
        score: rawScore,
        rank_score: rawScore,
        rr_tp1: rr,
        sector: entry.sector ?? null,
        dedupe_hash: dupId.dedupe_hash,
        status: "DUPLICATE",
        reason: `Duplicate suppressed for hash ${dupId.dedupe_hash}`,
        trade_plan_passed: Boolean(plan?.validation.passed),
      });
      continue;
    }

    seenHashes.add(dupId.dedupe_hash);
    eligibleCount++;
    const statusBonus = report.overall_status === "CONFIRMED_AS_RESEARCH" ? 15 : 5;
    const calBonus = dec?.calibration_status === "CALIBRATED" ? 10 : 0;
    const rrBonus = rr != null ? Math.min(15, round2(rr * 5)) : 0;
    const rankScore = round2(rawScore + statusBonus + calBonus + rrBonus);

    evaluatedItems.push({
      instrument: report.instrument,
      asset_class: report.asset_class,
      asset_path: assetPath.asset_path,
      timeframe: report.timeframe,
      scenario_id: scId,
      direction: dir,
      decision_state: dec?.decision_state ?? "WAIT_WATCH",
      score: rawScore,
      rank_score: rankScore,
      rr_tp1: rr,
      sector: entry.sector ?? null,
      dedupe_hash: dupId.dedupe_hash,
      status: "REJECTED", // upgraded to SELECTED below if within portfolio caps
      reason: "Eligible awaiting rank & sector cap selection",
      trade_plan_passed: Boolean(plan?.validation.passed),
    });
  }

  const eligiblePool = evaluatedItems
    .filter((i) => i.rank_score > 0 && i.status !== "DUPLICATE")
    .sort((a, b) => b.rank_score - a.rank_score || b.score - a.score);

  const selectedCandidates: CandidateSelectionItem[] = [];
  const sectorCounts = new Map<string, number>();

  for (const item of eligiblePool) {
    if (selectedCandidates.length >= maxPositions) {
      rejectedCount++;
      item.status = "REJECTED";
      item.reason = `Portfolio max concurrent cap reached (${maxPositions})`;
      continue;
    }
    const secKey = item.sector ? item.sector.toUpperCase() : null;
    if (secKey) {
      const curSec = sectorCounts.get(secKey) ?? 0;
      if (curSec >= maxSectorExposure) {
        rejectedCount++;
        item.status = "REJECTED";
        item.reason = `Sector exposure cap reached for ${secKey} (${maxSectorExposure})`;
        continue;
      }
      sectorCounts.set(secKey, curSec + 1);
    }
    item.status = "SELECTED";
    item.reason = `Selected #${selectedCandidates.length + 1} (rank_score=${item.rank_score}, rr=${item.rr_tp1 ?? "--"})`;
    selectedCandidates.push(item);
  }

  if (selectedCandidates.length) {
    reasons.push(
      `Selected ${selectedCandidates.length}/${eligibleCount} eligible candidates across ${params.entries.length} scanned.`
    );
  } else {
    reasons.push(
      `0 candidates selected (scanned=${params.entries.length}, invalid=${invalidCount}, conflicted=${conflictedCount}, duplicates=${duplicateCount}, rejected=${rejectedCount}).`
    );
  }

  return {
    generated_at: new Date().toISOString(),
    universe_size: params.universeSize ?? params.entries.length,
    scanned_count: params.entries.length,
    invalid_count: invalidCount,
    eligible_count: eligibleCount,
    rejected_count: rejectedCount,
    conflicted_count: conflictedCount,
    duplicate_count: duplicateCount,
    selected_count: selectedCandidates.length,
    max_positions_cap: maxPositions,
    max_sector_exposure_cap: maxSectorExposure,
    selected_candidates: selectedCandidates,
    all_candidates: evaluatedItems,
    selection_reasons: reasons,
  };
}
