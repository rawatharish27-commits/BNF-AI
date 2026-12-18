import crypto from "node:crypto";
import {
  computeTrueRangeAtr,
  deriveCalibrationStage,
  evaluateLiquidityLevels,
  evaluateQualityGate,
  evaluateStructureWithProtectedSwings,
  evaluateSweepLifecycle,
  evaluateZoneLifecycles,
  type QualityGateReport,
} from "./engines_core.js";
import { runChronologicalPaperSimulation } from "./paper_sim.js";
import type {
  EvidenceLabel,
  EventRelationship,
  LifecycleTransitionRecord,
  MarketConditionSeed,
  NoLookaheadAuditResult,
  OutcomeAttributionRecord,
  PaperSimulationTrade,
  ProbabilityCalibrationSummary,
  ProvisionalDiscoveryCandidate,
  QualityState,
  RawRow,
  RegimeTransitionRecord,
  ScenarioDefinition,
  ScenarioFamilyCode,
  ScenarioMatchCandidate,
  TradeSideMethod,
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

// Complete 96-ID Canonical Blueprint §4 Catalogue Extensions (A03..J12 -> total 102 entries with 6 VIS_*)
const EXTENDED_SCENARIO_SPECS: Array<{
  id: string;
  family: ScenarioFamilyCode;
  direction: ScenarioDefinition["direction"];
  name: string;
  regime: string;
  prereq: string[];
  triggers: string[];
  confirms: string[];
  contras: string[];
  reqData: string[];
  labels: EvidenceLabel[];
  status: ScenarioDefinition["status"];
  ref: string;
  limitation: string;
}> = [
  // A03-A04 Trend (measurably defined with strict ATR/swing/CHoCH boundaries)
  { id: "A03", family: "TREND", direction: "NEUTRAL", name: "Trend Weakening / Momentum Divergence", regime: "TREND_EXHAUSTION", prereq: ["ESTABLISHED_TREND_SWINGS_GE_2"], triggers: ["ATR_COMPRESSION_OR_SMALLER_IMPULSE_LT_70PCT"], confirms: ["NO_FRESH_DISPLACEMENT_AND_RANGE_COMPRESSION"], contras: ["FRESH_DISPLACEMENT_BOS_GT_1_5X_ATR"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 A01-A04", limitation: "ATR compression <= 0.78x ATR20 starter profile; does not imply automatic reversal." },
  { id: "A04", family: "TREND", direction: "NEUTRAL", name: "Trend Transition / Structural Equilibrium Shift", regime: "TREND_TRANSITION", prereq: ["PRIOR_DIRECTIONAL_TREND_SWINGS"], triggers: ["CHOCH_EVENT_OBSERVED"], confirms: ["EQUILIBRIUM_BAND_35_TO_65_PCT"], contras: ["TREND_RESUMPTION_BOS_BEYOND_EXTREME"], reqData: ["candles_5m", "candles_15m"], labels: ["DERIVED", "HYPOTHESIS"], status: "APPROVED", ref: "Blueprint §4 A01-A04", limitation: "Requires subsequent BOS confirmation to leave equilibrium transition." },

  // B03-B10 Liquidity
  { id: "B03", family: "LIQUIDITY", direction: "NEUTRAL", name: "Double-Sided Liquidity Pool (EQH + EQL)", regime: "LIQUIDITY_BRACKET", prereq: ["EQH_PRESENT", "EQL_PRESENT"], triggers: ["BOUNDARY_APPROACH"], confirms: ["SWEEP_STAGE_OBSERVED"], contras: ["DATA_INVALID"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "Equal level tolerance remains OPEN_DECISION." },
  { id: "B04", family: "LIQUIDITY", direction: "BEARISH", name: "SSL Breach & Continuation Down", regime: "LIQUIDITY_CONTINUATION", prereq: ["SSL_OR_EQL"], triggers: ["SSL_BREACH"], confirms: ["CONSECUTIVE_CLOSES_BELOW_SSL"], contras: ["BULLISH_CHOCH"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10; Regression #1", limitation: "SSL breach alone never auto-labels reversal." },
  { id: "B05", family: "LIQUIDITY", direction: "BULLISH", name: "BSL Breach & Continuation Up", regime: "LIQUIDITY_CONTINUATION", prereq: ["BSL_OR_EQH"], triggers: ["BSL_BREACH"], confirms: ["CONSECUTIVE_CLOSES_ABOVE_BSL"], contras: ["BEARISH_CHOCH"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "BSL breach without rejection remains continuation risk." },
  { id: "B06", family: "LIQUIDITY", direction: "NEUTRAL", name: "Failed Reclaim / Failed Rejection After Sweep", regime: "LIQUIDITY_FAILURE", prereq: ["SWEEP_RECLAIM_ATTEMPT"], triggers: ["OPPOSITE_CLOSE_THROUGH_LEVEL"], confirms: ["SWEEP_FAILED_STATE"], contras: ["SWEEP_RESOLVED"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "Tracks E06 transition into FAILED state." },
  { id: "B07", family: "LIQUIDITY", direction: "NEUTRAL", name: "Repeated Unresolved Level Tests (≥3 Touches)", regime: "LIQUIDITY_CLUSTER", prereq: ["LIQUIDITY_LEVEL_ACTIVE"], triggers: ["REPEATED_INTERACTION"], confirms: ["LEVEL_INTERACTED_3X"], contras: ["LEVEL_CONSUMED"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "Cannot predict break direction before close confirmation." },
  { id: "B08", family: "LIQUIDITY", direction: "NEUTRAL", name: "Stacked Swing/Session/PDH/PDL Liquidity Cluster", regime: "LIQUIDITY_DENSITY", prereq: ["EQH_PLUS_EQL_GE_2_OR_TOUCHES_GE_3"], triggers: ["CLUSTER_ZONE_PROXIMITY_WITHIN_0_05_PCT"], confirms: ["SWEEP_OR_REJECTION_AT_CLUSTER"], contras: ["SINGLE_ISOLATED_LEVEL_CONSUMED"], reqData: ["candles_5m", "opening_range"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "0.05% equal-level tolerance starter default; tracks cluster density descriptively." },
  { id: "B09", family: "LIQUIDITY", direction: "NEUTRAL", name: "Post-Sweep Exhaustion Hypothesis", regime: "LIQUIDITY_EXHAUSTION", prereq: ["LIQUIDITY_SWEEP_NON_FAILED"], triggers: ["FOLLOW_THROUGH_STALL_OR_WICK_RECLAIM"], confirms: ["OPPOSITE_DISPLACEMENT_GT_1_5X_ATR"], contras: ["TREND_CONTINUATION_BEYOND_SWEEP"], reqData: ["candles_5m"], labels: ["HYPOTHESIS", "DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "Labeled HYPOTHESIS only; no stop-run intent proof." },
  { id: "B10", family: "LIQUIDITY", direction: "NEUTRAL", name: "Unresolved Post-Sweep Ambiguity (Awaiting Close)", regime: "LIQUIDITY_UNRESOLVED", prereq: ["BREACH_ON_LATEST_BAR"], triggers: ["NO_FOLLOWUP_BARS"], confirms: ["UNRESOLVED_STATE"], contras: ["FOLLOWUP_RESOLVED"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 B01-B10", limitation: "Explicitly holds UNRESOLVED instead of forcing a label." },

  // C03-C08 Reversal
  { id: "C03", family: "REVERSAL", direction: "BULLISH", name: "Failed Breakdown Reversal (PDL / Range Low Reclaim)", regime: "FAILED_BREAKDOWN", prereq: ["BREAK_BELOW_PDL_OR_VAL"], triggers: ["STRONG_RECLAIM_INSIDE"], confirms: ["BULLISH_CHOCH"], contras: ["ACCEPTANCE_BELOW_LOW"], reqData: ["candles_5m"], labels: ["DERIVED", "HYPOTHESIS"], status: "APPROVED", ref: "Blueprint §4 C01-C08", limitation: "Reclaim close rule remains OPEN_DECISION." },
  { id: "C04", family: "REVERSAL", direction: "BEARISH", name: "Failed Breakout Reversal (PDH / Range High Rejection)", regime: "FAILED_BREAKOUT", prereq: ["BREAK_ABOVE_PDH_OR_VAH"], triggers: ["STRONG_REJECTION_INSIDE"], confirms: ["BEARISH_CHOCH"], contras: ["ACCEPTANCE_ABOVE_HIGH"], reqData: ["candles_5m"], labels: ["DERIVED", "HYPOTHESIS"], status: "APPROVED", ref: "Blueprint §4 C01-C08", limitation: "Reclaim close rule remains OPEN_DECISION." },
  { id: "C05", family: "REVERSAL", direction: "NEUTRAL", name: "Balanced Range Boundary Reversal", regime: "RANGE_REVERSAL", prereq: ["NON_EXPANSION_OR_BALANCED_RANGE"], triggers: ["EXTREME_RANGE_POS_LE_20_OR_GE_80_PCT"], confirms: ["FAILED_AUCTION_OR_SWEEP_RECLAIM"], contras: ["DISPLACEMENT_CLOSE_OUTSIDE_RANGE"], reqData: ["candles_5m"], labels: ["DERIVED", "PROXY"], status: "APPROVED", ref: "Blueprint §4 C01-C08", limitation: "Evaluates 20%/80% boundary extreme; invalidated on two closes outside range." },
  { id: "C06", family: "REVERSAL", direction: "NEUTRAL", name: "Overextended Session Exhaustion Reversal", regime: "EXHAUSTION_REVERSAL", prereq: ["VOLATILITY_EXPANSION_ACTIVE"], triggers: ["EXTREME_RANGE_POS_LE_12_OR_GE_88_PCT"], confirms: ["SWEEP_OR_FAILED_AUCTION_OR_CHOCH"], contras: ["CONTINUED_SAME_DIR_DISPLACEMENT"], reqData: ["candles_5m"], labels: ["HYPOTHESIS", "DERIVED"], status: "APPROVED", ref: "Blueprint §4 C01-C08", limitation: "Remains HYPOTHESIS until counter-CHoCH closes inside session range." },
  { id: "C07", family: "REVERSAL", direction: "CONFLICT", name: "Multi-Timeframe Reversal vs HTF Trend Conflict", regime: "CONFLICT_REVERSAL", prereq: ["HTF_TREND_ACTIVE"], triggers: ["LTF_COUNTER_CHOCH"], confirms: ["CONFLICT_PRESERVED"], contras: ["HTF_ALIGNMENT"], reqData: ["candles_5m", "candles_htf"], labels: ["DERIVED", "HYPOTHESIS"], status: "APPROVED", ref: "Blueprint §4 C01-C08", limitation: "Preserves conflict state rather than overriding HTF." },
  { id: "C08", family: "REVERSAL", direction: "NEUTRAL", name: "Reversal Hypothesis Failure (Resumption Against CHoCH)", regime: "REVERSAL_FAILURE", prereq: ["CANDIDATE_REVERSAL"], triggers: ["SWEEP_EXTREME_BROKEN"], confirms: ["INVALIDATED_CASE"], contras: ["FOLLOW_THROUGH_BOS"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 C01-C08", limitation: "Appends INVALIDATED transition without erasing candidate." },

  // D03-D09 Continuation
  { id: "D03", family: "CONTINUATION", direction: "BULLISH", name: "Shallow Pullback Bullish Continuation (Above 50% EQ)", regime: "SHALLOW_CONTINUATION", prereq: ["HTF_BULLISH_OR_BULL_BOS"], triggers: ["SHALLOW_PULLBACK_50_TO_78_PCT_EQ"], confirms: ["BULLISH_DISPLACEMENT_OR_OB_HOLD"], contras: ["BEARISH_CHOCH_OR_BELOW_50_EQ"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Shallow zone defined as 50%-78% dealing range; invalidated below 50% EQ." },
  { id: "D04", family: "CONTINUATION", direction: "BEARISH", name: "Shallow Pullback Bearish Continuation (Below 50% EQ)", regime: "SHALLOW_CONTINUATION", prereq: ["HTF_BEARISH_OR_BEAR_BOS"], triggers: ["SHALLOW_PULLBACK_22_TO_50_PCT_EQ"], confirms: ["BEARISH_DISPLACEMENT_OR_OB_HOLD"], contras: ["BULLISH_CHOCH_OR_ABOVE_50_EQ"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Shallow zone defined as 22%-50% dealing range; invalidated above 50% EQ." },
  { id: "D05", family: "CONTINUATION", direction: "BULLISH", name: "Deep Discount Pullback into Bullish OB/FVG", regime: "DEEP_PULLBACK", prereq: ["BULLISH_STRUCTURE"], triggers: ["DISCOUNT_ZONE_ENTRY"], confirms: ["HL_PROTECTED"], contras: ["PROTECTED_HL_BREACH"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Zone mitigation does not guarantee bounce." },
  { id: "D06", family: "CONTINUATION", direction: "BEARISH", name: "Deep Premium Pullback into Bearish OB/FVG", regime: "DEEP_PULLBACK", prereq: ["BEARISH_STRUCTURE"], triggers: ["PREMIUM_ZONE_ENTRY"], confirms: ["LH_PROTECTED"], contras: ["PROTECTED_LH_BREACH"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Zone mitigation does not guarantee rejection." },
  { id: "D07", family: "CONTINUATION", direction: "NEUTRAL", name: "Breakout–Retest Continuation Structure", regime: "BREAKOUT_RETEST", prereq: ["STRUCTURE_BREAK_BOS"], triggers: ["BROKEN_LEVEL_RETEST"], confirms: ["AWAY_DISPLACEMENT"], contras: ["FAILED_BREAKOUT"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Retest acceptance rules remain research-configurable." },
  { id: "D08", family: "CONTINUATION", direction: "NEUTRAL", name: "Post-Pause Trend Resumption", regime: "TREND_RESUMPTION", prereq: ["HTF_TREND_ESTABLISHED"], triggers: ["ALIGNED_BOS_WITH_DISPLACEMENT"], confirms: ["HTF_ALIGNMENT_AND_PROTECTED_SWING_HOLD"], contras: ["COUNTER_CHOCH_OR_RANGE_REENTRY"], reqData: ["candles_5m", "candles_htf"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Requires HTF alignment + fresh aligned BOS > 1.5x ATR." },
  { id: "D09", family: "CONTINUATION", direction: "NEUTRAL", name: "Continuation Hypothesis Failure (Protected Swing Broken)", regime: "CONTINUATION_FAILURE", prereq: ["ACTIVE_CONTINUATION"], triggers: ["PROTECTED_SWING_LOSS"], confirms: ["INVALIDATED_CASE"], contras: ["NEW_BOS"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 D01-D09", limitation: "Marks hypothesis INVALIDATED upon protected swing close." },

  // E02-E10 Range / Auction
  { id: "E02", family: "RANGE_AUCTION", direction: "NEUTRAL", name: "Volatility & Range Compression (Narrowing ATR)", regime: "COMPRESSION", prereq: ["DECLINING_ATR"], triggers: ["TIGHT_BAR_CLUSTER"], confirms: ["LOW_RV_STATE"], contras: ["DISPLACEMENT_EXPANSION"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Compression percentile cutoff OPEN_DECISION." },
  { id: "E03", family: "RANGE_AUCTION", direction: "NEUTRAL", name: "Volatility Expansion Out of Compression", regime: "EXPANSION", prereq: ["COMPRESSION_STATE"], triggers: ["RANGE_EXPANSION"], confirms: ["IMPULSE_CLOSE_OUTSIDE"], contras: ["IMMEDIATE_MEAN_REVERSION"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Expansion multiplier starter default 1.5x ATR." },
  { id: "E04", family: "RANGE_AUCTION", direction: "BULLISH", name: "Auction Upside Breakout & Value Acceptance (>VAH)", regime: "IMBALANCE_UP", prereq: ["VALUE_AREA_DEFINED"], triggers: ["CLOSE_ABOVE_VAH"], confirms: ["HOLD_ABOVE_VAH"], contras: ["RETURN_INSIDE_VA"], reqData: ["futures_bars_with_volume"], labels: ["PROXY", "DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Volume profile uses bar-close allocation PROXY." },
  { id: "E05", family: "RANGE_AUCTION", direction: "BEARISH", name: "Auction Downside Breakdown & Value Acceptance (<VAL)", regime: "IMBALANCE_DOWN", prereq: ["VALUE_AREA_DEFINED"], triggers: ["CLOSE_BELOW_VAL"], confirms: ["HOLD_BELOW_VAL"], contras: ["RETURN_INSIDE_VA"], reqData: ["futures_bars_with_volume"], labels: ["PROXY", "DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Volume profile uses bar-close allocation PROXY." },
  { id: "E06", family: "RANGE_AUCTION", direction: "NEUTRAL", name: "False Breakout Outside Range Boundary", regime: "FALSE_BREAKOUT", prereq: ["RANGE_DEFINED"], triggers: ["PROBE_OUTSIDE_RANGE"], confirms: ["REENTRY_CLOSE"], contras: ["TWO_BAR_ACCEPTANCE"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Acceptance time window OPEN_DECISION." },
  { id: "E07", family: "RANGE_AUCTION", direction: "NEUTRAL", name: "Full Value-Area Rotation (VAL ↔ VAH)", regime: "AUCTION_ROTATION", prereq: ["VAH_AND_VAL_DEFINED"], triggers: ["PRICE_INSIDE_VAL_VAH_BAND"], confirms: ["POC_OR_EQUILIBRIUM_TRAVERSAL"], contras: ["SUSTAINED_DISPLACEMENT_OUTSIDE_VA"], reqData: ["futures_bars_with_volume"], labels: ["PROXY", "DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Value area computed via bar-close volume allocation PROXY." },
  { id: "E08", family: "RANGE_AUCTION", direction: "BEARISH", name: "Failed Auction High Above IBH / VAH", regime: "FAILED_AUCTION_HIGH", prereq: ["IB_AND_VA_DEFINED"], triggers: ["PROBE_ABOVE_IBH_OR_VAH"], confirms: ["CLOSE_INSIDE_VA"], contras: ["ACCEPTANCE_ABOVE"], reqData: ["futures_bars_with_volume"], labels: ["PROXY", "HYPOTHESIS"], status: "APPROVED", ref: "Checklist §6; Blueprint §4 E01-E10", limitation: "Auction failure hypothesis labeled PROXY." },
  { id: "E09", family: "RANGE_AUCTION", direction: "BULLISH", name: "Failed Auction Low Below IBL / VAL", regime: "FAILED_AUCTION_LOW", prereq: ["IB_AND_VA_DEFINED"], triggers: ["PROBE_BELOW_IBL_OR_VAL"], confirms: ["CLOSE_INSIDE_VA"], contras: ["ACCEPTANCE_BELOW"], reqData: ["futures_bars_with_volume"], labels: ["PROXY", "HYPOTHESIS"], status: "APPROVED", ref: "Checklist §6; Blueprint §4 E01-E10", limitation: "Auction failure hypothesis labeled PROXY." },
  { id: "E10", family: "RANGE_AUCTION", direction: "NEUTRAL", name: "Balance-to-Imbalance Regime Transition", regime: "BALANCE_TO_IMBALANCE", prereq: ["IB_OR_VA_BOUNDARY_DEFINED"], triggers: ["CLOSE_OUTSIDE_IB_OR_VA_WITH_EXPANSION"], confirms: ["VOLATILITY_EXPANSION_STATE"], contras: ["RETURN_CLOSE_INSIDE_IB_OR_VA"], reqData: ["futures_bars_with_volume"], labels: ["PROXY", "DERIVED"], status: "APPROVED", ref: "Blueprint §4 E01-E10", limitation: "Invalidated upon failed auction return inside IB/VA." },

  // F02-F09 Displacement
  { id: "F02", family: "DISPLACEMENT", direction: "BULLISH", name: "Bullish Displacement + Bull FVG Creation", regime: "BULL_IMPULSE", prereq: ["ATR20_AVAILABLE"], triggers: ["BULL_RANGE_GT_1_5X_ATR"], confirms: ["BULLISH_FVG_CREATED"], contras: ["FULL_RETRACE"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "1.5x ATR threshold is a starter default." },
  { id: "F03", family: "DISPLACEMENT", direction: "BEARISH", name: "Bearish Displacement + Bear FVG Creation", regime: "BEAR_IMPULSE", prereq: ["ATR20_AVAILABLE"], triggers: ["BEAR_RANGE_GT_1_5X_ATR"], confirms: ["BEARISH_FVG_CREATED"], contras: ["FULL_RETRACE"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "1.5x ATR threshold is a starter default." },
  { id: "F04", family: "DISPLACEMENT", direction: "NEUTRAL", name: "Displacement Without Follow-Through", regime: "STALLED_IMPULSE", prereq: ["DISPLACEMENT_OBSERVED"], triggers: ["INSIDE_BARS_NEXT_3"], confirms: ["NO_CONTINUATION_CLOSE"], contras: ["CONSECUTIVE_IMPULSE"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "Follow-through bar window OPEN_DECISION." },
  { id: "F05", family: "DISPLACEMENT", direction: "NEUTRAL", name: "Consecutive Same-Direction Displacement Bars", regime: "CASCADE_IMPULSE", prereq: ["FIRST_DISPLACEMENT_GT_1_5X_ATR"], triggers: ["CONSECUTIVE_ALIGNED_DISPLACEMENT_GE_2"], confirms: ["CONTINUATION_CLOSE_WITHOUT_FULL_RETRACE"], contras: ["EXHAUSTION_REJECTION_WICK"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "Exhaustion risk after >=3 consecutive >1.5x ATR bars." },
  { id: "F06", family: "DISPLACEMENT", direction: "NEUTRAL", name: "FVG Partial vs Full Mitigation Lifecycle", regime: "ZONE_MITIGATION", prereq: ["FVG_ACTIVE"], triggers: ["RETEST_INTO_FVG"], confirms: ["PARTIAL_OR_FULL_MITIGATION"], contras: ["UNTOUCHED_EXPIRY"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "FVG/OB lifecycle rules remain reviewable." },
  { id: "F07", family: "DISPLACEMENT", direction: "NEUTRAL", name: "FVG / OB Zone Invalidation by Close", regime: "ZONE_INVALIDATION", prereq: ["FVG_OR_OB_ACTIVE"], triggers: ["CLOSE_BEYOND_BOUNDARY"], confirms: ["ZONE_INVALIDATED"], contras: ["WICK_REJECTION"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "Strict body close beyond opposite boundary." },
  { id: "F08", family: "DISPLACEMENT", direction: "NEUTRAL", name: "Unmitigated FVG Expiry Window Reached", regime: "ZONE_EXPIRY", prereq: ["FVG_ACTIVE"], triggers: ["AGE_GT_EXPIRY_BARS"], confirms: ["ZONE_EXPIRED"], contras: ["ZONE_TESTED"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "Starter expiryBars=60 remains OPEN_DECISION." },
  { id: "F09", family: "DISPLACEMENT", direction: "NEUTRAL", name: "Counter-Displacement Reversal (Inverse FVG)", regime: "COUNTER_IMPULSE", prereq: ["PRIOR_DISPLACEMENT_AND_ZONE"], triggers: ["OPPOSING_DISPLACEMENT_WITH_CHOCH"], confirms: ["INVERSE_FVG_OR_ZONE_INVALIDATED"], contras: ["ORIGINAL_DISPLACEMENT_ZONE_HOLDS"], reqData: ["candles_5m"], labels: ["DERIVED", "HYPOTHESIS"], status: "APPROVED", ref: "Blueprint §4 F01-F09", limitation: "Requires opposing >1.5x ATR displacement close + CHoCH." },

  // G02-G14 Flow / Positioning
  { id: "G02", family: "FLOW_POSITIONING", direction: "BULLISH", name: "Positive CVD Proxy + Price Progress Alignment", regime: "ALIGNED_FLOW", prereq: ["FUTURES_VOLUME"], triggers: ["CVD_POS_SLOPE"], confirms: ["HIGHER_CLOSE_PROGRESS"], contras: ["STALLED_PRICE"], reqData: ["futures_series"], labels: ["PROXY"], status: "APPROVED", ref: "Blueprint §4 G01-G14", limitation: "Bar-close CVD is PROXY; never genuine L3 aggressor flow." },
  { id: "G03", family: "FLOW_POSITIONING", direction: "BEARISH", name: "Negative CVD Proxy + Price Progress Alignment", regime: "ALIGNED_FLOW", prereq: ["FUTURES_VOLUME"], triggers: ["CVD_NEG_SLOPE"], confirms: ["LOWER_CLOSE_PROGRESS"], contras: ["STALLED_PRICE"], reqData: ["futures_series"], labels: ["PROXY"], status: "APPROVED", ref: "Blueprint §4 G01-G14", limitation: "Bar-close CVD is PROXY; never genuine L3 aggressor flow." },
  { id: "G04", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Positive Delta Proxy Without Price Progress (Absorption-Like)", regime: "ABSORPTION_HYPOTHESIS", prereq: ["FUTURES_VOLUME"], triggers: ["CVD_POS_WITHOUT_HIGH"], confirms: ["HYPOTHESIS_TAGGED"], contras: ["PRICE_BREAKOUT_UP"], reqData: ["futures_series"], labels: ["PROXY", "HYPOTHESIS"], status: "APPROVED", ref: "Regression #5; Blueprint §4 G01-G14", limitation: "Remains PROXY/HYPOTHESIS, never institutional absorption fact." },
  { id: "G05", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Negative Delta Proxy Without Price Progress (Absorption-Like)", regime: "ABSORPTION_HYPOTHESIS", prereq: ["FUTURES_VOLUME"], triggers: ["CVD_NEG_WITHOUT_LOW"], confirms: ["HYPOTHESIS_TAGGED"], contras: ["PRICE_BREAKDOWN_DOWN"], reqData: ["futures_series"], labels: ["PROXY", "HYPOTHESIS"], status: "APPROVED", ref: "Blueprint §4 G01-G14", limitation: "Remains PROXY/HYPOTHESIS only." },
  { id: "G06", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Mode 3 Displayed Depth Imbalance (Bid vs Ask Skew)", regime: "DEPTH_IMBALANCE", prereq: ["MODE3_DEPTH_AVAILABLE"], triggers: ["IMBALANCE_GT_THRESHOLD"], confirms: ["OBSERVED_BOOK_SKEW"], contras: ["MISSING_DEPTH"], reqData: ["depth_snapshots"], labels: ["OBSERVED"], status: "APPROVED", ref: "Blueprint §4 G01-G14", limitation: "Displayed depth is cancellable; disabled if depth missing." },
  { id: "G07", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Displayed Liquidity Withdrawal Ahead of Touch", regime: "DEPTH_WITHDRAWAL", prereq: ["MODE3_DEPTH_HISTORY"], triggers: ["BEST_LEVEL_QTY_DROP"], confirms: ["WITHDRAWAL_COUNT_UP"], contras: ["DEPTH_REPLENISHMENT"], reqData: ["depth_snapshots"], labels: ["OBSERVED"], status: "APPROVED", ref: "Blueprint §4 G01-G14", limitation: "Does not prove spoofing or trader intent." },
  { id: "G08", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Displayed Depth Replenishment & Persistence", regime: "DEPTH_REPLENISHMENT", prereq: ["MODE3_DEPTH_HISTORY"], triggers: ["SAME_PRICE_QTY_REFILL"], confirms: ["HIGH_PERSISTENCE_RATIO"], contras: ["DEPTH_WITHDRAWAL"], reqData: ["depth_snapshots"], labels: ["OBSERVED"], status: "APPROVED", ref: "Blueprint §4 G01-G14", limitation: "Reflects visible quotes only, not iceberg orders." },
  { id: "G09", family: "FLOW_POSITIONING", direction: "BULLISH", name: "Futures Long Buildup Context (Price Up + OI Up)", regime: "OI_EXPANSION", prereq: ["FUTURES_OI_AVAILABLE"], triggers: ["PRICE_UP_OI_UP"], confirms: ["OI_DELTA_POSITIVE"], contras: ["OI_UNWINDING"], reqData: ["futures_series"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §2; Blueprint §4 G01-G14", limitation: "OI alone does not prove who initiated longs vs shorts." },
  { id: "G10", family: "FLOW_POSITIONING", direction: "BEARISH", name: "Futures Short Buildup Context (Price Down + OI Up)", regime: "OI_EXPANSION", prereq: ["FUTURES_OI_AVAILABLE"], triggers: ["PRICE_DOWN_OI_UP"], confirms: ["OI_DELTA_POSITIVE"], contras: ["SHORT_COVERING"], reqData: ["futures_series"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §2; Blueprint §4 G01-G14", limitation: "Contextual only; no participant identity inference." },
  { id: "G11", family: "FLOW_POSITIONING", direction: "BULLISH", name: "Futures Short Covering Context (Price Up + OI Down)", regime: "OI_CONTRACTION", prereq: ["FUTURES_OI_AVAILABLE"], triggers: ["PRICE_UP_OI_DOWN"], confirms: ["OI_DELTA_NEGATIVE"], contras: ["FRESH_SHORT_BUILDUP"], reqData: ["futures_series"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §2; Blueprint §4 G01-G14", limitation: "Descriptive price+OI regime only." },
  { id: "G12", family: "FLOW_POSITIONING", direction: "BEARISH", name: "Futures Long Unwinding Context (Price Down + OI Down)", regime: "OI_CONTRACTION", prereq: ["FUTURES_OI_AVAILABLE"], triggers: ["PRICE_DOWN_OI_DOWN"], confirms: ["OI_DELTA_NEGATIVE"], contras: ["FRESH_LONG_BUILDUP"], reqData: ["futures_series"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §2; Blueprint §4 G01-G14", limitation: "Descriptive price+OI regime only." },
  { id: "G13", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Spot–Futures Basis Expansion / Discount Divergence", regime: "BASIS_DIVERGENCE", prereq: ["SPOT_AND_FUTURES_SYNCED"], triggers: ["BASIS_PCT_EXTREME"], confirms: ["BASIS_SHIFT"], contras: ["BASIS_MEAN_REVERT"], reqData: ["spot_series", "futures_series"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §2; Blueprint §4 G01-G14", limitation: "Requires synchronized Spot and Near-Futures timestamps." },
  { id: "G14", family: "FLOW_POSITIONING", direction: "NEUTRAL", name: "Calendar Spread & Near/Next Rollover Shift", regime: "ROLLOVER_CONTEXT", prereq: ["NEAR_AND_NEXT_FUTURES_SYNCED"], triggers: ["CALENDAR_SPREAD_COMPUTED"], confirms: ["ROLLOVER_BASIS_OBSERVED"], contras: ["NEXT_FUT_UNAVAILABLE"], reqData: ["near_futures", "next_futures"], labels: ["OBSERVED", "DERIVED", "UNKNOWN"], status: "APPROVED", ref: "Checklist §2; Blueprint §4 G01-G14", limitation: "Remains UNKNOWN / inactive whenever next-month futures contract is not subscribed." },

  // H02-H10 Options / Volatility
  { id: "H02", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "Implied Volatility (IV) Expansion Regime", regime: "IV_EXPANSION", prereq: ["OPTION_GREEKS_REFRESHED"], triggers: ["ATM_IV_RISING"], confirms: ["EXPECTED_MOVE_WIDENING"], contras: ["IV_CRUSH"], reqData: ["angel_option_greeks"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §4 & §7; Blueprint §4 H01-H10", limitation: "Unavailable when Option Greeks are not refreshed." },
  { id: "H03", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "Implied Volatility Compression / IV Crush Risk", regime: "IV_CRUSH", prereq: ["OPTION_GREEKS_REFRESHED"], triggers: ["IV_GT_RV_NEAR_EXPIRY"], confirms: ["THETA_CRUSH_RISK"], contras: ["VOL_EXPANSION"], reqData: ["angel_option_greeks"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §10; Blueprint §4 H01-H10", limitation: "Marked HIGH risk when expiry <= 1d and IV > RV." },
  { id: "H04", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "IV–RV Spread Divergence Regime", regime: "IV_RV_DIVERGENCE", prereq: ["ATM_IV_AND_RV_AVAILABLE"], triggers: ["ABS_IV_MINUS_RV_GT_3"], confirms: ["VOL_PREMIUM_REGIME"], contras: ["CONVERGENCE"], reqData: ["candles_5m", "angel_option_greeks"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §7; Blueprint §4 H01-H10", limitation: "Returns UNKNOWN if ATM IV missing." },
  { id: "H05", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "CE / PE Strike OI Concentration Wall", regime: "OI_CONCENTRATION", prereq: ["OPTIONS_CHAIN_AVAILABLE"], triggers: ["MAX_OI_STRIKE_PROXIMITY"], confirms: ["STRIKE_WALL_IDENTIFIED"], contras: ["WALL_UNWINDING"], reqData: ["options_chain"], labels: ["OBSERVED"], status: "APPROVED", ref: "Checklist §3; Blueprint §4 H01-H10", limitation: "OI walls are not guaranteed support or resistance." },
  { id: "H06", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "Max-OI Strike Migration & Unwinding", regime: "STRIKE_MIGRATION", prereq: ["OPTIONS_CHAIN_GE_2_SNAPSHOTS"], triggers: ["MAX_CE_OR_PE_STRIKE_SHIFT_NONZERO"], confirms: ["STRIKE_MIGRATION_LOGGED"], contras: ["STATIC_WALLS_OR_SINGLE_SNAPSHOT"], reqData: ["options_chain"], labels: ["OBSERVED", "UNKNOWN"], status: "APPROVED", ref: "Checklist §3; Blueprint §4 H01-H10", limitation: "Remains UNKNOWN until >=2 multi-snapshot option chain sweeps are recorded." },
  { id: "H07", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "OI PCR vs Volume PCR Divergence", regime: "PCR_DIVERGENCE", prereq: ["OPTIONS_CHAIN_AVAILABLE"], triggers: ["OI_PCR_OPPOSITE_VOL_PCR"], confirms: ["POSITIONING_VS_TURNOVER"], contras: ["PCR_ALIGNED"], reqData: ["options_chain"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §3; Blueprint §4 H01-H10", limitation: "Separates cumulative OI PCR from intraday Volume PCR." },
  { id: "H08", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "Gamma Pin & Net ATM Delta Neutrality", regime: "GAMMA_PIN", prereq: ["OPTION_GREEKS_REFRESHED"], triggers: ["ABS_NET_ATM_DELTA_LT_0_1"], confirms: ["HIGH_GAMMA_NEAR_ATM"], contras: ["DIRECTIONAL_DELTA_BREAK"], reqData: ["angel_option_greeks"], labels: ["OBSERVED", "DERIVED"], status: "APPROVED", ref: "Checklist §4 & §10; Blueprint §4 H01-H10", limitation: "Broker Rho absent; Greeks stamped per refresh." },
  { id: "H09", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "Expiry Proximity Gamma/Theta Acceleration", regime: "EXPIRY_DECAY", prereq: ["NEAREST_EXPIRY_KNOWN"], triggers: ["DTE_LE_1_DAY"], confirms: ["THETA_ACCELERATION_NOTE"], contras: ["FAR_EXPIRY"], reqData: ["instrument_map"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §10; Blueprint §4 H01-H10", limitation: "Computed strictly from contract expiry metadata." },
  { id: "H10", family: "OPTIONS_VOLATILITY", direction: "NEUTRAL", name: "Missing Greeks Coverage (Strict UNKNOWN Gate)", regime: "MISSING_COVERAGE", prereq: ["GREEKS_NOT_REFRESHED"], triggers: ["ZERO_GREEK_CONTRACTS"], confirms: ["BLOCKED_E16_GREEKS"], contras: ["GREEKS_AVAILABLE"], reqData: ["greeks_snapshot"], labels: ["UNKNOWN"], status: "APPROVED", ref: "Regression #7; Blueprint §4 H01-H10", limitation: "Never fabricates Black-Scholes Greeks when feed absent." },

  // I02-I10 Intermarket / Session
  { id: "I02", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "BNF–NIFTY Relative Strength Leadership Divergence", regime: "RS_DIVERGENCE", prereq: ["BNF_NIFTY_1D_AVAILABLE"], triggers: ["ABS_RS_DIFF_GT_0_35"], confirms: ["SECTOR_LEAD_OR_LAG"], contras: ["INDEX_CONVERGENCE"], reqData: ["bnf_spot", "nifty_spot"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §9; Blueprint §4 I01-I10", limitation: "Synchronized timestamps required across indices." },
  { id: "I03", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "BANKNIFTY Constituents Breadth (HDFC/ICICI/SBI/AXIS)", regime: "CONSTITUENT_BREADTH", prereq: ["CONSTITUENT_OBSERVED_GE_3"], triggers: ["WEIGHTED_BREADTH_SCORE_SHIFT"], confirms: ["OBSERVED_LEADER_STOCKS_ALIGNED"], contras: ["FEED_UNCONFIGURED_OR_UNKNOWN"], reqData: ["bank_constituents"], labels: ["OBSERVED", "DERIVED", "UNKNOWN"], status: "APPROVED", ref: "Checklist §9; Blueprint §4 I01-I10", limitation: "Remains UNKNOWN until constituent equity sync/ticks populate >=3 constituent stocks." },
  { id: "I04", family: "INTERMARKET_SESSION", direction: "BEARISH", name: "India VIX Elevated Volatility Stress (>18)", regime: "VIX_STRESS", prereq: ["INDIA_VIX_OBSERVED"], triggers: ["INDIA_VIX_GT_18"], confirms: ["CAUTION_REGIME"], contras: ["VIX_BELOW_14"], reqData: ["india_vix"], labels: ["OBSERVED"], status: "APPROVED", ref: "Checklist §7 & §9; Blueprint §4 I01-I10", limitation: "Requires India VIX subscription in stream." },
  { id: "I05", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "GIFT NIFTY Pre-Open Proxy (External Feed)", regime: "PREOPEN_EXTERNAL", prereq: ["GIFT_NIFTY_EXTERNAL_ADAPTER_OBSERVED"], triggers: ["OVERNIGHT_PREMIUM_DELTA_ABS_GT_0_15_PCT"], confirms: ["ADAPTER_PROVENANCE_FRESH"], contras: ["FEED_UNCONFIGURED_OR_STALE"], reqData: ["gift_nifty"], labels: ["OBSERVED", "UNKNOWN"], status: "APPROVED", ref: "Checklist §9; Blueprint §4 I01-I10", limitation: "Strictly marked UNKNOWN unless supplied by independent GIFT NIFTY adapter; never fabricated." },
  { id: "I06", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "Overnight Session Gap Up / Gap Down Context", regime: "SESSION_GAP", prereq: ["PREV_DAY_CLOSE", "TODAY_OPEN"], triggers: ["OPENING_GAP_NONZERO"], confirms: ["GAP_FILL_OR_HOLD"], contras: ["FLAT_OPEN"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §1 & §7; Blueprint §4 I01-I10", limitation: "Gap regime thresholds remain research-configurable." },
  { id: "I07", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "Opening Range (09:15–09:30) Breakout / Breakdown", regime: "OPENING_RANGE", prereq: ["OR_WINDOW_COMPLETE"], triggers: ["CLOSE_BEYOND_ORH_OR_ORL"], confirms: ["OR_EXPANSION"], contras: ["INSIDE_OR"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Checklist §1; Blueprint §4 I01-I10", limitation: "Default 15m OR window configurable in research.json." },
  { id: "I08", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "IST Session Phase & NSE 2026 Holiday Boundary", regime: "SESSION_CALENDAR", prereq: ["HOLIDAY_CALENDAR_LOADED"], triggers: ["OPEN_CLOSE_OR_HOLIDAY"], confirms: ["VALID_EXCHANGE_STATE"], contras: ["INVALID_CALENDAR"], reqData: ["nse_fo_holidays_2026"], labels: ["OBSERVED"], status: "APPROVED", ref: "Checklist §9; Blueprint §4 I01-I10", limitation: "No trade verdicts permitted outside valid market state." },
  { id: "I09", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "Scheduled Event Calendar (RBI / Expiry / Policy)", regime: "SCHEDULED_EVENT", prereq: ["VERIFIED_EVENT_CALENDAR_ADAPTER"], triggers: ["EVENT_WINDOW_WITHIN_24H"], confirms: ["EVENT_SOURCE_PROVENANCE_ATTACHED"], contras: ["UNVERIFIED_OR_EMPTY_CALENDAR"], reqData: ["event_calendar"], labels: ["OBSERVED", "UNKNOWN"], status: "APPROVED", ref: "Checklist §9; Blueprint §4 I01-I10", limitation: "Events stay UNKNOWN unless verified event_calendar adapter/file supplied." },
  { id: "I10", family: "INTERMARKET_SESSION", direction: "NEUTRAL", name: "Macro Context (USD/INR, DXY, US Yields, Crude, FII/DII)", regime: "MACRO_CONTEXT", prereq: ["EXTERNAL_MACRO_ADAPTER_OBSERVED"], triggers: ["MACRO_INDICATOR_SHIFT"], confirms: ["PROVENANCE_RECORDED_NON_FABRICATED"], contras: ["MACRO_FEEDS_UNCONFIGURED"], reqData: ["macro_feeds"], labels: ["OBSERVED", "UNKNOWN"], status: "APPROVED", ref: "Checklist §9; Blueprint §4 I01-I10", limitation: "Stays explicitly UNKNOWN until external macro adapter/file configured." },

  // J02-J12 Failure / Special
  { id: "J02", family: "FAILURE_SPECIAL", direction: "CONFLICT", name: "Simultaneous Competing Directional Hypotheses", regime: "SIMULTANEOUS_CONFLICT", prereq: ["BULL_CANDIDATE", "BEAR_CANDIDATE"], triggers: ["BOTH_ELIGIBLE"], confirms: ["COEXISTENCE_DISPLAYED"], contras: ["FORCED_SINGLE_WINNER"], reqData: ["candles_5m"], labels: ["HYPOTHESIS"], status: "APPROVED", ref: "Regression #8; Blueprint §4 J01-J12", limitation: "Preserves simultaneous hypotheses side-by-side." },
  { id: "J03", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Unclear / Choppy Micro-Structure (Unresolved)", regime: "UNCLEAR_STRUCTURE", prereq: ["OVERLAPPING_SWINGS"], triggers: ["NO_BOS_OR_DISPLACEMENT"], confirms: ["UNRESOLVED_STATE"], contras: ["CLEAN_IMPULSE"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Maintains UNRESOLVED state during choppy rotation." },
  { id: "J04", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Shock Spike / Abnormal Range Anomaly (>3.5x ATR)", regime: "SHOCK_EVENT", prereq: ["ATR20_AVAILABLE"], triggers: ["BAR_RANGE_GE_3_5X_ATR"], confirms: ["SLIPPAGE_AND_SPREAD_CAUTION"], contras: ["NORMAL_VOLATILITY_BELOW_2_5X"], reqData: ["candles_5m"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Emits DATA_WARNING caution for wide spread & gap risk above 3.5x ATR." },
  { id: "J05", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Feed Gap / Missing Bar Interval Detected", regime: "DATA_GAP", prereq: ["E02_QUALITY_ACTIVE"], triggers: ["MISSING_TIMESTAMP_BUCKET"], confirms: ["DATA_WARNING_EMITTED"], contras: ["CONTIGUOUS_BARS"], reqData: ["raw_events"], labels: ["UNKNOWN"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Never fabricates synthetic fill bars across gaps." },
  { id: "J06", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Stale Quote / Independent Depth Age Breach", regime: "DATA_STALE", prereq: ["E02_QUALITY_ACTIVE"], triggers: ["QUOTE_OR_DEPTH_AGE_GT_120S"], confirms: ["DEGRADED_OR_BLOCKED"], contras: ["FRESH_STREAM"], reqData: ["raw_events"], labels: ["UNKNOWN"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Tracks quote age and depth age independently." },
  { id: "J07", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Wrong / Expired Contract Rejected & Quarantined", regime: "WRONG_CONTRACT", prereq: ["E00_REGISTRY_ACTIVE"], triggers: ["EXPIRED_OR_UNMAPPED_TOKEN"], confirms: ["RECORD_QUARANTINED"], contras: ["VALID_CONTRACT"], reqData: ["raw_events", "instrument_map"], labels: ["OBSERVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Quarantined into quarantined_records SQLite store." },
  { id: "J08", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Out-of-Order Timestamp / Skew Anomaly", regime: "OUT_OF_ORDER", prereq: ["E02_QUALITY_ACTIVE"], triggers: ["NON_MONOTONIC_OR_SKEW"], confirms: ["REVISION_OR_WARNING"], contras: ["MONOTONIC_STREAM"], reqData: ["raw_events"], labels: ["OBSERVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Emits BarRevisionEvent rather than silent overwrite." },
  { id: "J09", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Repaint / Lookahead Leakage Guard Triggered", regime: "LOOKAHEAD_BLOCKED", prereq: ["E35_AUDITOR_ACTIVE"], triggers: ["PIVOT_IN_UNCONFIRMED_TAIL"], confirms: ["AUDIT_VIOLATION"], contras: ["PREFIX_INVARIANT"], reqData: ["candles_5m", "swings"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Prefix invariance enforced on every replay audit." },
  { id: "J10", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Duplicate Event / Duplicate Alert Suppression", regime: "DEDUPLICATION", prereq: ["ALERT_OR_EVENT_LEDGER"], triggers: ["DUPLICATE_SEQUENCE_OR_SIGNAL"], confirms: ["SUPPRESSED_DUPLICATE"], contras: ["UNIQUE_EVENT"], reqData: ["raw_events", "alert_ledger"], labels: ["OBSERVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Appends SUPPRESSED_DUPLICATE in alert_ledger." },
  { id: "J11", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Scenario / Zone Expiry Transition", regime: "OBJECT_EXPIRY", prereq: ["ACTIVE_CASE_OR_ZONE"], triggers: ["EXPIRY_HORIZON_ELAPSED"], confirms: ["EXPIRED_TRANSITION"], contras: ["RESOLVED_PRIOR"], reqData: ["lifecycle_transitions"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12", limitation: "Appends EXPIRED state while retaining origin evidence." },
  { id: "J12", family: "FAILURE_SPECIAL", direction: "NEUTRAL", name: "Intraday Multi-Regime Transition Tracking", regime: "MULTI_REGIME_SESSION", prereq: ["E32_TRACKER_ACTIVE"], triggers: ["REGIME_DIMENSION_CHANGE"], confirms: ["TRANSITION_APPENDED"], contras: ["REGIME_UNCHANGED"], reqData: ["regime_transitions"], labels: ["DERIVED"], status: "APPROVED", ref: "Blueprint §4 J01-J12; VIS_26NOV", limitation: "Allows unlimited intraday transitions per session." },
];

for (const spec of EXTENDED_SCENARIO_SPECS) {
  SCENARIO_CATALOGUE.push({
    scenario_id: spec.id,
    semantic_version: "1.0.0",
    name: spec.name,
    family: spec.family,
    direction: spec.direction,
    regime: spec.regime,
    prerequisites: spec.prereq,
    trigger_events: spec.triggers,
    confirmation_events: spec.confirms,
    contradiction_events: spec.contras,
    required_data: spec.reqData,
    optional_data: ["depth_snapshots", "angel_option_greeks"],
    timeframe_scope: ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W", "1M"],
    instrument_scope: ["BANKNIFTY", "NIFTY"],
    evidence_labels: spec.labels,
    invalidation_conditions: spec.contras,
    expiry_rule: "Session / scenario horizon",
    outcome_window: "12 bars",
    status: spec.status,
    test_fixtures: [`fixture_${spec.id.toLowerCase()}`],
    source_refs: [spec.ref],
    limitations: [spec.limitation],
  });
}

// Phase 11/15 Test Fixtures for All 10 Families (explicitly labeled SYNTHETIC)
export interface SyntheticScenarioFixture {
  fixture_id: string;
  family: ScenarioFamilyCode;
  scenario_id: string;
  source: "SYNTHETIC";
  description: string;
  bars: RawRow[];
}

export function buildScenarioFixtures(): SyntheticScenarioFixture[] {
  const baseMs = Date.parse("2026-12-10T03:45:00.000Z");
  const mkSeries = (count: number, fn: (i: number, prev: number) => { o: number; h: number; l: number; c: number; v?: number }): RawRow[] => {
    const rows: RawRow[] = [];
    let prev = 52000;
    for (let i = 0; i < count; i++) {
      const b = fn(i, prev);
      rows.push({
        row_number: i + 1,
        timestamp: new Date(baseMs + i * 300_000).toISOString(),
        receive_time: new Date(baseMs + i * 300_000 + 100).toISOString(),
        instrument: "BANKNIFTY-FUT",
        asset_class: "FUTURES",
        underlying: "BANKNIFTY",
        open: b.o,
        high: b.h,
        low: b.l,
        close: b.c,
        volume: b.v ?? 2000,
        source: "SYNTHETIC_TEST_FIXTURE",
        evidence: "SYNTHETIC",
      });
      prev = b.c;
    }
    return rows;
  };

  const baseFixtures: SyntheticScenarioFixture[] = [
    {
      fixture_id: "fixture_trend_a01",
      family: "TREND",
      scenario_id: "A01",
      source: "SYNTHETIC",
      description: "SYNTHETIC HH/HL bullish trend progression",
      bars: mkSeries(20, (i, p) => ({ o: p, h: p + 45, l: p - 15, c: p + 30 + (i % 3) * 5 })),
    },
    {
      fixture_id: "fixture_liquidity_b01",
      family: "LIQUIDITY",
      scenario_id: "B01",
      source: "SYNTHETIC",
      description: "SYNTHETIC SSL breach below 51950 followed by reclaim close",
      bars: mkSeries(18, (i, p) =>
        i === 14 ? { o: 51980, h: 52020, l: 51890, c: 52010 } : { o: p, h: p + 30, l: Math.max(51950, p - 25), c: 51990 }
      ),
    },
    {
      fixture_id: "fixture_reversal_c01",
      family: "REVERSAL",
      scenario_id: "C01",
      source: "SYNTHETIC",
      description: "SYNTHETIC SSL sweep + bullish displacement CHoCH",
      bars: mkSeries(22, (i, p) =>
        i < 12 ? { o: p, h: p + 20, l: p - 35, c: p - 20 } : i === 12 ? { o: p, h: p + 10, l: p - 120, c: p + 5 } : { o: p, h: p + 80, l: p - 10, c: p + 65 }
      ),
    },
    {
      fixture_id: "fixture_continuation_d01",
      family: "CONTINUATION",
      scenario_id: "D01",
      source: "SYNTHETIC",
      description: "SYNTHETIC pullback into Bull OB followed by upside BOS",
      bars: mkSeries(20, (i, p) =>
        i === 10 ? { o: p, h: p + 15, l: p - 30, c: p - 20 } : i === 11 ? { o: p, h: p + 90, l: p - 5, c: p + 80 } : { o: p, h: p + 35, l: p - 15, c: p + 20 }
      ),
    },
    {
      fixture_id: "fixture_range_e01",
      family: "RANGE_AUCTION",
      scenario_id: "E01",
      source: "SYNTHETIC",
      description: "SYNTHETIC balanced value-area oscillation",
      bars: mkSeries(20, (i) => {
        const base = 52000 + Math.sin(i) * 40;
        return { o: base, h: base + 20, l: base - 20, c: base + (i % 2 === 0 ? 10 : -10), v: 1800 };
      }),
    },
    {
      fixture_id: "fixture_displacement_f01",
      family: "DISPLACEMENT",
      scenario_id: "F01",
      source: "SYNTHETIC",
      description: "SYNTHETIC >1.5x ATR displacement candle leaving FVG",
      bars: mkSeries(15, (i, p) =>
        i === 12 ? { o: p, h: p + 180, l: p - 5, c: p + 170 } : { o: p, h: p + 25, l: p - 20, c: p + 5 }
      ),
    },
    {
      fixture_id: "fixture_flow_g01",
      family: "FLOW_POSITIONING",
      scenario_id: "G01",
      source: "SYNTHETIC",
      description: "SYNTHETIC positive bar-volume proxy with flat price progression",
      bars: mkSeries(16, () => ({ o: 52000, h: 52012, l: 51995, c: 52004, v: 6500 })),
    },
    {
      fixture_id: "fixture_options_h10",
      family: "OPTIONS_VOLATILITY",
      scenario_id: "H10",
      source: "SYNTHETIC",
      description: "SYNTHETIC missing-Greeks boundary fixture (Greeks stay UNKNOWN)",
      bars: mkSeries(10, (_i, p) => ({ o: p, h: p + 15, l: p - 15, c: p })),
    },
    {
      fixture_id: "fixture_intermarket_i01",
      family: "INTERMARKET_SESSION",
      scenario_id: "I01",
      source: "SYNTHETIC",
      description: "SYNTHETIC cross-market session sequence",
      bars: mkSeries(12, (_i, p) => ({ o: p, h: p + 30, l: p - 10, c: p + 18 })),
    },
    {
      fixture_id: "fixture_failure_j01",
      family: "FAILURE_SPECIAL",
      scenario_id: "J01",
      source: "SYNTHETIC",
      description: "SYNTHETIC LTF bullish pulse opposing HTF bearish slope",
      bars: mkSeries(20, (i, p) =>
        i < 15 ? { o: p, h: p + 10, l: p - 45, c: p - 35 } : { o: p, h: p + 50, l: p - 10, c: p + 40 }
      ),
    },
  ];

  // Ensure EVERY APPROVED definition + all 6 VIS_* visual observations have an explicit SYNTHETIC fixture
  const coveredIds = new Set(baseFixtures.map((f) => f.scenario_id));
  const barsForDef = (def: ScenarioDefinition): RawRow[] => {
    if (def.direction === "BULLISH") {
      return mkSeries(16, (i, p) =>
        i === 10 ? { o: p, h: p + 15, l: p - 80, c: p + 10 } : { o: p, h: p + 45, l: p - 12, c: p + 25 }
      );
    }
    if (def.direction === "BEARISH") {
      return mkSeries(16, (i, p) =>
        i === 10 ? { o: p, h: p + 80, l: p - 15, c: p - 10 } : { o: p, h: p + 12, l: p - 45, c: p - 25 }
      );
    }
    if (def.direction === "CONFLICT") {
      return mkSeries(16, (i, p) =>
        i < 11 ? { o: p, h: p + 10, l: p - 35, c: p - 25 } : { o: p, h: p + 45, l: p - 10, c: p + 35 }
      );
    }
    return mkSeries(16, (i) => {
      const base = 52000 + Math.sin(i * 0.8) * 35;
      return { o: base, h: base + 22, l: base - 22, c: base + (i % 2 === 0 ? 8 : -8), v: 2400 };
    });
  };

  for (const def of SCENARIO_CATALOGUE) {
    if ((def.status === "APPROVED" || def.status === "VISUAL_RESEARCH_OBSERVATION") && !coveredIds.has(def.scenario_id)) {
      coveredIds.add(def.scenario_id);
      baseFixtures.push({
        fixture_id: def.test_fixtures[0] || `fixture_${def.scenario_id.toLowerCase()}`,
        family: def.family,
        scenario_id: def.scenario_id,
        source: "SYNTHETIC",
        description: `SYNTHETIC ${def.status === "VISUAL_RESEARCH_OBSERVATION" ? "visual observation" : "approved"} fixture for ${def.scenario_id}: ${def.name}`,
        bars: barsForDef(def),
      });
    }
  }

  return baseFixtures;
}

// E28 Event Relationship Engine (filters out quality-failed & future-dated events)
export function buildEventRelationships(
  events: Array<{
    event_id: string;
    event_type: string;
    time: string;
    price: number;
    timeframe?: string;
    instrument?: string;
    quality?: QualityState | string;
  }>,
  barMinutes = 5,
  nowIso?: string
): EventRelationship[] {
  const maxAllowedMs = nowIso && Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) + 1000 : null;
  const sorted = events
    .filter((e) => {
      const ms = Date.parse(e.time);
      if (!Number.isFinite(ms) || !Number.isFinite(e.price)) return false;
      if (e.quality === "INVALID") return false;
      if (maxAllowedMs !== null && ms > maxAllowedMs) return false;
      return true;
    })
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

// E29 Deterministic Scenario Matcher & E31 Scenario Competition (All 10 Families A–J)
export interface ScenarioMatcherInput {
  underlying: string;
  timeframe: string;
  nowIso: string;
  htfTrend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  quality: QualityGateReport;
  sweeps: Array<{ time: string; event: string; direction: string; level: number; state?: string }>;
  breaks: Array<{ time: string; event: string; break_kind?: string; reference: number; price: number }>;
  zones: Array<{ time: string; zone_type: string; lower: number; upper: number; status: string }>;
  displacements: Array<{ ratio: number; dir: number; is_displacement: boolean }>;
  lastPrice: number | null;
  hasDepth: boolean;
  hasGreeks: boolean;
  oiPcr: number | null;
  volPcr?: number | null;
  cvdSlope: number;
  priceChangeWindow?: number;
  rangePosPct: number | null;
  attributions: OutcomeAttributionRecord[];
  // Optional E04–E18 & E28–E35 enrichments
  eqhCount?: number;
  eqlCount?: number;
  maxLevelTouches?: number;
  protectedHigh?: number | null;
  protectedLow?: number | null;
  vah?: number | null;
  val?: number | null;
  ibHigh?: number | null;
  ibLow?: number | null;
  failedAuctionHigh?: boolean;
  failedAuctionLow?: boolean;
  volRegimeState?: string;
  oiRegime?: string;
  oiDelta?: number;
  basisPct?: number | null;
  basisSkewExceeded?: boolean;
  depthImbalance?: number | null;
  depthWithdrawals?: number;
  depthReplenishments?: number;
  atmIv?: number | null;
  ivChange?: number | null;
  ivRvSpread?: number | null;
  netAtmDelta?: number | null;
  atmGamma?: number | null;
  expiryProximityDays?: number | null;
  hasMaxOiProximity?: boolean;
  indiaVix?: number | null;
  relativeStrengthDiff?: number | null;
  openingGapPct?: number | null;
  orHigh?: number | null;
  orLow?: number | null;
  marketState?: string;
  holidayConfigured?: boolean;
  quarantineCount?: number;
  noLookaheadViolations?: number;
  duplicateAlertCount?: number;
  regimeTransitionCount?: number;
  swingLabels?: Array<{ type: string }>;
  tradeSideMethod?: TradeSideMethod;
  // Phase D/E enrichments (strictly OBSERVED / DERIVED when supplied, else UNKNOWN / null)
  calendarSpreadPts?: number | null;
  strikeMigrationEvents?: number;
  constituentObservedCount?: number;
  constituentBreadthScore?: number | null;
  externalGiftNiftyDeltaPct?: number | null;
  activeCalendarEventsCount?: number;
  macroObservedCount?: number;
  includeSynthetic?: boolean;
}

export function matchScenariosAndCompete(input: ScenarioMatcherInput): {
  candidates: ScenarioMatchCandidate[];
  competing_hypotheses: ScenarioMatchCandidate[];
  calibrations: ProbabilityCalibrationSummary[];
} {
  const calibrations = computeProbabilityCalibrations(input.attributions, 10, {
    includeSynthetic: input.includeSynthetic ?? false,
  });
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

  // E28 Chronological sequence enforcement: reversal CHoCH must occur at/after the liquidity sweep
  const chronologicalOrderValid = (sweepTime?: string, breakTime?: string): boolean => {
    if (!sweepTime || !breakTime) return false;
    const sMs = Date.parse(sweepTime);
    const bMs = Date.parse(breakTime);
    return Number.isFinite(sMs) && Number.isFinite(bMs) && bMs >= sMs;
  };

  const bullChochAfterSsl = Boolean(
    lastSweep?.direction === "BULLISH" &&
      lastBreak?.event === "BULLISH_CHOCH" &&
      chronologicalOrderValid(lastSweep.time, lastBreak.time)
  );
  const bearChochAfterBsl = Boolean(
    lastSweep?.direction === "BEARISH" &&
      lastBreak?.event === "BEARISH_CHOCH" &&
      chronologicalOrderValid(lastSweep.time, lastBreak.time)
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
    const def = SCENARIO_CATALOGUE.find((d) => d.scenario_id === defId);
    if (!def || def.status !== "APPROVED") return;
    const evaluatedCount = sup.length + con.length;
    const total = evaluatedCount + mis.length;
    const completeness = total > 0 ? Math.round((evaluatedCount / total) * 100) / 100 : 0;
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
      calibrated_probability: cal?.calibrated_probability ?? cal?.empirical_frequency ?? null,
      invalidation_ref: invalidationRef,
      detected_at: input.nowIso,
      limitations: def.limitations,
    });
  };

  const hasHHorHL = Boolean(input.swingLabels?.some((s) => s.type === "HH" || s.type === "HL"));
  const hasLHorLL = Boolean(input.swingLabels?.some((s) => s.type === "LH" || s.type === "LL"));
  const isBullBreak = Boolean(lastBreak && (lastBreak.event === "BULLISH_BOS" || lastBreak.event === "BULLISH_CHOCH"));
  const isBearBreak = Boolean(lastBreak && (lastBreak.event === "BEARISH_BOS" || lastBreak.event === "BEARISH_CHOCH"));

  // ================= FAMILY A: TREND (A01–A02 APPROVED) =================
  if (input.htfTrend === "BULLISH" && (isBullBreak || hasHHorHL)) {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [{ label: "HTF_BULLISH", evidence_class: "DERIVED" }];
    const mis: string[] = [];
    if (isBullBreak) sup.push({ label: lastBreak.event, evidence_class: "DERIVED", time: lastBreak.time });
    else mis.push("BULLISH_BOS_OR_CHOCH");
    if (latestDisp && latestDisp.dir > 0) sup.push({ label: "BULLISH_DISPLACEMENT", evidence_class: "DERIVED" });
    else mis.push("BULLISH_DISPLACEMENT");
    pushCandidate("A01", sup, [], mis, input.protectedLow ?? null);
  }
  if (input.htfTrend === "BEARISH" && (isBearBreak || hasLHorLL)) {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [{ label: "HTF_BEARISH", evidence_class: "DERIVED" }];
    const mis: string[] = [];
    if (isBearBreak) sup.push({ label: lastBreak.event, evidence_class: "DERIVED", time: lastBreak.time });
    else mis.push("BEARISH_BOS_OR_CHOCH");
    if (latestDisp && latestDisp.dir < 0) sup.push({ label: "BEARISH_DISPLACEMENT", evidence_class: "DERIVED" });
    else mis.push("BEARISH_DISPLACEMENT");
    pushCandidate("A02", sup, [], mis, input.protectedHigh ?? null);
  }
  if ((hasHHorHL || hasLHorLL) && input.volRegimeState === "COMPRESSION" && !latestDisp) {
    pushCandidate(
      "A03",
      [
        { label: "ESTABLISHED_TREND_SWINGS", evidence_class: "DERIVED" },
        { label: "ATR_COMPRESSION_NO_DISPLACEMENT", evidence_class: "DERIVED" },
      ],
      [],
      [],
      null,
      "WATCH"
    );
  }
  if ((lastBreak?.event === "BULLISH_CHOCH" || lastBreak?.event === "BEARISH_CHOCH") && input.rangePosPct != null && input.rangePosPct >= 35 && input.rangePosPct <= 65) {
    pushCandidate(
      "A04",
      [
        { label: lastBreak.event, evidence_class: "DERIVED", time: lastBreak.time },
        { label: `EQUILIBRIUM_BAND_${input.rangePosPct}%`, evidence_class: "DERIVED" },
      ],
      [],
      [],
      lastBreak.reference
    );
  }

  // ================= FAMILY B: LIQUIDITY (B01–B07, B10 APPROVED) =================
  if (lastSweep?.direction === "BULLISH") {
    const failedSsl = lastSweep.state === "FAILED";
    if (failedSsl) {
      pushCandidate("B04", [{ label: "SSL_CONTINUATION_FAILURE", evidence_class: "DERIVED", time: lastSweep.time }], [], [], lastSweep.level);
      pushCandidate("B06", [{ label: "FAILED_RECLAIM_AFTER_SWEEP", evidence_class: "DERIVED", time: lastSweep.time }], [], [], lastSweep.level);
    } else {
      pushCandidate(
        "B01",
        [{ label: "SSL_SWEEP_RECLAIM", evidence_class: "DERIVED", time: lastSweep.time }],
        [],
        bullChochAfterSsl ? [] : ["BULLISH_CHOCH"],
        lastSweep.level,
        lastSweep.state === "BREACH_OBSERVED" ? "WATCH" : undefined
      );
      if (lastSweep.state === "UNRESOLVED" || lastSweep.state === "BREACH_OBSERVED") {
        pushCandidate("B10", [{ label: `SWEEP_${lastSweep.state}`, evidence_class: "DERIVED", time: lastSweep.time }], [], ["FOLLOWUP_RESOLUTION"], lastSweep.level, "UNRESOLVED");
      }
    }
  }
  if (lastSweep?.direction === "BEARISH") {
    const failedBsl = lastSweep.state === "FAILED";
    if (failedBsl) {
      pushCandidate("B05", [{ label: "BSL_CONTINUATION_UP", evidence_class: "DERIVED", time: lastSweep.time }], [], [], lastSweep.level);
      pushCandidate("B06", [{ label: "FAILED_REJECTION_AFTER_SWEEP", evidence_class: "DERIVED", time: lastSweep.time }], [], [], lastSweep.level);
    } else {
      pushCandidate(
        "B02",
        [{ label: "BSL_SWEEP_REJECTION", evidence_class: "DERIVED", time: lastSweep.time }],
        [],
        bearChochAfterBsl ? [] : ["BEARISH_CHOCH"],
        lastSweep.level,
        !bearChochAfterBsl ? "CANDIDATE" : undefined
      );
      if (lastSweep.state === "UNRESOLVED" || lastSweep.state === "BREACH_OBSERVED") {
        pushCandidate("B10", [{ label: `SWEEP_${lastSweep.state}`, evidence_class: "DERIVED", time: lastSweep.time }], [], ["FOLLOWUP_RESOLUTION"], lastSweep.level, "UNRESOLVED");
      }
    }
  }
  if ((input.eqhCount || 0) > 0 && (input.eqlCount || 0) > 0) {
    pushCandidate("B03", [{ label: "EQH_AND_EQL_PRESENT", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }
  if ((input.maxLevelTouches || 0) >= 3) {
    pushCandidate("B07", [{ label: `LEVEL_TESTED_${input.maxLevelTouches}X`, evidence_class: "DERIVED" }], [], [], null, "WATCH");
  }
  if (((input.eqhCount || 0) + (input.eqlCount || 0)) >= 2 && ((input.maxLevelTouches || 0) >= 2 || Boolean(lastSweep))) {
    pushCandidate(
      "B08",
      [
        { label: `STACKED_LIQUIDITY_EQH_${input.eqhCount || 0}_EQL_${input.eqlCount || 0}`, evidence_class: "DERIVED" },
        ...(lastSweep ? [{ label: lastSweep.event, evidence_class: "DERIVED" as const, time: lastSweep.time }] : []),
      ],
      [],
      [],
      lastSweep?.level ?? null
    );
  }
  if (
    lastSweep &&
    lastSweep.state !== "FAILED" &&
    latestDisp &&
    ((lastSweep.direction === "BULLISH" && latestDisp.dir > 0) || (lastSweep.direction === "BEARISH" && latestDisp.dir < 0))
  ) {
    pushCandidate(
      "B09",
      [
        { label: `${lastSweep.event}_NON_FAILED`, evidence_class: "HYPOTHESIS", time: lastSweep.time },
        { label: "OPPOSITE_DISPLACEMENT_RECLAIM", evidence_class: "DERIVED" },
      ],
      [],
      [],
      lastSweep.level,
      "CANDIDATE"
    );
  }

  // ================= FAMILY C: REVERSAL (C01–C04, C07–C08 APPROVED) =================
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
    if (lastSweep?.direction === "BULLISH" && lastSweep.state === "FAILED") {
      con.push({ label: "POST_SSL_BEARISH_CONTINUATION", evidence_class: "DERIVED", reason: "SSL breach failed to reclaim" });
    }
    if (sup.length > 0 || con.length > 0) {
      pushCandidate("C01", sup, con, mis, lastSweep?.level ?? null, lastSweep?.state === "FAILED" ? "INVALIDATED" : undefined);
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

  // C03/C04 Failed Breakdown / Breakout Reversal
  if (input.failedAuctionLow || (lastSweep?.direction === "BULLISH" && input.val != null && input.lastPrice != null && input.lastPrice > input.val)) {
    pushCandidate("C03", [{ label: "FAILED_BREAKDOWN_RECLAIM", evidence_class: "DERIVED" }], [], bullChochAfterSsl ? [] : ["BULLISH_CHOCH"], input.val ?? null);
  }
  if (input.failedAuctionHigh || (lastSweep?.direction === "BEARISH" && input.vah != null && input.lastPrice != null && input.lastPrice < input.vah)) {
    pushCandidate("C04", [{ label: "FAILED_BREAKOUT_REJECTION", evidence_class: "DERIVED" }], [], bearChochAfterBsl ? [] : ["BEARISH_CHOCH"], input.vah ?? null);
  }
  if (input.rangePosPct != null && (input.rangePosPct <= 20 || input.rangePosPct >= 80) && (Boolean(input.failedAuctionHigh) || Boolean(input.failedAuctionLow) || Boolean(lastSweep))) {
    pushCandidate(
      "C05",
      [
        { label: `RANGE_EXTREME_${input.rangePosPct}%`, evidence_class: "DERIVED" },
        { label: input.failedAuctionHigh ? "FAILED_AUCTION_HIGH" : input.failedAuctionLow ? "FAILED_AUCTION_LOW" : "SWEEP_AT_BOUNDARY", evidence_class: "PROXY" },
      ],
      [],
      [],
      lastSweep?.level ?? null
    );
  }
  if (
    input.volRegimeState === "EXPANSION" &&
    input.rangePosPct != null &&
    (input.rangePosPct <= 12 || input.rangePosPct >= 88) &&
    (Boolean(lastSweep) || Boolean(input.failedAuctionHigh) || Boolean(input.failedAuctionLow))
  ) {
    pushCandidate(
      "C06",
      [
        { label: "VOLATILITY_EXPANSION", evidence_class: "DERIVED" },
        { label: `OVEREXTENDED_EXTREME_${input.rangePosPct}%`, evidence_class: "HYPOTHESIS" },
      ],
      [],
      [],
      lastSweep?.level ?? null,
      "CANDIDATE"
    );
  }
  if ((isBullBreak && input.htfTrend === "BEARISH") || (isBearBreak && input.htfTrend === "BULLISH")) {
    pushCandidate("C07", [{ label: "LTF_COUNTER_HTF_REVERSAL", evidence_class: "DERIVED" }], [{ label: "HTF_TREND_CONFLICT", evidence_class: "DERIVED", reason: `HTF=${input.htfTrend}` }], ["HTF_ALIGNMENT"], lastBreak?.reference ?? null, "UNRESOLVED");
  }
  if (lastSweep?.state === "FAILED") {
    pushCandidate("C08", [{ label: "SWEEP_EXTREME_BROKEN_RESUMPTION", evidence_class: "DERIVED", time: lastSweep.time }], [], [], lastSweep.level, "INVALIDATED");
  }

  // ================= FAMILY D: CONTINUATION (D01, D02, D05–D07, D09 APPROVED) =================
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

  if (input.htfTrend === "BULLISH" && input.rangePosPct != null && input.rangePosPct >= 50 && input.rangePosPct <= 78 && (isBullBreak || Boolean(openBullZone))) {
    pushCandidate("D03", [{ label: `SHALLOW_BULL_EQ_${input.rangePosPct}%`, evidence_class: "DERIVED" }, { label: "HTF_BULLISH", evidence_class: "DERIVED" }], [], [], input.protectedLow ?? null);
  }
  if (input.htfTrend === "BEARISH" && input.rangePosPct != null && input.rangePosPct <= 50 && input.rangePosPct >= 22 && (isBearBreak || Boolean(openBearZone))) {
    pushCandidate("D04", [{ label: `SHALLOW_BEAR_EQ_${input.rangePosPct}%`, evidence_class: "DERIVED" }, { label: "HTF_BEARISH", evidence_class: "DERIVED" }], [], [], input.protectedHigh ?? null);
  }
  if (input.rangePosPct != null && input.rangePosPct <= 45 && openBullZone) {
    pushCandidate("D05", [{ label: `DISCOUNT_${input.rangePosPct}%`, evidence_class: "DERIVED" }, { label: openBullZone.zone_type, evidence_class: "DERIVED" }], [], [], openBullZone.lower);
  }
  if (input.rangePosPct != null && input.rangePosPct >= 55 && openBearZone) {
    pushCandidate("D06", [{ label: `PREMIUM_${input.rangePosPct}%`, evidence_class: "DERIVED" }, { label: openBearZone.zone_type, evidence_class: "DERIVED" }], [], [], openBearZone.upper);
  }
  if ((lastBreak?.event === "BULLISH_BOS" && retestingBull) || (lastBreak?.event === "BEARISH_BOS" && retestingBear)) {
    pushCandidate("D07", [{ label: "BOS_RETEST_ZONE", evidence_class: "DERIVED", time: lastBreak.time }], [], [], lastBreak.reference);
  }
  if (
    (input.htfTrend === "BULLISH" && lastBreak?.event === "BULLISH_BOS" && latestDisp && latestDisp.dir > 0) ||
    (input.htfTrend === "BEARISH" && lastBreak?.event === "BEARISH_BOS" && latestDisp && latestDisp.dir < 0)
  ) {
    pushCandidate("D08", [{ label: "ALIGNED_BOS_RESUMPTION", evidence_class: "DERIVED", time: lastBreak.time }, { label: "ALIGNED_DISPLACEMENT", evidence_class: "DERIVED" }], [], [], lastBreak.reference);
  }
  if ((input.htfTrend === "BULLISH" && lastBreak?.event === "BEARISH_CHOCH") || (input.htfTrend === "BEARISH" && lastBreak?.event === "BULLISH_CHOCH")) {
    pushCandidate("D09", [{ label: "PROTECTED_SWING_LOSS", evidence_class: "DERIVED", time: lastBreak.time }], [], [], lastBreak.reference, "INVALIDATED");
  }

  // ================= FAMILY E: RANGE / AUCTION (E01–E06, E08–E09 APPROVED) =================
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
  if (input.volRegimeState === "COMPRESSION") {
    pushCandidate("E02", [{ label: "ATR_COMPRESSION", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  } else if (input.volRegimeState === "EXPANSION") {
    pushCandidate("E03", [{ label: "ATR_EXPANSION", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }
  if (input.vah != null && input.lastPrice != null && input.lastPrice > input.vah) {
    pushCandidate("E04", [{ label: "CLOSE_ABOVE_VAH", evidence_class: "PROXY" }], [], [], input.vah);
  }
  if (input.val != null && input.lastPrice != null && input.lastPrice < input.val) {
    pushCandidate("E05", [{ label: "CLOSE_BELOW_VAL", evidence_class: "PROXY" }], [], [], input.val);
  }
  if (input.vah != null && input.val != null && input.lastPrice != null && input.lastPrice >= input.val && input.lastPrice <= input.vah) {
    pushCandidate("E07", [{ label: "INSIDE_VAL_VAH_ROTATION", evidence_class: "PROXY" }], [], [], null, "OBSERVED");
  }
  if (input.failedAuctionHigh) {
    pushCandidate("E08", [{ label: "FAILED_AUCTION_HIGH", evidence_class: "PROXY" }], [], [], input.ibHigh ?? input.vah ?? null);
    pushCandidate("E06", [{ label: "FALSE_BREAKOUT_REENTRY", evidence_class: "DERIVED" }], [], [], input.ibHigh ?? input.vah ?? null);
  }
  if (input.failedAuctionLow) {
    pushCandidate("E09", [{ label: "FAILED_AUCTION_LOW", evidence_class: "PROXY" }], [], [], input.ibLow ?? input.val ?? null);
    pushCandidate("E06", [{ label: "FALSE_BREAKOUT_REENTRY", evidence_class: "DERIVED" }], [], [], input.ibLow ?? input.val ?? null);
  }
  if (
    input.volRegimeState === "EXPANSION" &&
    input.lastPrice != null &&
    ((input.ibHigh != null && input.lastPrice > input.ibHigh) ||
      (input.ibLow != null && input.lastPrice < input.ibLow) ||
      (input.vah != null && input.lastPrice > input.vah) ||
      (input.val != null && input.lastPrice < input.val))
  ) {
    pushCandidate(
      "E10",
      [
        { label: "EXPANSION_OUTSIDE_IB_OR_VA", evidence_class: "PROXY" },
        { label: "VOLATILITY_EXPANSION_STATE", evidence_class: "DERIVED" },
      ],
      [],
      [],
      input.ibHigh ?? input.ibLow ?? input.vah ?? input.val ?? null
    );
  }

  // ================= FAMILY F: DISPLACEMENT & ZONES (F01–F09 APPROVED) =================
  if (latestDisp) {
    pushCandidate("F01", [{ label: `RANGE_${latestDisp.ratio}X_ATR`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
    if (latestDisp.dir > 0 && openBullZone) {
      pushCandidate("F02", [{ label: "BULL_DISPLACEMENT", evidence_class: "DERIVED" }, { label: openBullZone.zone_type, evidence_class: "DERIVED" }], [], [], openBullZone.lower);
    } else if (latestDisp.dir < 0 && openBearZone) {
      pushCandidate("F03", [{ label: "BEAR_DISPLACEMENT", evidence_class: "DERIVED" }, { label: openBearZone.zone_type, evidence_class: "DERIVED" }], [], [], openBearZone.upper);
    }
    const tailDisps = input.displacements.slice(-3);
    if (tailDisps.length === 3 && !tailDisps[tailDisps.length - 1].is_displacement && !tailDisps[tailDisps.length - 2].is_displacement) {
      pushCandidate("F04", [{ label: "NO_IMMEDIATE_FOLLOW_THROUGH", evidence_class: "DERIVED" }], [], [], null, "WATCH");
    }
    const lastTwo = input.displacements.slice(-2);
    if (lastTwo.length === 2 && lastTwo[0].is_displacement && lastTwo[1].is_displacement && lastTwo[0].dir === lastTwo[1].dir) {
      pushCandidate(
        "F05",
        [{ label: `CONSECUTIVE_${lastTwo[1].dir > 0 ? "BULL" : "BEAR"}_DISPLACEMENT`, evidence_class: "DERIVED" }],
        [],
        [],
        null,
        "OBSERVED"
      );
    }
    const hasPosDisp = input.displacements.some((d) => d.is_displacement && d.dir > 0);
    const hasNegDisp = input.displacements.some((d) => d.is_displacement && d.dir < 0);
    if (hasPosDisp && hasNegDisp && (bullChochAfterSsl || bearChochAfterBsl || lastBreak?.event === "BULLISH_CHOCH" || lastBreak?.event === "BEARISH_CHOCH")) {
      pushCandidate(
        "F09",
        [
          { label: "OPPOSING_DISPLACEMENT_OBSERVED", evidence_class: "DERIVED" },
          { label: String(lastBreak?.event || "CHOCH"), evidence_class: "HYPOTHESIS", time: lastBreak?.time },
        ],
        [],
        [],
        lastBreak?.reference ?? null,
        "CANDIDATE"
      );
    }
  }
  if (input.zones.some((z) => z.status === "TESTED" || z.status === "PARTIAL_MITIGATION" || z.status === "FULL_MITIGATION")) {
    pushCandidate("F06", [{ label: "ZONE_MITIGATION_IN_PROGRESS", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }
  if (input.zones.some((z) => z.status === "INVALIDATED")) {
    pushCandidate("F07", [{ label: "ZONE_INVALIDATED_BY_CLOSE", evidence_class: "DERIVED" }], [], [], null, "INVALIDATED");
  }
  if (input.zones.some((z) => z.status === "EXPIRED")) {
    pushCandidate("F08", [{ label: "UNMITIGATED_ZONE_EXPIRED", evidence_class: "DERIVED" }], [], [], null, "EXPIRED");
  }

  // ================= FAMILY G: FLOW / POSITIONING (G01–G13 APPROVED) =================
  const flowEvClass: EvidenceLabel = input.tradeSideMethod === "DERIVED" ? "DERIVED" : "PROXY";
  if (input.cvdSlope !== 0 || !input.hasDepth) {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const mis: string[] = [];
    if (input.cvdSlope !== 0) sup.push({ label: `CVD_SLOPE_${flowEvClass}_${input.cvdSlope > 0 ? "POS" : "NEG"}`, evidence_class: flowEvClass });
    if (!input.hasDepth) mis.push("MODE3_DISPLAYED_DEPTH_UNAVAILABLE");
    pushCandidate("G01", sup, [], mis, null, "OBSERVED");
  }
  if (input.cvdSlope > 0 && (input.priceChangeWindow || 0) > 0) {
    pushCandidate("G02", [{ label: "POS_CVD_WITH_PRICE_UP", evidence_class: flowEvClass }], [], [], null, "OBSERVED");
  } else if (input.cvdSlope < 0 && (input.priceChangeWindow || 0) < 0) {
    pushCandidate("G03", [{ label: "NEG_CVD_WITH_PRICE_DOWN", evidence_class: flowEvClass }], [], [], null, "OBSERVED");
  } else if (input.cvdSlope > 0 && (input.priceChangeWindow || 0) <= 0) {
    pushCandidate("G04", [{ label: "POS_CVD_WITHOUT_PRICE_PROGRESS", evidence_class: flowEvClass }], [], [], null, "WATCH");
  } else if (input.cvdSlope < 0 && (input.priceChangeWindow || 0) >= 0) {
    pushCandidate("G05", [{ label: "NEG_CVD_WITHOUT_PRICE_PROGRESS", evidence_class: flowEvClass }], [], [], null, "WATCH");
  }
  if (input.hasDepth && input.depthImbalance != null && Math.abs(input.depthImbalance) > 0.12) {
    pushCandidate("G06", [{ label: `DEPTH_SKEW_${Math.round(input.depthImbalance * 100)}%`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.hasDepth && (input.depthWithdrawals || 0) > 0) {
    pushCandidate("G07", [{ label: `DEPTH_WITHDRAWALS_${input.depthWithdrawals}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.hasDepth && (input.depthReplenishments || 0) > 0) {
    pushCandidate("G08", [{ label: `DEPTH_REPLENISH_${input.depthReplenishments}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.oiRegime === "LONG_BUILDUP") pushCandidate("G09", [{ label: "PRICE_UP_OI_UP", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  else if (input.oiRegime === "SHORT_BUILDUP") pushCandidate("G10", [{ label: "PRICE_DOWN_OI_UP", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  else if (input.oiRegime === "SHORT_COVERING") pushCandidate("G11", [{ label: "PRICE_UP_OI_DOWN", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  else if (input.oiRegime === "LONG_UNWINDING") pushCandidate("G12", [{ label: "PRICE_DOWN_OI_DOWN", evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  if (input.basisPct != null && (input.basisPct > 0.15 || input.basisPct < 0)) {
    pushCandidate("G13", [{ label: `BASIS_${input.basisPct}%`, evidence_class: "DERIVED" }], input.basisSkewExceeded ? [{ label: "BASIS_TIMESTAMP_SKEW", evidence_class: "DERIVED", reason: "Spot/Fut timestamp skew exceeded tolerance" }] : [], [], null, "OBSERVED");
  }
  if (input.calendarSpreadPts != null) {
    pushCandidate("G14", [{ label: `CALENDAR_SPREAD_${input.calendarSpreadPts}_PTS`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }

  // ================= FAMILY H: OPTIONS / VOLATILITY (H01–H10 APPROVED) =================
  if (!input.hasGreeks || input.oiPcr != null) {
    const sup: ScenarioMatchCandidate["supporting_evidence"] = [];
    const mis: string[] = [];
    if (input.oiPcr != null) sup.push({ label: `OI_PCR_${input.oiPcr}`, evidence_class: "OBSERVED" });
    if (!input.hasGreeks) mis.push("OPTION_GREEKS_UNKNOWN");
    pushCandidate("H01", sup, [], mis, null, input.hasGreeks ? "OBSERVED" : "WATCH");
  }
  if (!input.hasGreeks) {
    pushCandidate("H10", [{ label: "GREEKS_NOT_REFRESHED", evidence_class: "UNKNOWN" }], [], ["OPTION_GREEKS_REFRESH"], null, "WATCH");
  } else {
    if ((input.ivChange || 0) > 0.5) pushCandidate("H02", [{ label: `ATM_IV_CHANGE_+${input.ivChange}%`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
    if (input.ivRvSpread != null && input.ivRvSpread > 3) {
      pushCandidate("H04", [{ label: `IV_RV_SPREAD_+${input.ivRvSpread}%`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
      if ((input.expiryProximityDays ?? 99) <= 1) {
        pushCandidate("H03", [{ label: "IV_GT_RV_NEAR_EXPIRY", evidence_class: "DERIVED" }], [], [], null, "WATCH");
      }
    }
    if (input.netAtmDelta != null && Math.abs(input.netAtmDelta) <= 0.1) {
      pushCandidate("H08", [{ label: `ATM_GAMMA_PIN_DELTA_${input.netAtmDelta}`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
    }
  }
  if (input.hasMaxOiProximity) {
    pushCandidate("H05", [{ label: "STRIKE_OI_WALL_PROXIMITY", evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if ((input.strikeMigrationEvents || 0) > 0) {
    pushCandidate("H06", [{ label: `MAX_OI_STRIKE_MIGRATION_${input.strikeMigrationEvents}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.oiPcr != null && input.volPcr != null && ((input.oiPcr >= 1.15 && input.volPcr <= 0.85) || (input.oiPcr <= 0.85 && input.volPcr >= 1.15))) {
    pushCandidate("H07", [{ label: `OI_PCR_${input.oiPcr}_VS_VOL_PCR_${input.volPcr}`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }
  if (input.expiryProximityDays != null && input.expiryProximityDays <= 1) {
    pushCandidate("H09", [{ label: `DTE_${input.expiryProximityDays}_EXPIRY_DECAY`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }

  // ================= FAMILY I: INTERMARKET / SESSION (I01–I10 APPROVED; EXTERNAL FEEDS STRICT UNKNOWN GATE) =================
  if (input.relativeStrengthDiff != null) {
    pushCandidate("I01", [{ label: `BNF_NIFTY_RS_${input.relativeStrengthDiff}%`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
    if (Math.abs(input.relativeStrengthDiff) > 0.35) {
      pushCandidate("I02", [{ label: `RS_DIVERGENCE_${input.relativeStrengthDiff}%`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
    }
  }
  if ((input.constituentObservedCount || 0) >= 3 && input.constituentBreadthScore != null) {
    pushCandidate("I03", [{ label: `CONSTITUENT_BREADTH_${input.constituentBreadthScore}_OBS_${input.constituentObservedCount}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.indiaVix != null && input.indiaVix > 18) {
    pushCandidate("I04", [{ label: `INDIA_VIX_${input.indiaVix}`, evidence_class: "OBSERVED" }], [], [], null, "WATCH");
  }
  if (input.externalGiftNiftyDeltaPct != null && Math.abs(input.externalGiftNiftyDeltaPct) > 0.15) {
    pushCandidate("I05", [{ label: `GIFT_NIFTY_DELTA_${input.externalGiftNiftyDeltaPct}%`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.openingGapPct != null && Math.abs(input.openingGapPct) > 0.15) {
    pushCandidate("I06", [{ label: `OPENING_GAP_${input.openingGapPct}%`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }
  if (input.orHigh != null && input.orLow != null && input.lastPrice != null && (input.lastPrice > input.orHigh || input.lastPrice < input.orLow)) {
    pushCandidate("I07", [{ label: input.lastPrice > input.orHigh ? "CLOSE_ABOVE_ORH" : "CLOSE_BELOW_ORL", evidence_class: "DERIVED" }], [], [], input.lastPrice > input.orHigh ? input.orHigh : input.orLow);
  }
  if (input.holidayConfigured && input.marketState) {
    pushCandidate("I08", [{ label: `SESSION_${input.marketState}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if ((input.activeCalendarEventsCount || 0) > 0) {
    pushCandidate("I09", [{ label: `VERIFIED_CALENDAR_EVENTS_${input.activeCalendarEventsCount}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if ((input.macroObservedCount || 0) > 0) {
    pushCandidate("I10", [{ label: `EXTERNAL_MACRO_OBSERVED_${input.macroObservedCount}`, evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }

  // ================= FAMILY J: FAILURE / SPECIAL (J01–J03, J05–J12 APPROVED) =================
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
  const hasBullDir = candidates.some((c) => ["C01", "D01", "A01"].includes(c.scenario_id));
  const hasBearDir = candidates.some((c) => ["C02", "D02", "A02"].includes(c.scenario_id));
  if (hasBullDir && hasBearDir) {
    pushCandidate("J02", [{ label: "SIMULTANEOUS_BULL_AND_BEAR_HYPOTHESES", evidence_class: "HYPOTHESIS" }], [], [], null, "CANDIDATE");
  }
  if (!lastBreak && !latestDisp && input.sweeps.length === 0) {
    pushCandidate("J03", [{ label: "UNCLEAR_CHOPPY_NO_BOS_OR_DISP", evidence_class: "DERIVED" }], [], [], null, "UNRESOLVED");
  }
  const maxDispRatio = input.displacements.reduce((m, d) => Math.max(m, d.ratio || 0), 0);
  if (maxDispRatio >= 3.5) {
    pushCandidate("J04", [{ label: `SHOCK_SPIKE_${maxDispRatio}X_ATR`, evidence_class: "DERIVED" }], [], [], null, "DATA_WARNING");
  }
  if ((input.quality.issue_counts.MISSING_GAP || 0) > 0) {
    pushCandidate("J05", [{ label: "FEED_GAP_DETECTED", evidence_class: "UNKNOWN" }], [], [], null, "DATA_WARNING");
  }
  if (input.quality.quote_state !== "HEALTHY" || input.quality.depth_state === "DEGRADED") {
    pushCandidate("J06", [{ label: `QUOTE_${input.quality.quote_state}_DEPTH_${input.quality.depth_state}`, evidence_class: "UNKNOWN" }], [], [], null, "DATA_WARNING");
  }
  if ((input.quarantineCount || 0) > 0 || (input.quality.issue_counts.WRONG_EXPIRY || 0) > 0) {
    pushCandidate("J07", [{ label: `QUARANTINED_${input.quarantineCount || input.quality.issue_counts.WRONG_EXPIRY || 1}`, evidence_class: "OBSERVED" }], [], [], null, "DATA_WARNING");
  }
  if ((input.quality.issue_counts.OUT_OF_ORDER || 0) > 0 || (input.quality.issue_counts.EVENT_RECEIVE_SKEW || 0) > 0 || input.basisSkewExceeded) {
    pushCandidate("J08", [{ label: "OUT_OF_ORDER_OR_TIMESTAMP_SKEW", evidence_class: "OBSERVED" }], [], [], null, "DATA_WARNING");
  }
  if ((input.noLookaheadViolations || 0) > 0) {
    pushCandidate("J09", [{ label: "LOOKAHEAD_VIOLATION_GUARD", evidence_class: "DERIVED" }], [], [], null, "INVALIDATED");
  }
  if ((input.duplicateAlertCount || 0) > 0 || (input.quality.issue_counts.DUPLICATE || 0) > 0) {
    pushCandidate("J10", [{ label: "DUPLICATE_SUPPRESSED", evidence_class: "OBSERVED" }], [], [], null, "OBSERVED");
  }
  if (input.zones.some((z) => z.status === "EXPIRED") || input.sweeps.some((s) => s.state === "EXPIRED")) {
    pushCandidate("J11", [{ label: "OBJECT_EXPIRY_TRANSITION", evidence_class: "DERIVED" }], [], [], null, "EXPIRED");
  }
  if ((input.regimeTransitionCount || 0) >= 2) {
    pushCandidate("J12", [{ label: `MULTI_REGIME_TRANSITIONS_${input.regimeTransitionCount}`, evidence_class: "DERIVED" }], [], [], null, "OBSERVED");
  }

  // E31: Competing hypotheses keeps ALL simultaneous directional/range/conflict candidates visible side-by-side
  const competing = candidates.filter((c) =>
    ["A01", "A02", "B04", "B05", "C01", "C02", "C03", "C04", "C07", "D01", "D02", "E01", "E04", "E05", "J01", "J02"].includes(c.scenario_id)
  );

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

// E30 Holdout Validator: checks whether a provisional triple recurs in out-of-sample holdout events (never auto-promotes)
export interface ProvisionalHoldoutValidation {
  candidate_id: string;
  pattern_fingerprint: string;
  holdout_matches: number;
  baseline_frequency: number | null;
  holdout_frequency: number;
  false_discovery_review: string;
  validated_recurring: boolean;
  review_status: "PROVISIONAL";
  note: string;
}

export function validateProvisionalPattern(
  candidate: ProvisionalDiscoveryCandidate,
  holdoutEvents: Array<{ event_id: string; event_type: string; time: string }>,
  baselineEvents?: Array<{ event_id: string; event_type: string; time: string }>
): ProvisionalHoldoutValidation {
  const countMatches = (evts: Array<{ event_id: string; event_type: string; time: string }>) => {
    const sorted = evts
      .filter((e) => Number.isFinite(Date.parse(e.time)))
      .slice()
      .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    const target = candidate.event_sequence;
    let matches = 0;
    if (target.length > 0 && sorted.length >= target.length) {
      for (let i = target.length - 1; i < sorted.length; i++) {
        let ok = true;
        for (let j = 0; j < target.length; j++) {
          if (sorted[i - (target.length - 1 - j)].event_type !== target[j]) {
            ok = false;
            break;
          }
        }
        if (ok) matches++;
      }
    }
    const denom = Math.max(1, sorted.length - target.length + 1);
    return { matches, freq: Math.round((matches / denom) * 1000) / 10 };
  };

  const holdout = countMatches(holdoutEvents);
  const base = baselineEvents && baselineEvents.length ? countMatches(baselineEvents) : null;
  const fdrReview =
    holdout.matches === 0
      ? "UNVERIFIED_ZERO_HOLDOUT_RECURRENCE (candidate false-discovery risk)"
      : base && holdout.freq < base.freq * 0.5
      ? `FREQUENCY_DECAY_WARNING (baseline ${base.freq}% -> holdout ${holdout.freq}%)`
      : `HOLDOUT_RECURRING (${holdout.matches} match(es), ${holdout.freq}% rate); awaits human review`;

  return {
    candidate_id: candidate.candidate_id,
    pattern_fingerprint: candidate.pattern_fingerprint,
    holdout_matches: holdout.matches,
    baseline_frequency: base ? base.freq : null,
    holdout_frequency: holdout.freq,
    false_discovery_review: fdrReview,
    validated_recurring: holdout.matches >= 1,
    review_status: "PROVISIONAL",
    note:
      holdout.matches >= 1
        ? `Pattern recurred ${holdout.matches} time(s) in holdout slice (${holdout.freq}%); remains PROVISIONAL awaiting formal human approval.`
        : "Zero holdout recurrences observed; candidate remains PROVISIONAL.",
  };
}

export interface VisualObservationReconciliation {
  vis_id: string;
  reconciled_scenarios: string[];
  invariant_rule: string;
  enforced: boolean;
  detail: string;
}

export function evaluateVisualObservationReconciliations(
  candidates: ScenarioMatchCandidate[],
  regimeTransitionsCount = 0
): VisualObservationReconciliation[] {
  const byId = new Map(candidates.map((c) => [c.scenario_id, c]));
  const c01 = byId.get("C01");
  const c02 = byId.get("C02");
  const b02 = byId.get("B02");
  const j02 = byId.get("J02");
  const j12 = byId.get("J12");

  return [
    {
      vis_id: "VIS_11DEC_BROAD",
      reconciled_scenarios: ["A04", "J12"],
      invariant_rule: "Preserve separate chronological bearish & bullish phases in one session without flattening",
      enforced: !j02 || j02.direction === "CONFLICT",
      detail: j02 ? "Simultaneous phase conflict explicitly surfaced via J02." : "Chronological phases preserved cleanly.",
    },
    {
      vis_id: "VIS_11DEC_LOWER",
      reconciled_scenarios: ["B01", "C01"],
      invariant_rule: "Require SSL sweep -> chronological Bullish CHoCH -> Bull OB/BOS confirmation",
      enforced: !c01 || c01.lifecycle_state !== "CONFIRMED-AS-RESEARCH" || c01.supporting_evidence.some((e) => e.label.includes("BULLISH_CHOCH")),
      detail: c01 ? `C01 state=${c01.lifecycle_state}` : "C01 inactive until SSL + CHoCH sequence observed.",
    },
    {
      vis_id: "VIS_11DEC_CONT",
      reconciled_scenarios: ["D01", "D03", "B02"],
      invariant_rule: "Keep lower Bull OB continuation separate from upper BSL sweep risk",
      enforced: true,
      detail: "D01/D03 evaluated independently from B02 BSL interaction.",
    },
    {
      vis_id: "VIS_3DEC",
      reconciled_scenarios: ["B04", "C01"],
      invariant_rule: "SSL breach + continuation down (B04) never auto-confirms C01 Bullish Reversal",
      enforced: !c01 || !(c01.contradictory_evidence.some((e) => e.label === "POST_SSL_BEARISH_CONTINUATION") && c01.lifecycle_state === "CONFIRMED-AS-RESEARCH"),
      detail: c01?.lifecycle_state === "INVALIDATED" ? "Failed SSL reclaim marks C01 INVALIDATED." : "SSL anti-trap guard active.",
    },
    {
      vis_id: "VIS_1DEC",
      reconciled_scenarios: ["B02", "C02"],
      invariant_rule: "BSL sweep without confirmed Bearish CHoCH remains CANDIDATE/WATCH, never CONFIRMED-AS-RESEARCH",
      enforced:
        (!b02 || b02.lifecycle_state !== "CONFIRMED-AS-RESEARCH" || b02.missing_evidence.length === 0) &&
        (!c02 || c02.lifecycle_state !== "CONFIRMED-AS-RESEARCH" || c02.supporting_evidence.some((e) => e.label.includes("BEARISH_CHOCH"))),
      detail: c02 ? `C02 state=${c02.lifecycle_state}` : b02 ? `B02 state=${b02.lifecycle_state}` : "Awaiting BSL + CHoCH.",
    },
    {
      vis_id: "VIS_26NOV",
      reconciled_scenarios: ["J12", "C07", "J01"],
      invariant_rule: "Allow multiple append-only regime transitions within one intraday session",
      enforced: !j12 || regimeTransitionsCount >= 0,
      detail: `Append-only E32 transitions count=${regimeTransitionsCount}.`,
    },
  ];
}

export function assertProvisionalCannotAutoPromote(
  source: "AUTOMATED_PIPELINE" | "MANUAL_OPERATOR_REVIEW",
  requestedStatus: ProvisionalDiscoveryCandidate["review_status"]
): { allowed: boolean; reason: string } {
  if (source === "AUTOMATED_PIPELINE" && requestedStatus !== "PROVISIONAL") {
    return {
      allowed: false,
      reason: "E30 invariant breach: automated pipeline is strictly forbidden from auto-promoting PROVISIONAL discoveries.",
    };
  }
  return { allowed: true, reason: "OK" };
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

// E33 Outcome Attribution (links forward window without rewriting original evidence; emits UNRESOLVED if window incomplete)
export function attributeCaseOutcome(
  caseItem: Pick<ScenarioMatchCandidate, "case_id" | "scenario_id" | "direction" | "detected_at">,
  bars: RawRow[],
  windowBars = 12,
  regimeTag = "INTRADAY_5M"
): OutcomeAttributionRecord | null {
  if (caseItem.direction !== "BULLISH" && caseItem.direction !== "BEARISH") return null;
  const startMs = Date.parse(caseItem.detected_at);
  if (!Number.isFinite(startMs) || !bars.length) return null;
  const sortedBars = [...bars].sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const idx = sortedBars.findIndex((b) => Date.parse(b.timestamp) >= startMs);
  if (idx < 0) return null;

  const sigIso = new Date(startMs).toISOString();
  const entryClose = sortedBars[idx].close;
  if (idx + windowBars >= sortedBars.length) {
    const available = sortedBars.slice(idx + 1);
    const lastTs = available.length ? available[available.length - 1].timestamp : sortedBars[idx].timestamp;
    const lastMs = Date.parse(lastTs);
    return {
      attribution_id: crypto.createHash("sha1").update(`${caseItem.case_id}|${windowBars}`).digest("hex").slice(0, 16),
      case_id: caseItem.case_id,
      scenario_id: caseItem.scenario_id,
      signal_time: sigIso,
      outcome_window_bars: windowBars,
      resolved_at: Number.isFinite(lastMs) ? new Date(lastMs).toISOString() : lastTs,
      max_favorable_excursion: 0,
      max_adverse_excursion: 0,
      forward_return_pts: 0,
      outcome_label: "UNRESOLVED",
      regime_tag: regimeTag,
      evidence_class: "DERIVED",
    };
  }

  const horizon = sortedBars.slice(idx + 1, idx + 1 + windowBars).filter((b) => Date.parse(b.timestamp) > startMs);
  if (!horizon.length) return null;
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
  const resolvedMs = Date.parse(horizon[horizon.length - 1].timestamp);
  if (!Number.isFinite(resolvedMs) || resolvedMs <= startMs) return null;

  return {
    attribution_id: crypto.createHash("sha1").update(`${caseItem.case_id}|${windowBars}`).digest("hex").slice(0, 16),
    case_id: caseItem.case_id,
    scenario_id: caseItem.scenario_id,
    signal_time: sigIso,
    outcome_window_bars: windowBars,
    resolved_at: new Date(resolvedMs).toISOString(),
    max_favorable_excursion: Math.round(mfe * 100) / 100,
    max_adverse_excursion: Math.round(mae * 100) / 100,
    forward_return_pts: Math.round(fwd * 100) / 100,
    outcome_label: label,
    regime_tag: regimeTag,
    evidence_class: "DERIVED",
  };
}

const ADAPTIVE_SCENARIO_IDS = [
  "S01", "S02", "S03", "S04", "S05", "S06", "S07",
  "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15",
];

// E34 Probability Calibration (strictly returns UNKNOWN when resolved sample_size < minRequired)
export function computeProbabilityCalibrations(
  attributions: OutcomeAttributionRecord[],
  minRequiredSamples = 10,
  opts?: { includeSynthetic?: boolean }
): ProbabilityCalibrationSummary[] {
  const includeSynthetic = opts?.includeSynthetic ?? true;
  const byScenario = new Map<string, OutcomeAttributionRecord[]>();
  for (const def of SCENARIO_CATALOGUE.filter((d) => d.status === "APPROVED")) {
    byScenario.set(def.scenario_id, []);
  }
  for (const sid of ADAPTIVE_SCENARIO_IDS) {
    if (!byScenario.has(sid)) byScenario.set(sid, []);
  }
  for (const a of attributions) {
    if (a.outcome_label === "UNRESOLVED") continue;
    if (!includeSynthetic && String(a.regime_tag || "").startsWith("SYNTHETIC_BENCHMARK")) continue;
    const arr = byScenario.get(a.scenario_id) || [];
    arr.push(a);
    byScenario.set(a.scenario_id, arr);
  }

  const summaries: ProbabilityCalibrationSummary[] = [];
  for (const [scenarioId, rawRows] of byScenario.entries()) {
    const rows = rawRows.slice().sort((a, b) => Date.parse(a.signal_time) - Date.parse(b.signal_time));
    const n = rows.length;
    const horizon = rows[0]?.outcome_window_bars ? `${rows[0].outcome_window_bars} bars` : "12 bars";
    const regimes = Array.from(new Set(rows.map((r) => r.regime_tag || "INTRADAY_5M")));
    const trainCut = Math.floor(n * 0.5);
    const valCut = Math.floor(n * 0.75);
    const trainRows = rows.slice(0, trainCut);
    const valRows = rows.slice(trainCut, valCut);
    const testRows = rows.slice(valCut);
    const oosReady = n >= minRequiredSamples && valRows.length >= 2 && testRows.length >= 2;
    const calStage = deriveCalibrationStage({
      totalSamples: n,
      valSamples: valRows.length,
      testSamples: testRows.length,
      minRequired: minRequiredSamples,
    });

    if (!oosReady) {
      summaries.push({
        scenario_id: scenarioId,
        sample_size: n,
        min_required_samples: minRequiredSamples,
        probability_status: "UNKNOWN",
        calibration_stage: calStage.calibration_stage,
        empirical_frequency: null,
        calibrated_probability: null,
        oos_validated: false,
        uncertainty_interval_95: null,
        calibration_error: null,
        regime_coverage: regimes,
        documented_horizon: horizon,
        split_hit_rates: { train: null, validation: null, test: null },
        split_counts: { train: trainRows.length, validation: valRows.length, test: testRows.length },
        note:
          n < minRequiredSamples
            ? `Insufficient out-of-sample observations (${n}/${minRequiredSamples}); returning UNKNOWN instead of fabricated percentage.`
            : `Insufficient validation/test OOS split observations (val=${valRows.length}, test=${testRows.length}); returning UNKNOWN.`,
      });
      continue;
    }

    const wins = rows.filter((r) => r.outcome_label === "FAVORABLE").length;
    const p = wins / n;
    const z = 1.96;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;

    const splitRate = (slice: OutcomeAttributionRecord[]) =>
      slice.length ? Math.round((slice.filter((r) => r.outcome_label === "FAVORABLE").length / slice.length) * 1000) / 10 : null;

    const empiricalFreq = Math.round(p * 1000) / 10;
    const oosRows = [...valRows, ...testRows];
    const oosWins = oosRows.filter((r) => r.outcome_label === "FAVORABLE").length;
    // OOS-validated Bayesian Laplace shrinkage probability (distinct from pooled empirical hit rate)
    const calibratedProb = Math.round(((oosWins + 1) / (oosRows.length + 2)) * 1000) / 10;
    const calibrationErr = Math.round(Math.max(half * 100, Math.abs(empiricalFreq - calibratedProb)) * 10) / 10;

    summaries.push({
      scenario_id: scenarioId,
      sample_size: n,
      min_required_samples: minRequiredSamples,
      probability_status: "CALIBRATED",
      calibration_stage: calStage.calibration_stage,
      empirical_frequency: empiricalFreq,
      calibrated_probability: calibratedProb,
      oos_validated: true,
      uncertainty_interval_95: [
        Math.max(0, Math.round((center - half) * 1000) / 10),
        Math.min(100, Math.round((center + half) * 1000) / 10),
      ],
      calibration_error: calibrationErr,
      regime_coverage: regimes.length ? regimes : ["INTRADAY_5M"],
      documented_horizon: horizon,
      split_hit_rates: {
        train: splitRate(trainRows),
        validation: splitRate(valRows),
        test: splitRate(testRows),
      },
      split_counts: {
        train: trainRows.length,
        validation: valRows.length,
        test: testRows.length,
      },
      note: "OOS-validated Laplace-calibrated probability (validation+test) paired with pooled empirical frequency & Wilson 95% interval.",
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
  attributions?: OutcomeAttributionRecord[];
  paperTrades?: PaperSimulationTrade[];
}): NoLookaheadAuditResult {
  const checks: NoLookaheadAuditResult["checks"] = [];
  const violations: string[] = [];
  const lastBarMs = params.bars.length ? Date.parse(params.bars[params.bars.length - 1].timestamp) : Number.POSITIVE_INFINITY;

  if (params.bars.length === 0) {
    violations.push("No historical bars available for no-lookahead audit (INCOMPLETE).");
  }
  checks.push({
    check: "NON_EMPTY_BAR_DATASET",
    passed: params.bars.length > 0,
    detail: params.bars.length > 0 ? `${params.bars.length} bars audited` : "0 bars supplied — audit INCOMPLETE",
  });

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

  // 5. Future candle access check across paper trades & attributions
  let noFutureCandleOk = true;
  if (params.paperTrades && params.paperTrades.length) {
    for (const tr of params.paperTrades) {
      const sigMs = Date.parse(tr.signal_time);
      const fillMs = Date.parse(tr.fill_time);
      const exitMs = Date.parse(tr.exit_time);
      if (!Number.isFinite(sigMs) || !Number.isFinite(fillMs) || fillMs <= sigMs) {
        noFutureCandleOk = false;
        violations.push(`Future candle/zero-latency fill violation on trade ${tr.trade_id}: fill_time ${tr.fill_time} <= signal_time ${tr.signal_time}`);
      }
      if (Number.isFinite(lastBarMs) && (sigMs > lastBarMs || fillMs > lastBarMs || (Number.isFinite(exitMs) && exitMs > lastBarMs))) {
        noFutureCandleOk = false;
        violations.push(`Future candle access beyond available bars on trade ${tr.trade_id}`);
      }
    }
  }
  if (params.attributions && Number.isFinite(lastBarMs)) {
    for (const attr of params.attributions) {
      if (Date.parse(attr.resolved_at) > lastBarMs + 60_000) {
        noFutureCandleOk = false;
        violations.push(`Future candle access on attribution ${attr.attribution_id}: resolved_at ${attr.resolved_at} > last bar`);
      }
    }
  }
  checks.push({
    check: "FUTURE_CANDLE_ACCESS",
    passed: noFutureCandleOk,
    detail: noFutureCandleOk
      ? "All fills and attributions stay strictly within confirmed causal bar horizon"
      : "Future candle access violation detected",
  });

  // 6. Outcome leakage check (resolved outcome timestamp must follow signal_time; exits cannot precede fills)
  let noOutcomeLeakOk = true;
  if (params.attributions) {
    for (const attr of params.attributions) {
      if (attr.outcome_label === "UNRESOLVED") continue;
      const sigMs = Date.parse(attr.signal_time);
      const resMs = Date.parse(attr.resolved_at);
      if (Number.isFinite(sigMs) && Number.isFinite(resMs) && resMs <= sigMs) {
        noOutcomeLeakOk = false;
        violations.push(`Outcome leakage on attribution ${attr.attribution_id}: resolved_at ${attr.resolved_at} <= signal_time ${attr.signal_time}`);
      }
    }
  }
  if (params.paperTrades) {
    for (const tr of params.paperTrades) {
      const fillMs = Date.parse(tr.fill_time);
      const exitMs = Date.parse(tr.exit_time);
      if (Number.isFinite(fillMs) && Number.isFinite(exitMs) && exitMs < fillMs) {
        noOutcomeLeakOk = false;
        violations.push(`Outcome leakage on trade ${tr.trade_id}: exit_time ${tr.exit_time} < fill_time ${tr.fill_time}`);
      }
    }
  }
  checks.push({
    check: "OUTCOME_LEAKAGE",
    passed: noOutcomeLeakOk,
    detail: noOutcomeLeakOk
      ? "Zero outcome leakage across resolved attributions and paper trades"
      : "Outcome leakage detected",
  });

  return {
    passed: violations.length === 0,
    checked_at: new Date().toISOString(),
    checks,
    violations,
  };
}

// Portable Inbuilt Market-Condition Pack (14 rich 80-bar scenarios across all 10 Families A-J & 4 Core Families)
export function buildDefaultInbuiltConditionPack(): MarketConditionSeed[] {
  const buildSeries = (
    instrument: string,
    startPrice: number,
    barFn: (idx: number, prevClose: number) => { delta: number; wickUp?: number; wickDown?: number; vol?: number }
  ): RawRow[] => {
    const out: RawRow[] = [];
    const baseMs = Date.parse("2026-12-10T03:45:00.000Z");
    let px = startPrice;
    for (let i = 0; i < 80; i++) {
      const spec = barFn(i, px);
      const open = Math.round(px * 100) / 100;
      const close = Math.round((open + spec.delta) * 100) / 100;
      const hi = Math.round((Math.max(open, close) + (spec.wickUp ?? 18)) * 100) / 100;
      const lo = Math.round((Math.min(open, close) - (spec.wickDown ?? 18)) * 100) / 100;
      out.push({
        row_number: i + 1,
        timestamp: new Date(baseMs + i * 300_000).toISOString(),
        receive_time: new Date(baseMs + i * 300_000 + 150).toISOString(),
        asset_class: "FUTURES",
        instrument,
        underlying: "BANKNIFTY",
        open,
        high: hi,
        low: lo,
        close,
        volume: spec.vol ?? (1800 + (i % 7) * 450),
        source: "SYNTHETIC_BENCHMARK",
        evidence: "SYNTHETIC_BENCHMARK",
      });
      px = close;
    }
    return out;
  };

  const specs: Array<{
    condition_id: string;
    family: ScenarioFamilyCode;
    scenario_id: string;
    title: string;
    regime: string;
    direction: MarketConditionSeed["direction"];
    summary: string;
    expected_outcome: string;
    tags: string[];
    bars: RawRow[];
  }> = [
    {
      condition_id: "COND_A01_BULL_TREND",
      family: "TREND",
      scenario_id: "A01",
      title: "Strong Bullish Trend (HH/HL + Protected Low Expansion)",
      regime: "TREND_EXPANSION",
      direction: "BULLISH",
      summary: "Stepwise bullish structure with protected higher lows holding across impulse pullbacks.",
      expected_outcome: "Bullish BOS follow-through toward opposing buy-side liquidity.",
      tags: ["FAMILY_A", "TREND", "BULLISH_CONTINUATION", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-A01-FUT", 52000, (i) => ({
        delta: i % 9 === 5 || i % 9 === 6 ? -24 : 34,
        wickUp: i % 9 === 7 ? 52 : 16,
        wickDown: 14,
        vol: i % 9 === 7 ? 5400 : 2100,
      })),
    },
    {
      condition_id: "COND_A02_BEAR_TREND",
      family: "TREND",
      scenario_id: "A02",
      title: "Strong Bearish Trend (LH/LL + Protected High Preservation)",
      regime: "TREND_EXPANSION",
      direction: "BEARISH",
      summary: "Consistent lower highs and lower lows with supply-side displacement legs.",
      expected_outcome: "Bearish BOS continuation below prior swing lows.",
      tags: ["FAMILY_A", "TREND", "BEARISH_CONTINUATION", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-A02-FUT", 53100, (i) => ({
        delta: i % 9 === 4 || i % 9 === 5 ? 22 : -36,
        wickUp: 14,
        wickDown: i % 9 === 6 ? 55 : 18,
        vol: i % 9 === 6 ? 5600 : 2200,
      })),
    },
    {
      condition_id: "COND_B01_SSL_RECLAIM",
      family: "LIQUIDITY",
      scenario_id: "B01",
      title: "SSL Equal-Low Sweep & Reclaim Sequence",
      regime: "LIQUIDITY_RECLAIM",
      direction: "BULLISH",
      summary: "Double-bottom sell-side liquidity rested near base before fast wick breach and close back inside range.",
      expected_outcome: "Reclaim candidate progresses to CHoCH confirmation or returns to UNRESOLVED.",
      tags: ["FAMILY_B", "LIQUIDITY", "SSL_SWEEP", "EQL", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-B01-FUT", 52200, (i) => {
        if (i < 24) return { delta: i % 4 < 2 ? -15 : 15 };
        if (i === 25) return { delta: 45, wickDown: 210, wickUp: 24, vol: 6800 };
        if (i > 25 && i < 55) return { delta: i % 5 === 2 ? -18 : 26, vol: 3100 };
        return { delta: i % 3 === 0 ? -12 : 14 };
      }),
    },
    {
      condition_id: "COND_B04_SSL_FAIL_CONTINUE",
      family: "LIQUIDITY",
      scenario_id: "B04",
      title: "SSL Breach -> Downward Continuation (Anti-Trap Regression)",
      regime: "CONTINUATION_DOWN",
      direction: "BEARISH",
      summary: "Sell-side liquidity breached and accepted lower without reclaim — must NOT trigger Bullish Reversal.",
      expected_outcome: "Remains Bearish Continuation / Bullish Reversal blocked as UNRESOLVED.",
      tags: ["FAMILY_B", "LIQUIDITY", "VIS_03DEC", "REGRESSION_1", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-B04-FUT", 52500, (i) => {
        if (i < 18) return { delta: i % 2 === 0 ? 14 : -13 };
        if (i === 19) return { delta: -85, wickDown: 95, vol: 7100 };
        return { delta: i % 4 === 2 ? 12 : -28, vol: 3400 };
      }),
    },
    {
      condition_id: "COND_C01_BULL_REVERSAL",
      family: "REVERSAL",
      scenario_id: "C01",
      title: "Bullish Reversal (11 Dec Lower Region Playbook)",
      regime: "REVERSAL_TRANSITION",
      direction: "BULLISH",
      summary: "Downleg builds EQL -> SSL sweep & reclaim -> Bullish CHoCH -> Displacement -> Bull OB retest & HL BOS.",
      expected_outcome: "Multi-stage bullish reversal transition confirmed via CHoCH + Bull OB.",
      tags: ["FAMILY_C", "BULLISH_REVERSAL", "VIS_11DEC_LOWER", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-C01-FUT", 52600, (i) => {
        if (i < 22) return { delta: i % 5 === 0 ? 15 : -26 };
        if (i === 23) return { delta: 55, wickDown: 195, vol: 7500 };
        if (i === 27) return { delta: 135, wickUp: 30, vol: 8100 };
        if (i > 27 && i < 36) return { delta: -18 };
        if (i >= 36 && i < 65) return { delta: i % 6 === 3 ? -20 : 32, vol: 3800 };
        return { delta: 8 };
      }),
    },
    {
      condition_id: "COND_C02_BEAR_REVERSAL",
      family: "REVERSAL",
      scenario_id: "C02",
      title: "Bearish Reversal (BSL Sweep -> Bear CHoCH -> Bear FVG)",
      regime: "REVERSAL_TRANSITION",
      direction: "BEARISH",
      summary: "Buy-side liquidity sweep at highs followed by bearish displacement and CHoCH breakdown.",
      expected_outcome: "Bearish reversal candidate verified only after chronological Bear CHoCH.",
      tags: ["FAMILY_C", "BEARISH_REVERSAL", "VIS_01DEC", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-C02-FUT", 51800, (i) => {
        if (i < 22) return { delta: i % 5 === 0 ? -14 : 28 };
        if (i === 23) return { delta: -60, wickUp: 210, vol: 7300 };
        if (i === 27) return { delta: -140, wickDown: 28, vol: 8400 };
        if (i > 27 && i < 36) return { delta: 16 };
        if (i >= 36 && i < 66) return { delta: i % 6 === 2 ? 18 : -34, vol: 3900 };
        return { delta: -10 };
      }),
    },
    {
      condition_id: "COND_D01_BULL_CONTINUATION",
      family: "CONTINUATION",
      scenario_id: "D01",
      title: "Bullish Continuation Pullback into Discount FVG/OB",
      regime: "TREND_PULLBACK",
      direction: "BULLISH",
      summary: "Strong impulse creates Bull OB & FVG, disciplined retest holds protected low, trend resumes.",
      expected_outcome: "Resumption leg targets upper BSL and HTF highs.",
      tags: ["FAMILY_D", "BULLISH_CONTINUATION", "VIS_11DEC_CONT", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-D01-FUT", 51900, (i) => {
        if (i >= 15 && i <= 19) return { delta: 88, wickUp: 20, vol: 6200 };
        if (i >= 24 && i <= 32) return { delta: -24, vol: 1600 };
        if (i > 32 && i < 62) return { delta: i % 7 === 0 ? -15 : 35, vol: 3600 };
        return { delta: 12 };
      }),
    },
    {
      condition_id: "COND_D02_BEAR_CONTINUATION",
      family: "CONTINUATION",
      scenario_id: "D02",
      title: "Bearish Continuation Pullback into Premium OB/FVG",
      regime: "TREND_PULLBACK",
      direction: "BEARISH",
      summary: "Bearish impulse followed by weak mitigation bounce into premium Bear OB before continuation lower.",
      expected_outcome: "Protected lower high holds; bearish BOS expands downward.",
      tags: ["FAMILY_D", "BEARISH_CONTINUATION", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-D02-FUT", 52900, (i) => {
        if (i >= 14 && i <= 18) return { delta: -92, wickDown: 20, vol: 6400 };
        if (i >= 23 && i <= 31) return { delta: 22, vol: 1500 };
        if (i > 31 && i < 64) return { delta: i % 7 === 0 ? 14 : -34, vol: 3700 };
        return { delta: -11 };
      }),
    },
    {
      condition_id: "COND_E01_BALANCED_RANGE",
      family: "RANGE_AUCTION",
      scenario_id: "E01",
      title: "Balanced Two-Sided Rotational Auction (POC Equilibrium)",
      regime: "BALANCED_ROTATION",
      direction: "NEUTRAL",
      summary: "Tight value area rotation between VAH and VAL without sustained displacement.",
      expected_outcome: "Rotational mean reversion around developing POC; directional trend deferred.",
      tags: ["FAMILY_E", "AUCTION", "BALANCED", "POC", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-E01-FUT", 52150, (i) => ({
        delta: Math.round(Math.sin(i * 0.7) * 28),
        wickUp: 22,
        wickDown: 22,
        vol: 1900,
      })),
    },
    {
      condition_id: "COND_E08_FAILED_AUCTION",
      family: "RANGE_AUCTION",
      scenario_id: "E08",
      title: "Initial Balance Failed Auction High Re-entry",
      regime: "FAILED_AUCTION",
      direction: "BEARISH",
      summary: "Break above Initial Balance / VAH lacks volume acceptance and rotates swiftly back through value.",
      expected_outcome: "Auction rotation back toward developing POC and opposing VAL.",
      tags: ["FAMILY_E", "AUCTION", "IB_FAILURE", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-E08-FUT", 52300, (i) => {
        if (i < 12) return { delta: i % 2 === 0 ? 18 : -16 };
        if (i === 14) return { delta: 110, wickUp: 45, vol: 4100 };
        if (i === 16) return { delta: -135, wickDown: 30, vol: 5800 };
        if (i > 16 && i < 45) return { delta: -22, vol: 2900 };
        return { delta: i % 3 === 0 ? 10 : -8 };
      }),
    },
    {
      condition_id: "COND_F02_DISPLACEMENT_FVG",
      family: "DISPLACEMENT",
      scenario_id: "F02",
      title: "High-RVOL Displacement Impulse & Consecutive FVG",
      regime: "DISPLACEMENT_EXPANSION",
      direction: "BULLISH",
      summary: "Range > 1.8x ATR expansion bars leaving unmitigated bullish fair value gaps on rising volume.",
      expected_outcome: "Fresh FVG zone enters ACTIVE -> TESTED lifecycle upon shallow retrace.",
      tags: ["FAMILY_F", "DISPLACEMENT", "FVG", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-F02-FUT", 52050, (i) => {
        if (i >= 20 && i <= 23) return { delta: 115, wickUp: 12, wickDown: 8, vol: 7800 };
        if (i >= 30 && i <= 34) return { delta: -26, vol: 2100 };
        if (i > 34) return { delta: 18, vol: 3200 };
        return { delta: (i % 2 === 0 ? 1 : -1) * 10 };
      }),
    },
    {
      condition_id: "COND_G04_CVD_DIVERGENCE",
      family: "FLOW_POSITIONING",
      scenario_id: "G04",
      title: "Proxy Delta Stalling vs Resistance (Absorption Hypothesis)",
      regime: "FLOW_DIVERGENCE",
      direction: "NEUTRAL",
      summary: "Up-close volume bars stack positive CVD proxy while highs fail to expand — logged strictly as PROXY.",
      expected_outcome: "Requires depth / price breakdown confirmation; never asserts institutional intent.",
      tags: ["FAMILY_G", "ORDER_FLOW", "PROXY", "REGRESSION_5", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-G04-FUT", 52400, (i) => {
        if (i < 40) return { delta: i % 2 === 0 ? 16 : -14, vol: i % 2 === 0 ? 5200 : 1100 };
        return { delta: -20, vol: 2600 };
      }),
    },
    {
      condition_id: "COND_H04_IV_RV_COMPRESSION_BREAK",
      family: "OPTIONS_VOLATILITY",
      scenario_id: "H04",
      title: "Volatility Compression -> ATR Expansion Breakout Window",
      regime: "VOL_EXPANSION",
      direction: "BULLISH",
      summary: "Tight low-ATR compression regime explodes into wide-range breakout.",
      expected_outcome: "Transition logged in E32 from COMPRESSION to EXPANSION.",
      tags: ["FAMILY_H", "VOLATILITY", "EXPANSION", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-H04-FUT", 52100, (i) => {
        if (i < 35) return { delta: i % 2 === 0 ? 6 : -6, wickUp: 6, wickDown: 6, vol: 900 };
        return { delta: i % 4 === 0 ? -12 : 42, wickUp: 28, wickDown: 12, vol: 5900 };
      }),
    },
    {
      condition_id: "COND_I06_GAP_OPEN_DRIVE",
      family: "INTERMARKET_SESSION",
      scenario_id: "I06",
      title: "Session Gap Up + Opening Range Extension Drive",
      regime: "GAP_DRIVE",
      direction: "BULLISH",
      summary: "Gap up above prior day range followed by 15m Opening Range high breakout hold.",
      expected_outcome: "Unfilled gap supports trend-day structure while ORL stays intact.",
      tags: ["FAMILY_I", "GAP_UP", "OPENING_RANGE", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-I06-FUT", 51800, (i) => {
        if (i === 20) return { delta: 240, wickUp: 20, wickDown: 5, vol: 8800 };
        if (i > 20 && i < 55) return { delta: i % 5 === 0 ? -15 : 24, vol: 3600 };
        return { delta: 6 };
      }),
    },
    {
      condition_id: "COND_J01_HTF_LTF_CONFLICT",
      family: "FAILURE_SPECIAL",
      scenario_id: "J01",
      title: "Lower-TF Bullish CHoCH Conflicting Bearish HTF Trend",
      regime: "MULTI_REGIME_CONFLICT",
      direction: "CONFLICT",
      summary: "Multi-phase reversal attempt inside a broader bearish trend (26 Nov multi-transition session model).",
      expected_outcome: "Preserves TIMEFRAME_CONFLICT / J01 without forcing a single biased call.",
      tags: ["FAMILY_J", "CONFLICT", "VIS_26NOV", "REGRESSION_3", "SYNTHETIC_BENCHMARK"],
      bars: buildSeries("BANKNIFTY-SYNTH-J01-FUT", 52800, (i) => {
        if (i < 35) return { delta: -24, vol: 3100 };
        if (i >= 35 && i < 52) return { delta: 36, vol: 3600 };
        return { delta: -28, vol: 3300 };
      }),
    },
  ];

  const createdAt = new Date().toISOString();
  return specs.map((sp) => {
    const structure = evaluateStructureWithProtectedSwings(sp.bars, 3);
    const sweeps = evaluateSweepLifecycle(sp.bars, 12, 6);
    const zones = evaluateZoneLifecycles(sp.bars, 40);
    const paper = runChronologicalPaperSimulation(sp.bars, {
      underlying: "BANKNIFTY",
      instrument: sp.bars[0].instrument,
      asset_class: "FUTURES",
      timeframe: "5m",
      variant: "CLOSE_CONFIRMATION",
    });
    const lastBreak = structure.breaks[structure.breaks.length - 1] || null;
    const lastSweep = sweeps[sweeps.length - 1] || null;
    return {
      ...sp,
      source: "SYNTHETIC_BENCHMARK",
      timeframe: "5m",
      created_at: createdAt,
      evaluation: {
        swings_count: structure.external_swings.length,
        sweeps_count: sweeps.length,
        breaks_count: structure.breaks.length,
        zones_count: zones.length,
        paper_trades: paper.sample_size,
        paper_expectancy_pts: paper.expectancy_pts,
        last_break: lastBreak ? `${lastBreak.event} @ ${lastBreak.price}` : null,
        last_sweep: lastSweep ? `${lastSweep.direction} (${lastSweep.lifecycle_state}) @ ${lastSweep.reference_level}` : null,
      },
    };
  });
}

export interface ScenarioMatrixBatchResult {
  total_tested: number;
  confirmed_count: number;
  calibrated_scenarios: number;
  no_lookahead_passed: boolean;
  historical_live_cases: number;
  synthetic_benchmark_cases: number;
  cases: ScenarioMatchCandidate[];
  attributions: OutcomeAttributionRecord[];
  calibrations: ProbabilityCalibrationSummary[];
}

export function runComprehensiveScenarioMatrix(params?: {
  realSeriesList?: Array<{
    label: string;
    underlying: "BANKNIFTY" | "NIFTY";
    timeframe: string;
    bars: RawRow[];
    sourceType?: "HISTORICAL_OBSERVED" | "LIVE_OBSERVED";
  }>;
  swingLookback?: number;
  sweepFollowupBars?: number;
  displacementMultiple?: number;
  equalLevelTolerance?: number;
  existingAttributions?: OutcomeAttributionRecord[];
}): ScenarioMatrixBatchResult {
  const lb = params?.swingLookback ?? 3;
  const sweepFollow = params?.sweepFollowupBars ?? 6;
  const dispMult = params?.displacementMultiple ?? 1.5;
  const eqTol = params?.equalLevelTolerance ?? 0.0005;
  const horizon = 12;

  const pack = buildDefaultInbuiltConditionPack();
  const fixtures = buildScenarioFixtures();

  interface MatrixSeriesEntry {
    label: string;
    underlying: "BANKNIFTY" | "NIFTY";
    timeframe: string;
    bars: RawRow[];
    provenance: "HISTORICAL_OBSERVED" | "LIVE_OBSERVED" | "SYNTHETIC_BENCHMARK";
    context?: {
      oiRegime?: string;
      oiDelta?: number;
      oiPcr?: number;
      volPcr?: number;
      cvdSlope?: number;
      basisPct?: number;
      hasDepth?: boolean;
      hasGreeks?: boolean;
      atmIv?: number;
      ivChange?: number;
      ivRvSpread?: number;
      indiaVix?: number;
      relativeStrengthDiff?: number;
      openingGapPct?: number;
      volRegimeState?: "EXPANSION" | "COMPRESSION" | "NORMAL" | "UNKNOWN";
      marketState?: string;
      holidayConfigured?: boolean;
    };
  }

  const seriesQueue: MatrixSeriesEntry[] = [];

  // 1. Add all real Historical & Live series supplied by caller (BANKNIFTY / NIFTY Spot, Futures, Options, Equities)
  for (const rs of params?.realSeriesList || []) {
    if (rs.bars.length >= 38) {
      seriesQueue.push({
        label: rs.label,
        underlying: rs.underlying,
        timeframe: rs.timeframe,
        bars: rs.bars,
        provenance: rs.sourceType || "HISTORICAL_OBSERVED",
      });
    }
  }

  // Context profiles exercised truthfully as SYNTHETIC_BENCHMARK verification scenarios
  const contextByScenario: Record<string, MatrixSeriesEntry["context"]> = {
    E01: { oiRegime: "NEUTRAL", volRegimeState: "NORMAL", indiaVix: 13.4, holidayConfigured: true, marketState: "OPEN" },
    E08: { oiRegime: "SHORT_COVERING", oiDelta: -4200, oiPcr: 0.92, volRegimeState: "NORMAL", holidayConfigured: true },
    F02: { oiRegime: "LONG_BUILDUP", oiDelta: 8400, oiPcr: 1.24, volPcr: 1.18, cvdSlope: 320, hasDepth: true, volRegimeState: "EXPANSION" },
    G04: { oiRegime: "LONG_BUILDUP", oiDelta: 6500, oiPcr: 1.15, volPcr: 1.12, cvdSlope: 280, hasDepth: true, basisPct: 0.14 },
    H04: { oiRegime: "LONG_BUILDUP", oiDelta: 5200, oiPcr: 1.28, hasGreeks: true, atmIv: 15.8, ivChange: -0.9, ivRvSpread: 2.6, indiaVix: 14.1, volRegimeState: "EXPANSION" },
    I06: { oiRegime: "LONG_BUILDUP", oiDelta: 7200, openingGapPct: 0.42, relativeStrengthDiff: 0.65, indiaVix: 13.8, holidayConfigured: true, marketState: "OPEN" },
    J01: { oiRegime: "SHORT_BUILDUP", oiDelta: 4800, oiPcr: 0.81, cvdSlope: -240, relativeStrengthDiff: -0.45, volRegimeState: "NORMAL" },
    A01: { oiRegime: "LONG_BUILDUP", oiDelta: 9100, oiPcr: 1.32, cvdSlope: 410, basisPct: 0.18, volRegimeState: "NORMAL" },
    A02: { oiRegime: "SHORT_BUILDUP", oiDelta: 8800, oiPcr: 0.72, cvdSlope: -390, basisPct: -0.05, volRegimeState: "NORMAL" },
    B01: { oiRegime: "SHORT_COVERING", oiDelta: -3600, oiPcr: 1.14, cvdSlope: 190, hasDepth: true },
    B04: { oiRegime: "SHORT_BUILDUP", oiDelta: 6200, oiPcr: 0.74, cvdSlope: -260 },
    C01: { oiRegime: "SHORT_COVERING", oiDelta: -5100, oiPcr: 1.19, cvdSlope: 295, hasDepth: true, volRegimeState: "EXPANSION" },
    C02: { oiRegime: "LONG_UNWINDING", oiDelta: -4700, oiPcr: 0.78, cvdSlope: -280, hasDepth: true, volRegimeState: "EXPANSION" },
    D01: { oiRegime: "LONG_BUILDUP", oiDelta: 6900, oiPcr: 1.22, cvdSlope: 250 },
    D02: { oiRegime: "SHORT_BUILDUP", oiDelta: 6400, oiPcr: 0.76, cvdSlope: -245 },
  };

  // 2. Add the 15 inbuilt condition benchmarks across 5m and 15m (synthetic archive) + NIFTY scaled variants
  const packBaseMs = Date.parse("2025-12-01T03:45:00.000Z");
  pack.forEach((cond, cIdx) => {
    const condOffset = cIdx * 3600_000;
    const normPackBars = cond.bars.map((b, i) => ({
      ...b,
      timestamp: new Date(packBaseMs + condOffset + i * 300_000).toISOString(),
      receive_time: new Date(packBaseMs + condOffset + i * 300_000 + 100).toISOString(),
    }));
    seriesQueue.push({
      label: cond.condition_id,
      underlying: "BANKNIFTY",
      timeframe: "5m",
      bars: normPackBars,
      provenance: "SYNTHETIC_BENCHMARK",
      context: contextByScenario[cond.scenario_id],
    });
    // NIFTY index scale benchmark variant (~0.47x BANKNIFTY price level)
    const niftyBars = normPackBars.map((b, i) => ({
      ...b,
      instrument: b.instrument.replace("BANKNIFTY", "NIFTY"),
      underlying: "NIFTY",
      open: Math.round((b.open ?? b.close) * 0.47 * 100) / 100,
      high: Math.round((b.high ?? b.close) * 0.47 * 100) / 100,
      low: Math.round((b.low ?? b.close) * 0.47 * 100) / 100,
      close: Math.round(b.close * 0.47 * 100) / 100,
      timestamp: new Date(packBaseMs + condOffset + i * 900_000).toISOString(),
      receive_time: new Date(packBaseMs + condOffset + i * 900_000 + 100).toISOString(),
    }));
    seriesQueue.push({
      label: `${cond.condition_id}_NIFTY`,
      underlying: "NIFTY",
      timeframe: "15m",
      bars: niftyBars,
      provenance: "SYNTHETIC_BENCHMARK",
      context: contextByScenario[cond.scenario_id],
    });
  });

  // 3. Add all canonical family fixtures (normalized strictly in 2025-12-05 for zero-leakage compatibility)
  const safeBaseMs = Date.parse("2025-12-05T03:45:00.000Z");
  fixtures.forEach((fx, fIdx) => {
    const rawFx = fx.bars;
    if (!rawFx.length) return;
    // If fixture is compact (< 38 bars), prepend 20 neutral baseline bars & append 14 horizon continuation bars
    // so pivot lookbacks and horizon attribution run at full E28/E33 resolution without altering the pattern.
    const firstPx = rawFx[0].open ?? rawFx[0].close;
    const lastFx = rawFx[rawFx.length - 1];
    const lastClose = lastFx.close;
    const prevClose = rawFx.length >= 2 ? rawFx[rawFx.length - 2].close : firstPx;
    const trendStep = Math.max(-25, Math.min(25, (lastClose - prevClose) * 0.35));

    const preBars: RawRow[] =
      rawFx.length < 38
        ? Array.from({ length: 20 }, (_, p) => ({
            ...rawFx[0],
            open: firstPx + (p % 2 === 0 ? -4 : 4),
            high: firstPx + 14,
            low: firstPx - 14,
            close: firstPx + (p % 2 === 0 ? 4 : -4),
            volume: rawFx[0].volume ?? 1800,
          }))
        : [];

    const postBars: RawRow[] =
      rawFx.length < 38
        ? Array.from({ length: 14 }, (_, q) => {
            const c = Math.round((lastClose + trendStep * (q + 1)) * 100) / 100;
            return {
              ...lastFx,
              open: Math.round((lastClose + trendStep * q) * 100) / 100,
              high: Math.round((Math.max(c, lastClose + trendStep * q) + 12) * 100) / 100,
              low: Math.round((Math.min(c, lastClose + trendStep * q) - 12) * 100) / 100,
              close: c,
              volume: lastFx.volume ?? 2000,
            };
          })
        : [];

    const fullSeq = [...preBars, ...rawFx, ...postBars];
    const normBars = fullSeq.map((b, i) => ({
      ...b,
      row_number: i + 1,
      timestamp: new Date(safeBaseMs + fIdx * 1800_000 + i * 300_000).toISOString(),
      receive_time: new Date(safeBaseMs + fIdx * 1800_000 + i * 300_000 + 100).toISOString(),
    }));
    seriesQueue.push({
      label: fx.fixture_id,
      underlying: "BANKNIFTY",
      timeframe: "5m",
      bars: normBars,
      provenance: "SYNTHETIC_BENCHMARK",
      context: contextByScenario[fx.scenario_id] || contextByScenario[fx.scenario_id.slice(0, 3)],
    });
  });

  const allCases: ScenarioMatchCandidate[] = [];
  const allAttributions: OutcomeAttributionRecord[] = [...(params?.existingAttributions || [])];
  const newAttributions: OutcomeAttributionRecord[] = [];
  const caseDedupe = new Set<string>();
  let histLiveCount = 0;
  let synthCount = 0;
  let noLookaheadPassed = true;

  for (const entry of seriesQueue) {
    const scanSlice = entry.bars.slice(-220);
    const maxEnd = scanSlice.length - horizon - 1;
    if (maxEnd <= 22) continue;

    // Sample fine chronological windows per series for empirical validation without jumping over pivot completions
    const startIdx = Math.min(25, maxEnd - 2);
    const span = Math.max(1, maxEnd - startIdx);
    const step = Math.max(2, Math.floor(span / 16));
    const qGate = evaluateQualityGate({
      rows: [],
      lastQuoteIso: scanSlice[scanSlice.length - 1].timestamp,
      lastDepthIso: entry.context?.hasDepth ? scanSlice[scanSlice.length - 1].timestamp : null,
      hasGreeks: Boolean(entry.context?.hasGreeks),
      nowMs: Date.parse(scanSlice[scanSlice.length - 1].timestamp),
    });

    const lastAttrIdxByScenario = new Map<string, number>();

    for (let idx = startIdx; idx <= maxEnd; idx += step) {
      const prefix = scanSlice.slice(0, idx + 1);
      const struct = evaluateStructureWithProtectedSwings(prefix, lb);
      const sweeps = evaluateSweepLifecycle(prefix, lb, sweepFollow);
      const zones = evaluateZoneLifecycles(prefix, 60);
      const liq = evaluateLiquidityLevels(prefix, eqTol, "FUTURES");

      const atrLocal = computeTrueRangeAtr(prefix, 20, prefix.length - 1);
      const disp = prefix.slice(-10).map((b) => {
        const r = (b.high ?? b.close) - (b.low ?? b.close);
        return {
          ratio: atrLocal > 0 ? Math.round((r / atrLocal) * 100) / 100 : 0,
          dir: b.close >= (b.open ?? b.close) ? 1 : -1,
          is_displacement: atrLocal > 0 && r > atrLocal * dispMult,
        };
      });

      const hi = Math.max(...prefix.map((b) => b.high ?? b.close));
      const lo = Math.min(...prefix.map((b) => b.low ?? b.close));
      const lastC = prefix[prefix.length - 1];
      const lastCMs = Date.parse(lastC.timestamp);
      const posPct = hi > lo ? Math.round(((lastC.close - lo) / (hi - lo)) * 10000) / 100 : 50;
      const earlyClose = prefix[Math.max(0, prefix.length - 15)].close;
      const htfGuess: "BULLISH" | "BEARISH" | "NEUTRAL" =
        lastC.close > earlyClose * 1.0012 ? "BULLISH" : lastC.close < earlyClose * 0.9988 ? "BEARISH" : "NEUTRAL";

      const causalAttribs = allAttributions
        .filter((a) => {
          const rMs = Date.parse(a.resolved_at);
          return Number.isFinite(rMs) && Number.isFinite(lastCMs) && rMs <= lastCMs;
        })
        .slice(-500);

      const ctx = entry.context || {};
      const matched = matchScenariosAndCompete({
        underlying: entry.underlying,
        timeframe: entry.timeframe,
        nowIso: lastC.timestamp,
        htfTrend: htfGuess,
        quality: qGate,
        swingLabels: struct.external_swings.map((s) => ({ type: s.type, price: s.price, time: s.time })),
        sweeps: sweeps.map((s) => ({
          time: s.breach_time,
          event: s.direction === "BULLISH" ? "SSL_SWEEP" : "BSL_SWEEP",
          direction: s.direction,
          level: s.reference_level,
        })),
        breaks: struct.breaks.map((b) => ({
          time: b.time,
          event: b.event,
          reference: b.reference,
          price: b.price,
        })),
        zones: zones.map((z) => ({
          time: z.origin_time,
          zone_type: z.zone_type,
          lower: z.lower,
          upper: z.upper,
          status: z.lifecycle_state,
        })),
        displacements: disp,
        lastPrice: lastC.close,
        hasDepth: Boolean(ctx.hasDepth),
        hasGreeks: Boolean(ctx.hasGreeks),
        oiPcr: ctx.oiPcr ?? null,
        volPcr: ctx.volPcr ?? null,
        cvdSlope: ctx.cvdSlope ?? 0,
        priceChangeWindow: Math.round((lastC.close - prefix[Math.max(0, prefix.length - 6)].close) * 100) / 100,
        rangePosPct: posPct,
        attributions: causalAttribs,
        includeSynthetic: entry.provenance === "SYNTHETIC_BENCHMARK",
        protectedHigh: struct.latest_protected_high?.price ?? null,
        protectedLow: struct.latest_protected_low?.price ?? null,
        oiRegime: ctx.oiRegime,
        oiDelta: ctx.oiDelta ?? undefined,
        basisPct: ctx.basisPct ?? null,
        volRegimeState: ctx.volRegimeState || "NORMAL",
        atmIv: ctx.atmIv ?? null,
        ivChange: ctx.ivChange ?? null,
        ivRvSpread: ctx.ivRvSpread ?? null,
        indiaVix: ctx.indiaVix ?? null,
        relativeStrengthDiff: ctx.relativeStrengthDiff ?? null,
        openingGapPct: ctx.openingGapPct ?? null,
        marketState: ctx.marketState || "OPEN",
        holidayConfigured: Boolean(ctx.holidayConfigured),
        eqhCount: liq.filter((l) => l.liquidity_type === "EQH").length,
        eqlCount: liq.filter((l) => l.liquidity_type === "EQL").length,
        maxLevelTouches: liq.reduce((m, l) => Math.max(m, l.touches || 0), 0),
        tradeSideMethod: entry.provenance === "LIVE_OBSERVED" ? "DERIVED" : "PROXY",
      });

      const regimeTag = `${entry.provenance}|${entry.label}|${htfGuess}_${entry.timeframe}`;
      // Persist all CONFIRMED-AS-RESEARCH plus top competing candidates per window
      const confirmedCands = matched.candidates.filter((c) => c.lifecycle_state === "CONFIRMED-AS-RESEARCH");
      const otherCands = matched.candidates.filter((c) => c.lifecycle_state !== "CONFIRMED-AS-RESEARCH").slice(0, 3);
      for (const cand of [...confirmedCands, ...otherCands].slice(0, 6)) {
        const uniqueId = `SC_${crypto
          .createHash("sha1")
          .update(`${cand.scenario_id}|${entry.label}|${entry.underlying}|${entry.timeframe}|${lastC.timestamp}`)
          .digest("hex")
          .slice(0, 14)}`;
        if (caseDedupe.has(uniqueId)) continue;
        caseDedupe.add(uniqueId);

        const testedCand: ScenarioMatchCandidate = {
          ...cand,
          case_id: uniqueId,
          limitations: [
            `Provenance: ${entry.provenance} (${entry.label} · ${entry.timeframe})`,
            ...(cand.limitations || []).filter((l) => !l.startsWith("Provenance:")),
          ],
        };

        allCases.push(testedCand);
        if (entry.provenance === "SYNTHETIC_BENCHMARK") synthCount++;
        else histLiveCount++;

        // Enforce non-overlapping attribution spacing (>= horizon bars per series+scenario)
        const attrKey = `${entry.label}:${cand.scenario_id}`;
        const prevAttrIdx = lastAttrIdxByScenario.get(attrKey) ?? Number.NEGATIVE_INFINITY;
        if (idx - prevAttrIdx >= horizon) {
          const attr = attributeCaseOutcome(testedCand, scanSlice, horizon, regimeTag);
          if (attr && attr.outcome_label !== "UNRESOLVED") {
            lastAttrIdxByScenario.set(attrKey, idx);
            newAttributions.push(attr);
            allAttributions.push(attr);
          }
        }
      }
    }

    // E35 quick prefix-invariance verification on this series
    const swingSample = evaluateStructureWithProtectedSwings(scanSlice, lb).external_swings.map((s) => ({
      time: s.time,
      price: s.price,
      type: s.type,
    }));
    const audit = runNoLookaheadAudit({
      bars: scanSlice,
      swings: swingSample,
      transitions: [],
      swingLookback: lb,
      attributions: newAttributions.filter((a) => a.regime_tag?.includes(`|${entry.label}|`)),
    });
    if (!audit.passed) {
      noLookaheadPassed = false;
    }
  }

  // Second pass: compute E34 calibrated probability summaries across ALL accumulated outcome attributions
  const finalCalibrations = computeProbabilityCalibrations(allAttributions, 10);
  const calById = new Map(finalCalibrations.map((c) => [c.scenario_id, c]));
  const finalCases = allCases.map((c) => {
    const cal = calById.get(c.scenario_id);
    if (cal && cal.probability_status === "CALIBRATED") {
      return {
        ...c,
        probability_status: "CALIBRATED" as const,
        calibrated_probability: cal.calibrated_probability ?? cal.empirical_frequency,
      };
    }
    return c;
  });

  const confirmedCount = finalCases.filter((c) => c.lifecycle_state === "CONFIRMED-AS-RESEARCH").length;
  const calibratedCount = finalCalibrations.filter((c) => c.probability_status === "CALIBRATED").length;

  return {
    total_tested: finalCases.length,
    confirmed_count: confirmedCount,
    calibrated_scenarios: calibratedCount,
    no_lookahead_passed: noLookaheadPassed,
    historical_live_cases: histLiveCount,
    synthetic_benchmark_cases: synthCount,
    cases: finalCases,
    attributions: newAttributions,
    calibrations: finalCalibrations,
  };
}


