export type EngineStatus = "PASS" | "PARTIAL" | "NOT_CONFIGURED" | "NOT_RUN" | "FAILED";

export interface EngineEntry {
  id: string;
  engine: string;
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
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | string;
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
  evidence?: string;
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
  instrument: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS";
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
export type TimeframeKey = "3m" | "5m" | "15m" | "30m" | "1h" | "1D" | "1W";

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
  instrument: string;
  expiry?: string | null;
  direction: "BULLISH" | "BEARISH";
  timeframe: string;
  signal_time: string;
  entry: number;
  stop_loss: number;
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
  rationale: string;
  telegram_eligible: boolean;
}
