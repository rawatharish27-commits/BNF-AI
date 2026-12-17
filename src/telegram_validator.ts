import crypto from "node:crypto";

export type AlertCategory =
  | "RESEARCH_EVENT"
  | "SCENARIO_TRANSITION"
  | "PAPER_LIFECYCLE"
  | "SYSTEM_HEALTH";

export interface TelegramValidationInput {
  alert_category: AlertCategory;
  verdict?: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE" | "BLOCKED" | string;
  direction?: "BULLISH" | "BEARISH" | "NEUTRAL" | null;
  asset_class?: "FUTURES" | "OPTIONS" | "EQUITY" | "SPOT" | string;
  instrument?: string;
  lots?: number | null;
  shares?: number | null;
  quantity?: number | null;
  sizing_status?: string | null;
  require_sizing?: boolean;
  rationale?: string;
  message?: string;
  scenario_id?: string | null;
  scenario_name?: string | null;
  primary_score?: number | null;
  competing_scenarios?: Array<{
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
}

export interface TelegramValidationResult {
  valid: boolean;
  blocked_reasons: string[];
  warnings: string[];
}

export function validateTelegramAlertPayload(
  input: TelegramValidationInput
): TelegramValidationResult {
  const blocked: string[] = [];
  const warnings: string[] = [];

  const text = `${input.rationale || ""}\n${input.message || ""}`;
  const textUpper = text.toUpperCase();
  const dir = input.direction
    ? input.direction
    : input.verdict === "BUY"
    ? "BULLISH"
    : input.verdict === "SELL"
    ? "BEARISH"
    : "NEUTRAL";

  // 1. Block zero-lot / unsized trade/setup alerts
  if (/\b0\s*LOT\(S\)|\b0\s*LOTS\b|\b0\s*SHARES\b/i.test(text)) {
    blocked.push("ZERO_OR_UNSIZED_POSITION_BLOCKED: Alert text contains 0 lot(s) or 0 shares");
  }
  if (input.require_sizing) {
    const isEquity = String(input.asset_class || "").toUpperCase() === "EQUITY";
    const qtyOk = isEquity
      ? typeof input.shares === "number" && input.shares > 0
      : typeof input.lots === "number" && input.lots > 0;
    const rawQtyOk =
      qtyOk || (typeof input.quantity === "number" && input.quantity > 0);
    const statusOk =
      !input.sizing_status || input.sizing_status === "SIZED";
    if (!qtyOk || !rawQtyOk || !statusOk) {
      blocked.push(
        `UNSIZED_SETUP_BLOCKED: sizing_status=${input.sizing_status ?? "MISSING"}, lots=${input.lots ?? "null"}, shares=${input.shares ?? "null"}`
      );
    }
  }

  // 2. Block directional contradictions (primary setup direction vs embedded evidence)
  const isBearish = input.verdict === "SELL" || dir === "BEARISH";
  const isBullish = input.verdict === "BUY" || dir === "BULLISH";
  if (isBearish) {
    if (
      (/\bBULLISH[\s_]+CHOCH\b|\bBULLISH[\s_]+BOS\b|\bBULLISH[\s_]+DISPLACEMENT\b/i.test(text)) &&
      !/(CONFLICT|OPPOSED BY|WARNING|BLOCKED)/i.test(text)
    ) {
      blocked.push(
        "DIRECTIONAL_CONTRADICTION_BEARISH_VS_BULLISH_STRUCTURE: Bearish/SELL alert references BULLISH CHoCH/BOS in primary rationale"
      );
    }
  }
  if (isBullish) {
    if (
      (/\bBEARISH[\s_]+CHOCH\b|\bBEARISH[\s_]+BOS\b|\bBEARISH[\s_]+5M[\s_]+EXPANSION\b|\bBEARISH[\s_]+EXPANSION\b/i.test(text)) &&
      !/(CONFLICT|OPPOSED BY|WARNING|BLOCKED)/i.test(text)
    ) {
      blocked.push(
        "DIRECTIONAL_CONTRADICTION_BULLISH_VS_BEARISH_EVIDENCE: Bullish/BUY alert references Bearish expansion/CHoCH/BOS in primary rationale"
      );
    }
  }

  // 3. Block unacknowledged equal or stronger competing opposing scenario
  if (
    Array.isArray(input.competing_scenarios) &&
    input.competing_scenarios.length &&
    (isBullish || isBearish)
  ) {
    const primaryDir = isBullish ? "BULLISH" : "BEARISH";
    const opposingStrong = input.competing_scenarios.find((c) => {
      const cd = String(c.direction || "").toUpperCase();
      if (cd !== "BULLISH" && cd !== "BEARISH") return false;
      if (cd === primaryDir) return false;
      const cScore = typeof c.score === "number" ? c.score : 0;
      const pScore = typeof input.primary_score === "number" ? input.primary_score : 0;
      const isStrongOrConfirmed =
        cScore >= pScore || c.status === "CONFIRMED_AS_RESEARCH";
      return isStrongOrConfirmed;
    });
    if (opposingStrong && !/COMPETING CONFLICT|CONFLICT|OPPOSING/i.test(text)) {
      blocked.push(
        `UNACKNOWLEDGED_COMPETING_SCENARIO_CONFLICT: Opposing scenario ${opposingStrong.scenario_id || "RIVAL"} (${opposingStrong.score ?? "?"}) competes with ${primaryDir} setup without warning`
      );
    }
  }

  // 4. Block sweep-without-confirmation reversals & continuation/reversal mismatch
  if (input.scenario_id && /^(S03|S04|S05|S06|S07)$/.test(input.scenario_id)) {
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
  if (String(input.asset_class || "").toUpperCase() === "OPTIONS" && input.alert_category !== "SYSTEM_HEALTH") {
    const om = input.options_meta;
    if (!om) {
      blocked.push("UNVALIDATED_OPTION_CONTRACT: Missing options contract validation metadata");
    } else {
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
  if (/UNKNOWN\s*[:=]\s*\d+(\.\d+)?\s*%/i.test(text)) {
    blocked.push("UNKNOWN_PROBABILITY_AS_PERCENT: UNKNOWN metric rendered with numeric percentage");
  }
  if (input.is_proxy_flow && /(OBSERVED\s+INSTITUTIONAL\s+ABSORPTION|TRUE\s+ORDER\s+FLOW\s+FOOTPRINT)/i.test(text)) {
    blocked.push("PROXY_OVERSTATED_AS_OBSERVED: Proxy flow overstated as observed institutional footprint");
  }
  if (
    (input.is_stale || input.freshness === "LIVE_STALE" || input.mode_tag === "HISTORICAL") &&
    /\bLIVE\b/i.test(textUpper) &&
    !/(HISTORICAL|STALE|LIVE_FUTURES_CONFIRMED|RESEARCH TRACKER)/i.test(textUpper)
  ) {
    blocked.push("STALE_OR_HISTORICAL_PRESENTED_AS_LIVE: Alert labels stale/historical data as LIVE");
  }

  return {
    valid: blocked.length === 0,
    blocked_reasons: blocked,
    warnings,
  };
}

export function buildEventIdentitySignalId(params: {
  instrument: string;
  scenario_id?: string | null;
  direction: string;
  evidence_timestamp: string;
  timeframe: string;
  config_version?: string;
  transition?: string;
}): string {
  const scen = (params.scenario_id || "CORE").replace(/[^A-Za-z0-9_-]/g, "");
  const inst = params.instrument.replace(/[^A-Za-z0-9_-]/g, "");
  const dir = params.direction.toUpperCase();
  const trans = (params.transition || "NEW_SETUP").toUpperCase();
  const digest = crypto
    .createHash("sha1")
    .update(
      `${inst}|${scen}|${dir}|${params.evidence_timestamp}|${params.timeframe}|${params.config_version || "1.0"}|${trans}`
    )
    .digest("hex")
    .slice(0, 12);
  return `EVT-${inst}-${scen}-${dir}-${trans}-${digest}`;
}
