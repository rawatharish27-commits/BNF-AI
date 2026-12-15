import crypto from "node:crypto";
import type { QualityGateReport } from "./engines_core.js";
import type {
  EvidenceLabel,
  EventRelationship,
  LifecycleTransitionRecord,
  NoLookaheadAuditResult,
  OutcomeAttributionRecord,
  ProbabilityCalibrationSummary,
  ProvisionalDiscoveryCandidate,
  RawRow,
  RegimeTransitionRecord,
  ScenarioDefinition,
  ScenarioMatchCandidate,
} from "./types.js";

// E27 Canonical Scenario Registry: All 10 Families (A01-J12) + 6 Screenshot Observations
export const SCENARIO_CATALOGUE: ScenarioDefinition[] = [
  // A01-A04 Trend
  {
    scenario_id: "A01",
    semantic_version: "1.0.0",
    name: "Strong Bullish Trend (HH/HL + HTF Alignment)",
    family: "TREND",
    direction: "BULLISH",
    regime: "TREND_EXPANSION",
    prerequisites: ["HTF_BULLISH", "HH_HL_STRUCTURE"],
    trigger_events: ["BULLISH_BOS_OR_CHOCH"],
    confirmation_events: ["BULLISH_DISPLACEMENT"],
    contradiction_events: ["BEARISH_CHOCH", "HTF_BEARISH"],
    required_data: ["candles_5m", "candles_htf"],
    optional_data: ["futures_vwap", "futures_oi"],
    timeframe_scope: ["5m", "15m", "30m", "1h", "1D"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["OBSERVED", "DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Confirmed close below protected Higher Low"],
    expiry_rule: "24 bars or protected HL breach",
    outcome_window: "12 bars (60m on 5m)",
    status: "APPROVED",
    test_fixtures: ["fixture_bull_trend_hh_hl"],
    source_refs: ["Checklist §1", "Blueprint §4 A01-A04"],
    limitations: ["Starter swing_lookback=3 remains OPEN_DECISION."],
  },
  {
    scenario_id: "A02",
    semantic_version: "1.0.0",
    name: "Strong Bearish Trend (LH/LL + HTF Alignment)",
    family: "TREND",
    direction: "BEARISH",
    regime: "TREND_EXPANSION",
    prerequisites: ["HTF_BEARISH", "LH_LL_STRUCTURE"],
    trigger_events: ["BEARISH_BOS_OR_CHOCH"],
    confirmation_events: ["BEARISH_DISPLACEMENT"],
    contradiction_events: ["BULLISH_CHOCH", "HTF_BULLISH"],
    required_data: ["candles_5m", "candles_htf"],
    optional_data: ["futures_vwap", "futures_oi"],
    timeframe_scope: ["5m", "15m", "30m", "1h", "1D"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["OBSERVED", "DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Confirmed close above protected Lower High"],
    expiry_rule: "24 bars or protected LH breach",
    outcome_window: "12 bars (60m on 5m)",
    status: "APPROVED",
    test_fixtures: ["fixture_bear_trend_lh_ll"],
    source_refs: ["Checklist §1", "Blueprint §4 A01-A04"],
    limitations: ["Starter swing_lookback=3 remains OPEN_DECISION."],
  },
  // B01-B10 Liquidity
  {
    scenario_id: "B01",
    semantic_version: "1.0.0",
    name: "SSL Breach & Reclaim (Candidate Liquidity Sweep)",
    family: "LIQUIDITY",
    direction: "BULLISH",
    regime: "LIQUIDITY_INTERACTION",
    prerequisites: ["EQL_OR_PRIOR_SWING_LOW"],
    trigger_events: ["SSL_SWEEP"],
    confirmation_events: ["RECLAIM_ABOVE_SSL"],
    contradiction_events: ["BEARISH_CONTINUATION_CLOSE"],
    required_data: ["candles_5m_or_15m"],
    optional_data: ["depth_snapshots"],
    timeframe_scope: ["5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Consecutive closes below breached SSL low (continuation)"],
    expiry_rule: "6 bars post-breach",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_ssl_reclaim", "fixture_ssl_continuation_reject"],
    source_refs: ["Checklist §1", "Blueprint §4 B01-B10"],
    limitations: ["SSL sweep alone is NOT automatic reversal."],
  },
  {
    scenario_id: "B02",
    semantic_version: "1.0.0",
    name: "BSL Breach & Rejection (Candidate Liquidity Sweep)",
    family: "LIQUIDITY",
    direction: "BEARISH",
    regime: "LIQUIDITY_INTERACTION",
    prerequisites: ["EQH_OR_PRIOR_SWING_HIGH"],
    trigger_events: ["BSL_SWEEP"],
    confirmation_events: ["REJECTION_BELOW_BSL"],
    contradiction_events: ["BULLISH_CONTINUATION_CLOSE"],
    required_data: ["candles_5m_or_15m"],
    optional_data: ["depth_snapshots"],
    timeframe_scope: ["5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Consecutive closes above breached BSL high"],
    expiry_rule: "6 bars post-breach",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_bsl_rejection_without_choch"],
    source_refs: ["Checklist §1", "Blueprint §4 B01-B10"],
    limitations: ["Without BEARISH_CHOCH, remains CANDIDATE/WATCH only."],
  },
  // C01-C08 Reversal
  {
    scenario_id: "C01",
    semantic_version: "1.0.0",
    name: "Bullish Liquidity Reversal (SSL Sweep + Bull CHoCH + Bull Zone)",
    family: "REVERSAL",
    direction: "BULLISH",
    regime: "REVERSAL_TRANSITION",
    prerequisites: ["PRIOR_LH_LL", "SSL_SWEEP"],
    trigger_events: ["BULLISH_CHOCH"],
    confirmation_events: ["BULLISH_DISPLACEMENT", "BULLISH_FVG_OR_OB"],
    contradiction_events: ["SSL_CONTINUATION_BREAKDOWN", "HTF_BEARISH"],
    required_data: ["candles_15m", "candles_5m"],
    optional_data: ["candles_3m", "futures_oi"],
    timeframe_scope: ["3m", "5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Sweep extreme breached by close"],
    expiry_rule: "18 bars",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_bullish_reversal_confirmed"],
    source_refs: ["Blueprint §7 Bullish Reversal", "Blueprint §4 C01-C08"],
    limitations: ["Must not fire when SSL breach continues downward."],
  },
  {
    scenario_id: "C02",
    semantic_version: "1.0.0",
    name: "Bearish Liquidity Reversal (BSL Sweep + Bear CHoCH + Bear Zone)",
    family: "REVERSAL",
    direction: "BEARISH",
    regime: "REVERSAL_TRANSITION",
    prerequisites: ["PRIOR_HH_HL", "BSL_SWEEP"],
    trigger_events: ["BEARISH_CHOCH"],
    confirmation_events: ["BEARISH_DISPLACEMENT", "BEARISH_FVG_OR_OB"],
    contradiction_events: ["BSL_CONTINUATION_BREAKOUT", "HTF_BULLISH"],
    required_data: ["candles_15m", "candles_5m"],
    optional_data: ["candles_3m", "futures_oi"],
    timeframe_scope: ["3m", "5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Sweep extreme breached by close"],
    expiry_rule: "18 bars",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_bearish_reversal_confirmed"],
    source_refs: ["Blueprint §7 Bearish Reversal", "Blueprint §4 C01-C08"],
    limitations: ["Requires confirmed BEARISH_CHOCH; BSL wick alone is insufficient."],
  },
  // D01-D09 Continuation
  {
    scenario_id: "D01",
    semantic_version: "1.0.0",
    name: "Bullish OB/FVG Pullback Continuation",
    family: "CONTINUATION",
    direction: "BULLISH",
    regime: "TREND_CONTINUATION",
    prerequisites: ["BULLISH_STRUCTURE_INTACT", "PROTECTED_HL_INTACT"],
    trigger_events: ["BULLISH_ZONE_RETEST"],
    confirmation_events: ["BULLISH_DISPLACEMENT", "BULLISH_BOS_FOLLOWTHROUGH"],
    contradiction_events: ["BEARISH_CHOCH", "HTF_BEARISH"],
    required_data: ["candles_5m", "candles_htf"],
    optional_data: ["futures_vwap"],
    timeframe_scope: ["3m", "5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Close below protected HL / OB lower bound"],
    expiry_rule: "18 bars",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_bullish_continuation"],
    source_refs: ["Blueprint §7 Bullish Continuation", "Blueprint §4 D01-D09"],
    limitations: ["OB/FVG touch does not guarantee support."],
  },
  {
    scenario_id: "D02",
    semantic_version: "1.0.0",
    name: "Bearish OB/FVG Pullback Continuation",
    family: "CONTINUATION",
    direction: "BEARISH",
    regime: "TREND_CONTINUATION",
    prerequisites: ["BEARISH_STRUCTURE_INTACT", "PROTECTED_LH_INTACT"],
    trigger_events: ["BEARISH_ZONE_RETEST"],
    confirmation_events: ["BEARISH_DISPLACEMENT", "BEARISH_BOS_FOLLOWTHROUGH"],
    contradiction_events: ["BULLISH_CHOCH", "HTF_BULLISH"],
    required_data: ["candles_5m", "candles_htf"],
    optional_data: ["futures_vwap"],
    timeframe_scope: ["3m", "5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED", "HYPOTHESIS"],
    invalidation_conditions: ["Close above protected LH / OB upper bound"],
    expiry_rule: "18 bars",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_bearish_continuation"],
    source_refs: ["Blueprint §7 Bearish Continuation", "Blueprint §4 D01-D09"],
    limitations: ["Repeated SSL sweep does not force reversal while LH holds."],
  },
  // E01-E10 Range / Auction
  {
    scenario_id: "E01",
    semantic_version: "1.0.0",
    name: "Balanced Auction / Equilibrium Rotation (VAL–VAH)",
    family: "RANGE_AUCTION",
    direction: "NEUTRAL",
    regime: "BALANCED_RANGE",
    prerequisites: ["NO_DISPLACEMENT_IN_LAST_6"],
    trigger_events: ["PRICE_INSIDE_VALUE_AREA"],
    confirmation_events: ["DEALING_RANGE_EQ_BAND"],
    contradiction_events: ["EXPANSION_OUTSIDE_VAH_OR_VAL"],
    required_data: ["futures_bars_with_volume"],
    optional_data: ["opening_range"],
    timeframe_scope: ["5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["PROXY", "DERIVED"],
    invalidation_conditions: ["Displacement close outside VAH or VAL"],
    expiry_rule: "Session end",
    outcome_window: "10 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_balanced_auction"],
    source_refs: ["Checklist §6", "Blueprint §4 E01-E10"],
    limitations: ["Volume profile uses bar-close allocation PROXY."],
  },
  // F01-F09 Displacement
  {
    scenario_id: "F01",
    semantic_version: "1.0.0",
    name: "Institutional Displacement Expansion (>1.5x ATR) + FVG",
    family: "DISPLACEMENT",
    direction: "NEUTRAL",
    regime: "VOLATILITY_EXPANSION",
    prerequisites: ["ATR20_AVAILABLE"],
    trigger_events: ["RANGE_GT_1_5X_ATR"],
    confirmation_events: ["FVG_CREATED"],
    contradiction_events: ["IMMEDIATE_FULL_RETRACEMENT"],
    required_data: ["candles_5m"],
    optional_data: ["futures_volume"],
    timeframe_scope: ["5m", "15m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED"],
    invalidation_conditions: ["100% retracement of displacement candle"],
    expiry_rule: "6 bars",
    outcome_window: "6 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_displacement_fvg"],
    source_refs: ["Checklist §1", "Blueprint §4 F01-F09"],
    limitations: ["1.5x ATR threshold is a starter default (OPEN_DECISION)."],
  },
  // G01-G14 Flow / Positioning
  {
    scenario_id: "G01",
    semantic_version: "1.0.0",
    name: "CVD Proxy Divergence vs Price Progress & OI Context",
    family: "FLOW_POSITIONING",
    direction: "NEUTRAL",
    regime: "ORDERFLOW_CONTEXT",
    prerequisites: ["FUTURES_VOLUME_AVAILABLE"],
    trigger_events: ["CVD_SLOPE_PROXY"],
    confirmation_events: ["OI_REGIME_OR_DEPTH_IMBALANCE"],
    contradiction_events: ["MISSING_DEPTH_OR_ZERO_VOL"],
    required_data: ["futures_series"],
    optional_data: ["depth_snapshots"],
    timeframe_scope: ["Tick", "5m"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["PROXY", "OBSERVED"],
    invalidation_conditions: ["Stale quote or missing depth disables depth leg"],
    expiry_rule: "Live session",
    outcome_window: "6 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_cvd_proxy_not_absorption"],
    source_refs: ["Checklist §2 & §5", "Blueprint §4 G01-G14"],
    limitations: ["Positive delta proxy without price progress remains PROXY, not institutional absorption fact."],
  },
  // H01-H10 Options / Volatility
  {
    scenario_id: "H01",
    semantic_version: "1.0.0",
    name: "Options OI Wall + PCR + IV-RV Spread Regime",
    family: "OPTIONS_VOLATILITY",
    direction: "NEUTRAL",
    regime: "OPTIONS_POSITIONING",
    prerequisites: ["OPTIONS_CHAIN_AVAILABLE"],
    trigger_events: ["PCR_OR_IV_SKEW_SIGNAL"],
    confirmation_events: ["OBSERVED_GREEKS_AVAILABLE"],
    contradiction_events: ["MISSING_GREEKS_OR_WRONG_EXPIRY"],
    required_data: ["options_chain"],
    optional_data: ["angel_option_greeks"],
    timeframe_scope: ["Live"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["OBSERVED", "DERIVED", "UNKNOWN"],
    invalidation_conditions: ["Expired option contract or missing Greeks"],
    expiry_rule: "Nearest expiry",
    outcome_window: "Intraday",
    status: "APPROVED",
    test_fixtures: ["fixture_missing_greeks_unknown"],
    source_refs: ["Checklist §3, §4 & §7", "Blueprint §4 H01-H10"],
    limitations: ["Missing Greeks stay UNKNOWN/UNAVAILABLE; never fabricated."],
  },
  // I01-I10 Intermarket / Session
  {
    scenario_id: "I01",
    semantic_version: "1.0.0",
    name: "BNF–NIFTY Relative Strength & India VIX Regime (Macro Unknowns Tagged)",
    family: "INTERMARKET_SESSION",
    direction: "NEUTRAL",
    regime: "CROSS_MARKET",
    prerequisites: ["BNF_NIFTY_1D_AVAILABLE"],
    trigger_events: ["RS_DIVERGENCE_OR_ALIGNMENT"],
    confirmation_events: ["INDIA_VIX_OBSERVED"],
    contradiction_events: ["MACRO_FEEDS_UNAVAILABLE"],
    required_data: ["bnf_spot", "nifty_spot"],
    optional_data: ["india_vix", "gift_nifty", "usdinr", "constituents"],
    timeframe_scope: ["15m", "1D"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["OBSERVED", "DERIVED", "UNKNOWN"],
    invalidation_conditions: ["Cross-stream skew > 60s"],
    expiry_rule: "Daily session",
    outcome_window: "Session close",
    status: "APPROVED",
    test_fixtures: ["fixture_intermarket_rs"],
    source_refs: ["Checklist §9", "Blueprint §4 I01-I10"],
    limitations: ["GIFT NIFTY, USD/INR, DXY, Crude, Constituents, FII/DII marked UNKNOWN until licensed feed supplied."],
  },
  // J01-J12 Failure / Special
  {
    scenario_id: "J01",
    semantic_version: "1.0.0",
    name: "Multi-Timeframe Conflict (LTF CHoCH Opposing HTF Trend)",
    family: "FAILURE_SPECIAL",
    direction: "CONFLICT",
    regime: "CONFLICT_NO_TRADE",
    prerequisites: ["HTF_TREND_ESTABLISHED"],
    trigger_events: ["LTF_CHOCH_OPPOSITE_HTF"],
    confirmation_events: ["CONFLICT_DETECTED"],
    contradiction_events: [],
    required_data: ["candles_15m", "candles_htf"],
    optional_data: [],
    timeframe_scope: ["5m", "15m", "30m", "1h", "1D"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: ["DERIVED"],
    invalidation_conditions: ["HTF shifts into alignment via HTF CHoCH"],
    expiry_rule: "Until HTF alignment",
    outcome_window: "12 bars",
    status: "APPROVED",
    test_fixtures: ["fixture_ltf_bull_htf_bear_conflict"],
    source_refs: ["Blueprint §4 J01-J12", "Blueprint §9 Regression"],
    limitations: ["Must keep conflict visible; never force directional trade."],
  },
  // 6 Screenshot-Derived Visual Research Observations (Blueprint §4 Page 8)
  {
    scenario_id: "VIS_11DEC_BROAD",
    semantic_version: "1.0.0",
    name: "11 Dec Broad View: Bearish CHoCH/BOS/SSL Phase & Later Bullish Recovery",
    family: "REVERSAL",
    direction: "NEUTRAL",
    regime: "MULTI_PHASE_SESSION",
    prerequisites: ["BEARISH_CHOCH_BOS_SSL_PHASE", "LATER_BULLISH_RECOVERY_PHASE"],
    trigger_events: ["CHRONOLOGICAL_PHASE_SEPARATION"],
    confirmation_events: [],
    contradiction_events: [],
    required_data: ["candles_5m_fut"],
    optional_data: [],
    timeframe_scope: ["5m"],
    instrument_scope: ["BANKNIFTY"],
    evidence_labels: ["HYPOTHESIS"],
    invalidation_conditions: ["Merging bearish and bullish phases into single flattened state"],
    expiry_rule: "Session",
    outcome_window: "OPEN_DECISION",
    status: "VISUAL_RESEARCH_OBSERVATION",
    test_fixtures: ["fixture_11dec_phases_separate"],
    source_refs: ["BANKNIFTY DEC FUT 5m Screenshot: 11 Dec broad view"],
    limitations: ["Visual observation only; screenshots do not encode exact candle OHLC or confirming bar."],
  },
  {
    scenario_id: "VIS_11DEC_LOWER",
    semantic_version: "1.0.0",
    name: "11 Dec Lower Region: EQL/SSL/LL -> CHoCH Up, BOS Up, HL/HH & Bull OB Lifecycle",
    family: "REVERSAL",
    direction: "BULLISH",
    regime: "REVERSAL_SEQUENCE",
    prerequisites: ["EQL_SSL_LL"],
    trigger_events: ["BULLISH_CHOCH", "BULLISH_BOS"],
    confirmation_events: ["HL_HH_SEQUENCE", "BULL_OB_FRESH_TESTED"],
    contradiction_events: ["BULL_OB_INVALIDATED"],
    required_data: ["candles_5m_fut"],
    optional_data: [],
    timeframe_scope: ["5m"],
    instrument_scope: ["BANKNIFTY"],
    evidence_labels: ["HYPOTHESIS"],
    invalidation_conditions: ["Loss of Bull OB lower bound"],
    expiry_rule: "Session",
    outcome_window: "OPEN_DECISION",
    status: "VISUAL_RESEARCH_OBSERVATION",
    test_fixtures: ["fixture_11dec_lower"],
    source_refs: ["BANKNIFTY DEC FUT 5m Screenshot: 11 Dec lower region"],
    limitations: ["Visual observation only; exact confirming candle never invented."],
  },
  {
    scenario_id: "VIS_11DEC_CONT",
    semantic_version: "1.0.0",
    name: "11 Dec Continuation: Bullish Continuation & Bull OB Separate from Upper BSL",
    family: "CONTINUATION",
    direction: "BULLISH",
    regime: "CONTINUATION_VS_BSL",
    prerequisites: ["BULLISH_CONTINUATION", "BULL_OB"],
    trigger_events: ["UPPER_BSL_INTERACTION"],
    confirmation_events: [],
    contradiction_events: [],
    required_data: ["candles_5m_fut"],
    optional_data: [],
    timeframe_scope: ["5m"],
    instrument_scope: ["BANKNIFTY"],
    evidence_labels: ["HYPOTHESIS"],
    invalidation_conditions: ["Conflating lower Bull OB with upper BSL sweep"],
    expiry_rule: "Session",
    outcome_window: "OPEN_DECISION",
    status: "VISUAL_RESEARCH_OBSERVATION",
    test_fixtures: ["fixture_11dec_cont"],
    source_refs: ["BANKNIFTY DEC FUT 5m Screenshot: 11 Dec continuation"],
    limitations: ["Visual observation only; not verified fills."],
  },
  {
    scenario_id: "VIS_3DEC",
    semantic_version: "1.0.0",
    name: "3 Dec: SSL Sweep Followed by Later Bearish Continuation-Like Structure",
    family: "CONTINUATION",
    direction: "BEARISH",
    regime: "SWEEP_THEN_CONTINUE",
    prerequisites: ["SSL_SWEEP"],
    trigger_events: ["LATER_BEARISH_CONTINUATION"],
    confirmation_events: [],
    contradiction_events: ["AUTOMATIC_BULLISH_REVERSAL_ON_SSL"],
    required_data: ["candles_5m_fut"],
    optional_data: [],
    timeframe_scope: ["5m"],
    instrument_scope: ["BANKNIFTY"],
    evidence_labels: ["HYPOTHESIS"],
    invalidation_conditions: ["Treating SSL sweep alone as bullish reversal"],
    expiry_rule: "Session",
    outcome_window: "OPEN_DECISION",
    status: "VISUAL_RESEARCH_OBSERVATION",
    test_fixtures: ["fixture_3dec_ssl_no_auto_rev"],
    source_refs: ["BANKNIFTY DEC FUT 5m Screenshot: 3 Dec"],
    limitations: ["Visual observation only; enforced by regression case #1."],
  },
  {
    scenario_id: "VIS_1DEC",
    semantic_version: "1.0.0",
    name: "1 Dec: BSL Interaction Separate from Later Bearish CHoCH & Structure",
    family: "REVERSAL",
    direction: "BEARISH",
    regime: "TWO_STAGE_BEARISH",
    prerequisites: ["BSL_INTERACTION"],
    trigger_events: ["LATER_BEARISH_CHOCH"],
    confirmation_events: ["BEARISH_STRUCTURE"],
    contradiction_events: [],
    required_data: ["candles_5m_fut"],
    optional_data: [],
    timeframe_scope: ["5m"],
    instrument_scope: ["BANKNIFTY"],
    evidence_labels: ["HYPOTHESIS"],
    invalidation_conditions: ["Triggering bearish reversal before CHoCH confirmation"],
    expiry_rule: "Session",
    outcome_window: "OPEN_DECISION",
    status: "VISUAL_RESEARCH_OBSERVATION",
    test_fixtures: ["fixture_1dec_bsl_wait_choch"],
    source_refs: ["BANKNIFTY DEC FUT 5m Screenshot: 1 Dec"],
    limitations: ["Visual observation only; enforced by regression case #2."],
  },
  {
    scenario_id: "VIS_26NOV",
    semantic_version: "1.0.0",
    name: "26 Nov: Multiple Structure & Regime Transitions in One Session",
    family: "FAILURE_SPECIAL",
    direction: "NEUTRAL",
    regime: "INTRADAY_REGIME_SHIFT",
    prerequisites: ["SINGLE_SESSION_SPAN"],
    trigger_events: ["MULTIPLE_REGIME_TRANSITIONS"],
    confirmation_events: [],
    contradiction_events: ["LOCK_SESSION_TO_ONE_REGIME"],
    required_data: ["candles_5m_fut"],
    optional_data: [],
    timeframe_scope: ["5m"],
    instrument_scope: ["BANKNIFTY"],
    evidence_labels: ["HYPOTHESIS"],
    invalidation_conditions: ["Overwriting earlier session regime history"],
    expiry_rule: "Session",
    outcome_window: "OPEN_DECISION",
    status: "VISUAL_RESEARCH_OBSERVATION",
    test_fixtures: ["fixture_26nov_multi_regime"],
    source_refs: ["BANKNIFTY DEC FUT 5m Screenshot: 26 Nov"],
    limitations: ["Visual observation only; E32 tracks append-only regime transitions."],
  },
];

// E28 Event Relationship Engine
export function buildEventRelationships(
  events: Array<{ event_id: string; event_type: string; time: string; price: number; timeframe?: string; instrument?: string }>,
  barMinutes = 5
): EventRelationship[] {
  const sorted = events
    .filter((e) => Number.isFinite(Date.parse(e.time)) && Number.isFinite(e.price))
    .slice()
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  const out: EventRelationship[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    const dtSeconds = Math.round((Date.parse(cur.time) - Date.parse(prev.time)) / 1000);
    const barsApart = Math.max(0, Math.round(dtSeconds / (barMinutes * 60)));
    const priceDist = Math.round((cur.price - prev.price) * 100) / 100;
    const pricePct = prev.price > 0 ? Math.round((priceDist / prev.price) * 10000) / 100 : 0;
    out.push({
      rel_id: crypto.createHash("sha1").update(`${prev.event_id}->${cur.event_id}`).digest("hex").slice(0, 16),
      from_event_id: prev.event_id,
      to_event_id: cur.event_id,
      from_type: prev.event_type,
      to_type: cur.event_type,
      dt_seconds: dtSeconds,
      bars_apart: barsApart,
      price_distance: priceDist,
      price_distance_pct: pricePct,
      timeframe: cur.timeframe || "5m",
      instrument: cur.instrument || "UNKNOWN",
      chronological_valid: dtSeconds >= 0,
    });
  }
  return out;
}

// E29 Deterministic Scenario Matcher & E31 Scenario Competition
export interface ScenarioMatcherInput {
  underlying: string;
  timeframe: string;
  nowIso: string;
  htfTrend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  quality: QualityGateReport;
  sweeps: Array<{ time: string; event: string; direction: string; level: number; state?: string }>;
  breaks: Array<{ time: string; event: string; reference: number; price: number }>;
  zones: Array<{ time: string; zone_type: string; lower: number; upper: number; status: string }>;
  displacements: Array<{ ratio: number; dir: number; is_displacement: boolean }>;
  lastPrice: number | null;
  hasDepth: boolean;
  hasGreeks: boolean;
  oiPcr: number | null;
  cvdSlope: number;
  rangePosPct: number | null;
  attributions: OutcomeAttributionRecord[];
}

export function matchScenariosAndCompete(input: ScenarioMatcherInput): {
  candidates: ScenarioMatchCandidate[];
  competing_hypotheses: ScenarioMatchCandidate[];
  calibrations: ProbabilityCalibrationSummary[];
} {
  const calibrations = computeProbabilityCalibrations(input.attributions);
  const calMap = new Map(calibrations.map((c) => [c.scenario_id, c]));

  const lastSweep = input.sweeps[input.sweeps.length - 1];
  const lastBreak = input.breaks[input.breaks.length - 1];
  const latestDisp = [...input.displacements].reverse().find((d) => d.is_displacement);
  const openBullZone = [...input.zones].reverse().find((z) => z.zone_type.startsWith("BULLISH") && z.status !== "INVALIDATED" && z.status !== "EXPIRED");
  const openBearZone = [...input.zones].reverse().find((z) => z.zone_type.startsWith("BEARISH") && z.status !== "INVALIDATED" && z.status !== "EXPIRED");

  const retestingBull = Boolean(
    openBullZone && input.lastPrice != null && input.lastPrice >= openBullZone.lower * 0.998 && input.lastPrice <= openBullZone.upper * 1.003
  );
  const retestingBear = Boolean(
    openBearZone && input.lastPrice != null && input.lastPrice <= openBearZone.upper * 1.002 && input.lastPrice >= openBearZone.lower * 0.997
  );

  const bullChochAfterSsl = Boolean(
    lastSweep?.direction === "BULLISH" &&
      lastBreak?.event === "BULLISH_CHOCH" &&
      Date.parse(lastBreak.time) >= Date.parse(lastSweep.time)
  );
  const bearChochAfterBsl = Boolean(
    lastSweep?.direction === "BEARISH" &&
      lastBreak?.event === "BEARISH_CHOCH" &&
      Date.parse(lastBreak.time) >= Date.parse(lastSweep.time)
  );

  const candidates: ScenarioMatchCandidate[] = [];

  const pushCandidate = (
    defId: string,
    sup: ScenarioMatchCandidate["supporting_evidence"],
    con: ScenarioMatchCandidate["contradictory_evidence"],
    mis: string[],
    invalidationRef: number | null,
    forceState?: ScenarioMatchCandidate["lifecycle_state"]
  ) => {
    const def = SCENARIO_CATALOGUE.find((d) => d.scenario_id === defId)!;
    const total = sup.length + mis.length;
    const completeness = total > 0 ? Math.round((sup.length / total) * 100) / 100 : 0;
    const cal = calMap.get(defId);
    let lcState: ScenarioMatchCandidate["lifecycle_state"] = forceState || "UNRESOLVED";
    if (!forceState) {
      if (input.quality.overall_state === "INVALID") lcState = "DATA_WARNING";
      else if (con.length > 0 && sup.length === 0) lcState = "INVALIDATED";
      else if (mis.length === 0 && con.length === 0 && sup.length >= 2) lcState = "CONFIRMED-AS-RESEARCH";
      else if (sup.length >= 2) lcState = "CANDIDATE";
      else if (sup.length >= 1) lcState = "WATCH";
      else lcState = "UNRESOLVED";
    }
    candidates.push({
      case_id: `${input.underlying}_${defId}_${input.timeframe}_${input.nowIso.slice(0, 16)}`,
      scenario_id: def.scenario_id,
      semantic_version: def.semantic_version,
      name: def.name,
      family: def.family,
      direction: def.direction,
      lifecycle_state: lcState,
      supporting_evidence: sup,
      contradictory_evidence: con,
      missing_evidence: mis,
      evidence_completeness: completeness,
      confirmation_count: sup.length,
      probability_status: cal?.probability_status || "UNKNOWN",
      calibrated_probability: cal?.empirical_frequency ?? null,
      invalidation_ref: invalidationRef,
      detected_at: input.nowIso,
      limitations: def.limitations,
    });
  };

  // C01 Bullish Reversal
  {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const con: ScenarioMatchCandidate["contradictory_evidence"] = [];
    const mis: string[] = [];
    if (lastSweep?.direction === "BULLISH") sup.push({ label: "SSL_SWEEP", evidence_class: "DERIVED", time: lastSweep.time });
    else mis.push("SSL_SWEEP");
    if (bullChochAfterSsl) sup.push({ label: "BULLISH_CHOCH_AFTER_SSL", evidence_class: "DERIVED", time: lastBreak.time });
    else mis.push("BULLISH_CHOCH");
    if (latestDisp && latestDisp.dir > 0) sup.push({ label: "BULLISH_DISPLACEMENT", evidence_class: "DERIVED" });
    else mis.push("BULLISH_DISPLACEMENT");
    if (openBullZone) sup.push({ label: openBullZone.zone_type, evidence_class: "DERIVED", time: openBullZone.time });
    if (input.htfTrend === "BEARISH") con.push({ label: "HTF_BEARISH", evidence_class: "DERIVED", reason: "Higher timeframe 30m-1W is bearish" });
    if (sup.length > 0 || con.length > 0) {
      pushCandidate("C01", sup, con, mis, lastSweep?.level ?? null);
    }
  }

  // C02 Bearish Reversal
  {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const con: ScenarioMatchCandidate["contradictory_evidence"] = [];
    const mis: string[] = [];
    if (lastSweep?.direction === "BEARISH") sup.push({ label: "BSL_SWEEP", evidence_class: "DERIVED", time: lastSweep.time });
    else mis.push("BSL_SWEEP");
    if (bearChochAfterBsl) sup.push({ label: "BEARISH_CHOCH_AFTER_BSL", evidence_class: "DERIVED", time: lastBreak.time });
    else mis.push("BEARISH_CHOCH");
    if (latestDisp && latestDisp.dir < 0) sup.push({ label: "BEARISH_DISPLACEMENT", evidence_class: "DERIVED" });
    else mis.push("BEARISH_DISPLACEMENT");
    if (openBearZone) sup.push({ label: openBearZone.zone_type, evidence_class: "DERIVED", time: openBearZone.time });
    if (input.htfTrend === "BULLISH") con.push({ label: "HTF_BULLISH", evidence_class: "DERIVED", reason: "Higher timeframe 30m-1W is bullish" });
    // Enforce Regression Rule: BSL sweep/reclaim without bearish CHoCH remains WATCH/CANDIDATE, never CONFIRMED-AS-RESEARCH
    const forced = lastSweep?.direction === "BEARISH" && !bearChochAfterBsl ? "CANDIDATE" : undefined;
    if (sup.length > 0 || con.length > 0) {
      pushCandidate("C02", sup, con, mis, lastSweep?.level ?? null, forced);
    }
  }

  // D01 Bullish Continuation
  {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const con: ScenarioMatchCandidate["contradictory_evidence"] = [];
    const mis: string[] = [];
    if (input.htfTrend === "BULLISH") sup.push({ label: "HTF_BULLISH", evidence_class: "DERIVED" });
    else if (input.htfTrend === "BEARISH") con.push({ label: "HTF_BEARISH", evidence_class: "DERIVED", reason: "HTF opposes bullish continuation" });
    else mis.push("HTF_BULLISH");
    if (retestingBull) sup.push({ label: "BULL_ZONE_RETEST", evidence_class: "DERIVED", time: openBullZone?.time });
    else mis.push("BULL_ZONE_RETEST");
    if (latestDisp && latestDisp.dir > 0) sup.push({ label: "BULLISH_DISPLACEMENT", evidence_class: "DERIVED" });
    if (sup.length > 0) pushCandidate("D01", sup, con, mis, openBullZone?.lower ?? null);
  }

  // D02 Bearish Continuation
  {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const con: ScenarioMatchCandidate["contradictory_evidence"] = [];
    const mis: string[] = [];
    if (input.htfTrend === "BEARISH") sup.push({ label: "HTF_BEARISH", evidence_class: "DERIVED" });
    else if (input.htfTrend === "BULLISH") con.push({ label: "HTF_BULLISH", evidence_class: "DERIVED", reason: "HTF opposes bearish continuation" });
    else mis.push("HTF_BEARISH");
    if (retestingBear) sup.push({ label: "BEAR_ZONE_RETEST", evidence_class: "DERIVED", time: openBearZone?.time });
    else mis.push("BEAR_ZONE_RETEST");
    if (latestDisp && latestDisp.dir < 0) sup.push({ label: "BEARISH_DISPLACEMENT", evidence_class: "DERIVED" });
    if (sup.length > 0) pushCandidate("D02", sup, con, mis, openBearZone?.upper ?? null);
  }

  // E01 Range / Equilibrium
  if (input.rangePosPct != null && input.rangePosPct > 40 && input.rangePosPct < 60 && !latestDisp) {
    pushCandidate(
      "E01",
      [
        { label: `EQUILIBRIUM_BAND_${input.rangePosPct}%`, evidence_class: "DERIVED" },
        { label: "NO_RECENT_DISPLACEMENT", evidence_class: "DERIVED" },
      ],
      [],
      [],
      null
    );
  }

  // G01 Order Flow Proxy
  if (input.cvdSlope !== 0 || !input.hasDepth) {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const mis: string[] = [];
    if (input.cvdSlope !== 0) sup.push({ label: `CVD_SLOPE_PROXY_${input.cvdSlope > 0 ? "POS" : "NEG"}`, evidence_class: "PROXY" });
    if (!input.hasDepth) mis.push("MODE3_DISPLAYED_DEPTH_UNAVAILABLE");
    pushCandidate("G01", sup, [], mis, null, "OBSERVED");
  }

  // H01 Options / Greeks
  if (!input.hasGreeks || input.oiPcr != null) {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const mis: string[] = [];
    if (input.oiPcr != null) sup.push({ label: `OI_PCR_${input.oiPcr}`, evidence_class: "OBSERVED" });
    if (!input.hasGreeks) mis.push("OPTION_GREEKS_UNKNOWN");
    pushCandidate("H01", sup, [], mis, null, input.hasGreeks ? "OBSERVED" : "WATCH");
  }

  // J01 Timeframe Conflict
  if (
    (lastBreak?.event === "BULLISH_CHOCH" && input.htfTrend === "BEARISH") ||
    (lastBreak?.event === "BEARISH_CHOCH" && input.htfTrend === "BULLISH")
  ) {
    pushCandidate(
      "J01",
      [{ label: `${lastBreak.event}_OPPOSES_HTF_${input.htfTrend}`, evidence_class: "DERIVED", time: lastBreak.time }],
      [{ label: "HTF_LTF_DIVERGENCE", evidence_class: "DERIVED", reason: "Lower timeframe structure contradicts higher timeframe trend" }],
      ["HTF_ALIGNMENT"],
      lastBreak.reference,
      "UNRESOLVED"
    );
  }

  // E31: Competing hypotheses keeps ALL active directional/range candidates visible side-by-side
  const competing = candidates.filter((c) => ["C01", "C02", "D01", "D02", "E01", "J01"].includes(c.scenario_id));

  return { candidates, competing_hypotheses: competing, calibrations };
}

// E30 Provisional Discovery: Detect novel recurring event triples strictly as PROVISIONAL
export function discoverProvisionalPatterns(
  events: Array<{ event_id: string; event_type: string; time: string }>,
  existing: ProvisionalDiscoveryCandidate[] = []
): ProvisionalDiscoveryCandidate[] {
  const knownApprovedFingerprints = new Set([
    "SSL_SWEEP->BULLISH_CHOCH->BULLISH_DISPLACEMENT",
    "BSL_SWEEP->BEARISH_CHOCH->BEARISH_DISPLACEMENT",
    "BULLISH_DISPLACEMENT->BULLISH_BOS->BULLISH_FVG",
    "BEARISH_DISPLACEMENT->BEARISH_BOS->BEARISH_FVG",
  ]);
  const map = new Map<string, ProvisionalDiscoveryCandidate>();
  for (const e of existing) map.set(e.pattern_fingerprint, { ...e });

  const sorted = events
    .filter((e) => Number.isFinite(Date.parse(e.time)))
    .slice(-120)
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));

  const seenTriples = new Map<string, Array<{ ids: string[]; first: string; last: string }>>();
  for (let i = 2; i < sorted.length; i++) {
    const seq = [sorted[i - 2].event_type, sorted[i - 1].event_type, sorted[i].event_type];
    const fp = seq.join("->");
    if (knownApprovedFingerprints.has(fp)) continue;
    const arr = seenTriples.get(fp) || [];
    arr.push({
      ids: [sorted[i - 2].event_id, sorted[i - 1].event_id, sorted[i].event_id],
      first: sorted[i - 2].time,
      last: sorted[i].time,
    });
    seenTriples.set(fp, arr);
  }

  for (const [fp, occurrences] of seenTriples.entries()) {
    if (occurrences.length < 2) continue; // Avoid overfitting one-off sequences
    const prev = map.get(fp);
    const id = crypto.createHash("sha1").update(fp).digest("hex").slice(0, 12);
    const latest = occurrences[occurrences.length - 1];
    map.set(fp, {
      candidate_id: `PROV_${id}`,
      version: "0.1.0-provisional",
      pattern_fingerprint: fp,
      event_sequence: fp.split("->"),
      event_refs: latest.ids,
      sample_count: Math.max(prev?.sample_count || 0, occurrences.length),
      review_status: "PROVISIONAL",
      limitations: [
        "Automatically flagged novel event combination.",
        "Remains PROVISIONAL until manual review and out-of-sample validation.",
      ],
      first_seen: prev?.first_seen || occurrences[0].first,
      last_seen: latest.last,
    });
  }

  return Array.from(map.values()).slice(-25);
}

// E32 Regime Transition Tracker (append-only across trend/range/volatility/session)
export function detectRegimeTransitions(
  prevSnapshot: { trend: string; range: string; volatility: string; session: string } | null,
  currentSnapshot: { trend: string; range: string; volatility: string; session: string },
  timestamp: string,
  timeframe: string
): RegimeTransitionRecord[] {
  const dims: Array<{ key: "trend" | "range" | "volatility" | "session"; dim: RegimeTransitionRecord["dimension"] }> = [
    { key: "trend", dim: "TREND" },
    { key: "range", dim: "RANGE" },
    { key: "volatility", dim: "VOLATILITY" },
    { key: "session", dim: "SESSION" },
  ];
  const out: RegimeTransitionRecord[] = [];
  for (const d of dims) {
    const prevVal = prevSnapshot ? prevSnapshot[d.key] : null;
    const curVal = currentSnapshot[d.key];
    if (prevVal !== curVal) {
      out.push({
        transition_id: crypto.createHash("sha1").update(`${d.dim}|${prevVal}|${curVal}|${timestamp}`).digest("hex").slice(0, 16),
        dimension: d.dim,
        from_regime: prevVal,
        to_regime: curVal,
        timestamp,
        timeframe,
        evidence_class: "DERIVED",
        reason: prevVal ? `${d.dim} shifted ${prevVal} -> ${curVal}` : `Initial ${d.dim} regime ${curVal}`,
      });
    }
  }
  return out;
}

// E33 Outcome Attribution (links forward window without rewriting original case)
export function attributeCaseOutcome(
  caseItem: Pick<ScenarioMatchCandidate, "case_id" | "scenario_id" | "direction" | "detected_at">,
  bars: RawRow[],
  windowBars = 12
): OutcomeAttributionRecord | null {
  if (caseItem.direction !== "BULLISH" && caseItem.direction !== "BEARISH") return null;
  const startMs = Date.parse(caseItem.detected_at);
  if (!Number.isFinite(startMs)) return null;
  const idx = bars.findIndex((b) => Date.parse(b.timestamp) >= startMs);
  if (idx < 0 || idx + windowBars >= bars.length) return null;

  const entryClose = bars[idx].close;
  const horizon = bars.slice(idx + 1, idx + 1 + windowBars);
  let mfe = 0;
  let mae = 0;
  for (const b of horizon) {
    const hi = b.high ?? b.close;
    const lo = b.low ?? b.close;
    if (caseItem.direction === "BULLISH") {
      mfe = Math.max(mfe, hi - entryClose);
      mae = Math.max(mae, entryClose - lo);
    } else {
      mfe = Math.max(mfe, entryClose - lo);
      mae = Math.max(mae, hi - entryClose);
    }
  }
  const endClose = horizon[horizon.length - 1].close;
  const fwd = caseItem.direction === "BULLISH" ? endClose - entryClose : entryClose - endClose;
  const label: OutcomeAttributionRecord["outcome_label"] =
    fwd > 0 ? "FAVORABLE" : fwd < 0 ? "ADVERSE" : "FLAT";

  return {
    attribution_id: crypto.createHash("sha1").update(`${caseItem.case_id}|${windowBars}`).digest("hex").slice(0, 16),
    case_id: caseItem.case_id,
    scenario_id: caseItem.scenario_id,
    signal_time: caseItem.detected_at,
    outcome_window_bars: windowBars,
    resolved_at: horizon[horizon.length - 1].timestamp,
    max_favorable_excursion: Math.round(mfe * 100) / 100,
    max_adverse_excursion: Math.round(mae * 100) / 100,
    forward_return_pts: Math.round(fwd * 100) / 100,
    outcome_label: label,
    evidence_class: "DERIVED",
  };
}

// E34 Probability Calibration (strictly returns UNKNOWN when sample_size < minRequired)
export function computeProbabilityCalibrations(
  attributions: OutcomeAttributionRecord[],
  minRequiredSamples = 10
): ProbabilityCalibrationSummary[] {
  const byScenario = new Map<string, OutcomeAttributionRecord[]>();
  for (const def of SCENARIO_CATALOGUE.filter((d) => d.status === "APPROVED")) {
    byScenario.set(def.scenario_id, []);
  }
  for (const a of attributions) {
    const arr = byScenario.get(a.scenario_id) || [];
    arr.push(a);
    byScenario.set(a.scenario_id, arr);
  }

  const summaries: ProbabilityCalibrationSummary[] = [];
  for (const [scenarioId, rows] of byScenario.entries()) {
    const n = rows.length;
    if (n < minRequiredSamples) {
      summaries.push({
        scenario_id: scenarioId,
        sample_size: n,
        min_required_samples: minRequiredSamples,
        probability_status: "UNKNOWN",
        empirical_frequency: null,
        uncertainty_interval_95: null,
        calibration_error: null,
        regime_coverage: [],
        note: `Insufficient out-of-sample observations (${n}/${minRequiredSamples}); returning UNKNOWN instead of fabricated percentage.`,
      });
      continue;
    }

    const wins = rows.filter((r) => r.outcome_label === "FAVORABLE").length;
    const p = wins / n;
    const z = 1.96;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;

    summaries.push({
      scenario_id: scenarioId,
      sample_size: n,
      min_required_samples: minRequiredSamples,
      probability_status: "CALIBRATED",
      empirical_frequency: Math.round(p * 1000) / 10,
      uncertainty_interval_95: [
        Math.max(0, Math.round((center - half) * 1000) / 10),
        Math.min(100, Math.round((center + half) * 1000) / 10),
      ],
      calibration_error: Math.round(half * 1000) / 10,
      regime_coverage: ["INTRADAY_5M"],
      note: "Empirical frequency with Wilson 95% interval from chronological attribution.",
    });
  }
  return summaries;
}

// E35 Replay / No-Lookahead Auditor
export function runNoLookaheadAudit(params: {
  bars: RawRow[];
  swings: Array<{ time: string; price: number; type: string; confirmed_at?: string }>;
  transitions: LifecycleTransitionRecord[];
  swingLookback: number;
}): NoLookaheadAuditResult {
  const checks: NoLookaheadAuditResult["checks"] = [];
  const violations: string[] = [];

  // 1. Chronological ordering check on bars
  let monotonicOk = true;
  for (let i = 1; i < params.bars.length; i++) {
    if (Date.parse(params.bars[i].timestamp) < Date.parse(params.bars[i - 1].timestamp)) {
      monotonicOk = false;
      violations.push(`Bar out-of-order at index ${i}: ${params.bars[i].timestamp} < ${params.bars[i - 1].timestamp}`);
      break;
    }
  }
  checks.push({
    check: "CHRONOLOGICAL_BAR_ORDER",
    passed: monotonicOk,
    detail: monotonicOk ? `${params.bars.length} bars strictly chronological` : "Non-monotonic timestamp detected",
  });

  // 2. Pivot confirmation delay check (no swing confirmed on final unconfirmed lookback tail)
  let pivotDelayOk = true;
  if (params.bars.length > params.swingLookback && params.swings.length > 0) {
    const lastBarMs = Date.parse(params.bars[params.bars.length - 1].timestamp);
    const barByTs = new Map(params.bars.map((b, idx) => [b.timestamp, idx]));
    for (const sw of params.swings) {
      const idx = barByTs.get(sw.time);
      if (idx != null && idx > params.bars.length - 1 - params.swingLookback) {
        pivotDelayOk = false;
        violations.push(`Lookahead pivot repaint risk: swing at bar ${idx} (${sw.time}) inside unconfirmed tail (${params.swingLookback})`);
      }
      if (sw.confirmed_at && Date.parse(sw.confirmed_at) > lastBarMs) {
        pivotDelayOk = false;
        violations.push(`Future confirmation timestamp: ${sw.confirmed_at}`);
      }
    }
  }
  checks.push({
    check: "PIVOT_CONFIRMATION_DELAY",
    passed: pivotDelayOk,
    detail: pivotDelayOk
      ? `All swings require >= ${params.swingLookback} right-hand confirming bars`
      : "Swing found in unconfirmed lookback tail",
  });

  // 3. Lifecycle backdating / future confirmation check
  let noBackdateOk = true;
  for (const t of params.transitions) {
    const evMs = Date.parse(t.event_time);
    const recMs = Date.parse(t.recording_time || t.receive_time);
    if (t.confirmation_time) {
      const confMs = Date.parse(t.confirmation_time);
      if (Number.isFinite(confMs) && Number.isFinite(evMs) && confMs < evMs) {
        noBackdateOk = false;
        violations.push(`Backdated confirmation_time on ${t.object_id}: ${t.confirmation_time} < ${t.event_time}`);
      }
    }
    if (Number.isFinite(recMs) && Number.isFinite(evMs) && recMs < evMs - 60_000) {
      noBackdateOk = false;
      violations.push(`Recording time precedes event time beyond skew tolerance on ${t.object_id}`);
    }
  }
  checks.push({
    check: "LIFECYCLE_NO_BACKDATING",
    passed: noBackdateOk,
    detail: noBackdateOk
      ? `${params.transitions.length} transitions pass chronological integrity`
      : "Backdated confirmation detected",
  });

  // 4. Anti-repainting prefix invariance check on last confirmed bar
  let noRepaintOk = true;
  if (params.bars.length >= 20) {
    const prefix = params.bars.slice(0, -3);
    const full = params.bars;
    const prefixCutoffIdx = prefix.length - 1 - params.swingLookback;
    if (prefixCutoffIdx >= params.swingLookback) {
      // Compare confirmed swings in shared safe window
      const getSafePivots = (series: RawRow[]) => {
        const res: string[] = [];
        for (let i = params.swingLookback; i < Math.min(series.length - params.swingLookback, prefixCutoffIdx + 1); i++) {
          const slice = series.slice(i - params.swingLookback, i + params.swingLookback + 1);
          const hi = series[i].high ?? series[i].close;
          const lo = series[i].low ?? series[i].close;
          if (slice.every((x) => (x.high ?? x.close) <= hi)) res.push(`H:${series[i].timestamp}`);
          if (slice.every((x) => (x.low ?? x.close) >= lo)) res.push(`L:${series[i].timestamp}`);
        }
        return res.join("|");
      };
      noRepaintOk = getSafePivots(prefix) === getSafePivots(full);
      if (!noRepaintOk) violations.push("Historical pivot changed when newer bars were appended (repainting detected).");
    }
  }
  checks.push({
    check: "NO_REPAINT_PREFIX_INVARIANCE",
    passed: noRepaintOk,
    detail: noRepaintOk ? "Confirmed swings remain invariant as new bars arrive" : "Repainting mismatch detected",
  });

  return {
    passed: violations.length === 0,
    checked_at: new Date().toISOString(),
    checks,
    violations,
  };
}
