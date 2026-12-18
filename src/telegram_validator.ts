import crypto from "node:crypto";

export type AlertCategory =
  | "RESEARCH_EVENT"
  | "SCENARIO_TRANSITION"
  | "PAPER_LIFECYCLE"
  | "SYSTEM_HEALTH";

export interface TelegramValidationInput {
  alert_category?: AlertCategory;
  verdict?: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE" | "BLOCKED" | string;
  direction?: "BULLISH" | "BEARISH" | "NEUTRAL" | "BUY" | "SELL" | null;
  asset_class?: "FUTURES" | "OPTIONS" | "EQUITY" | "SPOT" | "COMMODITY" | string;
  assetClass?: string;
  instrument?: string;
  lots?: number | null;
  shares?: number | null;
  quantity?: number | null;
  lotsOrQty?: number | null;
  sizing_status?: string | null;
  sizingStatus?: string | null;
  require_sizing?: boolean;
  rationale?: string;
  message?: string;
  renderedMessage?: string;
  scenario_id?: string | null;
  primaryScenarioId?: string | null;
  primaryScenarioStatus?: string | null;
  scenario_name?: string | null;
  primary_score?: number | null;
  primaryScore?: number | null;
  recentStructureBreaks?: string[];
  conflictAcknowledgedInBody?: boolean;
  referencedZones?: Array<{ zone_id?: string; zone_freshness?: string }>;
  optionCheck?: {
    expiryOk?: boolean;
    tokenResolved?: boolean;
    spreadPct?: number | null;
    eligibilityStatus?: string | null;
    bid?: number | null;
    ask?: number | null;
  };
  claimedLiveMode?: boolean;
  competing_scenarios?: Array<{
    scenario_id?: string;
    score?: number;
    status?: string;
    direction?: string;
  }>;
  competingScenarios?: Array<{
    scenario_id?: string;
    score?: number;
    status?: string;
    direction?: string;
  }>;
  zone_status?: string | null;
  is_stale?: boolean;
  mode_tag?: string | null;
  freshness?: string | null;
  is_proxy_flow?: boolean;
  options_meta?: {
    expiry?: string | null;
    expired?: boolean;
    token?: string | null;
    bid?: number | null;
    ask?: number | null;
    spread_quality?: string | null;
    eligibility?: string | null;
  } | null;
  math_validation_passed?: boolean | null;
  require_math_validation?: boolean;
  lifecycle_stage?: string | null;
  entry_price?: number | null;
  stop_loss?: number | null;
  target_price?: number | null;
  dedupe_hash?: string | null;
}

export interface TelegramValidationResult {
  valid: boolean;
  blocked_reasons: string[];
  warnings: string[];
  allowed: boolean;
  reasons: string[];
}

