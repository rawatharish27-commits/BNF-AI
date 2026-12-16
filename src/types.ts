export type EngineStatus = "PASS" | "PARTIAL" | "NOT_CONFIGURED" | "NOT_RUN" | "FAILED";

export interface EngineEntry {
  id: string;
  engine: string;
  category?: "CORE_E00_E26" | "PROPOSED_E27_E36";
  status: EngineStatus;
  module: string;
  detail: string;
}

export interface EngineReport {
  generated_at: string;
  engine_count: number;
  counts: Record<EngineStatus, number>;
  engines: EngineEntry[];
  data_coverage: Record<string, unknown>;
  source_coverage: Record<string, number>;
}

export interface ResearchConfig {
  version: string;
  equal_level_tolerance: number;
  equal_level_min_touches: number;
  swing_lookback: number;
  fvg_min_gap: number;
  ob_lookback: number;
  ob_minimum_body: number;
  displacement_range_multiple: number;
  auction_bins: number;
  max_timestamp_skew_seconds: number;
  sweep_followup_bars: number;
  session_timezone: string;
  session_open: string;
  session_close: string;
  session_holidays: string[];
  opening_range_minutes: number;
  opening_range_start: string;
  session_calendar: string;
  session_holidays_file: string | null;
  event_calendar_file: string | null;
  classification_labels_file: string | null;
  underlying_map_file: string | null;
  classification_mode: string;
  source_field_map: string;
  threshold_profile: string;
  config_hash?: string;
}

export interface RawRow {
  row_number?: number;
  timestamp: string;
  receive_time?: string;
  instrument: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | string;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close: number;
  volume?: number | null;
  bid?: number | null;
  ask?: number | null;
  bid_size?: number | null;
  ask_size?: number | null;
  trade_price?: number | null;
  trade_size?: number | null;
  oi?: number | null;
  iv?: number | null;
  sequence?: string | number | null;
  underlying?: string;
  expiry?: string | null;
  strike?: number | null;
  option_type?: string | null;
  source?: string;
  raw_ref?: string;
  evidence?: string;
  event_id?: string;
  timezone?: string;
  method?: string;
  quality?: QualityState | string;
  schema_version?: string;
}

export interface ResearchEvent {
  event_id: string;
  event_type: string;
  payload: {
    section: string;
    data: Record<string, unknown>;
  };
}

export interface RiskSettings {
  capital: number | null;
  risk_percent: number;
  estimated_cost_per_lot: number | null;
  slippage_per_unit: number | null;
  quantity_sizing: "ENABLED" | "DISABLED";
}

export interface CredentialsMap {
  ANGEL_API_KEY: string;
  ANGEL_CLIENT_CODE: string;
  ANGEL_PIN: string;
  ANGEL_TOTP_SECRET: string;
  BNF_TELEGRAM_BOT_TOKEN: string;
  BNF_TELEGRAM_CHAT_ID: string;
}

export interface InstrumentMeta {
  token?: string;
  instrument: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY";
  underlying: string;
  expiry?: string;
  strike?: number;
  option_type?: "CE" | "PE";
  tick_size?: number | null;
  lot_size?: number | null;
}

export interface TokenGroup {
  exchangeType: number;
  tokens: string[];
  mode?: number;
}

export interface DepthLevel {
  price: number;
  quantity: number;
  orders?: number | null;
}

