export type EngineStatus = "PASS" | "PARTIAL" | "NOT_CONFIGURED" | "NOT_RUN" | "FAILED";

export type EngineExecutionState = "IMPLEMENTED" | "PARTIAL" | "BLOCKED" | "UNKNOWN" | "NOT_CONFIGURED";
export type EngineCategory = "CORE_E00_E26" | "IMPLEMENTED_EXTENSION_E27_E36";

export interface EngineEntry {
  id: string;
  engine: string;
  category?: EngineCategory;
  status: EngineStatus;
  module: string;
  detail: string;
  registration_state: EngineCategory | "REGISTERED";
  execution_state: EngineExecutionState;
  input_availability: "AVAILABLE" | "PARTIAL" | "MISSING";
  input_freshness: "LIVE_FRESH" | "LIVE_STALE" | "HISTORICAL_RESEARCH" | "UNAVAILABLE" | "UNKNOWN";
  dependencies: string[];
  output_availability: "AVAILABLE" | "PARTIAL" | "NONE";
  error_or_blocker: string | null;
  last_successful_execution: string | null;
  source_and_config_version: string;
  execution_count?: number;
  failure_count?: number;
  executed?: boolean;
  cache_hits?: number;
  retry_count?: number;
  last_duration_ms?: number | null;
  last_outcome?: "EXECUTED" | "CACHE_HIT" | "SKIPPED_NO_DATA" | "FAILED" | "NOT_EXECUTED";
  last_invocation_id?: string | null;
  last_instrument_id?: string | null;
}

export interface EngineAssetCoverageSummary {
  asset_universe?: "INDEX" | "NIFTY_500" | "MCX_COMMODITY";
  asset_cohort?: CalibrationCohort;
  registered_instruments?: number;
  instruments_configured?: number;
  active_feeds?: number;
  instruments_with_live?: number;
  historical_series?: number;
  instruments_with_history?: number;
  fresh_quotes_count?: number;
  engines_executed?: number;
  engines_partial_or_unknown?: number;
  coverage_status?: "AVAILABLE" | "PARTIAL" | "UNAVAILABLE";
  status?: EngineExecutionState;
  note?: string;
}

export interface EngineReport {
  generated_at: string;
  engine_count: number;
  registered_engines_count?: number;
  executed_engines_count?: number;
  unexecuted_engines_count?: number;
  failed_engines_count?: number;
  counts: Record<EngineStatus, number>;
  execution_counts?: Record<EngineExecutionState, number> & {
    core_total?: number;
    extension_total?: number;
  };
  engines: EngineEntry[];
  data_coverage: Record<string, unknown>;
  source_coverage: Record<string, number>;
  asset_coverage?: {
    index: EngineAssetCoverageSummary;
    nifty_500: EngineAssetCoverageSummary;
    mcx_commodity: EngineAssetCoverageSummary;
  };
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
  storage_policy?: StoragePolicyConfig;
  nifty500_universe_file?: string | null;
  mcx_contracts_file?: string | null;
  mcx_holidays_file?: string | null;
}

export interface RawRow {
  row_number?: number;
  timestamp: string;
  exchange_time?: string | null;
  receive_time?: string;
  detection_time?: string;
  recording_time?: string;
  confirmation_time?: string;
  instrument: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" | string;
  exchange?: string;
  token?: string;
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
  exchange_sequence?: string | number | null;
  local_sequence?: number | null;
  underlying?: string;
  expiry?: string | null;
  strike?: number | null;
  option_type?: string | null;
  source?: string;
  source_mode?: "WEBSOCKET_LIVE" | "REST_SNAPSHOT" | "HISTORICAL_BACKFILL" | string;
  connection_generation?: string | null;
  process_time?: string;
  persist_time?: string | null;
  rejection_reason?: string | null;
  raw_ref?: string;
  evidence?: string;
  event_id?: string;
  timezone?: string;
  method?: string;
  quality?: QualityState | string;
  schema_version?: string;
  bar_status?: "CONFIRMED" | "PARTIAL";
  revised_from_late_tick?: boolean;
}

export interface MarketObservation {
  observationId: string;
  instrumentId: string;
  source: string;
  sourceMode: "WEBSOCKET_LIVE" | "REST_SNAPSHOT" | "HISTORICAL_BACKFILL" | string;
  eventTime: string | null;
  receiveTime: string;
  processTime: string;
  persistTime: string | null;
  sequence: number | null;
  connectionGeneration: string | null;
  timeframe: string | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  volume: number | null;
  qualityStatus: string;
  provenance: string;
  rejectionReason: string | null;
}

export interface ObservationLatencyMetrics {
  receive_delay_ms: number | null;
  receive_delay_status: "MEASURED" | "UNKNOWN";
  processing_delay_ms: number | null;
  processing_delay_status: "MEASURED" | "UNKNOWN";
  persistence_delay_ms: number | null;
  persistence_delay_status: "MEASURED" | "UNKNOWN";
}

export interface ObservationValidationChecks {
  instrument_identity_valid: boolean;
  source_allowed: boolean;
  event_timestamp_valid: boolean;
  receive_timestamp_valid: boolean;
  event_receive_delay_acceptable: boolean;
  duplicate: boolean;
  sequence_gap: boolean;
  price_finite_and_positive: boolean;
  ohlc_consistency: boolean;
  volume_validity: boolean;
  candle_completeness: boolean;
  source_mode_known: boolean;
  contract_expiry_valid: boolean;
}

export interface ObservationValidationReport {
  observation_id: string;
  instrument_id: string;
  valid: boolean;
  quality_state: "HEALTHY" | "DEGRADED" | "SUSPECT" | "INVALID" | "REJECTED";
  checks: ObservationValidationChecks;
  latency: ObservationLatencyMetrics;
  reasons: string[];
  evaluated_at: string;
}

export interface AssetFreshnessPolicy {
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
  live_open_stale_seconds: number;
  live_pre_open_stale_seconds: number;
  closed_max_age_hours: number;
  requires_depth_sync: boolean;
  description: string;
}

export interface TimeframeFreshnessPolicy {
  timeframe: TimeframeKey;
  max_age_seconds_during_session: number;
  grace_period_seconds: number;
}

export interface SessionAwareFreshnessResult {
  instrument_id: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
  exchange: "NSE" | "NFO" | "MCX" | "BSE" | "BFO" | string;
  session_state: "OPEN" | "PRE_OPEN" | "CLOSED_AFTER_HOURS" | "CLOSED_WEEKEND" | "CLOSED_HOLIDAY";
  age_seconds: number | null;
  max_allowed_stale_seconds: number;
  freshness: "LIVE_FRESH" | "LIVE_STALE" | "SESSION_CLOSED_VALID" | "HISTORICAL_RESEARCH" | "UNAVAILABLE";
  data_quality_status: "HEALTHY" | "DEGRADED" | "INVALID" | "UNKNOWN";
  policy_basis: string;
  evaluated_at: string;
}