export function validateTelegramAlertPayload(
  input: TelegramValidationInput
): TelegramValidationResult {
  const blocked: string[] = [];
  const warnings: string[] = [];

  const category: AlertCategory = input.alert_category || "RESEARCH_EVENT";
  const assetClass = String(input.asset_class || input.assetClass || "").toUpperCase();
  const breaksText = Array.isArray(input.recentStructureBreaks) ? input.recentStructureBreaks.join(" ") : "";
  const text = `${input.rationale || ""}\n${input.message || ""}\n${input.renderedMessage || ""}\n${breaksText}`;
  const textUpper = text.toUpperCase();
  const rawVerdict = String(input.verdict || "").toUpperCase();
  const rawDir = String(input.direction || "").toUpperCase();
  const dir =
    rawDir === "BUY" || rawDir === "BULLISH"
      ? "BULLISH"
      : rawDir === "SELL" || rawDir === "BEARISH"
      ? "BEARISH"
      : rawVerdict === "BUY"
      ? "BULLISH"
      : rawVerdict === "SELL"
      ? "BEARISH"
      : "NEUTRAL";

  const sizingStatus = input.sizing_status ?? input.sizingStatus ?? null;
  const lotsVal = input.lots ?? (assetClass !== "EQUITY" ? input.lotsOrQty ?? null : null);
  const sharesVal = input.shares ?? (assetClass === "EQUITY" ? input.lotsOrQty ?? null : null);
  const qtyVal = input.quantity ?? input.lotsOrQty ?? null;
  const primaryScenarioId = input.scenario_id ?? input.primaryScenarioId ?? null;
  const primaryScore = input.primary_score ?? input.primaryScore ?? null;
  const competing = input.competing_scenarios ?? input.competingScenarios ?? [];

  // 0. Strict separation: SYSTEM_HEALTH alerts must NEVER contain trade plans, BUY/SELL verdicts, SL, or targets
  if (category === "SYSTEM_HEALTH") {
    if (
      /\b(BUY|SELL)\b/i.test(text) ||
      /\bSL\s*:/i.test(text) ||
      /\bT1\b|\bT2\b|\bT3\b|\bTARGET\s*[123]?\s*:/i.test(text)
    ) {
      blocked.push(
        "SYSTEM_HEALTH_CONTAMINATED_WITH_TRADE_SIGNAL: SYSTEM_HEALTH alerts must never contain directional BUY/SELL verdicts, stop-loss, or target instructions"
      );
    }
  }

  // 1. Block zero-lot / unsized trade/setup alerts
  if (/\b0\s*LOT\(S\)|\b0\s*LOTS\b|\b0\s*SHARES\b/i.test(text)) {
    blocked.push("ZERO_OR_UNSIZED_POSITION_BLOCKED: Alert text contains 0 lot(s) or 0 shares");
  }
  if (sizingStatus && sizingStatus !== "SIZED") {
    blocked.push(`ZERO_OR_UNSIZED_POSITION_BLOCKED: sizing_status=${sizingStatus}`);
  }
  if (input.require_sizing || (typeof input.lotsOrQty === "number" && input.lotsOrQty <= 0)) {
    const isEquity = assetClass === "EQUITY";
    const qtyOk = isEquity
      ? typeof sharesVal === "number" && sharesVal > 0
      : typeof lotsVal === "number" && lotsVal > 0;
    const rawQtyOk = qtyOk || (typeof qtyVal === "number" && qtyVal > 0);
    const statusOk = !sizingStatus || sizingStatus === "SIZED";
    if (!qtyOk || !rawQtyOk || !statusOk) {
      blocked.push(
        `ZERO_OR_UNSIZED_POSITION_BLOCKED: sizing_status=${sizingStatus ?? "MISSING"}, lots=${lotsVal ?? "null"}, shares=${sharesVal ?? "null"}`
      );
    }
  }

  // 2. Block directional contradictions (primary setup direction vs embedded evidence)
  const isBearish = rawVerdict === "SELL" || dir === "BEARISH";
  const isBullish = rawVerdict === "BUY" || dir === "BULLISH";
  if (isBearish) {
    if (
      /\bBULLISH[\s_]+CHOCH\b|\bBULLISH[\s_]+BOS\b|\bBULLISH[\s_]+DISPLACEMENT\b/i.test(text)
    ) {
      blocked.push(
        "DIRECTIONAL_CONTRADICTION_BEARISH_VS_BULLISH_STRUCTURE: Bearish/SELL alert references BULLISH CHoCH/BOS in primary rationale"
      );
    }
  }
  if (isBullish) {
    if (
      /\bBEARISH[\s_]+CHOCH\b|\bBEARISH[\s_]+BOS\b|\bBEARISH[\s_]+5M[\s_]+EXPANSION\b|\bBEARISH[\s_]+EXPANSION\b|\bBEARISH[\s_]+EXPANSION[\s_]+5M\b/i.test(text)
    ) {
      blocked.push(
        "DIRECTIONAL_CONTRADICTION_BULLISH_VS_BEARISH_EVIDENCE: Bullish/BUY alert references Bearish expansion/CHoCH/BOS in primary rationale"
      );
    }
  }

  // 3. Block unacknowledged equal or stronger competing opposing scenario
  if (Array.isArray(competing) && competing.length && (isBullish || isBearish)) {
    const primaryDir = isBullish ? "BULLISH" : "BEARISH";
    const opposingStrong = competing.find((c) => {
      const cdRaw = String(c.direction || "").toUpperCase();
      const cd = cdRaw === "BUY" ? "BULLISH" : cdRaw === "SELL" ? "BEARISH" : cdRaw;
      if (cd !== "BULLISH" && cd !== "BEARISH") return false;
      if (cd === primaryDir) return false;
      const cScore = typeof c.score === "number" ? c.score : 0;
      const pScore = typeof primaryScore === "number" ? primaryScore : 0;
      const isStrongOrConfirmed =
        cScore >= pScore || c.status === "CONFIRMED_AS_RESEARCH" || c.status === "VALIDATED";
      return isStrongOrConfirmed;
    });
    const acknowledged =
      input.conflictAcknowledgedInBody === true ||
      (input.conflictAcknowledgedInBody !== false && /COMPETING CONFLICT|CONFLICT|OPPOSING/i.test(text));
    if (opposingStrong && !acknowledged) {
      blocked.push(
        `UNACKNOWLEDGED_COMPETING_SCENARIO_CONFLICT: Opposing scenario ${opposingStrong.scenario_id || "RIVAL"} (${opposingStrong.score ?? "?"}) competes with ${primaryDir} setup without warning`
      );
    }
  }

  // 4. Block sweep-without-confirmation reversals & continuation/reversal mismatch
  if (primaryScenarioId && /^(S03|S04|S05|S06|S07)$/.test(primaryScenarioId)) {
    if (/\bSWEEP_REVERSAL\b|\bFAILED_BREAKOUT_REVERSAL\b/i.test(text) && !/CHOCH/i.test(text)) {
      blocked.push(
        "SCENARIO_RATIONALE_MISMATCH: Continuation scenario carries reversal rationale without structural CHoCH"
      );
    }
  }
  if (/\bUNRESOLVED_SWEEP\b|\bBREACH_OBSERVED_NO_RECLAIM\b/i.test(text)) {
    blocked.push(
      "UNCONFIRMED_SWEEP_REVERSAL_BLOCKED: Sweep without reclaim/rejection cannot be sent as confirmed setup"
    );
  }

  // 5. Options contract pre-send validation
  if (assetClass === "OPTIONS" && category !== "SYSTEM_HEALTH") {
    const om = input.options_meta;
    const oc = input.optionCheck;
    if (!om && !oc) {
      blocked.push("UNVALIDATED_OPTION_CONTRACT: Missing options contract validation metadata");
    } else if (om) {
      const todayIst = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());
      if (!om.expiry) {
        blocked.push("OPTION_MISSING_EXPIRY: Option alert lacks expiry metadata");
      } else if (om.expired || om.expiry < todayIst) {
        blocked.push(`OPTION_EXPIRED_CONTRACT: Option contract expiry ${om.expiry} is expired`);
      }
      if (!om.token) {
        blocked.push("OPTION_MISSING_TOKEN: Option contract has no resolved broker token");
      }
      if (om.bid != null && om.ask != null && om.ask < om.bid) {
        blocked.push("OPTION_CROSSED_SPREAD: Option ask < bid");
      }
      if (om.spread_quality === "WIDE" || om.spread_quality === "INVALID_CROSSED") {
        blocked.push(`OPTION_WIDE_OR_INVALID_SPREAD: Spread quality is ${om.spread_quality}`);
      }
      if (om.eligibility && om.eligibility !== "PAPER_SIMULATION_ELIGIBLE" && input.require_sizing) {
        blocked.push(`OPTION_INELIGIBLE: Option eligibility is ${om.eligibility}`);
      }
    } else if (oc) {
      if (oc.expiryOk === false) blocked.push("OPTION_EXPIRED_CONTRACT: Option contract expiry check failed");
      if (oc.tokenResolved === false) blocked.push("OPTION_MISSING_TOKEN: Option contract token unresolved");
      if (oc.spreadPct != null && oc.spreadPct > 2.5) {
        blocked.push(`OPTION_WIDE_OR_INVALID_SPREAD: Spread ${oc.spreadPct}% exceeds threshold`);
      }
      if (oc.bid != null && oc.ask != null && oc.ask < oc.bid) {
        blocked.push("OPTION_CROSSED_SPREAD: Option ask < bid");
      }
      if (oc.eligibilityStatus && oc.eligibilityStatus !== "PAPER_SIMULATION_ELIGIBLE") {
        blocked.push(`OPTION_INELIGIBLE: Option eligibility is ${oc.eligibilityStatus}`);
      }
    }
  }

  // 6. Zone & data honesty checks
  if (
    input.zone_status &&
    ["INVALIDATED", "EXPIRED", "MISSING"].includes(input.zone_status.toUpperCase()) &&
    /ACTIVE\s+ZONE/i.test(text)
  ) {
    blocked.push(`INVALID_ZONE_CLAIMED_ACTIVE: Zone status is ${input.zone_status}`);
  }
  if (Array.isArray(input.referencedZones)) {
    for (const rz of input.referencedZones) {
      const zf = String(rz.zone_freshness || "").toUpperCase();
      if (["INVALIDATED", "EXPIRED", "MISSING"].includes(zf) && /ZONE.*ACTIVE|ACTIVE.*ZONE/i.test(text)) {
        blocked.push(`INVALID_ZONE_CLAIMED_ACTIVE: Zone ${rz.zone_id || "ZONE"} is ${zf}`);
      }
    }
  }
  if (/UNKNOWN\s*[:=]?\s*\d+(\.\d+)?\s*%|UNKNOWN%/i.test(text)) {
    blocked.push("UNKNOWN_PROBABILITY_AS_PERCENT: UNKNOWN metric rendered with numeric percentage");
  }
  if (input.is_proxy_flow && /(OBSERVED\s+INSTITUTIONAL\s+ABSORPTION|TRUE\s+ORDER\s+FLOW\s+FOOTPRINT)/i.test(text)) {
    blocked.push("PROXY_OVERSTATED_AS_OBSERVED: Proxy flow overstated as observed institutional footprint");
  }
  if (
    (input.is_stale || input.freshness === "LIVE_STALE" || input.mode_tag === "HISTORICAL" || input.claimedLiveMode === false) &&
    /\bLIVE\b/i.test(textUpper) &&
    !/(HISTORICAL|STALE|LIVE_FUTURES_CONFIRMED|RESEARCH TRACKER)/i.test(textUpper)
  ) {
    blocked.push("STALE_OR_HISTORICAL_PRESENTED_AS_LIVE: Alert labels stale/historical data as LIVE");
  }

  // 7. Phase 21 Math & Signal Lifecycle Gate before Telegram publication
  if (category !== "SYSTEM_HEALTH") {
    if (input.math_validation_passed === false || (input.require_math_validation && input.math_validation_passed !== true)) {
      blocked.push(
        `MATH_VALIDATION_FAILED: Signal failed Trade Plan math validation (math_validation_passed=${String(input.math_validation_passed)})`
      );
    }
    if (input.lifecycle_stage) {
      const st = String(input.lifecycle_stage).toUpperCase();
      if (["SUPPRESSED_DUPLICATE", "INVALIDATED", "EXPIRED", "CLOSED_WIN", "CLOSED_LOSS", "MATH_REJECTED"].includes(st)) {
        blocked.push(`INVALID_LIFECYCLE_STAGE_FOR_ALERT: lifecycle_stage=${st}`);
      }
    }
    if (input.entry_price != null && input.stop_loss != null) {
      if (isBullish && input.stop_loss >= input.entry_price) {
        blocked.push("INVALID_LONG_STOP_ABOVE_ENTRY: Bullish alert has stop_loss >= entry_price");
      }
      if (isBearish && input.stop_loss <= input.entry_price) {
        blocked.push("INVALID_SHORT_STOP_BELOW_ENTRY: Bearish alert has stop_loss <= entry_price");
      }
      if (input.target_price != null) {
        if (isBullish && input.target_price <= input.entry_price) {
          blocked.push("INVALID_LONG_TARGET_BELOW_ENTRY: Bullish alert has target_price <= entry_price");
        }
        if (isBearish && input.target_price >= input.entry_price) {
          blocked.push("INVALID_SHORT_TARGET_ABOVE_ENTRY: Bearish alert has target_price >= entry_price");
        }
      }
    }
  }

  const valid = blocked.length === 0;
  return {
    valid,
    blocked_reasons: blocked,
    warnings,
    allowed: valid,
    reasons: blocked,
  };
}

export function buildEventIdentitySignalId(params: {
  instrument: string;
  underlying?: string;
  scenario_id?: string | null;
  scenarioId?: string | null;
  direction: string;
  evidence_timestamp?: string;
  evidenceTimestamp?: string;
  timeframe: string;
  config_version?: string;
  transition?: string;
  entry?: number;
  stopLoss?: number;
}): string {
  const scen = (params.scenario_id || params.scenarioId || "CORE").replace(/[^A-Za-z0-9_-]/g, "");
  const inst = params.instrument.replace(/[^A-Za-z0-9_-]/g, "");
  const dir = params.direction.toUpperCase();
  const evTs = params.evidence_timestamp || params.evidenceTimestamp || "";
  const trans = (params.transition || "NEW_SETUP").toUpperCase();
  const digest = crypto
    .createHash("sha1")
    .update(
      `${inst}|${scen}|${dir}|${evTs}|${params.timeframe}|${params.config_version || "1.0"}|${trans}`
    )
    .digest("hex")
    .slice(0, 12);
  return `EVT-${inst}-${scen}-${dir}-${trans}-${digest}`;
}