export interface DepthSnapshot {
  timestamp: string;
  receive_time?: string;
  instrument: string;
  asset_class?: string;
  expiry?: string;
  strike?: number;
  option_type?: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

export interface MarketSeries {
  id: string;
  asset_class: string;
  instrument: string;
  source: string;
  evidence: string;
  interval: string;
  points: RawRow[];
}

export type UnderlyingSymbol = "BANKNIFTY" | "NIFTY";
export type TimeframeKey = "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1D" | "1W";

export interface DecisionPillar {
  id: string;
  name: string;
  timeframe: string;
  bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  status: "CONFIRMED" | "PENDING" | "UNAVAILABLE" | "BLOCKED";
  summary: string;
}

export interface MultiTimeframeRow {
  timeframe: TimeframeKey;
  role: "EXECUTION" | "CORE_SETUP" | "HTF_CONFIRMATION";
  trend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  structure: string;
  last_close: number | null;
  change_pct: number | null;
  bars_count: number;
  last_bar_time: string | null;
  support_zone: string | null;
  resistance_zone: string | null;
}

export interface SignalRecord {
  signal_id: string;
  underlying: string;
  asset_class?: "FUTURES" | "OPTIONS" | "EQUITY";
  instrument: string;
  expiry?: string | null;
  direction: "BULLISH" | "BEARISH";
  timeframe: string;
  signal_time: string;
  entry: number;
  stop_loss: number;
  initial_stop_loss?: number | null;
  trailing_stop_active?: boolean;
  targets: number[];
  risk_points: number;
  reward_ratio: number;
  zone: string;
  depth_status: string;
  state: "ACTIVE" | "TARGET_1_HIT" | "TARGET_2_HIT" | "TARGET_3_HIT" | "SL_HIT" | "EXPIRED";
  outcome: "PENDING" | "TARGET_HIT" | "SL_HIT" | "EXPIRED";
  exit_price?: number | null;
  exit_time?: string | null;
  pnl_points?: number | null;
  telegram_status?: string;
  rationale?: string;
}

export interface SignalAnalytics {
  total_signals: number;
  active: number;
  closed: number;
  target_hits: number;
  t1_hits: number;
  t2_hits: number;
  t3_hits: number;
  sl_hits: number;
  win_rate_pct: number | null;
  net_points: number;
  avg_rr: number | null;
}

export interface CompiledDecision {
  generated_at: string;
  underlying: UnderlyingSymbol;
  verdict: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE";
  verdict_label: string;
  execution_mode: "LIVE_FUTURES_CONFIRMED" | "HISTORICAL_RESEARCH_ONLY" | "AWAITING_DATA" | "MARKET_CLOSED_RESEARCH";
  instrument: string | null;
  source_label: string;
  confidence_score: number;
  confirmed_pillars: number;
  total_pillars: number;
  consensus: {
    bullish: number;
    bearish: number;
    neutral: number;
    unavailable: number;
  };
  htf_trend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  entry_timeframe: string;
  multi_timeframe: MultiTimeframeRow[];
  trade_plan: {
    direction: "BULLISH" | "BEARISH" | null;
    entry: number | null;
    stop_loss: number | null;
    target_1: number | null;
    target_2: number | null;
    target_3: number | null;
    risk_points: number | null;
    reward_ratio: number | null;
    atr_buffer: number | null;
    quantity_status: string;
    lots: number | null;
  };
  pillars: DecisionPillar[];
  scenario_context?: {
    source_version: string;
    matched_count: number;
    confirmed_scenarios: Array<{
      scenario_id: string;
      name: string;
      direction: string;
      lifecycle_state: string;
      evidence_completeness: number;
      probability_status: "CALIBRATED" | "UNKNOWN";
      calibrated_probability: number | null;
      sample_size: number;
      wilson_ci_95: [number, number] | null;
    }>;
    competing_conflicts: Array<{
      scenario_id: string;
      name: string;
      direction: string;
      lifecycle_state: string;
      calibrated_probability: number | null;
      sample_size: number;
    }>;
    gate_adjustment: "BOOSTED" | "NEUTRAL" | "CONFLICT_BLOCKED" | "CONFLICT_WARNING";
    summary: string;
  };
  rationale: string;
  telegram_eligible: boolean;
}

// =====================================================================
// Blueprint Extensions: Evidence Taxonomy, Lifecycle, E27-E36, Paper Sim
// =====================================================================

export type EvidenceLabel = "OBSERVED" | "DERIVED" | "PROXY" | "HYPOTHESIS" | "UNKNOWN";

export type QualityState = "HEALTHY" | "DEGRADED" | "INVALID" | "UNKNOWN";

export type FeedLifecycleState =
  | "STARTING"
  | "CONNECTED"
  | "DEGRADED"
  | "DISCONNECTED"
  | "RECOVERING";

export type LiquidityLifecycleState =
  | "ACTIVE"
  | "INTERACTED"
  | "CONSUMED"
  | "EXPIRED"
  | "INVALID";

export type SweepLifecycleState =
  | "CANDIDATE"
  | "BREACH_OBSERVED"
  | "RECLAIM_OR_REJECTION"
  | "RESOLVED"
  | "FAILED"
  | "EXPIRED"
  | "UNRESOLVED";

export type ZoneLifecycleState =
  | "CREATED"
  | "ACTIVE"
  | "TESTED"
  | "PARTIAL_MITIGATION"
  | "FULL_MITIGATION"
  | "INVALIDATED"
  | "EXPIRED";

export type ResearchCaseLifecycleState =
  | "WATCH"
  | "OBSERVED"
  | "CONFIRMED-AS-RESEARCH"
  | "INVALIDATED"
  | "EXPIRED"
  | "DATA_WARNING";

export type AlertLifecycleState =
  | "PENDING"
  | "SENT"
  | "FAILED"
  | "RETRYING"
  | "SUPPRESSED_DUPLICATE";

export interface LifecycleTransitionRecord {
  transition_id: string;
  object_type: "FEED" | "QUALITY" | "LIQUIDITY" | "SWEEP" | "ZONE" | "RESEARCH_CASE" | "ALERT" | "SCENARIO";
  object_id: string;
  previous_state: string | null;
  next_state: string;
  reason: string;
  event_time: string;
  receive_time: string;
  detection_time?: string;
  recording_time?: string;
  confirmation_time?: string | null;
  evidence_ids: string[];
  code_version: string;
  config_version: string;
}

export interface EngineContractSpec {
  id: string;
  engine: string;
  category: "CORE_E00_E26" | "PROPOSED_E27_E36";
  implementation_priority: "P1" | "P2" | "P3" | "P4" | "P5" | "EXTENSION";
  purpose: string;
  inputs: string[];
  outputs: string[];
  dependencies: string[];
  state_model: string;
  failure_behaviour: string;
  evidence_class: EvidenceLabel;
}

export type ScenarioFamilyCode =
  | "TREND"
  | "LIQUIDITY"
  | "REVERSAL"
  | "CONTINUATION"
  | "RANGE_AUCTION"
  | "DISPLACEMENT"
  | "FLOW_POSITIONING"
  | "OPTIONS_VOLATILITY"
  | "INTERMARKET_SESSION"
  | "FAILURE_SPECIAL";

export interface ScenarioDefinition {
  scenario_id: string;
  semantic_version: string;
  name: string;
  family: ScenarioFamilyCode;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "CONFLICT";
  regime: string;
  prerequisites: string[];
  trigger_events: string[];
  confirmation_events: string[];
  contradiction_events: string[];
  required_data: string[];
  optional_data: string[];
  timeframe_scope: string[];
  instrument_scope: string[];
  evidence_labels: EvidenceLabel[];
  invalidation_conditions: string[];
  expiry_rule: string;
  outcome_window: string;
  status: "APPROVED" | "PROVISIONAL" | "VISUAL_RESEARCH_OBSERVATION" | "PENDING_DEFINITION";
  test_fixtures: string[];
  source_refs: string[];
  limitations: string[];
}

export interface EventRelationship {
  rel_id: string;
  from_event_id: string;
  to_event_id: string;
  from_type: string;
  to_type: string;
  dt_seconds: number;
  bars_apart: number;
  price_distance: number;
  price_distance_pct: number;
  timeframe: string;
  instrument: string;
  chronological_valid: boolean;
}

export interface ScenarioMatchCandidate {
  case_id: string;
  scenario_id: string;
  semantic_version: string;
  name: string;
  family: ScenarioFamilyCode;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "CONFLICT";
  lifecycle_state: "WATCH" | "OBSERVED" | "CANDIDATE" | "CONFIRMED-AS-RESEARCH" | "UNRESOLVED" | "INVALIDATED" | "EXPIRED" | "DATA_WARNING";
  supporting_evidence: Array<{ label: string; evidence_class: EvidenceLabel; event_id?: string; time?: string }>;
  contradictory_evidence: Array<{ label: string; evidence_class: EvidenceLabel; reason: string }>;
  missing_evidence: string[];
  evidence_completeness: number;
  confirmation_count: number;
  probability_status: "CALIBRATED" | "UNKNOWN";
  calibrated_probability: number | null;
  invalidation_ref: number | null;
  detected_at: string;
  limitations: string[];
}

export type ProvisionalReviewStatus = "PROVISIONAL" | "REVIEWED_APPROVED" | "REJECTED_NOISE";

export interface ProvisionalDiscoveryCandidate {
  candidate_id: string;
  version: string;
  pattern_fingerprint: string;
  event_sequence: string[];
  event_refs: string[];
  sample_count: number;
  baseline_frequency?: number | null;
  false_discovery_review?: string;
  review_status: ProvisionalReviewStatus;
  limitations: string[];
  first_seen: string;
  last_seen: string;
}

export interface RegimeTransitionRecord {
  transition_id: string;
  dimension: "TREND" | "RANGE" | "VOLATILITY" | "SESSION";
  from_regime: string | null;
  to_regime: string;
  timestamp: string;
  timeframe: string;
  evidence_class: EvidenceLabel;
  reason: string;
}

export interface OutcomeAttributionRecord {
  attribution_id: string;
  case_id: string;
  scenario_id: string;
  signal_time: string;
  outcome_window_bars: number;
  resolved_at: string;
  max_favorable_excursion: number;
  max_adverse_excursion: number;
  forward_return_pts: number;
  outcome_label: "FAVORABLE" | "ADVERSE" | "FLAT" | "UNRESOLVED";
  regime_tag?: string;
  evidence_class: "DERIVED";
}

export interface ProbabilityCalibrationSummary {
  scenario_id: string;
  sample_size: number;
  min_required_samples: number;
  probability_status: "CALIBRATED" | "UNKNOWN";
  empirical_frequency: number | null;
  uncertainty_interval_95: [number, number] | null;
  calibration_error: number | null;
  regime_coverage: string[];
  documented_horizon?: string;
  split_hit_rates?: { train: number | null; validation: number | null; test: number | null };
  note: string;
}

export interface NoLookaheadAuditResult {
  passed: boolean;
  checked_at: string;
  checks: Array<{
    check: string;
    passed: boolean;
    detail: string;
  }>;
  violations: string[];
}

export type ResearchExecutionVariant = "CLOSE_CONFIRMATION" | "RETEST_ZONE" | "ZONE_RESPONSE";

export interface PaperSimulationTrade {
  trade_id: string;
  underlying: UnderlyingSymbol;
  direction: "BULLISH" | "BEARISH";
  variant: ResearchExecutionVariant;
  signal_time: string;
  fill_time: string;
  exit_time: string;
  signal_price: number;
  reference_entry_price: number;
  simulated_fill_price: number;
  invalidation_ref: number;
  target_ref: number;
  opposing_liquidity_ref: number;
  next_structural_ref: number;
  htf_target_ref: number;
  target_selection_rule: string;
  expiry_context: string;
  exit_price: number;
  spread_cost: number;
  fee_cost: number;
  slippage_cost: number;
  gross_points: number;
  net_points: number;
  outcome: "TARGET" | "INVALIDATED" | "HORIZON_CLOSE";
  split: "TRAIN" | "VALIDATION" | "TEST";
}

export interface PaperSimulationVariantSummary {
  variant: ResearchExecutionVariant;
  sample_size: number;
  expectancy_pts: number;
  false_positives: number;
  max_drawdown_pts: number;
  win_rate_pct: number | null;
  test_expectancy_pts: number;
  calibration_status: "CALIBRATED" | "UNKNOWN";
}

export interface PaperSimulationReport {
  generated_at: string;
  underlying: UnderlyingSymbol;
  instrument?: string;
  asset_class?: string;
  timeframe: TimeframeKey;
  variant: ResearchExecutionVariant;
  expiry_context: string;
  assumptions: {
    spread_points: number;
    fee_points_roundtrip: number;
    slippage_points: number;
    latency_bars: number;
    horizon_bars: number;
    target_selection_rule: string;
    no_backfill_enforced: boolean;
  };
  splits: {
    train: { trades: number; expectancy_pts: number; win_rate_pct: number | null; max_drawdown_pts: number };
    validation: { trades: number; expectancy_pts: number; win_rate_pct: number | null; max_drawdown_pts: number };
    test: { trades: number; expectancy_pts: number; win_rate_pct: number | null; max_drawdown_pts: number };
  };
  sample_size: number;
  expectancy_pts: number;
  false_positives: number;
  max_drawdown_pts: number;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  coverage_pct: number;
  gap_events_count?: number;
  variant_comparison?: PaperSimulationVariantSummary[];
  trades: PaperSimulationTrade[];
  limitations: string[];
}

export interface QuarantinedRecord {
  quarantine_id: string;
  quarantined_at: string;
  asset_class: string;
  instrument: string;
  timestamp: string | null;
  reason: string;
  raw_ref: string;
}

export interface StreamCapabilityEntry {
  stream: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "DEPTH" | "GREEKS" | "INTERMARKET";
  available: boolean;
  evidence_class: EvidenceLabel;
  supported_fields: string[];
  unavailable_fields: string[];
  limitation: string;
}

export interface BarCompletenessRecord {
  timeframe: TimeframeKey;
  asset_class: "SPOT" | "FUTURES";
  total_bars: number;
  confirmed_closed_bars: number;
  forming_bars: number;
  last_confirmed_time: string | null;
  last_forming_time: string | null;
  source_event_range: { from: string | null; to: string | null };
  late_revisions: number;
}

export interface BarRevisionEvent {
  revision_id: string;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  bar_time: string;
  previous_close: number;
  revised_close: number;
  received_at: string;
  reason: string;
}

export interface LiquidityLevelObject {
  level_id: string;
  liquidity_type: "EQH" | "EQL" | "BSL" | "SSL" | "PDH" | "PDL" | "ORH" | "ORL";
  asset_class: "SPOT" | "FUTURES";
  price: number;
  source_bar_time: string;
  touches: number;
  state: LiquidityLifecycleState;
  evidence_class: EvidenceLabel;
}

export interface DepthResiliencySummary {
  state: "AVAILABLE" | "DISABLED_MISSING_DEPTH";
  snapshots_analyzed: number;
  replenishment_events: number;
  withdrawal_events: number;
  bid_additions?: number;
  bid_cancellations?: number;
  ask_additions?: number;
  ask_cancellations?: number;
  net_added_qty?: number;
  net_cancelled_qty?: number;
  persistence_ratio: number | null;
  top_bid_concentration: { price: number; qty: number } | null;
  top_ask_concentration: { price: number; qty: number } | null;
  limitation: string;
}

export interface MarketImpactRecord {
  window_start: string;
  window_end: string;
  bars_count: number;
  total_volume: number;
  price_change_pts: number;
  impact_per_1k_vol: number | null;
  causal_claim: false;
  method: "DERIVED_DESCRIPTIVE";
}

export interface BehaviourHypothesisRecord {
  hypothesis_id: string;
  hypothesis_type: "URGENCY" | "HESITATION" | "ABSORPTION_LIKE" | "FAILED_PROGRESSION" | "TRAPPED_POSITION";
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  observable_evidence: string[];
  boundary_note: string;
  evidence_class: "HYPOTHESIS";
  timestamp: string;
}

export interface OptionsRiskSummary {
  expiry: string | null;
  expiry_proximity_days: number | null;
  atm_strike: number | null;
  atm_breakeven_ce: number | null;
  atm_breakeven_pe: number | null;
  iv_crush_risk: "HIGH" | "MODERATE" | "LOW" | "UNKNOWN";
  gamma_delta_exposure: string;
  theta_decay_note: string;
  spread_liquidity_note: string;
}

export interface CandleAttributionRecord {
  attribution_id: string;
  label_type: string;
  label_value: string;
  source_candle_ids: string[];
  raw_ref: string;
  event_time: string;
  receive_time: string;
  detection_time: string;
  recording_time: string;
  confirmation_time: string | null;
  evidence_class: EvidenceLabel;
}

export interface AlertDeliveryRecord {
  alert_id: string;
  signal_id: string;
  channel: "TELEGRAM";
  state: AlertLifecycleState;
  created_at: string;
  detail: string;
}

export interface ReplayVersionComparisonResult {
  version_a: string;
  version_b: string;
  bars_count: number;
  zones_a: number;
  zones_b: number;
  sweeps_a: number;
  sweeps_b: number;
  diff_summary: string;
  limitations: string[];
}

export type TradeSideMethod = "SOURCE_PROVIDED" | "DERIVED" | "PROXY" | "UNKNOWN";

export interface StructureBreakRecord {
  event: "BULLISH_BOS" | "BEARISH_BOS" | "BULLISH_CHOCH" | "BEARISH_CHOCH";
  break_kind: "BOS" | "CHOCH";
  hierarchy: "EXTERNAL" | "INTERNAL";
  direction: "BULLISH" | "BEARISH";
  time: string;
  price: number;
  reference: number;
  reference_time?: string;
  reference_idx?: number;
  protected_ref: number | null;
  idx?: number;
  evidence: EvidenceLabel;
}

export interface ProtectedSwingRecord {
  kind: "PROTECTED_HIGH" | "PROTECTED_LOW";
  price: number;
  time: string;
  confirmed_by_event: string;
  status: "ACTIVE" | "BROKEN";
}

export interface FootprintLevelProxy {
  price_low: number;
  price_high: number;
  midpoint: number;
  buy_vol_proxy: number;
  sell_vol_proxy: number;
  delta_proxy: number;
  evidence_class: "PROXY" | "DERIVED";
}

export interface StackedImbalanceSummary {
  state: "BULLISH_STACKED" | "BEARISH_STACKED" | "NONE" | "DISABLED_MISSING_DEPTH";
  consecutive_levels: number;
  side: "BID" | "ASK" | "NONE";
  evidence_class: EvidenceLabel;
  detail: string;
}

export interface OrderFlowDivergenceSummary {
  state: "BULLISH_DIVERGENCE" | "BEARISH_DIVERGENCE" | "NONE" | "UNKNOWN";
  trade_side_method: TradeSideMethod;
  evidence_class: EvidenceLabel;
  detail: string;
}

export interface AuditLogRecord {
  audit_id: string;
  timestamp: string;
  engine_id: string;
  action: string;
  code_version: string;
  config_version: string;
  detail: string;
}

export interface ConstituentStockSnapshot {
  symbol: string;
  instrument: string;
  exchange: "NSE";
  starter_weight_bnf_pct: number;
  starter_weight_nifty_pct: number;
  weight_method: "STARTER_WEIGHT_APPROX";
  last_price: number | null;
  prev_close: number | null;
  day_change_pct: number | null;
  volume: number | null;
  bars_5m_count: number;
  bars_1d_count: number;
  last_bar_time: string | null;
  trend_bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  atr_5m?: number | null;
  active_scenario?: string | null;
  scenario_state?: string | null;
  signal_verdict?: "BUY" | "SELL" | "WAIT" | "WATCH" | "UNAVAILABLE";
  signal_plan?: {
    direction: "BULLISH" | "BEARISH";
    entry: number;
    stop_loss: number;
    target_1: number;
    target_2: number;
    target_3: number;
    risk_points: number;
    reward_ratio: number;
    shares: number;
    rationale: string;
  } | null;
  status: "OBSERVED" | "UNKNOWN";
}

export interface ConstituentBreadthSummary {
  available: boolean;
  total_tracked: number;
  advancing: number;
  declining: number;
  unchanged: number;
  unknown: number;
  weighted_bnf_score_pct: number | null;
  weighted_nifty_score_pct: number | null;
  evidence_class: EvidenceLabel;
  weight_note: string;
  stocks: ConstituentStockSnapshot[];
}

export interface DevelopingPocPoint {
  checkpoint_pct: number;
  bar_count: number;
  time: string;
  poc: number;
  vah: number | null;
  val: number | null;
}

export interface GapClassification {
  gap_type: "GAP_UP" | "GAP_DOWN" | "FLAT_OPEN" | "UNKNOWN";
  gap_pts: number | null;
  gap_pct: number | null;
  gap_filled: boolean | null;
  prev_close: number | null;
  session_open: number | null;
  evidence_class: EvidenceLabel;
}

export interface VolatilitySkewPoint {
  strike: number;
  ce_iv: number | null;
  pe_iv: number | null;
  skew_diff: number | null;
}

export interface SavedBacktestRun {
  run_id: string;
  created_at: string;
  underlying: string;
  asset_class: string;
  instrument: string;
  timeframe: TimeframeKey;
  variant: ResearchExecutionVariant;
  sample_size: number;
  expectancy_pts: number;
  win_rate_pct: number | null;
  max_drawdown_pts: number;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  report: PaperSimulationReport;
}

export interface MarketConditionSeed {
  condition_id: string;
  family: ScenarioFamilyCode | string;
  scenario_id: string;
  title: string;
  regime: string;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "CONFLICT";
  source: "SYNTHETIC_BENCHMARK" | "HISTORICAL_ARCHIVE";
  timeframe: TimeframeKey;
  summary: string;
  expected_outcome: string;
  tags: string[];
  bars: RawRow[];
  evaluation: {
    swings_count: number;
    sweeps_count: number;
    breaks_count: number;
    zones_count: number;
    paper_trades: number;
    paper_expectancy_pts: number;
    last_break: string | null;
    last_sweep: string | null;
  };
  created_at: string;
}