export interface CrossFeedDependencyReport {
  target_underlying: string;
  evaluated_at: string;
  overall_decision_quality: "HEALTHY" | "DEGRADED" | "BLOCKED";
  feeds: Record<
    string,
    {
      instrument: string;
      asset_class: string;
      freshness: string;
      data_quality: string;
      required_for_decision: boolean;
      reasons: string[];
    }
  >;
  stale_dependencies: string[];
  blocked_reasons: string[];
  decision_affected: boolean;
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

export type SharedRiskSizingStatus =
  | "SIZED"
  | "DISABLED_SETTINGS_INCOMPLETE"
  | "DISABLED_LOT_SIZE_UNAVAILABLE"
  | "DISABLED_INVALID_PRICE_GEOMETRY"
  | "DISABLED_INVALID_COST_BASIS"
  | "RISK_LIMIT_TOO_SMALL";

export interface SharedRiskSizingResult {
  status: SharedRiskSizingStatus;
  asset_class: "EQUITY" | "FUTURES" | "OPTIONS";
  quantity: number | null;
  lots: number | null;
  units: number | null;
  lot_size: number | null;
  risk_budget: number | null;
  per_unit_price_risk: number | null;
  gross_risk_amount: number | null;
  estimated_cost_amount: number | null;
  estimated_net_risk_amount: number | null;
  per_lot_gross_risk: number | null;
  per_lot_estimated_net_risk: number | null;
}

export type SignalEligibilityStatus =
  | "PAPER_SIMULATION_ELIGIBLE"
  | "RESEARCH_SIGNAL"
  | "NOT_ELIGIBLE";

export type PerInstrumentFreshnessState =
  | "LIVE_FRESH"
  | "LIVE_STALE"
  | "SESSION_CLOSED_VALID"
  | "HISTORICAL_RESEARCH"
  | "UNAVAILABLE";

export interface SignalStopTransition {
  timestamp: string;
  from_sl: number;
  to_sl: number;
  reason: string;
  price?: number;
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
  exchange?: string;
  segment?: string;
  instrument: string;
  symbol?: string;
  trading_symbol?: string;
  instrument_type?: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
  underlying: string;
  expiry?: string;
  strike?: number;
  option_type?: "CE" | "PE";
  tick_size?: number | null;
  lot_size?: number | null;
  contract_multiplier?: number | null;
  price_unit?: string | null;
  commodity_category?: McxCommodityCategory | null;
  trading_session?: string | null;
  master_version?: string;
  source_provenance?: string;
}

export interface InstrumentIdentity {
  exchange: string;
  segment: string;
  assetClass: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
  underlying: string;
  symbol: string;
  tradingSymbol: string;
  token: string;
  instrumentType: string;
  expiry: string | null;
  strike: number | null;
  optionType: "CE" | "PE" | null;
  tickSize: number | null;
  lotSize: number | null;
  masterVersion: string;
  canonicalInstrument?: string;
  sourceProvenance?: string;
}

export interface InstrumentDuplicateFinding {
  kind: "DUPLICATE_TOKEN" | "DUPLICATE_SYMBOL" | "TOKEN_SYMBOL_CONFLICT";
  key_a: string;
  key_b: string;
  token: string;
  instrument_a: string;
  instrument_b: string;
  detail: string;
}

export interface InstrumentMasterVersionRecord {
  master_version: string;
  source_provenance: string;
  source_ref: string | null;
  contract_count: number;
  duplicate_count: number;
  rejected_count: number;
  created_at: string;
  checksum: string;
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
export type TimeframeKey = "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1D" | "1W" | "1M";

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
  last_break?: string;
  last_close: number | null;
  change_pct: number | null;
  bars_count: number;
  last_bar_time: string | null;
  bar_age_seconds?: number | null;
  freshness?: "LIVE_FRESH" | "LIVE_STALE" | "HISTORICAL_RESEARCH" | "UNAVAILABLE";
  htf_conflict_with_ltf?: boolean;
  bar_status?: "CONFIRMED" | "PARTIAL";
  support_zone: string | null;
  resistance_zone: string | null;
}

export interface SignalRecord {
  signal_id: string;
  underlying: string;
  asset_class?: "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
  instrument: string;
  expiry?: string | null;
  direction: "BULLISH" | "BEARISH";
  timeframe: string;
  signal_time: string;
  entry: number;
  research_reference_price?: number | null;
  simulated_fill_price?: number | null;
  stop_loss: number;
  initial_stop_loss?: number | null;
  expected_stop_price?: number | null;
  trailing_stop_active?: boolean;
  stop_transitions?: SignalStopTransition[];
  processed_lifecycle_events?: string[];
  targets: number[];
  risk_points: number;
  reward_ratio: number;
  zone: string;
  depth_status: string;
  lot_size?: number | null;
  quantity?: number | null;
  state:
    | "ACTIVE"
    | "TARGET_1_HIT"
    | "TARGET_2_HIT"
    | "TARGET_3_HIT"
    | "SL_HIT"
    | "INITIAL_SL_HIT"
    | "TRAILED_STOP_HIT"
    | "GAP_EXIT"
    | "EXPIRED";
  outcome:
    | "PENDING"
    | "TARGET_HIT"
    | "SL_HIT"
    | "INITIAL_SL_HIT"
    | "TRAILED_STOP_HIT"
    | "GAP_EXIT"
    | "EXPIRED";
  exit_classification?: "TARGET_HIT" | "INITIAL_SL_HIT" | "TRAILED_STOP_HIT" | "GAP_EXIT" | "EXPIRED" | null;
  exit_reason?: string | null;
  exit_price?: number | null;
  exit_time?: string | null;
  exit_quote_time?: string | null;
  exit_quote_price?: number | null;
  slippage_points?: number | null;
  pnl_points?: number | null;
  gross_pnl_points?: number | null;
  estimated_cost_points?: number | null;
  net_pnl_points?: number | null;
  gross_pnl_inr?: number | null;
  estimated_cost_inr?: number | null;
  net_pnl_inr?: number | null;
  unrealized_pnl_points?: number | null;
  signal_eligibility?: SignalEligibilityStatus;
  eligibility_reasons?: string[];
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
  initial_sl_hits?: number;
  trailed_stop_hits?: number;
  gap_exits?: number;
  expired_count?: number;
  win_rate_pct: number | null;
  net_points: number;
  realized_gross_points?: number;
  realized_net_points?: number;
  total_estimated_cost_points?: number;
  unrealized_mtm_points?: number;
  avg_rr: number | null;
}

export interface DecisionReconciliation {
  legacy_verdict: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE";
  legacy_direction: "BULLISH" | "BEARISH" | null;
  adaptive_status: AdaptiveDecisionStatus;
  adaptive_primary_scenario: AdaptiveScenarioId | null;
  adaptive_primary_direction: "BULLISH" | "BEARISH" | "NEUTRAL" | null;
  adaptive_threshold_profile_id: string;
  reconciliation_state:
    | "ALIGNED"
    | "CONFLICTING_DIRECTION"
    | "ADAPTIVE_WAIT_OR_BLOCKED"
    | "LEGACY_WAIT_ADAPTIVE_ACTIVE"
    | "BOTH_WAIT";
  aligned: boolean;
  reconciled_verdict: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE";
  conflict_notes: string[];
}

export interface CompiledDecision {
  generated_at: string;
  underlying: UnderlyingSymbol;
  verdict: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE";
  verdict_label: string;
  execution_mode: "LIVE_FUTURES_CONFIRMED" | "HISTORICAL_RESEARCH_ONLY" | "AWAITING_DATA" | "MARKET_CLOSED_RESEARCH";
  instrument: string | null;
  selected_asset?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY";
  selected_instrument?: string | null;
  spot_instrument?: string | null;
  futures_instrument?: string | null;
  futures_expiry?: string | null;
  futures_contract_status?: "VALID" | "EXPIRED" | "UNAVAILABLE";
  selection_reason?: string;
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
    lot_size?: number | null;
    quantity?: number | null;
    gross_risk_amount?: number | null;
    estimated_net_risk_amount?: number | null;
    estimated_cost_amount?: number | null;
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
  signal_eligibility?: SignalEligibilityStatus;
  eligibility_reasons?: string[];
  expiry_day_gamma_warning?: string | null;
  correlated_exposure_warnings?: string[];
  rationale: string;
  telegram_eligible: boolean;
  adaptive_decision?: AdaptiveDecisionReport;
  decision_reconciliation?: DecisionReconciliation;
  legacy_decision?: {
    verdict: "BUY" | "SELL" | "WAIT" | "UNAVAILABLE";
    direction: "BULLISH" | "BEARISH" | null;
    confirmed_pillars: number;
    confidence_score: number;
    rationale: string;
  };
  canonical_source?: "ADAPTIVE_MULTI_SCENARIO_ENGINE";
  active_scenario?: {
    scenario_id: string;
    name: string;
    direction: "BULLISH" | "BEARISH" | "NEUTRAL";
    status: AdaptiveDecisionStatus;
    evidence_score: number;
    policy_summary?: string | null;
  } | null;
  snapshot_meta?: {
    snapshot_version: string;
    snapshot_generated_at: string;
    canonical_verdict: string;
    canonical_direction: string | null;
    canonical_status: string;
    canonical_scenario_id: string | null;
    last_bar_time?: string | null;
    mode_tag?: string;
    freshness?: string;
  };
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
  | "SUPPRESSED_DUPLICATE"
  | "BLOCKED_VALIDATOR";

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
  category: EngineCategory;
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
  instrument?: string;
  calibration_cohort?: CalibrationCohort;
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

export type CalibrationStage =
  | "UNKNOWN"
  | "INSUFFICIENT_SAMPLE"
  | "SAMPLE_THRESHOLD_MET"
  | "VALIDATION_COMPLETE"
  | "OOS_EVALUATED"
  | "PROVISIONALLY_CALIBRATED"
  | "SUFFICIENT_OOS_EVIDENCE";

export interface ProbabilityCalibrationSummary {
  scenario_id: string;
  sample_size: number;
  min_required_samples: number;
  probability_status: "CALIBRATED" | "UNKNOWN";
  calibration_stage?: CalibrationStage;
  empirical_frequency: number | null;
  calibrated_probability?: number | null;
  oos_validated?: boolean;
  uncertainty_interval_95: [number, number] | null;
  calibration_error: number | null;
  regime_coverage: string[];
  documented_horizon?: string;
  split_hit_rates?: { train: number | null; validation: number | null; test: number | null };
  split_counts?: { train: number; validation: number; test: number };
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

export interface PaperSimulationTargetCandidate {
  label: string;
  price: number | null;
  rr: number | null;
  accepted: boolean;
  rejection_reason?: "MISSING_LEVEL" | "WRONG_SIDE" | "BELOW_MIN_RR" | "NOT_NEAREST";
}

export interface PaperSimulationSplitSummary {
  trades: number;
  split_status?: "OK" | "NO_SAMPLE";
  expectancy_pts: number | null;
  win_rate_pct: number | null;
  profit_factor?: number | null;
  max_drawdown_pts: number | null;
}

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
  target_selection_reason?: string;
  candidate_targets?: PaperSimulationTargetCandidate[];
  rejected_targets?: PaperSimulationTargetCandidate[];
  expiry_context: string;
  exit_price: number;
  spread_cost: number;
  fee_cost: number;
  slippage_cost: number;
  cost_pct_of_entry?: number | null;
  gross_points: number;
  net_points: number;
  outcome: "TARGET" | "INVALIDATED" | "HORIZON_CLOSE";
  exit_reason?: "TARGET" | "INVALIDATED" | "HORIZON_CLOSE" | "GAP_EXIT";
  gap_exit?: boolean;
  split: "TRAIN" | "VALIDATION" | "TEST";
  scenario_id?: string;
  intrabar_ambiguous?: boolean;
}

export interface PaperSimulationVariantSummary {
  variant: ResearchExecutionVariant;
  sample_size: number;
  expectancy_pts: number;
  false_positives: number;
  max_drawdown_pts: number;
  win_rate_pct: number | null;
  test_expectancy_pts: number | null;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  calibration_stage?: CalibrationStage;
}

export interface PaperSimulationReport {
  generated_at: string;
  underlying: UnderlyingSymbol;
  instrument?: string;
  asset_class?: string;
  calibration_cohort?: CalibrationCohort;
  timeframe: TimeframeKey;
  variant: ResearchExecutionVariant;
  expiry_context: string;
  assumptions: {
    spread_points: number;
    fee_points_roundtrip: number;
    slippage_points: number;
    latency_bars: number;
    horizon_bars: number;
    embargo_bars?: number;
    target_selection_rule: string;
    no_backfill_enforced: boolean;
    intrabar_tie_breaker?: "CONSERVATIVE_SL_FIRST";
  };
  cost_model?: {
    version: string;
    provenance: "MODEL_ESTIMATED" | "USER_CONFIGURED" | "BROKER_OBSERVED";
    unit_basis: "POINTS";
    lot_size: number | null;
    future_price_leakage_removed: true;
    avg_cost_points_per_trade: number;
    estimated_inr_per_lot?: number | null;
  };
  splits: {
    train: PaperSimulationSplitSummary;
    validation: PaperSimulationSplitSummary;
    test: PaperSimulationSplitSummary;
  };
  sample_size: number;
  expectancy_pts: number;
  win_rate_pct?: number | null;
  profit_factor?: number | null;
  false_positives: number;
  max_drawdown_pts: number;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  calibration_stage?: CalibrationStage;
  coverage_pct: number;
  coverage_funnel?: {
    total_bars: number;
    valid_bars: number;
    eligible_bars: number;
    signals_detected: number;
    signals_accepted: number;
    signals_rejected: number;
    embargo_excluded_signals: number;
    unique_bars_covered: number;
  };
  outcome_breakdown?: {
    target_hits: number;
    invalidated: number;
    horizon_close: number;
    gap_exits: number;
    unresolved_excluded: number;
    denominator_trades: number;
  };
  quarantined_bars_count?: number;
  quarantine_reasons?: Record<string, number>;
  out_of_order_bars_detected?: number;
  gap_candles_detected?: number;
  rejected_snapshots_count?: number;
  unsorted_snapshots_reordered?: number;
  snapshot_rejections?: Record<string, number>;
  embargo_excluded_signals?: number;
  gap_events_count?: number;
  ambiguous_bars_count?: number;
  intrabar_tie_breaker?: "CONSERVATIVE_SL_FIRST";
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
  asset_class: "SPOT" | "FUTURES" | "EQUITY" | "OPTIONS" | "COMMODITY";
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

export type OptionSpreadQuality = "TIGHT" | "MODERATE" | "WIDE" | "INVALID_CROSSED" | "UNAVAILABLE";

export type OptionLiquidityStatus =
  | "LIQUID"
  | "THIN_PREMIUM"
  | "ILLIQUID_ZERO_VOL_OI"
  | "ILLIQUID_WIDE_SPREAD"
  | "UNKNOWN";

export type OptionExpiryStatus =
  | "MATCHED_NEAREST"
  | "MISMATCH_NEAREST"
  | "EXPIRED"
  | "MISSING_EXPIRY";

export type OptionProvenanceTag = "BROKER_OBSERVED" | "SYNTHETIC" | "UNVERIFIED" | "UNKNOWN";

export interface OptionsChainValidationSummary {
  underlying: UnderlyingSymbol;
  nearest_expiry: string | null;
  total_quotes_seen: number;
  valid_contracts_count: number;
  rejected_contracts_count: number;
  rejected_contracts: Array<{ instrument: string; reason: string }>;
  token_missing_count: number;
  expiry_missing_count: number;
  expiry_mismatch_count: number;
  expired_count: number;
  fresh_quotes_count: number;
  stale_quotes_count: number;
  unavailable_quotes_count: number;
  bid_ask_available_count: number;
  wide_or_crossed_spread_count: number;
  liquid_contracts_count: number;
  oi_observed_count: number;
  volume_observed_count: number;
  greeks_source: string | null;
  greeks_timestamp: string | null;
  greeks_age_seconds: number | null;
  greeks_fresh: boolean;
  greeks_underlying_matched: boolean;
  greeks_expiry_matched: boolean;
  iv_available_count: number;
  lot_size_available: boolean;
  lot_size: number | null;
  warnings: string[];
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
  lot_size?: number | null;
  lot_size_available?: boolean;
  cost_basis_status?: "CONFIGURED" | "LOT_SIZE_UNAVAILABLE";
  validation_summary?: OptionsChainValidationSummary;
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
  alert_category?: "RESEARCH_EVENT" | "SCENARIO_TRANSITION" | "PAPER_LIFECYCLE" | "SYSTEM_HEALTH";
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
  quote_freshness?: PerInstrumentFreshnessState;
  research_mode?: "LIVE" | "HISTORICAL" | "UNAVAILABLE";
  quote_timestamp?: string | null;
  quote_age_seconds?: number | null;
  signal_eligibility?: SignalEligibilityStatus;
  eligibility_reasons?: string[];
  qualifying_evidence?: Array<{
    type: string;
    direction: "BULLISH" | "BEARISH";
    timeframe: string;
    time: string;
    price?: number;
  }>;
  contradictory_evidence?: Array<{
    type: string;
    direction: "BULLISH" | "BEARISH";
    timeframe: string;
    time: string;
    reason: string;
  }>;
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
    quantity_status?: SharedRiskSizingStatus;
    gross_risk_amount?: number | null;
    estimated_net_risk_amount?: number | null;
    estimated_cost_amount?: number | null;
    evidence_timestamp?: string | null;
    evidence_timeframe?: string;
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

// =====================================================================
// Phase 1: Data Contract & Scoped Field Quality Layer
// =====================================================================

export type FieldQualityStatus =
  | "AVAILABLE"
  | "UNKNOWN"
  | "STALE"
  | "INVALID"
  | "NOT_SUPPORTED";

export interface FieldQualityEntry {
  field: string;
  status: FieldQualityStatus;
  value_present: boolean;
  age_seconds: number | null;
  reason: string;
  evidence_class: EvidenceLabel;
}

export interface DataQualityIssue {
  code: string;
  severity: "ERROR" | "WARNING";
  scope: "REQUIRED" | "OPTIONAL";
  instrument: string;
  timeframe?: TimeframeKey;
  detail: string;
}

export interface ScopedDataContract {
  instrument: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | string;
  timeframe: TimeframeKey | "TICK";
  evaluated_at: string;
  overall_status: FieldQualityStatus;
  mode: "LIVE" | "HISTORICAL" | "UNKNOWN";
  stale_after_seconds: number;
  age_seconds: number | null;
  bars_count: number;
  ohlc_valid: boolean;
  timestamps_monotonic: boolean;
  duplicates_count: number;
  missing_required_fields: string[];
  optional_degraded_fields: string[];
  fields: Record<string, FieldQualityEntry>;
  issues: DataQualityIssue[];
}

// =====================================================================
// Phase 2: Adaptive Multi-Label Market Regime Detection
// =====================================================================

export type MarketRegimeTag =
  | "TRENDING_UP"
  | "TRENDING_DOWN"
  | "RANGE_BOUND"
  | "HIGH_VOLATILITY"
  | "LOW_VOLATILITY"
  | "VOLATILITY_EXPANSION"
  | "VOLATILITY_COMPRESSION"
  | "GAP_UP"
  | "GAP_DOWN"
  | "BREAKOUT"
  | "BREAKDOWN"
  | "FAILED_BREAKOUT"
  | "FAILED_BREAKDOWN"
  | "REVERSAL_TRANSITION"
  | "UNKNOWN_REGIME";

export type MarketRegimeTransitionState = "STABLE" | "TRANSITIONING" | "MIXED" | "UNKNOWN";

export interface RegimeDetectionThresholds {
  atr_fast_window: number;
  atr_slow_window: number;
  expansion_ratio: number;
  compression_ratio: number;
  high_vol_percentile: number;
  low_vol_percentile: number;
  trend_efficiency_min: number;
  range_efficiency_max: number;
  gap_min_pct: number;
  gap_min_atr_mult: number;
  swing_lookback: number;
  breakout_buffer_atr: number;
}

export interface MarketRegimeFeatureSnapshot {
  bars_analyzed: number;
  atr_fast: number | null;
  atr_slow: number | null;
  atr_ratio: number | null;
  realized_vol_pct: number | null;
  volatility_percentile: number | null;
  trend_efficiency: number | null;
  directional_slope_atr: number | null;
  range_width_atr: number | null;
  range_position_pct: number | null;
  gap_points: number | null;
  gap_pct: number | null;
  vwap_distance_pct: number | null;
  poc_distance_pct: number | null;
  india_vix: number | null;
  oi_regime: string | null;
  latest_structure_break: string | null;
}

export interface MarketRegimeState {
  evaluated_at: string;
  as_of_bar_time: string | null;
  instrument: string;
  timeframe: TimeframeKey;
  primary_regime: MarketRegimeTag;
  secondary_regimes: MarketRegimeTag[];
  all_regimes: MarketRegimeTag[];
  confidence: number;
  is_mixed: boolean;
  transition_state: MarketRegimeTransitionState;
  evidence_class: EvidenceLabel;
  feature_snapshot: MarketRegimeFeatureSnapshot;
  thresholds_used: RegimeDetectionThresholds;
  reasons: string[];
  missing_features: string[];
}

// =====================================================================
// Phases 3-8: Reusable Evidence Modules, S01-S15 Evaluators, Scoped Blockers,
//             Ranking Decision Engine, Threshold Profiles & Signal Contract
// =====================================================================

export type AdaptiveScenarioId =
  | "S01"
  | "S02"
  | "S03"
  | "S04"
  | "S05"
  | "S06"
  | "S07"
  | "S08"
  | "S09"
  | "S10"
  | "S11"
  | "S12"
  | "S13"
  | "S14"
  | "S15";

export type AdaptiveScenarioName =
  | "BULLISH_REVERSAL"
  | "BEARISH_REVERSAL"
  | "BULLISH_CONTINUATION"
  | "BEARISH_CONTINUATION"
  | "RANGE_ROTATION"
  | "RANGE_BREAKOUT"
  | "RANGE_BREAKDOWN"
  | "FAILED_BULLISH_BREAKOUT"
  | "FAILED_BEARISH_BREAKDOWN"
  | "VOLATILITY_EXPANSION"
  | "VOLATILITY_COMPRESSION"
  | "GAP_CONTINUATION"
  | "GAP_REVERSAL"
  | "AUCTION_FAILURE"
  | "NO_CLEAR_SCENARIO";

export type EvidenceModuleId = "P1" | "P2" | "P3" | "P4" | "P5" | "P6";

export interface EvidenceModuleOutput {
  id: EvidenceModuleId;
  name: string;
  status: FieldQualityStatus;
  value: Record<string, unknown>;
  score: number;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN";
  source: string;
  timestamp: string | null;
  evaluation_timestamp?: string;
  evidence_timestamp?: string | null;
  timeframe: string;
  methodology: string;
  confidence: number;
  reasons: string[];
  contradictory_evidence: string[];
  missing_dependencies: string[];
  missing_data_reason: string | null;
  data_quality: FieldQualityStatus;
  applicable_scenarios: AdaptiveScenarioId[];
  provenance?: {
    source: string;
    asset_class: string;
    timeframe: string;
    mode_tag: string;
  };
}

export type BlockerCategory =
  | "DATA_INTEGRITY_BLOCK"
  | "SCENARIO_PREREQUISITE_FAILURE"
  | "EVIDENCE_WARNING";

export interface ScopedBlockerEntry {
  scenario_id: AdaptiveScenarioId | "GLOBAL_DATA_SCOPE";
  blocker_type: BlockerCategory;
  exact_reason: string;
  affected_data: string[];
  affected_timeframe: string;
  timestamp: string;
  recovery_condition: string;
}

export type AdaptiveDecisionStatus =
  | "CONFIRMED_AS_RESEARCH"
  | "CANDIDATE"
  | "WATCH"
  | "CONFLICTED"
  | "INVALIDATED"
  | "EXPIRED"
  | "DATA_WARNING"
  | "BLOCKED"
  | "NO_VALID_SIGNAL";

export interface AdaptiveScenarioEvaluation {
  scenario_id: AdaptiveScenarioId;
  name: AdaptiveScenarioName;
  category: "REVERSAL" | "CONTINUATION" | "RANGE" | "BREAKOUT" | "VOLATILITY" | "GAP" | "AUCTION" | "NONE";
  status: AdaptiveDecisionStatus;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  evidence_score: number;
  ranking_score: number;
  calibrated_probability_if_validated: number | null;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  sample_size: number;
  prerequisites_met: string[];
  missing_prerequisites: string[];
  confirmations: string[];
  missing_optional_evidence: string[];
  contradictions: string[];
  invalidation_level: number | null;
  invalidation_condition: string;
  expiry_condition: string;
  blockers: ScopedBlockerEntry[];
  warnings: ScopedBlockerEntry[];
  explanation: string;
  linked_blueprint_ids: string[];
  regime_compatibility_score: number;
  threshold_profile_id?: string;
  policy_result?: {
    policy_version: string;
    threshold_required: number;
    effective_threshold: number;
    groups_applicable: number;
    groups_passed: number;
    groups_contradicted: number;
    missing_groups_count?: number;
    missing_groups?: string[];
    contradicted_groups?: string[];
    not_applicable_groups?: string[];
    no_trade_reason?: string | null;
    mandatory_met: boolean;
    p6_integrity_passed: boolean;
    passed: boolean;
    summary: string;
  };
  regime_only?: boolean;
}

export type MarketSessionPhase = "PRE_OPEN" | "OPENING_RANGE" | "MID_SESSION" | "CLOSING_HOUR" | "CLOSED";

export interface ThresholdProfile {
  profile_id: string;
  profile_version: string;
  instrument: string;
  timeframe: TimeframeKey;
  volatility_regime: "LOW" | "NORMAL" | "HIGH" | "ANY";
  market_regime: MarketRegimeTag | "ANY";
  session_phase: MarketSessionPhase | "ANY";
  scenario_id: AdaptiveScenarioId | "ANY";
  displacement_atr_mult: number;
  min_confirm_score: number;
  min_candidate_score: number;
  min_watch_score: number;
  gap_min_pct: number;
  rr_min: number;
  conflict_delta_threshold: number;
  expiry_bars: number;
  calibration_source: "DEFAULT" | "WALK_FORWARD_VALIDATED";
  validation_note: string;
}

export interface AdaptiveSignalContract {
  signal_id: string;
  instrument: string;
  exchange: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | string;
  timeframe: TimeframeKey;
  detected_regime: MarketRegimeTag;
  secondary_regimes: MarketRegimeTag[];
  scenario_id: AdaptiveScenarioId;
  scenario_name: AdaptiveScenarioName;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  status: AdaptiveDecisionStatus;
  evidence_score: number;
  calibrated_probability_if_validated: number | null;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  source_data_quality: FieldQualityStatus;
  confirmed_evidence: string[];
  missing_evidence: string[];
  contradictory_evidence: string[];
  entry_reference_price: number | null;
  entry_price_note: string;
  simulated_fill_price: number | null;
  invalidation_reference: number | null;
  invalidation_condition: string;
  target_reference_levels_if_supported: number[];
  scenario_expiry: string;
  timestamp: string;
  engine_version: string;
  configuration_version: string;
  threshold_profile_id: string;
  risk_reward_ratio?: number | null;
  rr_min_threshold?: number;
  explanation: string;
  blockers: ScopedBlockerEntry[];
  warnings: ScopedBlockerEntry[];
}

export interface DataIntegrityGovernanceState {
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  mode: "LIVE" | "HISTORICAL" | "UNKNOWN";
  live_freshness_state: "LIVE_FRESH" | "LIVE_STALE" | "HISTORICAL_RESEARCH" | "UNKNOWN";
  overall_contract_status: FieldQualityStatus;
  hard_data_block: boolean;
  global_block_reasons: string[];
  optional_degraded_fields: string[];
  instrument_isolated: true;
}

export interface EvidenceModuleGovernanceSpec {
  id: EvidenceModuleId;
  name: string;
  universal_gate: false;
  required_for_ohlc_integrity: boolean;
  graceful_degradation_policy: string;
  applicable_scenarios: AdaptiveScenarioId[];
}

export interface ScenarioGovernanceSpec {
  scenario_id: AdaptiveScenarioId;
  name: AdaptiveScenarioName;
  category: AdaptiveScenarioEvaluation["category"];
  required_modules: EvidenceModuleId[];
  optional_modules: EvidenceModuleId[];
  prerequisite_summary: string;
  invalidation_policy: string;
  expiry_policy: string;
  calibration_key_policy: "SCENARIO_ISOLATED" | "LINKED_BLUEPRINT_LEGACY";
  linked_blueprint_ids: string[];
}

export interface LifecycleGovernanceSpec {
  status_precedence: AdaptiveDecisionStatus[];
  requires_prerequisites_before_confirmation: true;
  invalidated_blocks_ranking: true;
  data_integrity_blocks_only_affected_instrument: true;
  live_stale_separable_from_historical_research: true;
}

export interface ScoreSeparationAudit {
  evidence_score_isolated_from_calibration: boolean;
  ranking_score_distinct_from_evidence: boolean;
  calibrated_probability_guarded_below_min_samples: boolean;
  min_required_samples: number;
  max_evidence_score_observed: number;
  max_ranking_score_observed: number;
  violations: string[];
}

export interface ConflictGovernanceState {
  universal_sequential_gate_disabled: true;
  competing_hypotheses_preserved: true;
  conflict_detected: boolean;
  conflict_delta_threshold: number;
  bull_leader: { scenario_id: AdaptiveScenarioId; ranking_score: number; status: AdaptiveDecisionStatus } | null;
  bear_leader: { scenario_id: AdaptiveScenarioId; ranking_score: number; status: AdaptiveDecisionStatus } | null;
  resolution_mode: "PRESERVED_CONFLICT" | "SINGLE_LEADER" | "DATA_BLOCKED" | "ABSTAIN_S15";
}

export interface CalibrationGovernanceContract {
  min_required_samples: number;
  small_sample_status: "UNKNOWN";
  small_sample_probability: null;
  calibration_isolation_mode: "SCENARIO_ISOLATED" | "LINKED_BLUEPRINT_LEGACY";
  calibrated_scenarios_count: number;
  unknown_scenarios_count: number;
}

export interface ReplayEvaluationGovernanceContract {
  causal_prefix_required: true;
  htf_causality_required: true;
  walk_forward_splits: ["TRAIN", "VALIDATION", "TEST"];
  no_single_aggregate_masking: true;
  selection_split_policy: "VALIDATION_ONLY";
}

export interface DecisionGovernanceReport {
  governance_version: string;
  data_integrity: DataIntegrityGovernanceState;
  evidence_modules_policy: {
    universal_gate_active: false;
    modules: Array<{
      id: EvidenceModuleId;
      status: FieldQualityStatus;
      direction: EvidenceModuleOutput["direction"];
      score: number;
      degraded: boolean;
    }>;
  };
  scenario_independence: {
    evaluated_count: number;
    blocked_by_integrity: number;
    blocked_by_prerequisites: number;
    active_count: number;
    invalidated_or_expired_count: number;
    parallel_evaluation_enforced: true;
  };
  threshold_governance: {
    base_profile_id: string;
    scenario_profiles_count: number;
    calibration_source: ThresholdProfile["calibration_source"];
  };
  conflict_governance: ConflictGovernanceState;
  lifecycle_policy: LifecycleGovernanceSpec;
  score_separation: ScoreSeparationAudit;
  calibration_contract: CalibrationGovernanceContract;
  replay_contract: ReplayEvaluationGovernanceContract;
}

export interface AdaptiveDecisionReport {
  generated_at: string;
  underlying: UnderlyingSymbol;
  instrument: string;
  exchange: string;
  asset_class: string;
  timeframe: TimeframeKey;
  engine_version: string;
  configuration_version: string;
  threshold_profile: ThresholdProfile;
  market_regime: MarketRegimeState;
  overall_status: AdaptiveDecisionStatus;
  primary_signal: AdaptiveSignalContract | null;
  competing_signals: AdaptiveSignalContract[];
  ranked_scenarios: AdaptiveScenarioEvaluation[];
  active_scenarios: AdaptiveScenarioEvaluation[];
  blocked_scenarios: AdaptiveScenarioEvaluation[];
  invalidated_scenarios: AdaptiveScenarioEvaluation[];
  evidence_modules: EvidenceModuleOutput[];
  blockers: ScopedBlockerEntry[];
  warnings: ScopedBlockerEntry[];
  conflicts: Array<{
    bull_scenario_id: AdaptiveScenarioId;
    bear_scenario_id: AdaptiveScenarioId;
    bull_score: number;
    bear_score: number;
    summary: string;
  }>;
  data_contract: ScopedDataContract;
  explanation: string;
  governance?: DecisionGovernanceReport;
  psychology_intelligence?: PsychologyIntelligenceReport;
  decision_trace?: DecisionPipelineStageTrace[];
  research_decision?: ResearchDecisionContract;
  validated_trade_plan?: ValidatedTradePlan | null;
}

export interface AdaptiveSplitMetrics {
  trades: number;
  split_status?: "OK" | "NO_SAMPLE";
  wins: number;
  net_points: number | null;
  expectancy_pts: number | null;
  win_rate_pct: number | null;
}

export interface AdaptiveScenarioMetrics {
  scenario_id: AdaptiveScenarioId;
  name: AdaptiveScenarioName;
  instrument: string;
  evaluated_bars: number;
  detections: number;
  coverage_pct: number;
  true_positives: number;
  false_positives: number;
  false_negatives: number;
  precision: number | null;
  recall: number | null;
  false_positive_rate: number | null;
  false_negative_rate: number | null;
  signal_frequency_pct: number;
  invalidation_count: number;
  invalidation_rate: number | null;
  avg_time_to_detection_bars: number | null;
  brier_score: number | null;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  calibration_stage?: CalibrationStage;
  paper_expectancy_pts: number | null;
  splits: {
    train: AdaptiveSplitMetrics;
    validation: AdaptiveSplitMetrics;
    test: AdaptiveSplitMetrics;
  };
}

export interface AdaptiveRegimeMetrics {
  regime: MarketRegimeTag;
  instrument: string;
  bars_observed: number;
  coverage_pct: number;
  detections: number;
  true_positives: number;
  false_positives: number;
  precision: number | null;
  false_positive_rate: number | null;
  invalidation_rate: number | null;
  brier_score: number | null;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  calibration_stage?: CalibrationStage;
  paper_expectancy_pts: number | null;
  test_expectancy_pts: number | null;
}

export interface ReplaySensitivityScenario {
  profile_id: string;
  label: string;
  spread_points: number;
  slippage_points: number;
  fee_points_roundtrip: number;
  latency_bars: number;
  trades: number;
  expectancy_pts: number;
  max_drawdown_pts: number;
  win_rate_pct: number | null;
}

export interface ReplayBenchmarkEntry {
  benchmark_id: "BUY_AND_HOLD" | "SHORT_AND_HOLD" | "FLAT_CASH";
  label: string;
  bars_span: number;
  gross_points: number;
  net_points: number;
  max_drawdown_pts: number;
  strategy_total_net_points: number;
  excess_strategy_net_points: number | null;
}

export interface ReplayCausalChecks {
  bar_prefix_causal: true;
  htf_future_filtered_count: number;
  embargo_bars?: number;
  embargo_excluded_signals?: number;
  quarantined_bars_count?: number;
  train_val_test_splits: {
    train_bars: number;
    validation_bars: number;
    test_bars: number;
  };
}

export interface AdaptiveReplayReport {
  generated_at: string;
  underlying: UnderlyingSymbol;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  engine_version: string;
  config_version: string;
  bars_evaluated: number;
  warmup_bars: number;
  horizon_bars: number;
  latency_bars: number;
  deterministic: boolean;
  pass_a_hash: string;
  pass_b_hash: string;
  lookahead_violations: number;
  no_single_aggregate_accuracy_hiding_poor_regimes: true;
  cost_assumptions: {
    spread_points: number;
    slippage_points: number;
    fee_points_roundtrip: number;
  };
  per_scenario_metrics: AdaptiveScenarioMetrics[];
  per_regime_metrics: AdaptiveRegimeMetrics[];
  paper_simulation_oos: PaperSimulationReport;
  adaptive_oos_simulation?: PaperSimulationReport & {
    scenarios_traded: AdaptiveScenarioId[];
    blocked_bars_count: number;
  };
  regime_warnings: string[];
  sensitivity_matrix?: ReplaySensitivityScenario[];
  benchmark_comparison?: ReplayBenchmarkEntry[];
  causal_checks?: ReplayCausalChecks;
}

// ===== Phase 1: Spot/Futures Price Reconciliation & Daily vs Intraday Context =====
export interface UnderlyingPriceReconciliation {
  underlying: string;
  evaluated_at: string;
  spot_instrument: string;
  futures_instrument: string | null;
  spot_ltp: number | null;
  futures_ltp: number | null;
  next_futures_ltp: number | null;
  futures_contract_id: string | null;
  futures_expiry: string | null;
  spot_timestamp: string | null;
  futures_timestamp: string | null;
  spot_exchange_timestamp: string | null;
  futures_exchange_timestamp: string | null;
  spot_receive_timestamp: string | null;
  futures_receive_timestamp: string | null;
  timestamp_skew_seconds: number | null;
  max_allowed_skew_seconds: number;
  skew_exceeded: boolean;
  basis: number | null;
  basis_pct: number | null;
  calendar_spread: number | null;
  basis_status: "VALID" | "UNKNOWN";
  basis_classification?: "LIVE_BASIS" | "HISTORICAL_BASIS" | "STALE_BASIS" | "INVALID_BASIS" | "UNKNOWN_BASIS";
  reconciliation_status: "RECONCILED" | "SKEW_EXCEEDED" | "MISMATCH" | "STALE" | "UNKNOWN";
  reconciliation_reason: string;
  spot_freshness: PerInstrumentFreshnessState;
  futures_freshness: PerInstrumentFreshnessState;
  quote_freshness: PerInstrumentFreshnessState;
  source_quality: "HEALTHY" | "DEGRADED" | "INVALID" | "UNKNOWN";
  stale_or_mismatch_reasons: string[];
}

export interface InstrumentFreshnessReport {
  instrument_id: string;
  last_exchange_timestamp: string | null;
  last_receive_timestamp: string | null;
  last_valid_tick: string | null;
  last_persisted_tick: string | null;
  age_ms: number | null;
  source_status: "LIVE_WS" | "LIVE_REST" | "HISTORICAL" | "UNAVAILABLE";
  data_quality_status: "HEALTHY" | "DEGRADED" | "INVALID" | "UNKNOWN";
  freshness: PerInstrumentFreshnessState;
  session_state?: "OPEN" | "PRE_OPEN" | "CLOSED_AFTER_HOURS" | "CLOSED_WEEKEND" | "CLOSED_HOLIDAY";
  max_allowed_stale_seconds?: number;
  policy_basis?: string;
  latency?: ObservationLatencyMetrics;
}

export interface DailyVsIntradayContext {
  underlying: string;
  prev_session_close: number | null;
  current_session_spot_ltp: number | null;
  daily_return_pct: number | null;
  daily_candle_status: "COMPLETED" | "FORMING" | "UNKNOWN";
  daily_direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  intraday_spot_structure: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  intraday_futures_structure: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  selected_asset_structure: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  combined_label: string;
  cross_timeframe_conflict: boolean;
  spot_futures_intraday_conflict?: boolean;
  conflict_detail: string | null;
  daily_source_asset?: "SPOT" | "FUTURES" | "UNKNOWN";
  daily_instrument?: string | null;
  daily_last_bar_time?: string | null;
  daily_completed_bar_time?: string | null;
  intraday_source_asset?: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" | "UNKNOWN";
  intraday_instrument?: string | null;
  intraday_last_bar_time?: string | null;
  intraday_skew_seconds?: number | null;
  missing_data_reasons?: string[];
  htf_context: Record<"15m" | "30m" | "1h" | "4h" | "1D" | "1W", {
    trend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
    bars_count: number;
    last_bar_time: string | null;
  }> & Partial<Record<"1M", {
    trend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
    bars_count: number;
    last_bar_time: string | null;
  }>>;
}

// ===== Phase 2: Tick-by-Tick Ingestion & Storage Policy =====
export interface TickTelemetryCounters {
  received_packets: number;
  decoded_packets: number;
  recognized_instrument_packets: number;
  valid_price_ticks: number;
  valid_ticks: number;
  accepted_ticks: number;
  rejected_ticks: number;
  duplicate_ticks: number;
  out_of_order_ticks: number;
  persistence_attempted: number;
  persisted_ticks: number;
  persisted_raw_ticks: number;
  failed_writes: number;
  reconnect_count: number;
  sampled_records: number;
  dropped_records: number;
  sequence_gaps_detected: number;
  raw_packets_captured: number;
  last_packet_at: string | null;
  last_valid_tick_time: string | null;
  last_accepted_at: string | null;
  last_persisted_tick_time: string | null;
  last_rejected_at?: string | null;
}

export interface StoragePolicyConfig {
  spot_fut_raw_tick_ms: number;
  options_raw_tick_ms: number;
  equity_raw_tick_ms: number;
  commodity_raw_tick_ms: number;
  depth_save_ms: number;
  persist_every_raw_tick_audit: boolean;
  raw_events_memory_cap: number;
  live_series_max_points: number;
}

export interface TickRejectionRecord {
  rejection_id: string;
  timestamp: string;
  received_at?: string;
  exchange: string | null;
  symbol_token: string;
  token?: string | null;
  instrument: string | null;
  reason: string;
  classification: "INVALID" | "UNKNOWN" | "OUT_OF_ORDER" | "DUPLICATE" | "UNRECOGNIZED";
  exchange_timestamp_raw: number | string | null;
  raw_exchange_ts?: number | null;
  raw_price?: number | null;
  quality_state?: string;
  local_sequence: number;
}

// ===== Phase 3: NIFTY 500 Complete Market Universe =====
export interface Nifty500MemberRecord {
  index_id: "NIFTY_500" | string;
  nse_symbol: string;
  instrument: string;
  exchange_token: string | null;
  company_name: string;
  isin: string | null;
  sector: string;
  industry: string;
  index_weight: number | null;
  weight_source: "OFFICIAL" | "PROXY" | "UNKNOWN";
  membership_effective_date: string;
  addition_date: string | null;
  removal_date: string | null;
  instrument_status: "ACTIVE" | "REMOVED" | "SUSPENDED";
  source: string;
  source_timestamp: string;
}

export interface Nifty500StockCoverageSnapshot {
  nse_symbol: string;
  instrument: string;
  exchange_token: string | null;
  company_name: string;
  sector: string;
  industry: string;
  index_weight: number | null;
  weight_source: "OFFICIAL" | "PROXY" | "UNKNOWN";
  instrument_status: "ACTIVE" | "REMOVED" | "SUSPENDED";
  ltp: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prev_close: number | null;
  change_pct: number | null;
  volume: number | null;
  oi: number | null;
  bid: number | null;
  ask: number | null;
  depth_available: boolean;
  quote_freshness: PerInstrumentFreshnessState;
  last_event_timestamp: string | null;
  history_available: boolean;
  history_timeframes: TimeframeKey[];
  feed_quality: "HEALTHY" | "DEGRADED" | "INVALID" | "UNKNOWN";
  structure_bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  liquidity_note: string | null;
  new_52w_or_session_high: boolean;
  new_52w_or_session_low: boolean;
}

export interface Nifty500SectorBreadth {
  sector: string;
  total_members: number;
  observed_members: number;
  unknown_members: number;
  advances: number;
  declines: number;
  unchanged: number;
  weighted_breadth_pct: number | null;
  unweighted_breadth_pct: number | null;
  avg_change_pct: number | null;
  sector_contribution_pct: number | null;
  relative_strength_vs_universe: number | null;
  weight_source: "OFFICIAL" | "PROXY" | "UNKNOWN";
}

export interface Nifty500UniverseValidation {
  official_source_verified: boolean;
  duplicate_symbols_count: number;
  duplicate_symbols: string[];
  invalid_weights_count: number;
  total_weight_sum: number | null;
  weight_sum_valid: boolean;
  stale_constituent_file: boolean;
  source_timestamp: string | null;
  imported_at: string | null;
  effective_date: string | null;
  checksum_sha256: string | null;
  warnings: string[];
}

export interface Nifty500UniverseBreadthReport {
  generated_at: string;
  index_id: string;
  universe_version: string;
  source: string;
  weight_source: "OFFICIAL" | "PROXY" | "MIXED" | "UNKNOWN";
  weighted_breadth_label: string;
  weight_disclosure: string;
  configured_members: number;
  total_members: number;
  active_members: number;
  resolved_tokens: number;
  missing_tokens: number;
  live_fresh_count: number;
  historical_count: number;
  stale_count: number;
  evaluated_count: number;
  unknown_count: number;
  advances: number;
  declines: number;
  unchanged: number;
  weighted_breadth_pct: number | null;
  unweighted_breadth_pct: number | null;
  volume_participation_pct: number | null;
  volatility_distribution: {
    low_vol_count: number;
    normal_vol_count: number;
    high_vol_count: number;
    unknown_count: number;
  };
  new_highs: number;
  new_lows: number;
  sectors: Nifty500SectorBreadth[];
  subscription_coverage: SubscriptionCoverageSummary;
  validation?: Nifty500UniverseValidation;
}

export interface SubscriptionCoverageSummary {
  generated_at: string;
  broker_session_active: boolean;
  ws_connected: boolean;
  tier1_core_subscribed: number;
  tier2_priority_subscribed: number;
  tier3_universe_subscribed: number;
  total_subscribed_tokens: number;
  unresolved_tokens_count: number;
  missing_symbols_sample: string[];
  backfill_queue_depth: number;
  backfill_completed_count: number;
  backfill_failed_count: number;
  rate_limit_throttle_events: number;
  depth_entitlement_claimed: boolean;
  note: string;
}

// ===== Phase 4: MCX Commodity Market Integration =====
export type McxCommodityCategory = "BULLION" | "ENERGY" | "BASE_METALS" | "OTHER";

export type McxSessionPhase =
  | "PRE_OPEN"
  | "MORNING_IST"
  | "US_OVERLAP_IST"
  | "LATE_EVENING_IST"
  | "SPECIAL_SESSION"
  | "HOLIDAY"
  | "CLOSED"
  | "UNKNOWN";

export type McxCalendarStatus = "CONFIGURED" | "STALE" | "MISSING" | "INVALID";
export type McxContractStatus = "ACTIVE" | "EXPIRED" | "UNRESOLVED" | "STALE_MASTER" | "UNKNOWN";

export interface McxCalendarHoliday {
  date: string;
  name?: string;
  morning_closed?: boolean;
  evening_closed?: boolean;
  full_day?: boolean;
}

export interface McxSpecialSession {
  date: string;
  name?: string;
  open: string;
  close: string;
}

export interface McxCalendarEvaluation {
  session_phase: McxSessionPhase;
  calendar_status: McxCalendarStatus;
  calendar_source: string;
  calendar_valid_from: string | null;
  calendar_valid_until: string | null;
  holiday_name: string | null;
  special_session_name: string | null;
  is_tradable_session: boolean;
  note: string;
}

export interface McxContractMeta {
  exchange: "MCX";
  symbol: string;
  base_commodity: string;
  instrument: string;
  token: string | null;
  commodity_category: McxCommodityCategory;
  expiry: string | null;
  contract_multiplier: number;
  lot_size: number;
  tick_size: number;
  price_unit: string;
  trading_session: string;
  settlement_meta: string | null;
  source: string;
  effective_date: string;
  is_next_expiry?: boolean;
}

export interface McxCommodityAnalyticsSnapshot {
  instrument: string;
  base_commodity: string;
  category: McxCommodityCategory;
  exchange: "MCX";
  token: string | null;
  expiry: string | null;
  contract_multiplier: number;
  lot_size: number;
  tick_size: number;
  price_unit: string;
  trading_session: string;
  session_phase: McxSessionPhase;
  calendar_status: McxCalendarStatus;
  calendar_source: string;
  holiday_name: string | null;
  special_session_name: string | null;
  contract_status: McxContractStatus;
  is_expired: boolean;
  is_tradable_contract: boolean;
  contract_master_stale: boolean;
  ltp: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prev_close: number | null;
  volume: number | null;
  oi: number | null;
  oi_delta: number | null;
  bid: number | null;
  ask: number | null;
  depth_available: boolean;
  quote_freshness: PerInstrumentFreshnessState;
  last_event_timestamp: string | null;
  history_bars_count: number;
  feed_quality: "HEALTHY" | "DEGRADED" | "INVALID" | "UNKNOWN";
  structure_bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  swings_count: number;
  breaks: Array<Record<string, unknown>>;
  sweeps: Array<Record<string, unknown>>;
  fvg_zones_count: number;
  ob_zones_count: number;
  atr: number | null;
  realized_vol_pct: number | null;
  vwap: number | null;
  poc: number | null;
  calendar_spread_next: number | null;
  rollover_days_remaining: number | null;
  threshold_profile_note: string;
}

export interface McxCrossCommodityContext {
  generated_at: string;
  note: string;
  relationships: Array<{
    pair: string;
    metric_label: string;
    value: number | null;
    status: "OBSERVED_CORRELATION" | "HYPOTHESIS" | "UNKNOWN";
    causal_claim: false;
    detail: string;
  }>;
}

export interface McxMarketReport {
  generated_at: string;
  exchange: "MCX";
  separate_coverage_note: string;
  session_phase: McxSessionPhase;
  calendar_status: McxCalendarStatus;
  calendar_source: string;
  holiday_name: string | null;
  special_session_name: string | null;
  calendar_note: string;
  total_contracts: number;
  resolved_tokens: number;
  active_contracts_count: number;
  expired_contracts_count: number;
  unresolved_contracts_count: number;
  live_fresh_count: number;
  historical_count: number;
  unknown_count: number;
  categories: Record<McxCommodityCategory, number>;
  contracts: McxCommodityAnalyticsSnapshot[];
  cross_market_context: McxCrossCommodityContext;
}

export type CalibrationCohort = "INDEX" | "NIFTY_500_EQUITY" | "MCX_COMMODITY";

// ===== Granular WebSocket Feed State Machine (Task 1.3) =====
export type WsLifecycleState =
  | "DISCONNECTED"
  | "CONNECTING"
  | "AUTHENTICATED"
  | "SUBSCRIBING"
  | "SUBSCRIBED"
  | "FIRST_VALID_TICK"
  | "LIVE_CONFIRMED"
  | "AUTH_FAILED"
  | "SUBSCRIPTION_FAILED"
  | "STALE"
  | "RECONNECTING"
  | "DEGRADED"
  | "UNKNOWN";

export interface WsLifecycleTransition {
  from: WsLifecycleState;
  to: WsLifecycleState;
  reason: string;
  timestamp: string;
}

export interface SubscriptionConfirmationRecord {
  confirmation_id: string;
  correlation_id: string;
  connection_generation: string;
  modes: number[];
  exchange_tokens_count: number;
  requested_at: string;
  confirmed_at: string | null;
  status: "PENDING" | "CONFIRMED" | "FAILED";
  detail: string;
}

export interface WsLifecycleSnapshot {
  state: WsLifecycleState;
  auth_state: "UNAUTHENTICATED" | "AUTHENTICATED" | "AUTH_FAILED";
  subscription_state: "IDLE" | "SUBSCRIBING" | "SUBSCRIBED" | "SUBSCRIPTION_FAILED";
  connection_generation: string;
  authenticated: boolean;
  subscribing: boolean;
  subscribed: boolean;
  first_valid_tick_at: string | null;
  live_confirmed_at: string | null;
  last_rest_snapshot_at: string | null;
  reason: string;
  updated_at: string;
  reconnect_attempts: number;
  resubscribe_count: number;
  transitions_count: number;
  recent_transitions: WsLifecycleTransition[];
  subscription_confirmations: SubscriptionConfirmationRecord[];
}

export type RestLifecycleState =
  | "IDLE"
  | "AUTHENTICATING"
  | "READY"
  | "REQUESTING"
  | "NO_VALID_QUOTE"
  | "RATE_LIMITED"
  | "DEGRADED"
  | "AUTH_FAILED";

export interface RestLifecycleTransition {
  from: RestLifecycleState;
  to: RestLifecycleState;
  reason: string;
  timestamp: string;
}

export interface RestLifecycleSnapshot {
  state: RestLifecycleState;
  authenticated: boolean;
  last_operation: string | null;
  last_success_at: string | null;
  last_no_valid_quote_at: string | null;
  last_error: string | null;
  requests_total: number;
  requests_ok: number;
  requests_failed: number;
  no_valid_quote_count: number;
  updated_at: string;
  recent_transitions: RestLifecycleTransition[];
}

export interface RawPacketCaptureRecord {
  capture_id: string;
  connection_generation: string;
  receive_time: string;
  is_binary: boolean;
  byte_length: number;
  raw_hex_preview: string;
  decode_status: "DECODED" | "DECODE_FAILED" | "CONTROL_FRAME";
  decode_error: string | null;
}

export interface IngestionGapRecord {
  gap_id: string;
  instrument: string;
  exchange: string;
  connection_generation: string;
  prev_sequence: number;
  current_sequence: number;
  missing_count: number;
  detected_at: string;
  recovered: boolean;
  backfill_source: string | null;
  verified_complete: boolean;
}

export interface BackfillCompletenessResult {
  instrument: string;
  interval: string;
  source: string;
  source_mode: "HISTORICAL_BACKFILL";
  expected_intervals: number;
  present_intervals: number;
  missing_timestamps: string[];
  complete: boolean;
  recovered_gaps: number;
  checked_at: string;
}

// ===== Phase 12 Ledger & Audit Persistence Types =====
export interface Nifty500MembershipHistoryRecord {
  event_id: string;
  index_id: string;
  nse_symbol: string;
  action: "INITIAL" | "ADDED" | "REMOVED" | "UPDATED";
  effective_date: string;
  source: string;
  recorded_at: string;
}

export interface SectorIndexWeightRecord {
  sector: string;
  index_id: string;
  member_count: number;
  total_weight: number | null;
  weight_source: "OFFICIAL" | "PROXY" | "UNKNOWN";
  updated_at: string;
}

export interface CommoditySessionMetadataRecord {
  commodity: string;
  trading_session: string;
  morning_open: string;
  evening_close: string;
  timezone: string;
  updated_at: string;
}

export interface CrossAssetSyncAuditRecord {
  sync_id: string;
  underlying: string;
  evaluated_at: string;
  spot_ltp: number | null;
  futures_ltp: number | null;
  skew_seconds: number | null;
  basis: number | null;
  basis_status: string;
  source_quality: string;
  payload: Record<string, unknown>;
}

export interface FeedEntitlementRecord {
  feed_name: string;
  status: "IMPLEMENTED" | "AVAILABLE" | "PARTIAL" | "NOT_CONFIGURED" | "NOT_IMPLEMENTED" | "UNKNOWN";
  source: string;
  entitlement_note: string;
  updated_at: string;
}

export interface EngineExecutionLedgerRecord {
  ledger_id: string;
  recorded_at: string;
  engine_id: string;
  asset_universe: string;
  execution_state: string;
  execution_count: number;
  failure_count: number;
  error_or_blocker: string;
  instrument_id?: string;
  asset_class?: string;
  timeframe?: string;
  invocation_id?: string;
  input_event_ids?: string[];
  output_event_ids?: string[];
  start_time?: string;
  end_time?: string;
  duration_ms?: number | null;
  cache_hit?: boolean;
  retry_count?: number;
  executed?: boolean;
  dependency_status?: string;
  configuration_version?: string;
  code_version?: string;
}

export interface TelegramRegressionRecord {
  case_id: string;
  recorded_at: string;
  instrument: string;
  expected_status: string;
  actual_status: string;
  passed: boolean;
  detail: string;
}

export interface Nifty500BatchRunSummary {
  run_at: string;
  batch_size: number;
  processed: number;
  processed_symbols: string[];
  start_cursor: number;
  next_cursor: number;
  total_universe: number;
  evaluated_total: number;
  coverage_pct: number;
  actionable_signals: number;
  scenarios_synced: number;
}

// =====================================================================
// BNF-AI Psychology Intelligence Layer (P1 Candle, P2 Big Player, P3 Chart, P4 Trap)
// =====================================================================

export type PsychologyEngineId =
  | "CandlePsychologyEngine"
  | "BigPlayerBehaviourEngine"
  | "ChartPsychologyEngine"
  | "TrapPsychologyEngine";

export type PsychologyCategory =
  | "CANDLE"
  | "BIG_PLAYER_BEHAVIOUR"
  | "CHART_CONTEXT"
  | "TRAP";

export type PsychologyProvenance =
  | "OBSERVED"
  | "DERIVED"
  | "PROXY"
  | "HYPOTHESIS"
  | "UNKNOWN";

export type PsychologyObservationState =
  | "PROVISIONAL"
  | "ACTIVE"
  | "CONFIRMED"
  | "INVALIDATED"
  | "EXPIRED"
  | "UNKNOWN";

export interface PsychologyEvidence {
  evidenceId: string;
  engineId: PsychologyEngineId;
  instrumentId: string;
  assetClass: string;
  timeframe: TimeframeKey | string;
  eventTime: string;
  observationTime: string;
  category: PsychologyCategory;
  label: string;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN";
  provenance: PsychologyProvenance;
  quality: FieldQualityStatus | string;
  state: PsychologyObservationState;
  isProvisional: boolean;
  replayMode: "LIVE" | "HISTORICAL_REPLAY" | "UNKNOWN";
  supportingEvidenceIds: string[];
  contradictingEvidenceIds: string[];
  independenceGroup: string;
  invalidationCondition: string | null;
  expiryCondition: string | null;
  methodologyVersion: string;
  summary: string;
  metrics?: Record<string, unknown>;
}

export type CandlePsychologyClassification =
  | "INITIATIVE_BUYING"
  | "INITIATIVE_SELLING"
  | "RESPONSIVE_BUYING"
  | "RESPONSIVE_SELLING"
  | "INDECISION"
  | "ABSORPTION_CANDIDATE"
  | "EXHAUSTION_CANDIDATE"
  | "ACCEPTANCE"
  | "REJECTION"
  | "PROVISIONAL_FORMING"
  | "UNKNOWN";

export interface CandlePatternContext {
  pattern: "HAMMER" | "SHOOTING_STAR" | "BULLISH_ENGULFING" | "BEARISH_ENGULFING" | "DOJI" | "PIN_BAR" | "NONE";
  context_supported: boolean;
  market_regime: MarketRegimeTag;
  sr_context: "NEAR_SUPPORT" | "NEAR_RESISTANCE" | "MIDDLE_OF_RANGE" | "EXTREME" | "UNKNOWN";
  trend_direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  volume_context: "HIGH_RVOL" | "NORMAL_RVOL" | "LOW_RVOL" | "UNKNOWN" | "NOT_SUPPORTED";
  relative_range_atr: number | null;
  location: "PREMIUM" | "DISCOUNT" | "EQUILIBRIUM" | "UNKNOWN";
  follow_through: "CONFIRMED" | "FAILED" | "PENDING" | "UNKNOWN";
  standalone_signal_blocked: true;
  interpretation_note: string;
}

export interface CandlePsychologyMetrics {
  body_ratio: number | null;
  upper_wick_ratio: number | null;
  lower_wick_ratio: number | null;
  close_location: number | null;
  range_expansion_atr: number | null;
  relative_volume: number | null;
  candle_overlap_ratio: number | null;
  consecutive_direction_count: number;
  consecutive_direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  gap_response: "GAP_UP_ACCEPTED" | "GAP_UP_REJECTED" | "GAP_DOWN_ACCEPTED" | "GAP_DOWN_REJECTED" | "FLAT" | "UNKNOWN";
  bar_structure: "INSIDE_BAR" | "OUTSIDE_BAR" | "NORMAL";
  follow_through_status: "CONFIRMED" | "FAILED" | "PENDING" | "UNKNOWN";
  zero_range_bar: boolean;
}

export interface CandlePsychologyResult {
  engine_id: "CandlePsychologyEngine";
  methodology_version: string;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  bar_timestamp: string | null;
  is_completed_bar: boolean;
  status: FieldQualityStatus;
  classification: CandlePsychologyClassification;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN";
  provenance: PsychologyProvenance;
  metrics: CandlePsychologyMetrics;
  pattern_context: CandlePatternContext;
  evidence_items: PsychologyEvidence[];
  limitations: string[];
  signal_authority: false;
}

export type BigPlayerSignalType =
  | "LARGE_ACTIVITY"
  | "ABSORPTION_CANDIDATE"
  | "REPLENISHMENT_OBSERVED"
  | "LIQUIDITY_WITHDRAWAL"
  | "PRICE_IMPACT_HIGH"
  | "PRICE_IMPACT_LOW"
  | "POSITIONING_CONTEXT"
  | "EXHAUSTION_CANDIDATE"
  | "INSTITUTIONAL_BEHAVIOUR_HYPOTHESIS";

export interface BigPlayerObservationItem {
  signal_type: BigPlayerSignalType;
  label: string;
  observed_condition: string;
  provenance: "HYPOTHESIS" | "PROXY" | "UNKNOWN" | "DERIVED";
  status: FieldQualityStatus;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
  supporting_observations: string[];
  limitations: string;
}

export interface BigPlayerBehaviourResult {
  engine_id: "BigPlayerBehaviourEngine";
  methodology_version: string;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  evaluated_at: string;
  status: FieldQualityStatus;
  provenance: "HYPOTHESIS" | "PROXY" | "UNKNOWN";
  aggressor_classification_status: "SOURCE_PROVIDED" | "PROXY" | "UNKNOWN";
  delta_status: "OBSERVED" | "PROXY" | "UNKNOWN";
  depth_status: "AVAILABLE" | "STALE" | "UNKNOWN" | "NOT_SUPPORTED";
  oi_positioning_status: "AVAILABLE" | "UNKNOWN" | "NOT_SUPPORTED";
  hypothesis_headline: string;
  scientific_boundary_note: string;
  observations: BigPlayerObservationItem[];
  evidence_items: PsychologyEvidence[];
  limitations: string[];
  signal_authority: false;
}

export interface ChartPsychologySnapshot {
  engine_id: "ChartPsychologyEngine";
  methodology_version: string;
  snapshot_type: "CHART_CONTEXT_SNAPSHOT";
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  evaluated_at: string;
  status: FieldQualityStatus;
  analysis_sequence: Array<{
    step: number;
    stage: string;
    finding: string;
    status: FieldQualityStatus | "CONFLICTED";
    independence_group: string;
  }>;
  htf_context: {
    alignment: "ALIGNED_BULLISH" | "ALIGNED_BEARISH" | "CONFLICTED" | "NEUTRAL" | "UNKNOWN";
    htf_bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN";
    ltf_bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN";
    conflict_detected: boolean;
    conflict_detail: string | null;
  };
  market_regime: MarketRegimeTag;
  swing_structure: {
    bias: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNKNOWN";
    latest_break_event: string | null;
    latest_break_age_bars: number | null;
    bos_freshness: "FRESH" | "EXPIRED" | "UNKNOWN";
    protected_high: number | null;
    protected_low: number | null;
  };
  price_location: {
    zone: "PREMIUM" | "DISCOUNT" | "EQUILIBRIUM" | "UNKNOWN";
    range_position_pct: number | null;
    dealing_high: number | null;
    dealing_low: number | null;
  };
  liquidity_map: {
    eqh_count: number;
    eql_count: number;
    pdh: number | null;
    pdl: number | null;
    nearest_bsl: number | null;
    nearest_ssl: number | null;
  };
  auction_context: {
    poc: number | null;
    vah: number | null;
    val: number | null;
    acceptance_state: "ACCEPTING_ABOVE_VA" | "ACCEPTING_BELOW_VA" | "INSIDE_VALUE" | "REJECTED_OUTSIDE_VALUE" | "UNKNOWN";
    session_phase: MarketSessionPhase;
  };
  correlated_groups_used: string[];
  invalidation_and_alternative: {
    invalidation_level: number | null;
    invalidation_reason: string;
    alternative_scenario: string;
  };
  evidence_items: PsychologyEvidence[];
  limitations: string[];
  signal_authority: false;
}

export type TrapCategory =
  | "BULL_TRAP_CANDIDATE"
  | "BEAR_TRAP_CANDIDATE"
  | "BUY_SIDE_LIQUIDITY_SWEEP"
  | "SELL_SIDE_LIQUIDITY_SWEEP"
  | "BREAKOUT_FAILURE"
  | "BREAKDOWN_FAILURE"
  | "LATE_ENTRY_TRAP_HYPOTHESIS"
  | "STOP_RUN_HYPOTHESIS"
  | "FAILED_AUCTION";

export type TrapLifecycleStage =
  | "NO_ACTIVE_TRAP"
  | "LEVEL_IDENTIFIED"
  | "LEVEL_BREACHED_UNCONFIRMED"
  | "RECLAIM_OR_REJECTION_OBSERVED"
  | "TRAP_CANDIDATE_AWAITING_FOLLOW_THROUGH"
  | "TRAP_HYPOTHESIS_SUPPORTED"
  | "CONTINUATION_ACCEPTANCE"
  | "INVALIDATED"
  | "EXPIRED";

export interface TrapLifecycleRecord {
  trap_id: string;
  trap_type: TrapCategory;
  lifecycle_stage: TrapLifecycleStage;
  reference_level_name: string;
  reference_level: number;
  breach_time: string;
  reclaim_time: string | null;
  follow_through_status: "CONFIRMED" | "FAILED_TRAP_SUPPORTED" | "PENDING" | "INVALIDATED" | "UNKNOWN";
  supporting_evidence_ids: string[];
  contradictory_evidence_ids: string[];
  invalidation_level: number;
  invalidation_time: string | null;
  evidence_age_bars: number;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  hypothesis_label: string;
  provenance: "HYPOTHESIS" | "DERIVED";
  state_transitions: Array<{
    from_stage: TrapLifecycleStage | null;
    to_stage: TrapLifecycleStage;
    timestamp: string;
    reason: string;
  }>;
}

export interface TrapPsychologyResult {
  engine_id: "TrapPsychologyEngine";
  methodology_version: string;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  evaluated_at: string;
  status: FieldQualityStatus;
  active_traps: TrapLifecycleRecord[];
  invalidated_or_expired_traps: TrapLifecycleRecord[];
  sweep_without_reclaim_blocked_count: number;
  acceptance_not_labeled_false_breakout_count: number;
  evidence_items: PsychologyEvidence[];
  limitations: string[];
  signal_authority: false;
}

export interface EvidenceIndependenceAudit {
  raw_evidence_count: number;
  independent_group_count: number;
  collapsed_duplicate_count: number;
  groups: Array<{
    independence_group: string;
    evidence_ids: string[];
    engines: PsychologyEngineId[];
    directions: string[];
    collapsed_reason: string;
  }>;
  volume_delta_coupled: boolean;
  same_candle_multi_signal_prevented: boolean;
}

export interface ThreePartConfidence {
  evidence_completeness_pct: number;
  scenario_support_pct: number | null;
  empirical_reliability_pct: number | null;
  empirical_status: "CALIBRATED" | "UNKNOWN";
  sample_size: number;
  disclosure: string;
}

export interface PsychologyGovernanceSummary {
  enabled: boolean;
  methodology_versions: Record<PsychologyEngineId, string>;
  total_observations: number;
  provisional_count: number;
  hypothesis_only_count: number;
  unknown_count: number;
  contradiction_count: number;
  htf_ltf_conflict: boolean;
  decision_roles: Array<{
    evidence_id: string;
    category: PsychologyCategory;
    label: string;
    provenance: PsychologyProvenance;
    role:
      | "SUPPORTING_CANDIDATE"
      | "DIRECTIONAL_CONTEXT"
      | "HYPOTHESIS_CONTEXT"
      | "CONTRADICTING_BULL_SCENARIO"
      | "CONTRADICTING_BEAR_SCENARIO"
      | "NO_TRADE_OR_DELAY_CONTEXT"
      | "SETUP_DOWNGRADE_WARNING"
      | "CONFLICT_PRESERVED"
      | "PROVISIONAL_IGNORED";
    detail: string;
  }>;
  independence_audit: EvidenceIndependenceAudit;
  confidence_breakdown: ThreePartConfidence;
  direct_signal_authority: false;
}

export interface PsychologyMathValidation {
  validator: "Validator A — Mathematical Validator";
  passed: boolean;
  checks_run: number;
  failures: string[];
  checked_values: {
    ratios_bounded_0_1: boolean;
    zero_range_safe: boolean;
    atr_non_negative: boolean;
    missing_volume_not_zero_coerced: boolean;
    timestamps_monotonic: boolean;
  };
}

export interface PsychologyEventValidation {
  validator: "Validator B — Event and Behaviour Validator";
  passed: boolean;
  lookahead_violations: number;
  provisional_leak_count: number;
  unrecorded_trap_transitions: number;
  replay_tag_verified: boolean;
  failures: string[];
}

export interface PsychologyEmpiricalMetrics {
  validator: "Validator C — Empirical Performance Validator";
  detection_precision: number | null;
  detection_recall: number | null;
  false_positive_rate: number | null;
  false_negative_rate: number | null;
  avg_time_to_detection_bars: number | null;
  invalidation_rate: number | null;
  sample_size: number;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  regime_breakdown: Array<{
    regime: string;
    detections: number;
    precision: number | null;
    invalidation_rate: number | null;
  }>;
  timeframe_breakdown: Array<{
    timeframe: string;
    detections: number;
    precision: number | null;
  }>;
}

export interface BaselineVsPsychologyComparison {
  instrument: string;
  timeframe: TimeframeKey;
  bars_evaluated: number;
  baseline: {
    signals_count: number;
    win_rate_pct: number | null;
    expectancy_pts: number | null;
    false_positives: number;
    max_drawdown_pts: number;
  };
  psychology_enhanced: {
    signals_count: number;
    filtered_weak_signals: number;
    win_rate_pct: number | null;
    expectancy_pts: number | null;
    false_positives: number;
    max_drawdown_pts: number;
  };
  incremental_value: {
    expectancy_delta_pts: number | null;
    false_positive_reduction: number;
    decision_authority_granted: boolean;
    verdict: "ADDED_VALUE" | "NO_MEASURABLE_GAIN" | "INSUFFICIENT_SAMPLE_UNKNOWN";
    reason: string;
  };
  six_arm_comparison?: SixArmPsychologyComparison;
}

export interface PsychologyValidationSuite {
  evaluated_at: string;
  validator_a: PsychologyMathValidation;
  validator_b: PsychologyEventValidation;
  validator_c: PsychologyEmpiricalMetrics;
  baseline_vs_psychology: BaselineVsPsychologyComparison | null;
  overall_passed: boolean;
}

export type FailureCategory =
  | "DATA_FAILURE"
  | "CANDLE_PSYCHOLOGY_FAILURE"
  | "BIG_PLAYER_HYPOTHESIS_FAILURE"
  | "CHART_CONTEXT_FAILURE"
  | "TRAP_DETECTION_FAILURE"
  | "SCENARIO_FAILURE"
  | "EVIDENCE_GOVERNANCE_FAILURE"
  | "TRADE_PLAN_FAILURE"
  | "RISK_VALIDATION_FAILURE"
  | "PAPER_SIMULATION_ARTIFACT"
  | "LIFECYCLE_DUPLICATE_FAILURE"
  | "CALIBRATION_LIMITATION"
  | "NONE";

export type FailureRootCauseClass =
  | "SYSTEM_DEFECT"
  | "MODEL_LIMITATION"
  | "MARKET_ADVERSE_OUTCOME"
  | "DATA_FAILURE"
  | "SIMULATION_ARTIFACT"
  | "UNKNOWN_CAUSE";

export interface FailureAttributionReport {
  attribution_id: string;
  signal_id: string;
  instrument: string;
  timeframe: string;
  evaluated_at: string;
  outcome: string;
  pnl_points: number | null;
  primary_category: FailureCategory;
  contract_failure_category?: ContractFailureCategory;
  root_cause_class: FailureRootCauseClass;
  responsible_layers: string[];
  findings: Array<{
    layer: string;
    category: FailureCategory;
    contract_category?: ContractFailureCategory;
    root_cause_class: FailureRootCauseClass;
    evidence_detail: string;
  }>;
  summary: string;
}

export type PsychologyAuditorName =
  | "Candle Psychology Auditor"
  | "Big Player Behaviour Auditor"
  | "Chart Psychology Auditor"
  | "Trap Psychology Auditor";

export interface PsychologyAuditorFinding {
  auditor: PsychologyAuditorName;
  status: "HEALTHY" | "WARNING" | "BLOCKED" | "UNKNOWN";
  checks_performed: string[];
  warnings: string[];
  unknown_boundaries: string[];
  proposed_correction: string | null;
  auto_mutation_allowed: false;
  human_approval_required: true;
}

export interface PsychologySupervisorReport {
  evaluated_at: string;
  auditors: PsychologyAuditorFinding[];
  all_14_supervisor_domains: string[];
  production_mutation_blocked: true;
}

export interface PsychologyIntelligenceReport {
  enabled: boolean;
  generated_at: string;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  candle_psychology: CandlePsychologyResult;
  big_player_behaviour: BigPlayerBehaviourResult;
  chart_psychology: ChartPsychologySnapshot;
  trap_psychology: TrapPsychologyResult;
  governance: PsychologyGovernanceSummary;
  validators: PsychologyValidationSuite;
  supervisor_audit: PsychologySupervisorReport;
}

export interface PsychologyStateTransitionRecord {
  transition_id: string;
  evidence_id: string;
  engine_id: PsychologyEngineId | string;
  instrument_id: string;
  previous_state: PsychologyObservationState | string | null;
  next_state: PsychologyObservationState | string;
  reason: string;
  event_time: string;
  recorded_at: string;
  methodology_version: string;
}

export interface PsychologyReplayResultRecord {
  replay_id: string;
  instrument_id: string;
  timeframe: string;
  evaluated_at: string;
  bars_evaluated: number;
  baseline_expectancy: number | null;
  psychology_expectancy: number | null;
  false_positive_reduction: number;
  verdict: string;
  payload_json: string;
}

export interface PsychologyMethodVersionRecord {
  engine_id: string;
  methodology_version: string;
  description: string;
  recorded_at: string;
}

export interface DecisionLedgerRecord {
  decision_id: string;
  underlying: string;
  timeframe: string;
  verdict: string;
  bias?: string | null;
  regime?: string | null;
  confidence?: number | null;
  generated_at: string;
  payload_json: string;
}

export interface EvidenceLedgerRecord {
  evidence_id: string;
  signal_id?: string | null;
  module_id: string;
  group_id: string;
  direction: string;
  status: string;
  weight?: number | null;
  evaluated_at: string;
  detail?: string | null;
  payload_json?: string | null;
}

export interface SignalLedgerRecord {
  signal_id: string;
  underlying: string;
  instrument: string;
  asset_class: string;
  direction: string;
  timeframe: string;
  signal_time: string;
  methodology_version: string;
  state: string;
  target_prices_json?: string | null;
  stop_loss?: number | null;
  risk_points?: number | null;
  quantity?: number | null;
  payload_json?: string | null;
  dedupe_hash?: string | null;
  lifecycle_stage?: SignalLifecycleStage | string;
  scenario_id?: string | null;
  entry_price?: number | null;
  target_price?: number | null;
  math_validated?: boolean;
}

export interface PaperLedgerRecord {
  trade_id: string;
  signal_id: string;
  instrument: string;
  asset_class: string;
  direction: string;
  entry_time: string;
  entry_price: number;
  exit_time?: string | null;
  exit_price?: number | null;
  pnl_points?: number | null;
  pnl_amount?: number | null;
  outcome: string;
  lifecycle_state: string;
  metadata_json?: string | null;
}

export interface CalibrationStoreRecord {
  calibration_id: string;
  method_name: string;
  sample_size: number;
  win_rate?: number | null;
  expectancy?: number | null;
  sharpe_ratio?: number | null;
  calibrated_at: string;
  parameters_json: string;
}

// ===== Phase 16: 12-Stage Decision Governance & Canonical ResearchDecision =====
export type DecisionPipelineStageId =
  | "DATA_VALIDITY"
  | "INSTRUMENT_ASSET_ELIGIBILITY"
  | "REGIME_DETECTION"
  | "CORE_ENGINES"
  | "EVIDENCE_MODULES"
  | "PSYCHOLOGY_INTELLIGENCE"
  | "CONFLICT_CONTRADICTION"
  | "SCENARIO_EVALUATION"
  | "CALIBRATION_GATE"
  | "TRADE_PLAN_MATH"
  | "PORTFOLIO_CANDIDATE_SELECTION"
  | "RESEARCH_DECISION";

export interface DecisionPipelineStageTrace {
  stage: DecisionPipelineStageId;
  order: number;
  status: "PASS" | "WARN" | "BLOCKED" | "UNKNOWN";
  summary: string;
  details?: Record<string, unknown>;
}

export interface ResearchDecisionContract {
  decision_id: string;
  timestamp: string;
  instrument: string;
  asset_class: string;
  timeframe: TimeframeKey;
  decision_state:
    | "BULLISH_BIAS"
    | "BEARISH_BIAS"
    | "WAIT_WATCH"
    | "NO_TRADE_ABSTAIN"
    | "CONFLICTED"
    | "DATA_BLOCKED"
    | "MATH_REJECTED"
    | "INVALIDATED"
    | "EXPIRED";
  winning_scenario_id: string;
  winning_scenario_name: string;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  confidence_raw: number;
  calibrated_probability: number | null;
  calibration_status: "CALIBRATED" | "UNKNOWN";
  regime: MarketRegimeTag;
  evidence_summary: string;
  psychology_summary: string;
  conflict_summary: string | null;
  blocker_reasons: string[];
  math_validation_passed: boolean;
  invalidation_condition: string | null;
  expiry_rule: string | null;
  explanation: string;
}

// ===== Phase 17: Trade Plan Engine & Independent Mathematical Validator =====
export type TradePlanEntryMethodology =
  | "BREAKOUT_RETEST"
  | "RECLAIM_CONFIRMATION"
  | "FAILED_BREAKOUT_REVERSAL"
  | "RANGE_BOUND_MEAN_REVERT"
  | "CLOSE_CONFIRMATION";

export type TradePlanStopBasis =
  | "SWEEP_EXTREME"
  | "RANGE_BOUNDARY"
  | "STRUCTURE_PROTECTED"
  | "SWING_INVALIDATION"
  | "ATR_FALLBACK"
  | "ZONE_INVALIDATION";

export interface TradePlanTargetDetail {
  label: "TP1" | "TP2" | "TP3";
  target_price: number;
  reward_points: number;
  actual_r_multiple: number;
  basis: "STRUCTURAL_EXTENSION" | "FIXED_R_MULTIPLE";
}

export interface TradePlanMathValidation {
  passed: boolean;
  checks: {
    positive_prices_and_risk: boolean;
    tick_alignment_ok: boolean;
    directional_order_ok: boolean;
    raw_risk_matches: boolean;
    actual_risk_matches: boolean;
    targets_rr_valid: boolean;
    quantity_lot_ok: boolean;
    risk_budget_ok: boolean;
  };
  rejection_reasons: string[];
}

export interface ValidatedTradePlan {
  instrument: string;
  asset_class: string;
  scenario_id: string;
  direction: "LONG" | "SHORT";
  entry_methodology: TradePlanEntryMethodology;
  stop_basis: TradePlanStopBasis;
  planned_entry: number;
  stop_loss: number;
  tick_size: number;
  raw_risk: number;
  slippage_buffer: number;
  actual_risk: number;
  targets: TradePlanTargetDetail[];
  min_rr_required: number;
  risk_reward_tp1: number;
  risk_reward_tp2: number;
  lot_size: number;
  lots: number;
  quantity: number;
  capital: number;
  risk_percent: number;
  allowed_risk_amount: number;
  max_loss_amount: number;
  notional_value: number;
  estimated_charges: number;
  status: "VALIDATED" | "NO_SIZE" | "MATH_REJECTED";
  validation: TradePlanMathValidation;
}

// ===== Phase 18 & 19: Asset-Specific Research Paths & Candidate Selection =====
export type AssetResearchPathType = "CASH_EQUITY" | "FUTURES" | "OPTIONS" | "MCX";

export interface AssetResearchPathReport {
  instrument: string;
  asset_path: AssetResearchPathType;
  eligible: boolean;
  supported_fields: string[];
  unsupported_fields: string[];
  validation_checks: string[];
  failure_reasons: string[];
}

export interface CandidateSelectionItem {
  instrument: string;
  asset_class: string;
  asset_path: AssetResearchPathType;
  timeframe: TimeframeKey;
  scenario_id: string;
  direction: "BULLISH" | "BEARISH" | "NEUTRAL";
  decision_state: string;
  score: number;
  rank_score: number;
  rr_tp1: number | null;
  sector: string | null;
  dedupe_hash: string;
  status: "SELECTED" | "REJECTED" | "INVALID" | "CONFLICTED" | "DUPLICATE";
  reason: string;
  trade_plan_passed: boolean;
}

export interface CandidateSelectionReport {
  generated_at: string;
  universe_size: number;
  scanned_count: number;
  invalid_count: number;
  eligible_count: number;
  rejected_count: number;
  conflicted_count: number;
  duplicate_count: number;
  selected_count: number;
  max_positions_cap: number;
  max_sector_exposure_cap: number;
  selected_candidates: CandidateSelectionItem[];
  all_candidates: CandidateSelectionItem[];
  selection_reasons: string[];
}

// ===== Phase 20: Signal Lifecycle State Machine =====
export type SignalLifecycleStage =
  | "GENERATED"
  | "MATH_VALIDATED"
  | "SELECTED"
  | "PUBLISHED_ALERT"
  | "PAPER_OPEN"
  | "TP_PARTIAL"
  | "CLOSED_WIN"
  | "CLOSED_LOSS"
  | "INVALIDATED"
  | "EXPIRED"
  | "SUPPRESSED_DUPLICATE";

export interface SignalDuplicateIdentity {
  instrument: string;
  asset_class: string;
  timeframe: string;
  scenario_id: string;
  direction: string;
  candle_timestamp: string;
  dedupe_hash: string;
}

// ===== Phase 23: Contract 11-Class Failure Root Cause =====
export type ContractFailureCategory =
  | "DATA_FAILURE"
  | "ENGINE_FAILURE"
  | "EVIDENCE_FAILURE"
  | "PSYCHOLOGY_FAILURE"
  | "SCENARIO_FAILURE"
  | "DECISION_FAILURE"
  | "ENTRY_FAILURE"
  | "RISK_MODEL_FAILURE"
  | "SIMULATION_ARTIFACT"
  | "MARKET_ADVERSE_OUTCOME"
  | "UNKNOWN";

// ===== Phase 24: 6-Arm Psychology OOS Comparison =====
export type PsychologyComparisonArmId =
  | "BASELINE_NO_PSYCHOLOGY"
  | "CANDLE_PSYCHOLOGY_ONLY"
  | "BIG_PLAYER_ONLY"
  | "CHART_PSYCHOLOGY_ONLY"
  | "TRAP_PSYCHOLOGY_ONLY"
  | "ALL_FOUR_COMBINED";

export interface PsychologyComparisonArmResult {
  arm_id: PsychologyComparisonArmId;
  label: string;
  signals_count: number;
  filtered_signals: number;
  wins: number;
  losses: number;
  false_positives: number;
  false_negatives: number;
  win_rate_pct: number | null;
  precision: number | null;
  recall: number | null;
  false_positive_rate: number | null;
  false_negative_rate: number | null;
  expectancy_pts: number | null;
  profit_factor: number | null;
  max_drawdown_pts: number;
  mae_avg_pts: number | null;
  mfe_avg_pts: number | null;
  wilson_ci_95: { lower: number | null; upper: number | null } | null;
  expectancy_delta_vs_baseline: number | null;
  status: "ADDED_VALUE" | "NO_MEASURABLE_GAIN" | "INSUFFICIENT_SAMPLE_UNKNOWN";
}

export interface SixArmPsychologyComparison {
  instrument: string;
  timeframe: TimeframeKey;
  bars_evaluated: number;
  arms: PsychologyComparisonArmResult[];
  winning_arm_id: PsychologyComparisonArmId | null;
  recommendation: string;
}

// ===== Phase 25: Central AI Supervisor (17 Agents + Level 1/2/3 Governance) =====
export type SupervisorPermissionLevel =
  | "LEVEL_1_READ_ONLY"
  | "LEVEL_2_RESTRICTED_SELF_HEAL"
  | "LEVEL_3_PROPOSE_ONLY";

export interface SupervisorAgentHealth {
  agent_id: string;
  name: string;
  permission_level: SupervisorPermissionLevel;
  status: "HEALTHY" | "WARN" | "BLOCKED" | "CRITICAL" | "UNKNOWN";
  last_checked_at: string;
  checks_run: number;
  warnings_count: number;
  last_finding: string;
}

export interface SupervisorIncidentRecord {
  incident_id: string;
  detected_at: string;
  agent_name: string;
  severity: "INFO" | "WARN" | "CRITICAL";
  category: string;
  title: string;
  detail: string;
  status: "OPEN" | "RESOLVED";
  resolution_note: string | null;
  resolved_at: string | null;
}

export interface SupervisorProposalRecord {
  proposal_id: string;
  created_at: string;
  agent_name: string;
  permission_level: SupervisorPermissionLevel;
  title: string;
  rationale: string;
  target_component: string;
  proposed_diff_summary: string;
  sandbox_test_status: "NOT_RUN" | "RUNNING" | "PASSED" | "FAILED" | "STALE";
  sandbox_test_output: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  human_approval_required: true;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

export interface SupervisorAuditEntry {
  audit_id: string;
  timestamp: string;
  actor: string;
  action: string;
  permission_level: SupervisorPermissionLevel;
  target: string;
  result: string;
  detail: string;
}

export interface SupervisorStatusReport {
  generated_at: string;
  agent_count: number;
  production_mutation_blocked: true;
  llm_mode: "LOCAL_LLM" | "HOSTED_LLM" | "DETERMINISTIC_FALLBACK";
  llm_provider?: "NONE" | "OPENAI" | "ANTHROPIC" | "OLLAMA";
  llm_model?: string | null;
  llm_error?: string | null;
  llm_diagnosis_summary?: {
    incident_summary: string;
    anomaly_diagnosis: string[];
    engine_health_notes: string[];
    psychology_audit_notes: string[];
    evidence_inconsistencies: string[];
    suggested_checks: string[];
    rejected_mutation_directives: string[];
  } | null;
  agents: SupervisorAgentHealth[];
  open_incidents: SupervisorIncidentRecord[];
  proposals: SupervisorProposalRecord[];
  recent_audits: SupervisorAuditEntry[];
}
