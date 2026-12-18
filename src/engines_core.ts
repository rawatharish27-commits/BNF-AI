import crypto from "node:crypto";
import type {
  BarCompletenessRecord,
  BarRevisionEvent,
  BehaviourHypothesisRecord,
  CandleAttributionRecord,
  ConstituentBreadthSummary,
  ConstituentStockSnapshot,
  DepthResiliencySummary,
  DepthSnapshot,
  DevelopingPocPoint,
  EngineContractSpec,
  EvidenceLabel,
  FootprintLevelProxy,
  GapClassification,
  InstrumentMeta,
  LifecycleTransitionRecord,
  LiquidityLevelObject,
  LiquidityLifecycleState,
  MarketImpactRecord,
  OrderFlowDivergenceSummary,
  ProtectedSwingRecord,
  QualityState,
  QuarantinedRecord,
  RawRow,
  ReplayVersionComparisonResult,
  ResearchConfig,
  StackedImbalanceSummary,
  StreamCapabilityEntry,
  StructureBreakRecord,
  SweepLifecycleState,
  TimeframeKey,
  TradeSideMethod,
  ZoneLifecycleState,
} from "./types.js";
import { extractOptionPartsFromSymbol } from "./data_contract.js";

export const CODE_VERSION = "2.7.0-blueprint";

export function computeTrueRangeAtr(
  bars: Array<{ high?: number | null; low?: number | null; close: number }>,
  period = 20,
  endIdx = bars.length - 1
): number {
  if (!bars.length || endIdx < 0) return 0;
  const clampedEnd = Math.min(endIdx, bars.length - 1);
  const start = Math.max(0, clampedEnd - Math.max(1, period) + 1);
  let sum = 0;
  let count = 0;
  for (let k = start; k <= clampedEnd; k++) {
    const b = bars[k];
    const hi = b.high ?? b.close;
    const lo = b.low ?? b.close;
    if (!Number.isFinite(hi) || !Number.isFinite(lo) || !Number.isFinite(b.close)) continue;
    const prevClose = k > 0 && Number.isFinite(bars[k - 1].close) ? bars[k - 1].close : b.close;
    const tr = Math.max(hi - lo, Math.abs(hi - prevClose), Math.abs(lo - prevClose));
    if (Number.isFinite(tr) && tr >= 0) {
      sum += tr;
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

export function deriveCalibrationStage(params: {
  totalSamples: number;
  valSamples: number;
  testSamples: number;
  minRequired?: number;
  walkForwardSelected?: boolean;
}): {
  calibration_status: "CALIBRATED" | "UNKNOWN";
  calibration_stage: import("./types.js").CalibrationStage;
} {
  const minReq = params.minRequired ?? 10;
  if (params.totalSamples <= 0) {
    return { calibration_status: "UNKNOWN", calibration_stage: "UNKNOWN" };
  }
  if (params.totalSamples < minReq) {
    return { calibration_status: "UNKNOWN", calibration_stage: "INSUFFICIENT_SAMPLE" };
  }
  if (params.valSamples < 2) {
    return { calibration_status: "UNKNOWN", calibration_stage: "SAMPLE_THRESHOLD_MET" };
  }
  if (params.testSamples < 2) {
    return { calibration_status: "UNKNOWN", calibration_stage: "VALIDATION_COMPLETE" };
  }
  if (params.testSamples >= 5 && params.totalSamples >= 20) {
    return { calibration_status: "CALIBRATED", calibration_stage: "SUFFICIENT_OOS_EVIDENCE" };
  }
  return {
    calibration_status: "CALIBRATED",
    calibration_stage: params.walkForwardSelected ? "PROVISIONALLY_CALIBRATED" : "OOS_EVALUATED",
  };
}

export const ALL_ENGINE_CONTRACTS: EngineContractSpec[] = [
  {
    id: "E00",
    engine: "Instrument Registry",
    category: "CORE_E00_E26",
    implementation_priority: "P1",
    purpose: "Unique Spot, Futures, and Options contract identities, expiry & rollover validation.",
    inputs: ["instrumentMap", "reference_date"],
    outputs: ["InstrumentValidationResult"],
    dependencies: ["versioned_config"],
    state_model: "ACTIVE | EXPIRED | ROLLOVER | REJECTED",
    failure_behaviour: "Reject ambiguous symbol, expired contract, or Spot-Futures identity merge.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E01",
    engine: "Ingestion & Normalization",
    category: "CORE_E00_E26",
    implementation_priority: "P1",
    purpose: "Separate typed Spot/Futures/Options schemas preserving raw_ref, event_time, receive_time, sequence.",
    inputs: ["raw_payloads"],
    outputs: ["RawRow[]", "quarantined_rows"],
    dependencies: ["E00"],
    state_model: "ACCEPTED | QUARANTINED",
    failure_behaviour: "Quarantine malformed records; never invent missing fields.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E02",
    engine: "Data Quality & Synchronization",
    category: "CORE_E00_E26",
    implementation_priority: "P1",
    purpose: "Detect stale quote/depth age independently, gaps, duplicates, out-of-order, invalid OHLC, skew, wrong expiry.",
    inputs: ["RawRow[]", "DepthSnapshot[]", "now_ms"],
    outputs: ["QualityGateReport"],
    dependencies: ["E01"],
    state_model: "HEALTHY | DEGRADED | INVALID | UNKNOWN",
    failure_behaviour: "Block dependent analytics when INVALID or missing; never silently repair.",
    evidence_class: "DERIVED",
  },
  {
    id: "E03",
    engine: "Multi-Timeframe Bars",
    category: "CORE_E00_E26",
    implementation_priority: "P1",
    purpose: "Independent Spot & Futures 1m/3m/5m/15m/30m/1h/1D/1W bars with completeness tracking.",
    inputs: ["RawRow[]"],
    outputs: ["MTFBarSeries"],
    dependencies: ["E02"],
    state_model: "FORMING | CONFIRMED_CLOSED",
    failure_behaviour: "Incomplete candles never count as confirmed closed bars.",
    evidence_class: "DERIVED",
  },
  {
    id: "E04",
    engine: "Liquidity References",
    category: "CORE_E00_E26",
    implementation_priority: "P3",
    purpose: "EQH/EQL, inferred BSL/SSL, swing/session/day/PDH/PDL/opening-range levels with provenance.",
    inputs: ["MTFBarSeries", "config"],
    outputs: ["LiquidityReference[]"],
    dependencies: ["E03"],
    state_model: "ACTIVE | INTERACTED | CONSUMED | EXPIRED | INVALID",
    failure_behaviour: "Return NOT_CONFIGURED if tolerance missing.",
    evidence_class: "DERIVED",
  },
  {
    id: "E05",
    engine: "Liquidity Depth & Resiliency",
    category: "CORE_E00_E26",
    implementation_priority: "P4",
    purpose: "Displayed bid/ask depth concentration, withdrawal, replenishment, recovery.",
    inputs: ["DepthSnapshot[]"],
    outputs: ["DepthDistributionReport"],
    dependencies: ["E02"],
    state_model: "AVAILABLE | DISABLED_MISSING_DEPTH",
    failure_behaviour: "Disable depth outputs when missing; never treat missing depth as zero.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E06",
    engine: "Sweep Research",
    category: "CORE_E00_E26",
    implementation_priority: "P3",
    purpose: "Approach, breach, reclaim/rejection, resolution and repeated interaction lifecycle.",
    inputs: ["MTFBarSeries", "LiquidityReference[]"],
    outputs: ["SweepObservation[]"],
    dependencies: ["E04"],
    state_model: "CANDIDATE | BREACH_OBSERVED | RECLAIM_OR_REJECTION | RESOLVED | FAILED | EXPIRED | UNRESOLVED",
    failure_behaviour: "Preserve UNRESOLVED when reclaim/failure window incomplete.",
    evidence_class: "DERIVED",
  },
  {
    id: "E07",
    engine: "Market Structure",
    category: "CORE_E00_E26",
    implementation_priority: "P3",
    purpose: "Confirmed pivot HH/HL/LH/LL, internal/external structure, BOS/CHoCH, protected references.",
    inputs: ["MTFBarSeries", "swing_lookback"],
    outputs: ["Swings", "StructureBreaks"],
    dependencies: ["E03"],
    state_model: "CONFIRMED_PIVOT | BOS | CHOCH",
    failure_behaviour: "Delayed confirmation only; zero pivot repainting.",
    evidence_class: "DERIVED",
  },
  {
    id: "E08",
    engine: "FVG & Order-Block Lifecycle",
    category: "CORE_E00_E26",
    implementation_priority: "P3",
    purpose: "Separate FVG and OB objects tracking full 7-stage mitigation lifecycle.",
    inputs: ["MTFBarSeries", "config"],
    outputs: ["ZoneLifecycleObject[]"],
    dependencies: ["E03", "E07"],
    state_model: "CREATED | ACTIVE | TESTED | PARTIAL_MITIGATION | FULL_MITIGATION | INVALIDATED | EXPIRED",
    failure_behaviour: "Never reuse invalidated/expired zones as active support/resistance.",
    evidence_class: "DERIVED",
  },
  {
    id: "E09",
    engine: "Displacement & Price Response",
    category: "CORE_E00_E26",
    implementation_priority: "P3",
    purpose: "Range expansion vs ATR(20), activity, volume and volatility.",
    inputs: ["MTFBarSeries", "displacement_range_multiple"],
    outputs: ["DisplacementEvent[]"],
    dependencies: ["E03", "E14"],
    state_model: "EXPANSION | NORMAL",
    failure_behaviour: "Return NEUTRAL/PARTIAL when bar history < ATR window.",
    evidence_class: "DERIVED",
  },
  {
    id: "E10",
    engine: "Auction Context",
    category: "CORE_E00_E26",
    implementation_priority: "P3",
    purpose: "Balance/imbalance, POC/VAH/VAL, Initial Balance, failed-auction hypotheses.",
    inputs: ["FuturesBars", "auction_bins"],
    outputs: ["AuctionProfile"],
    dependencies: ["E03"],
    state_model: "BALANCED | IMBALANCED | FAILED_AUCTION | PARTIAL",
    failure_behaviour: "Always label bar-close allocation as PROXY; zero volume marks PARTIAL.",
    evidence_class: "PROXY",
  },
  {
    id: "E11",
    engine: "Futures Order Flow",
    category: "CORE_E00_E26",
    implementation_priority: "P4",
    purpose: "Trade/quote/depth flow with explicit side method (SOURCE_PROVIDED/DERIVED/PROXY/UNKNOWN).",
    inputs: ["FuturesRows"],
    outputs: ["OrderFlowSummary"],
    dependencies: ["E01", "E02"],
    state_model: "SOURCE_PROVIDED | DERIVED | PROXY | UNKNOWN",
    failure_behaviour: "Label CVD from bar closes as PROXY; never claim institutional identity.",
    evidence_class: "PROXY",
  },
  {
    id: "E12",
    engine: "Microstructure",
    category: "CORE_E00_E26",
    implementation_priority: "P4",
    purpose: "Bid/ask spread, quote/depth imbalance, withdrawal and replenishment.",
    inputs: ["FuturesQuotes", "DepthSnapshot[]"],
    outputs: ["MicrostructureSeries"],
    dependencies: ["E02", "E05"],
    state_model: "TIGHT | WIDE | UNAVAILABLE",
    failure_behaviour: "Mark UNAVAILABLE when live bid/ask quotes missing.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E13",
    engine: "Market Impact",
    category: "CORE_E00_E26",
    implementation_priority: "P4",
    purpose: "Descriptive price change per unit volume over documented windows; non-causal.",
    inputs: ["FuturesBars"],
    outputs: ["MarketImpactRecord[]"],
    dependencies: ["E03"],
    state_model: "DESCRIPTIVE_ONLY",
    failure_behaviour: "Never assert causal price impact.",
    evidence_class: "DERIVED",
  },
  {
    id: "E14",
    engine: "Volatility & Regime",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Trend/range/transition, ATR, Realized Vol, ATM IV, India VIX regime.",
    inputs: ["MTFBarSeries", "VIX", "OptionGreeks"],
    outputs: ["VolatilityRegime"],
    dependencies: ["E03", "E16"],
    state_model: "LOW_VOL_CALM | NORMAL | HIGH_VOL_STRESS | UNKNOWN",
    failure_behaviour: "Missing VIX/IV stays UNKNOWN without synthetic estimation.",
    evidence_class: "DERIVED",
  },
  {
    id: "E15",
    engine: "Futures Positioning",
    category: "CORE_E00_E26",
    implementation_priority: "P2",
    purpose: "Futures OI, ΔOI, volume, basis, expiry, rollover context.",
    inputs: ["FuturesSeries", "NearNextFutures"],
    outputs: ["PositioningSummary"],
    dependencies: ["E00", "E02"],
    state_model: "LONG_BUILDUP | SHORT_BUILDUP | SHORT_COVERING | LONG_UNWINDING | NEUTRAL",
    failure_behaviour: "Descriptive context only; refuses participant identity.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E16",
    engine: "Options Context",
    category: "CORE_E00_E26",
    implementation_priority: "P2",
    purpose: "Strike-wise CE/PE OI, Volume, OI/Vol PCR, IV skew, ATM Greeks.",
    inputs: ["OptionsQuotes", "OptionGreeksSnapshot"],
    outputs: ["OptionsChainSummary"],
    dependencies: ["E00", "E02"],
    state_model: "AVAILABLE | GREEKS_UNAVAILABLE",
    failure_behaviour: "Missing Greeks remain UNAVAILABLE/UNKNOWN; never locally fabricated.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E17",
    engine: "Cross-Market & Basis",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Synchronized Spot-Futures basis, BANKNIFTY-NIFTY relative strength.",
    inputs: ["SpotBars", "FuturesBars", "MacroFeeds*"],
    outputs: ["CrossMarketReport"],
    dependencies: ["E02", "E03"],
    state_model: "ALIGNED | DIVERGENT | PARTIAL_MACRO_UNKNOWN",
    failure_behaviour: "Unconfigured macro/constituents remain explicitly UNKNOWN.",
    evidence_class: "DERIVED",
  },
  {
    id: "E18",
    engine: "Session & Event Context",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "IST market sessions, NSE 2026 holidays, opening range (09:15–09:30), scheduled events.",
    inputs: ["Clock", "HolidayCalendar", "EventCalendar"],
    outputs: ["SessionState"],
    dependencies: ["versioned_config"],
    state_model: "PRE_OPEN | OPEN | CLOSED_AFTER_HOURS | CLOSED_WEEKEND | CLOSED_HOLIDAY",
    failure_behaviour: "Missing event calendar does not invent macro events.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E19",
    engine: "Behaviour Research",
    category: "CORE_E00_E26",
    implementation_priority: "P4",
    purpose: "Organize urgency, hesitation, absorption-like, failed-progression hypotheses without intent claims.",
    inputs: ["OrderFlow", "Microstructure", "Sweeps"],
    outputs: ["BehaviourHypothesis[]"],
    dependencies: ["E06", "E11", "E12"],
    state_model: "HYPOTHESIS_ONLY",
    failure_behaviour: "Separate observable facts from hypothesis; forbid institutional claims.",
    evidence_class: "HYPOTHESIS",
  },
  {
    id: "E20",
    engine: "Evidence Governance",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Assign OBSERVED/DERIVED/PROXY/HYPOTHESIS/UNKNOWN taxonomy and detect contradictions.",
    inputs: ["AllEngineOutputs"],
    outputs: ["EvidenceAuditBundle"],
    dependencies: ["E04..E19"],
    state_model: "SUPPORTING | CONTRADICTORY | MISSING | UNKNOWN",
    failure_behaviour: "Preserve conflicts; keep evidence completeness separate from win probability.",
    evidence_class: "DERIVED",
  },
  {
    id: "E21",
    engine: "Research Classification",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Independent 4 research families: Bullish/Bearish Reversal & Continuation + Timeframe Conflict.",
    inputs: ["Structure", "Sweeps", "Zones", "HTF", "E20"],
    outputs: ["FamilyClassification[]"],
    dependencies: ["E06", "E07", "E08", "E20"],
    state_model: "WATCH | OBSERVED | CONFIRMED-AS-RESEARCH | UNRESOLVED | DATA_WARNING",
    failure_behaviour: "Never collapse conflicting HTF/LTF or incomplete sweeps into forced winner.",
    evidence_class: "HYPOTHESIS",
  },
  {
    id: "E22",
    engine: "Lifecycle & Alert Ledger",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Append-only object state transitions and deduplicated Telegram delivery tracking.",
    inputs: ["StateTransitions"],
    outputs: ["LifecycleTransitionRecord[]"],
    dependencies: ["E26"],
    state_model: "APPEND_ONLY",
    failure_behaviour: "Never overwrite historical transitions; suppress duplicate alerts.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E23",
    engine: "Candle & Event Attribution",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Link every derived label back to source candle/event IDs and event/receive/detection timestamps.",
    inputs: ["DerivedEvents", "SourceCandles"],
    outputs: ["AttributionMap[]"],
    dependencies: ["E01", "E22"],
    state_model: "ATTRIBUTED | MISSING_SOURCE",
    failure_behaviour: "Flag unattributed labels.",
    evidence_class: "DERIVED",
  },
  {
    id: "E24",
    engine: "Read-Only Dashboard & API",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Serve read-only research, health, quality, and scenario telemetry without order execution.",
    inputs: ["SQLiteStore"],
    outputs: ["JSON_API", "HTML_Terminal"],
    dependencies: ["E22", "E26"],
    state_model: "READ_ONLY",
    failure_behaviour: "Zero broker execution routes or buttons.",
    evidence_class: "OBSERVED",
  },
  {
    id: "E25",
    engine: "Deterministic Replay & Version Compare",
    category: "CORE_E00_E26",
    implementation_priority: "P5",
    purpose: "Run deterministic pipeline twice on identical history and verify matching SHA-256 fingerprints.",
    inputs: ["RawRow[]", "ResearchConfig"],
    outputs: ["ReplayReport"],
    dependencies: ["E01..E23"],
    state_model: "DETERMINISTIC_PASS | DRIFT_DETECTED",
    failure_behaviour: "Flag non-determinism immediately.",
    evidence_class: "DERIVED",
  },
  {
    id: "E26",
    engine: "Storage, Audit & Backup",
    category: "CORE_E00_E26",
    implementation_priority: "P1",
    purpose: "SQLite WAL store, config versioning, integrity checks, backup/restore, redacted logs.",
    inputs: ["DBOperations"],
    outputs: ["IntegrityReport", "BackupManifest"],
    dependencies: [],
    state_model: "CONNECTED | DEGRADED",
    failure_behaviour: "Validate backup integrity before restore; preserve pre-restore copy.",
    evidence_class: "OBSERVED",
  },
  // Implemented E27-E36 Scenario Intelligence Extensions
  {
    id: "E27",
    engine: "Scenario Registry",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Canonical versioned definitions for 10 scenario families (A01-J12) + 6 screenshot observations.",
    inputs: ["ScenarioCatalogue"],
    outputs: ["ScenarioDefinition[]"],
    dependencies: ["E26"],
    state_model: "APPROVED | PROVISIONAL | VISUAL_RESEARCH_OBSERVATION | PENDING_DEFINITION",
    failure_behaviour: "Mark unapproved thresholds as PENDING_DEFINITION / OPEN_DECISION.",
    evidence_class: "HYPOTHESIS",
  },
  {
    id: "E28",
    engine: "Event Relationship Engine",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Compute chronology, dt_seconds, bars_apart, price distance and timeframe relationships.",
    inputs: ["ResearchEvents", "QualityGate"],
    outputs: ["EventRelationship[]"],
    dependencies: ["E02", "E23"],
    state_model: "CHRONOLOGICAL_VALID | CHRONOLOGY_VIOLATION",
    failure_behaviour: "Exclude quality-failed/future-dated links.",
    evidence_class: "DERIVED",
  },
  {
    id: "E29",
    engine: "Scenario Matcher",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Deterministic matching to APPROVED scenario definitions with supporting/contradictory/missing lists.",
    inputs: ["E27", "E28", "AnalyticsState"],
    outputs: ["ScenarioMatchCandidate[]"],
    dependencies: ["E27", "E28"],
    state_model: "WATCH | CANDIDATE | CONFIRMED-AS-RESEARCH | UNRESOLVED | INVALIDATED | EXPIRED | DATA_WARNING",
    failure_behaviour: "Leave incomplete matches as WATCH/CANDIDATE/UNRESOLVED.",
    evidence_class: "HYPOTHESIS",
  },
  {
    id: "E30",
    engine: "Scenario Discovery",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Collect->Relate->Compare->Detect recurring novel sequences strictly as PROVISIONAL.",
    inputs: ["QualityPassedEvents", "E27"],
    outputs: ["ProvisionalDiscoveryCandidate[]"],
    dependencies: ["E27", "E28"],
    state_model: "PROVISIONAL",
    failure_behaviour: "Never auto-promote provisional patterns to APPROVED.",
    evidence_class: "HYPOTHESIS",
  },
  {
    id: "E31",
    engine: "Scenario Competition",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Preserve simultaneous competing hypotheses side-by-side without forcing a single winner.",
    inputs: ["ScenarioMatchCandidate[]"],
    outputs: ["CompetingHypothesesSet"],
    dependencies: ["E29"],
    state_model: "MULTI_HYPOTHESIS_ACTIVE",
    failure_behaviour: "Display all candidates with conflicting evidence intact.",
    evidence_class: "HYPOTHESIS",
  },
  {
    id: "E32",
    engine: "Regime Transition",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Record chronological Trend, Range, Volatility, and Session state transitions.",
    inputs: ["AnalyticsSnapshots", "SessionState"],
    outputs: ["RegimeTransitionRecord[]"],
    dependencies: ["E14", "E18"],
    state_model: "APPEND_ONLY",
    failure_behaviour: "Preserve multiple transitions per session (26 Nov observation).",
    evidence_class: "DERIVED",
  },
  {
    id: "E33",
    engine: "Outcome Attribution",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Attach post-window MFE/MAE/forward return outcomes without modifying original evidence.",
    inputs: ["ScenarioCases", "FutureConfirmedBars"],
    outputs: ["OutcomeAttributionRecord[]"],
    dependencies: ["E29", "E26"],
    state_model: "APPEND_ONLY",
    failure_behaviour: "Leave UNRESOLVED if outcome window bars have not completed.",
    evidence_class: "DERIVED",
  },
  {
    id: "E34",
    engine: "Probability Calibration",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Compute empirical frequencies & 95% Wilson intervals; return UNKNOWN if sample < minimum.",
    inputs: ["OutcomeAttributionRecord[]"],
    outputs: ["ProbabilityCalibrationSummary[]"],
    dependencies: ["E33"],
    state_model: "CALIBRATED | UNKNOWN",
    failure_behaviour: "Insufficient samples strictly return UNKNOWN; never fabricate percentages.",
    evidence_class: "DERIVED",
  },
  {
    id: "E35",
    engine: "No-Lookahead Auditor",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Verify pivot delay, zero repainting, no future candle access, and no outcome leakage.",
    inputs: ["Bars", "Swings", "LifecycleTransitions", "PaperSim"],
    outputs: ["NoLookaheadAuditResult"],
    dependencies: ["E03", "E07", "E25"],
    state_model: "PASS | VIOLATION_DETECTED",
    failure_behaviour: "Block release/evaluation when lookahead violation detected.",
    evidence_class: "DERIVED",
  },
  {
    id: "E36",
    engine: "Scenario Dashboard",
    category: "IMPLEMENTED_EXTENSION_E27_E36",
    implementation_priority: "EXTENSION",
    purpose: "Read-only Scenario Intelligence, Competition, Calibration, No-Lookahead & Paper Eval views.",
    inputs: ["E27..E35"],
    outputs: ["ScenarioDashboardPayload"],
    dependencies: ["E27..E35", "E24"],
    state_model: "READ_ONLY",
    failure_behaviour: "Consumes stored/derived records only; never executes orders.",
    evidence_class: "OBSERVED",
  },
];

// E00 Instrument Registry Validator
export interface InstrumentValidationResult {
  valid: boolean;
  instrument: string;
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" | string;
  state: "ACTIVE" | "EXPIRED" | "ROLLOVER" | "REJECTED";
  reason: string;
  code?: string;
  resolved_token?: string | null;
}

function findInstrumentMapMatch(
  instrumentMap: Record<string, InstrumentMeta>,
  inst: string,
  token?: string
): {
  byInstrument: { key: string; meta: InstrumentMeta; keyToken: string } | null;
  byToken: { key: string; meta: InstrumentMeta; keyToken: string } | null;
} {
  let byInstrument: { key: string; meta: InstrumentMeta; keyToken: string } | null = null;
  let byToken: { key: string; meta: InstrumentMeta; keyToken: string } | null = null;
  const cleanTok = String(token || "").trim();
  const cleanInst = String(inst || "").trim().toUpperCase();

  for (const [key, meta] of Object.entries(instrumentMap)) {
    const [, splitTok] = key.includes(":") ? key.split(":", 2) : ["", ""];
    const metaTok = String(meta.token || splitTok || "").trim();
    if (!byInstrument && String(meta.instrument || "").trim().toUpperCase() === cleanInst) {
      byInstrument = { key, meta, keyToken: metaTok };
    }
    if (cleanTok && !byToken && metaTok === cleanTok) {
      byToken = { key, meta, keyToken: metaTok };
    }
  }
  return { byInstrument, byToken };
}

export function validateInstrumentContract(
  row: Pick<
    RawRow,
    "instrument" | "asset_class" | "expiry" | "strike" | "option_type" | "underlying" | "timestamp" | "exchange" | "token"
  >,
  instrumentMap: Record<string, InstrumentMeta>,
  referenceDateIso?: string,
  opts?: { rejectUnknown?: boolean; requireDerivativeExpiry?: boolean }
): InstrumentValidationResult {
  const inst = String(row.instrument || "").trim();
  if (!inst) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: "Empty instrument symbol.",
      code: "EMPTY_INSTRUMENT",
    };
  }
  if (!["SPOT", "FUTURES", "OPTIONS", "EQUITY", "COMMODITY"].includes(row.asset_class)) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: `Unsupported asset_class '${String(row.asset_class)}'.`,
      code: "UNSUPPORTED_ASSET_CLASS",
    };
  }

  const { byInstrument, byToken } = findInstrumentMapMatch(instrumentMap || {}, inst, row.token);
  const metaEntry = byInstrument;
  const meta = metaEntry?.meta;
  const rowToken = row.token ? String(row.token).trim() : "";

  if (rowToken && byToken && String(byToken.meta.instrument || "").trim().toUpperCase() !== inst.toUpperCase()) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: `Wrong token / token-to-symbol conflict: token '${rowToken}' belongs to '${byToken.meta.instrument}', not '${inst}'.`,
      code: "TOKEN_SYMBOL_CONFLICT",
      resolved_token: byToken.keyToken,
    };
  }
  if (rowToken && metaEntry?.keyToken && metaEntry.keyToken !== rowToken) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: `Wrong token for '${inst}': received '${rowToken}', expected '${metaEntry.keyToken}'.`,
      code: "WRONG_TOKEN",
      resolved_token: metaEntry.keyToken,
    };
  }
  if (opts?.rejectUnknown && Object.keys(instrumentMap || {}).length > 0 && !metaEntry) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: `Unknown instrument '${inst}' not present in registered instrument master.`,
      code: "UNKNOWN_INSTRUMENT",
    };
  }
  if (meta && meta.asset_class !== row.asset_class) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: `Asset class mismatch for '${inst}': received '${row.asset_class}', registered as '${meta.asset_class}'.`,
      code: "ASSET_CLASS_MISMATCH",
    };
  }

  if (row.asset_class === "SPOT" && (inst.includes("-FUT") || inst.includes("-CE") || inst.includes("-PE") || inst.endsWith("-EQ"))) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: "Spot identity contaminated with derivative or equity suffix.",
      code: "SPOT_CONTAMINATION",
    };
  }
  if (row.asset_class === "EQUITY" && (inst.includes("-FUT") || inst.includes("-CE") || inst.includes("-PE") || inst.endsWith("-SPOT"))) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: "Equity identity contaminated with index/derivative suffix.",
      code: "EQUITY_CONTAMINATION",
    };
  }
  if (row.asset_class === "FUTURES" && (inst.endsWith("-SPOT") || inst.endsWith("-EQ") || inst.includes("-CE-") || inst.includes("-PE-"))) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: "Futures identity cannot merge with Spot/Equity/Options identity.",
      code: "FUTURES_CONTAMINATION",
    };
  }
  if (row.asset_class === "COMMODITY" && (inst.endsWith("-SPOT") || inst.endsWith("-EQ") || inst.includes("-CE-") || inst.includes("-PE-"))) {
    return {
      valid: false,
      instrument: inst,
      asset_class: row.asset_class,
      state: "REJECTED",
      reason: "MCX Commodity identity contaminated with non-commodity suffix.",
      code: "COMMODITY_CONTAMINATION",
    };
  }

  if (row.asset_class === "OPTIONS") {
    const exp = row.expiry || meta?.expiry;
    const strike = row.strike ?? meta?.strike;
    const rowOptType = row.option_type ? String(row.option_type).trim().toUpperCase() : null;
    const metaOptType = meta?.option_type ? String(meta.option_type).trim().toUpperCase() : null;
    const optType = rowOptType || metaOptType;
    if (!exp || strike == null || !Number.isFinite(Number(strike)) || Number(strike) <= 0 || (optType !== "CE" && optType !== "PE")) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: "Options contract requires explicit expiry, positive strike, and CE/PE type.",
        code: "INVALID_OPTION_CONTRACT",
      };
    }
    if (rowOptType && metaOptType && rowOptType !== metaOptType) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: `Wrong CE/PE mapping for '${inst}': row specifies '${rowOptType}' vs master '${metaOptType}'.`,
        code: "OPTION_TYPE_MISMATCH",
      };
    }
    if (row.strike != null && meta?.strike != null && Math.abs(Number(row.strike) - Number(meta.strike)) > 1e-6) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: `Wrong option strike for '${inst}': row strike ${row.strike} mismatches master strike ${meta.strike}.`,
        code: "OPTION_STRIKE_MISMATCH",
      };
    }
    const symParts = extractOptionPartsFromSymbol(inst);
    if (symParts.optionType && optType !== symParts.optionType) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: `Wrong CE/PE mapping on '${inst}': symbol indicates '${symParts.optionType}', contract specifies '${optType}'.`,
        code: "OPTION_TYPE_MISMATCH",
      };
    }
    if (symParts.strike !== null && Math.abs(Number(strike) - symParts.strike) > 1e-6) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: `Wrong option strike on '${inst}': symbol indicates ${symParts.strike}, contract specifies ${strike}.`,
        code: "OPTION_STRIKE_MISMATCH",
      };
    }
  }

  // Expiry validation for Futures, Options, and MCX Commodities
  const expiryStr = row.expiry || meta?.expiry;
  if ((row.asset_class === "FUTURES" || row.asset_class === "OPTIONS" || row.asset_class === "COMMODITY") && !expiryStr) {
    if (opts?.requireDerivativeExpiry || metaEntry != null) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: `Missing expiry on ${row.asset_class} contract '${inst}'.`,
        code: "MISSING_EXPIRY",
      };
    }
  }
  if (expiryStr && (row.asset_class === "FUTURES" || row.asset_class === "OPTIONS" || row.asset_class === "COMMODITY")) {
    const refMs = referenceDateIso ? Date.parse(referenceDateIso) : Date.parse(row.timestamp) || Date.now();
    const expMs = Date.parse(expiryStr);
    if (!Number.isFinite(expMs)) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: `Invalid expiry format '${expiryStr}' on '${inst}'.`,
        code: "INVALID_EXPIRY",
      };
    }
    if (Number.isFinite(refMs)) {
      const refDay = new Date(refMs).toISOString().slice(0, 10);
      const expDay = new Date(expMs).toISOString().slice(0, 10);
      if (expDay < refDay) {
        return {
          valid: false,
          instrument: inst,
          asset_class: row.asset_class,
          state: "EXPIRED",
          reason: `Wrong/expired contract: expiry ${expDay} is before ${refDay}.`,
          code: "EXPIRED_CONTRACT",
          resolved_token: metaEntry?.keyToken ?? (rowToken || null),
        };
      }
      if (expDay === refDay) {
        return {
          valid: true,
          instrument: inst,
          asset_class: row.asset_class,
          state: "ROLLOVER",
          reason: `Expiry day (${expDay}) rollover active.`,
          code: "ROLLOVER",
          resolved_token: metaEntry?.keyToken ?? (rowToken || null),
        };
      }
    }
  }

  return {
    valid: true,
    instrument: inst,
    asset_class: row.asset_class,
    state: "ACTIVE",
    reason: "Valid isolated contract identity.",
    code: "OK",
    resolved_token: metaEntry?.keyToken ?? (rowToken || null),
  };
}

// E02 Quality Gate Evaluation (independent quote & depth freshness + anomaly blocking)
export interface QualityGateReport {
  overall_state: QualityState;
  quote_age_seconds: number | null;
  depth_age_seconds: number | null;
  quote_state: QualityState;
  depth_state: QualityState;
  greeks_state: QualityState;
  blocked_dependencies: string[];
  issue_counts: Record<string, number>;
  issues: Array<Record<string, unknown>>;
}

export function evaluateQualityGate(params: {
  rows: RawRow[];
  lastQuoteIso: string | null;
  lastDepthIso: string | null;
  hasGreeks: boolean;
  instrumentMap?: Record<string, InstrumentMeta>;
  maxSkewSeconds?: number;
  staleThresholdSeconds?: number;
  nowMs?: number;
}): QualityGateReport {
  const nowMs = params.nowMs ?? Date.now();
  const staleLimit = params.staleThresholdSeconds ?? 120;
  const maxSkew = params.maxSkewSeconds ?? 60;
  const issues: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  const lastByStream = new Map<string, string>();
  const nonNeg = ["volume", "bid_size", "ask_size", "trade_size", "oi"] as const;

  for (let i = 0; i < params.rows.length; i++) {
    const r = params.rows[i];
    const rowNum = r.row_number ?? i + 1;
    if (params.instrumentMap && Object.keys(params.instrumentMap).length) {
      const cv = validateInstrumentContract(r, params.instrumentMap);
      if (!cv.valid) {
        issues.push({ row: rowNum, code: cv.state === "EXPIRED" ? "WRONG_EXPIRY" : "CONTRACT_REJECTED", severity: "ERROR", detail: cv.reason });
      }
    }
    const key = `${r.asset_class}::${r.instrument}::${r.timestamp}::${r.sequence ?? ""}`;
    if (seen.has(key)) issues.push({ row: rowNum, code: "DUPLICATE", severity: "WARNING" });
    seen.add(key);

    if (r.open != null && r.high != null && r.low != null && r.close != null) {
      if (!(r.low <= Math.min(r.open, r.close) && Math.max(r.open, r.close) <= r.high)) {
        issues.push({ row: rowNum, code: "INVALID_OHLC", severity: "ERROR" });
      }
    }
    if (r.asset_class === "SPOT" && [r.bid, r.ask, r.bid_size, r.ask_size, r.volume, r.oi].some((v) => v != null)) {
      issues.push({ row: rowNum, code: "SPOT_HAS_NON_INDEX_FIELDS", severity: "WARNING" });
    }
    if (r.bid != null && r.ask != null && r.bid > r.ask) {
      issues.push({ row: rowNum, code: "CROSSED_QUOTE", severity: "WARNING" });
    }
    for (const k of nonNeg) {
      const val = r[k];
      if (val != null && val < 0) issues.push({ row: rowNum, code: `NEGATIVE_${k.toUpperCase()}`, severity: "ERROR" });
    }
    const sk = `${r.asset_class}:${r.instrument}`;
    const prevTs = lastByStream.get(sk);
    const curMs = Date.parse(r.timestamp);
    const prevMs = prevTs ? Date.parse(prevTs) : NaN;
    if (prevTs && (Number.isFinite(curMs) && Number.isFinite(prevMs) ? curMs < prevMs : r.timestamp < prevTs)) {
      issues.push({ row: rowNum, code: "OUT_OF_ORDER", severity: "WARNING" });
    }
    if (!prevTs || (Number.isFinite(curMs) && Number.isFinite(prevMs) ? curMs > prevMs : r.timestamp > prevTs)) {
      lastByStream.set(sk, r.timestamp);
    }

    if (r.receive_time) {
      const a = Date.parse(r.timestamp);
      const b = Date.parse(r.receive_time);
      if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(b - a) / 1000 > maxSkew) {
        issues.push({ row: rowNum, code: "EVENT_RECEIVE_SKEW", severity: "WARNING" });
      }
    }
  }

  const quoteAge = params.lastQuoteIso && Number.isFinite(Date.parse(params.lastQuoteIso))
    ? Math.max(0, Math.round((nowMs - Date.parse(params.lastQuoteIso)) / 1000))
    : null;
  const depthAge = params.lastDepthIso && Number.isFinite(Date.parse(params.lastDepthIso))
    ? Math.max(0, Math.round((nowMs - Date.parse(params.lastDepthIso)) / 1000))
    : null;

  const quoteState: QualityState =
    quoteAge == null ? "UNKNOWN" : quoteAge > staleLimit ? "DEGRADED" : "HEALTHY";
  const depthState: QualityState =
    depthAge == null ? "UNKNOWN" : depthAge > staleLimit ? "DEGRADED" : "HEALTHY";
  const greeksState: QualityState = params.hasGreeks ? "HEALTHY" : "UNKNOWN";

  const hasError = issues.some((x) => x.severity === "ERROR");
  const hasWarn = issues.some((x) => x.severity === "WARNING");

  const blocked: string[] = [];
  if (hasError) blocked.push("E03_BARS_ON_INVALID_OHLC", "E07_STRUCTURE_ON_INVALID_INPUT");
  if (depthState !== "HEALTHY") blocked.push("E05_DEPTH_DISTRIBUTION", "E12_DEPTH_IMBALANCE");
  if (greeksState !== "HEALTHY") blocked.push("E16_OPTIONS_GREEKS_IV");
  if (quoteState === "UNKNOWN" && params.rows.length === 0) blocked.push("ALL_LIVE_ENGINES");

  const overallState: QualityState = hasError
    ? "INVALID"
    : quoteState === "UNKNOWN" && params.rows.length === 0
    ? "UNKNOWN"
    : quoteState === "DEGRADED" || depthState === "DEGRADED" || hasWarn
    ? "DEGRADED"
    : "HEALTHY";

  const issueCounts: Record<string, number> = {};
  for (const iss of issues) {
    const code = String(iss.code);
    issueCounts[code] = (issueCounts[code] || 0) + 1;
  }

  return {
    overall_state: overallState,
    quote_age_seconds: quoteAge,
    depth_age_seconds: depthAge,
    quote_state: quoteState,
    depth_state: depthState,
    greeks_state: greeksState,
    blocked_dependencies: blocked,
    issue_counts: issueCounts,
    issues: issues.slice(-100),
  };
}

// E08 Full 7-Stage Zone Lifecycle Evaluation (no lookahead)
export type ZoneFreshnessState =
  | "FRESH"
  | "TESTED"
  | "PARTIAL_MITIGATION"
  | "FULL_MITIGATION"
  | "INVALIDATED"
  | "EXPIRED";

export interface ZoneLifecycleObject {
  zone_id: string;
  zone_type: "BULLISH_OB" | "BEARISH_OB" | "BULLISH_FVG" | "BEARISH_FVG";
  origin_time: string;
  source_candle_ids: string[];
  lower: number;
  upper: number;
  midpoint: number;
  lifecycle_state: ZoneLifecycleState;
  zone_freshness: ZoneFreshnessState;
  touches: number;
  first_tested_time: string | null;
  invalidated_time: string | null;
  transitions: Array<{ from: ZoneLifecycleState | null; to: ZoneLifecycleState; time: string; reason: string }>;
  evidence_class: EvidenceLabel;
}

export interface OverlappingOpposingZoneWarning {
  warning_code: "CONFLICTING_OPPOSING_ZONE";
  bull_zone_id: string;
  bear_zone_id: string;
  bull_zone_type: string;
  bear_zone_type: string;
  overlap_low: number;
  overlap_high: number;
  detail: string;
}

export function detectOverlappingOpposingZones(
  zones: Array<{
    zone_id: string;
    zone_type: string;
    lower: number;
    upper: number;
    lifecycle_state?: string;
    status?: string;
  }>
): OverlappingOpposingZoneWarning[] {
  const closed = new Set(["INVALIDATED", "EXPIRED", "FULL_MITIGATION"]);
  const openZones = zones.filter((z) => {
    const st = String(z.lifecycle_state || z.status || "ACTIVE").toUpperCase();
    return Number.isFinite(z.lower) && Number.isFinite(z.upper) && z.upper > z.lower && z.lower > 0 && !closed.has(st);
  });
  const bulls = openZones.filter((z) => z.zone_type.startsWith("BULLISH"));
  const bears = openZones.filter((z) => z.zone_type.startsWith("BEARISH"));
  const warnings: OverlappingOpposingZoneWarning[] = [];

  for (const bz of bulls) {
    for (const sz of bears) {
      const ovLow = Math.max(bz.lower, sz.lower);
      const ovHigh = Math.min(bz.upper, sz.upper);
      if (ovHigh > ovLow) {
        const lowR = Math.round(ovLow * 100) / 100;
        const highR = Math.round(ovHigh * 100) / 100;
        warnings.push({
          warning_code: "CONFLICTING_OPPOSING_ZONE",
          bull_zone_id: bz.zone_id,
          bear_zone_id: sz.zone_id,
          bull_zone_type: bz.zone_type,
          bear_zone_type: sz.zone_type,
          overlap_low: lowR,
          overlap_high: highR,
          detail: `Overlapping opposing ${bz.zone_type} [${bz.lower}–${bz.upper}] & ${sz.zone_type} [${sz.lower}–${sz.upper}] (${lowR}–${highR})`,
        });
      }
    }
  }
  return warnings;
}

export function evaluateZoneLifecycles(
  bars: RawRow[],
  expiryBars = 60,
  opts?: { fvgMinGap?: number; obMinimumBody?: number }
): ZoneLifecycleObject[] {
  if (bars.length < 5) return [];
  const zones: ZoneLifecycleObject[] = [];
  const minFvgGap = opts?.fvgMinGap ?? 0;
  const minObBody = opts?.obMinimumBody ?? 0;

  for (let i = 2; i < bars.length; i++) {
    const b0 = bars[i - 2], b1 = bars[i - 1], b2 = bars[i];
    const h0 = b0.high ?? b0.close, l0 = b0.low ?? b0.close;
    const h2 = b2.high ?? b2.close, l2 = b2.low ?? b2.close;
    const o1 = b1.open ?? b1.close, c1 = b1.close;
    const obBody = Math.abs(c1 - o1);

    const candidates: Array<Pick<ZoneLifecycleObject, "zone_type" | "lower" | "upper" | "origin_time">> = [];
    if (l2 > h0 && (l2 - h0) >= minFvgGap) {
      candidates.push({ zone_type: "BULLISH_FVG", lower: h0, upper: l2, origin_time: b2.timestamp });
    }
    if (h2 < l0 && (l0 - h2) >= minFvgGap) {
      candidates.push({ zone_type: "BEARISH_FVG", lower: h2, upper: l0, origin_time: b2.timestamp });
    }
    if (c1 < o1 && obBody >= minObBody && b2.close > (b1.high ?? b1.close)) {
      candidates.push({ zone_type: "BULLISH_OB", lower: b1.low ?? b1.close, upper: b1.high ?? b1.close, origin_time: b1.timestamp });
    }
    if (c1 > o1 && obBody >= minObBody && b2.close < (b1.low ?? b1.close)) {
      candidates.push({ zone_type: "BEARISH_OB", lower: b1.low ?? b1.close, upper: b1.high ?? b1.close, origin_time: b1.timestamp });
    }

    for (const c of candidates) {
      if (!Number.isFinite(c.lower) || !Number.isFinite(c.upper) || c.lower <= 0 || c.upper <= c.lower) {
        continue;
      }
      const mid = (c.lower + c.upper) / 2;
      const isBull = c.zone_type.startsWith("BULLISH");
      let state: ZoneLifecycleState = "ACTIVE";
      const transitions: ZoneLifecycleObject["transitions"] = [
        { from: null, to: "CREATED", time: c.origin_time, reason: `${c.zone_type} detected` },
        { from: "CREATED", to: "ACTIVE", time: b2.timestamp, reason: "Zone activated after formation bar close" },
      ];
      let touches = 0;
      let firstTested: string | null = null;
      let invalidatedAt: string | null = null;

      for (let j = i + 1; j < bars.length; j++) {
        const fb = bars[j];
        const fHi = fb.high ?? fb.close;
        const fLo = fb.low ?? fb.close;
        const age = j - i;

        if (isBull) {
          if (fb.close < c.lower) {
            transitions.push({ from: state, to: "INVALIDATED", time: fb.timestamp, reason: "Close below bullish zone lower bound" });
            state = "INVALIDATED";
            invalidatedAt = fb.timestamp;
            break;
          }
          if (fLo <= c.upper && fHi >= c.lower) {
            touches++;
            if (!firstTested) firstTested = fb.timestamp;
            const nextState: ZoneLifecycleState =
              fLo <= c.lower ? "FULL_MITIGATION" : fLo <= mid ? "PARTIAL_MITIGATION" : "TESTED";
            if (nextState !== state) {
              transitions.push({ from: state, to: nextState, time: fb.timestamp, reason: `Zone touched (low ${fLo} vs mid ${mid.toFixed(2)})` });
              state = nextState;
            }
          }
        } else {
          if (fb.close > c.upper) {
            transitions.push({ from: state, to: "INVALIDATED", time: fb.timestamp, reason: "Close above bearish zone upper bound" });
            state = "INVALIDATED";
            invalidatedAt = fb.timestamp;
            break;
          }
          if (fHi >= c.lower && fLo <= c.upper) {
            touches++;
            if (!firstTested) firstTested = fb.timestamp;
            const nextState: ZoneLifecycleState =
              fHi >= c.upper ? "FULL_MITIGATION" : fHi >= mid ? "PARTIAL_MITIGATION" : "TESTED";
            if (nextState !== state) {
              transitions.push({ from: state, to: nextState, time: fb.timestamp, reason: `Zone touched (high ${fHi} vs mid ${mid.toFixed(2)})` });
              state = nextState;
            }
          }
        }

        if (age >= expiryBars) {
          transitions.push({ from: state, to: "EXPIRED", time: fb.timestamp, reason: `Exceeded ${expiryBars} bars without invalidation` });
          state = "EXPIRED";
          break;
        }
      }

      const zoneFreshness: ZoneFreshnessState =
        state === "INVALIDATED"
          ? "INVALIDATED"
          : state === "EXPIRED"
          ? "EXPIRED"
          : state === "FULL_MITIGATION"
          ? "FULL_MITIGATION"
          : state === "PARTIAL_MITIGATION"
          ? "PARTIAL_MITIGATION"
          : state === "TESTED" || touches > 0
          ? "TESTED"
          : "FRESH";

      zones.push({
        zone_id: `${c.zone_type}_${c.origin_time}_${Math.round(c.lower * 100)}`,
        zone_type: c.zone_type,
        origin_time: c.origin_time,
        source_candle_ids: [b0.timestamp, b1.timestamp, b2.timestamp],
        lower: Math.round(c.lower * 100) / 100,
        upper: Math.round(c.upper * 100) / 100,
        midpoint: Math.round(mid * 100) / 100,
        lifecycle_state: state,
        zone_freshness: zoneFreshness,
        touches,
        first_tested_time: firstTested,
        invalidated_time: invalidatedAt,
        transitions,
        evidence_class: "DERIVED",
      });
    }
  }
  return zones;
}

// E06 Sweep 7-Stage Lifecycle Evaluator
export interface SweepLifecycleObject {
  sweep_id: string;
  liquidity_id: string | null;
  event: "SSL_SWEEP" | "BSL_SWEEP";
  direction: "BULLISH" | "BEARISH";
  reference_level: number;
  reference_price: number;
  level: number;
  extreme: number;
  touches: number;
  breach_time: string;
  time: string;
  source_candles: string[];
  lifecycle_state: SweepLifecycleState;
  evidence_class: EvidenceLabel;
  detail: string;
}

export function evaluateSweepLifecycle(
  bars: RawRow[],
  lookback = 12,
  followBars = 4,
  liqLevels?: LiquidityLevelObject[]
): SweepLifecycleObject[] {
  const out: SweepLifecycleObject[] = [];
  if (bars.length <= lookback + 1) return out;
  const levels = liqLevels && liqLevels.length ? liqLevels : evaluateLiquidityLevels(bars);

  const matchLiquidity = (side: "BULLISH" | "BEARISH", price: number): LiquidityLevelObject | null => {
    const allowed = side === "BULLISH" ? new Set(["SSL", "EQL", "PDL"]) : new Set(["BSL", "EQH", "PDH"]);
    let best: LiquidityLevelObject | null = null;
    let bestDist = Infinity;
    for (const lv of levels) {
      if (!allowed.has(lv.liquidity_type)) continue;
      const d = Math.abs(lv.price - price);
      const tol = Math.max(price * 0.004, 1e-6);
      if (d <= tol && d < bestDist) {
        best = lv;
        bestDist = d;
      }
    }
    return best;
  };

  for (let i = lookback; i < bars.length; i++) {
    const window = bars.slice(i - lookback, i);
    let refHigh = -Infinity;
    let refHighTime = window[0]?.timestamp || "";
    let refLow = Infinity;
    let refLowTime = window[0]?.timestamp || "";
    for (const x of window) {
      const hi = x.high ?? x.close;
      const lo = x.low ?? x.close;
      if (hi > refHigh) {
        refHigh = hi;
        refHighTime = x.timestamp;
      }
      if (lo < refLow) {
        refLow = lo;
        refLowTime = x.timestamp;
      }
    }
    const cur = bars[i];
    const curHi = cur.high ?? cur.close;
    const curLo = cur.low ?? cur.close;

    if (curLo < refLow) {
      let state: SweepLifecycleState = cur.close >= refLow ? "RECLAIM_OR_REJECTION" : "BREACH_OBSERVED";
      const endIdx = Math.min(bars.length - 1, i + followBars);
      const after = bars.slice(i + 1, endIdx + 1);
      if (after.length >= 2) {
        const reclaimed = cur.close >= refLow || after.some((b) => b.close > refLow);
        const continuedDown = after.every((b) => b.close < refLow);
        if (continuedDown) state = "FAILED";
        else if (reclaimed && after[after.length - 1].close > (cur.high ?? cur.close)) state = "RESOLVED";
      } else if (i >= bars.length - 1) {
        state = cur.close >= refLow ? "RECLAIM_OR_REJECTION" : "UNRESOLVED";
      }
      const roundedRef = Math.round(refLow * 100) / 100;
      const matchedLiq = matchLiquidity("BULLISH", roundedRef);
      out.push({
        sweep_id: `SSL_${cur.timestamp}_${Math.round(refLow * 100)}`,
        liquidity_id: matchedLiq?.level_id ?? `SSL_WINDOW_${refLowTime}_${Math.round(refLow * 100)}`,
        event: "SSL_SWEEP",
        direction: "BULLISH",
        reference_level: roundedRef,
        reference_price: roundedRef,
        level: roundedRef,
        extreme: Math.round(curLo * 100) / 100,
        touches: matchedLiq ? Math.max(1, matchedLiq.touches) : 1,
        breach_time: cur.timestamp,
        time: cur.timestamp,
        source_candles: [refLowTime, cur.timestamp].filter(Boolean),
        lifecycle_state: state,
        evidence_class: "DERIVED",
        detail: `SSL breach below ${refLow.toFixed(2)} -> ${state}`,
      });
    }
    if (curHi > refHigh) {
      let state: SweepLifecycleState = cur.close <= refHigh ? "RECLAIM_OR_REJECTION" : "BREACH_OBSERVED";
      const endIdx = Math.min(bars.length - 1, i + followBars);
      const after = bars.slice(i + 1, endIdx + 1);
      if (after.length >= 2) {
        const rejected = cur.close <= refHigh || after.some((b) => b.close < refHigh);
        const continuedUp = after.every((b) => b.close > refHigh);
        if (continuedUp) state = "FAILED";
        else if (rejected && after[after.length - 1].close < (cur.low ?? cur.close)) state = "RESOLVED";
      } else if (i >= bars.length - 1) {
        state = cur.close <= refHigh ? "RECLAIM_OR_REJECTION" : "UNRESOLVED";
      }
      const roundedRef = Math.round(refHigh * 100) / 100;
      const matchedLiq = matchLiquidity("BEARISH", roundedRef);
      out.push({
        sweep_id: `BSL_${cur.timestamp}_${Math.round(refHigh * 100)}`,
        liquidity_id: matchedLiq?.level_id ?? `BSL_WINDOW_${refHighTime}_${Math.round(refHigh * 100)}`,
        event: "BSL_SWEEP",
        direction: "BEARISH",
        reference_level: roundedRef,
        reference_price: roundedRef,
        level: roundedRef,
        extreme: Math.round(curHi * 100) / 100,
        touches: matchedLiq ? Math.max(1, matchedLiq.touches) : 1,
        breach_time: cur.timestamp,
        time: cur.timestamp,
        source_candles: [refHighTime, cur.timestamp].filter(Boolean),
        lifecycle_state: state,
        evidence_class: "DERIVED",
        detail: `BSL breach above ${refHigh.toFixed(2)} -> ${state}`,
      });
    }
  }
  return out;
}

// E21 Independent 4-Family Classifier (strictly prevents regression failures)
export interface FourFamilyStatus {
  family: "BULLISH_REVERSAL" | "BEARISH_REVERSAL" | "BULLISH_CONTINUATION" | "BEARISH_CONTINUATION";
  state: "WATCH" | "OBSERVED" | "CONFIRMED-AS-RESEARCH" | "UNRESOLVED" | "TIMEFRAME_CONFLICT" | "DATA_WARNING";
  supporting: string[];
  contradictory: string[];
  missing: string[];
  supporting_evidence?: string[];
  contradictory_evidence?: string[];
  missing_evidence?: string[];
  evidence_class: EvidenceLabel;
}

export function evaluateFourFamilies(params: {
  htfTrend: "BULLISH" | "BEARISH" | "NEUTRAL" | "UNAVAILABLE";
  hasSslSweep: boolean;
  hasBslSweep: boolean;
  sweepFollowsContinuationBreakDown: boolean;
  sweepFollowsContinuationBreakUp: boolean;
  hasBullChoch: boolean;
  hasBearChoch: boolean;
  hasBullDisplacement: boolean;
  hasBearDisplacement: boolean;
  hasBullZoneRetest: boolean;
  hasBearZoneRetest: boolean;
  qualityState: QualityState;
}): FourFamilyStatus[] {
  const withAliases = (item: FourFamilyStatus): FourFamilyStatus => ({
    ...item,
    supporting_evidence: item.supporting,
    contradictory_evidence: item.contradictory,
    missing_evidence: item.missing,
  });

  if (params.qualityState === "INVALID") {
    return (["BULLISH_REVERSAL", "BEARISH_REVERSAL", "BULLISH_CONTINUATION", "BEARISH_CONTINUATION"] as const).map((f) =>
      withAliases({
        family: f,
        state: "DATA_WARNING",
        supporting: [],
        contradictory: ["Data quality gate INVALID"],
        missing: [],
        evidence_class: "UNKNOWN",
      })
    );
  }

  // Bullish Reversal: SSL breach followed by downward continuation MUST NOT become bullish reversal
  const bullRevSup: string[] = [];
  const bullRevCon: string[] = [];
  const bullRevMis: string[] = [];
  if (params.hasSslSweep) bullRevSup.push("SSL_SWEEP_OR_RECLAIM");
  else bullRevMis.push("SSL_SWEEP");
  if (params.hasBullChoch) bullRevSup.push("BULLISH_CHOCH");
  else bullRevMis.push("BULLISH_CHOCH");
  if (params.hasBullDisplacement) bullRevSup.push("BULLISH_DISPLACEMENT");
  if (params.sweepFollowsContinuationBreakDown) bullRevCon.push("POST_SSL_BEARISH_CONTINUATION");
  if (params.htfTrend === "BEARISH") bullRevCon.push("BEARISH_HTF_CONFLICT");

  const bullRevState: FourFamilyStatus["state"] =
    params.sweepFollowsContinuationBreakDown
      ? "UNRESOLVED"
      : params.hasBullChoch && params.htfTrend === "BEARISH"
      ? "TIMEFRAME_CONFLICT"
      : params.hasSslSweep && params.hasBullChoch && params.hasBullDisplacement
      ? "CONFIRMED-AS-RESEARCH"
      : params.hasSslSweep || params.hasBullChoch
      ? "WATCH"
      : "UNRESOLVED";

  // Bearish Reversal: BSL breach/reclaim WITHOUT bearish CHoCH remains candidate/unresolved (WATCH/UNRESOLVED)
  const bearRevSup: string[] = [];
  const bearRevCon: string[] = [];
  const bearRevMis: string[] = [];
  if (params.hasBslSweep) bearRevSup.push("BSL_SWEEP_OR_RECLAIM");
  else bearRevMis.push("BSL_SWEEP");
  if (params.hasBearChoch) bearRevSup.push("BEARISH_CHOCH");
  else bearRevMis.push("BEARISH_CHOCH");
  if (params.hasBearDisplacement) bearRevSup.push("BEARISH_DISPLACEMENT");
  if (params.sweepFollowsContinuationBreakUp) bearRevCon.push("POST_BSL_BULLISH_CONTINUATION");
  if (params.htfTrend === "BULLISH") bearRevCon.push("BULLISH_HTF_CONFLICT");

  const bearRevState: FourFamilyStatus["state"] =
    params.sweepFollowsContinuationBreakUp || !params.hasBearChoch
      ? params.hasBslSweep
        ? "WATCH"
        : "UNRESOLVED"
      : params.htfTrend === "BULLISH"
      ? "TIMEFRAME_CONFLICT"
      : params.hasBslSweep && params.hasBearChoch && params.hasBearDisplacement
      ? "CONFIRMED-AS-RESEARCH"
      : "WATCH";

  // Bullish Continuation
  const bullContSup: string[] = [];
  const bullContCon: string[] = [];
  const bullContMis: string[] = [];
  if (params.htfTrend === "BULLISH") bullContSup.push("HTF_BULLISH");
  else if (params.htfTrend === "BEARISH") bullContCon.push("HTF_BEARISH");
  else bullContMis.push("HTF_BULLISH");
  if (params.hasBullZoneRetest) bullContSup.push("BULL_OB_OR_FVG_RETEST");
  if (params.hasBullDisplacement) bullContSup.push("BULLISH_DISPLACEMENT");

  const bullContState: FourFamilyStatus["state"] =
    params.htfTrend === "BEARISH" && (params.hasBullChoch || params.hasBullDisplacement)
      ? "TIMEFRAME_CONFLICT"
      : params.htfTrend === "BULLISH" && params.hasBullZoneRetest && params.hasBullDisplacement
      ? "CONFIRMED-AS-RESEARCH"
      : bullContSup.length >= 1
      ? "OBSERVED"
      : "UNRESOLVED";

  // Bearish Continuation
  const bearContSup: string[] = [];
  const bearContCon: string[] = [];
  const bearContMis: string[] = [];
  if (params.htfTrend === "BEARISH") bearContSup.push("HTF_BEARISH");
  else if (params.htfTrend === "BULLISH") bearContCon.push("HTF_BULLISH");
  else bearContMis.push("HTF_BEARISH");
  if (params.hasBearZoneRetest) bearContSup.push("BEAR_OB_OR_FVG_RETEST");
  if (params.hasBearDisplacement) bearContSup.push("BEARISH_DISPLACEMENT");
  if (params.sweepFollowsContinuationBreakDown) bearContSup.push("SSL_BREACH_THEN_CONTINUATION_DOWN");

  const bearContState: FourFamilyStatus["state"] =
    params.htfTrend === "BULLISH" && (params.hasBearChoch || params.hasBearDisplacement)
      ? "TIMEFRAME_CONFLICT"
      : params.htfTrend === "BEARISH" && (params.hasBearZoneRetest || params.sweepFollowsContinuationBreakDown) && params.hasBearDisplacement
      ? "CONFIRMED-AS-RESEARCH"
      : bearContSup.length >= 1
      ? "OBSERVED"
      : "UNRESOLVED";

  return [
    withAliases({ family: "BULLISH_REVERSAL", state: bullRevState, supporting: bullRevSup, contradictory: bullRevCon, missing: bullRevMis, evidence_class: "HYPOTHESIS" }),
    withAliases({ family: "BEARISH_REVERSAL", state: bearRevState, supporting: bearRevSup, contradictory: bearRevCon, missing: bearRevMis, evidence_class: "HYPOTHESIS" }),
    withAliases({ family: "BULLISH_CONTINUATION", state: bullContState, supporting: bullContSup, contradictory: bullContCon, missing: bullContMis, evidence_class: "HYPOTHESIS" }),
    withAliases({ family: "BEARISH_CONTINUATION", state: bearContState, supporting: bearContSup, contradictory: bearContCon, missing: bearContMis, evidence_class: "HYPOTHESIS" }),
  ];
}

// E25 Deterministic Replay Verifier
export function runDeterministicReplayCheck(
  rows: RawRow[],
  config: ResearchConfig
): {
  deterministic: boolean;
  audit_status: "PASS" | "INCOMPLETE" | "FAILED";
  run1_hash: string;
  run2_hash: string;
  bars_count: number;
  bars_replayed: number;
  expected_bars: number;
  processed_bars: number;
  skipped_bars: number;
  invalid_bars: number;
  data_range: { from: string | null; to: string | null };
  zones_count: number;
  sweeps_count: number;
} {
  let invalidBars = 0;
  const validRows = rows.filter((r) => {
    const tsOk = Number.isFinite(Date.parse(String(r?.timestamp || "")));
    const closeOk = typeof r?.close === "number" && Number.isFinite(r.close) && r.close > 0;
    if (!tsOk || !closeOk) {
      invalidBars++;
      return false;
    }
    return true;
  });
  const sorted = validRows.slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

  const executeOnce = () => {
    const zones = evaluateZoneLifecycles(sorted, 60, {
      fvgMinGap: config.fvg_min_gap,
      obMinimumBody: config.ob_minimum_body,
    });
    const sweeps = evaluateSweepLifecycle(sorted, 12, config.sweep_followup_bars);
    const payload = JSON.stringify({ config_hash: config.config_hash, zones, sweeps });
    return {
      hash: crypto.createHash("sha256").update(payload).digest("hex"),
      zonesCount: zones.length,
      sweepsCount: sweeps.length,
    };
  };
  const r1 = executeOnce();
  const r2 = executeOnce();
  const deterministic = r1.hash === r2.hash;
  const barsReplayed = sorted.length;
  const auditStatus: "PASS" | "INCOMPLETE" | "FAILED" =
    barsReplayed === 0 ? "INCOMPLETE" : deterministic && invalidBars === 0 ? "PASS" : "FAILED";

  return {
    deterministic,
    audit_status: auditStatus,
    run1_hash: r1.hash,
    run2_hash: r2.hash,
    bars_count: barsReplayed,
    bars_replayed: barsReplayed,
    expected_bars: rows.length,
    processed_bars: barsReplayed,
    skipped_bars: rows.length - barsReplayed,
    invalid_bars: invalidBars,
    data_range: {
      from: sorted[0]?.timestamp ?? null,
      to: sorted[sorted.length - 1]?.timestamp ?? null,
    },
    zones_count: r1.zonesCount,
    sweeps_count: r1.sweepsCount,
  };
}

export function buildTransitionId(
  objectType: LifecycleTransitionRecord["object_type"],
  objectId: string,
  prev: string | null,
  next: string,
  eventTime: string
): string {
  return crypto
    .createHash("sha1")
    .update(`${objectType}|${objectId}|${prev || "NONE"}|${next}|${eventTime}`)
    .digest("hex")
    .slice(0, 20);
}

// E01 Ingestion Quarantine & Capability Matrix
export function ingestWithQuarantine(
  rows: RawRow[],
  instrumentMap: Record<string, InstrumentMeta> = {},
  opts?: { rejectUnknown?: boolean; requireDerivativeExpiry?: boolean; referenceDateIso?: string }
): { valid: RawRow[]; quarantined: QuarantinedRecord[] } {
  const valid: RawRow[] = [];
  const quarantined: QuarantinedRecord[] = [];
  const nowIso = new Date().toISOString();

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const rawRef = r.raw_ref || `${r.source || "INGEST"}:${r.instrument || "UNKNOWN"}:${r.timestamp || "NO_TS"}:${r.row_number ?? i + 1}`;
    const tsMs = Date.parse(String(r.timestamp || ""));
    let reason: string | null = null;

    if (!r.timestamp || !Number.isFinite(tsMs)) {
      reason = "Missing or unparseable timestamp";
    } else if (typeof r.close !== "number" || !Number.isFinite(r.close) || r.close <= 0) {
      reason = "Invalid non-positive or non-finite close price";
    } else if (!["SPOT", "FUTURES", "OPTIONS", "EQUITY", "COMMODITY"].includes(String(r.asset_class))) {
      reason = `Unsupported asset_class '${String(r.asset_class)}'`;
    } else if (!String(r.instrument || "").trim()) {
      reason = "Missing instrument identifier";
    } else {
      const cv = validateInstrumentContract(r, instrumentMap, opts?.referenceDateIso, opts);
      if (!cv.valid) {
        reason = cv.reason;
      }
    }

    if (reason) {
      quarantined.push({
        quarantine_id: crypto.createHash("sha1").update(`${rawRef}|${reason}`).digest("hex").slice(0, 16),
        quarantined_at: nowIso,
        asset_class: String(r.asset_class || "UNKNOWN"),
        instrument: String(r.instrument || "UNKNOWN"),
        timestamp: r.timestamp ? String(r.timestamp) : null,
        reason,
        raw_ref: rawRef,
      });
    } else {
      valid.push({ ...r, raw_ref: rawRef });
    }
  }
  return { valid, quarantined };
}

export function buildCapabilityMatrix(params: {
  spotCount: number;
  futCount: number;
  optCount: number;
  equityCount?: number;
  depthCount: number;
  hasGreeks: boolean;
  hasIntermarket: boolean;
  hasVix?: boolean;
}): StreamCapabilityEntry[] {
  const eqCount = params.equityCount ?? 0;
  return [
    {
      stream: "SPOT",
      available: params.spotCount > 0,
      evidence_class: params.spotCount > 0 ? "OBSERVED" : "UNKNOWN",
      supported_fields: ["ltp", "open", "high", "low", "close", "timestamp"],
      unavailable_fields: ["volume", "oi", "bid", "ask", "depth"],
      limitation: "NSE Spot Index does not carry volume, OI, or order-book depth.",
    },
    {
      stream: "FUTURES",
      available: params.futCount > 0,
      evidence_class: params.futCount > 0 ? "OBSERVED" : "UNKNOWN",
      supported_fields: ["ltp", "ohlc", "volume_delta", "oi", "bid", "ask"],
      unavailable_fields: ["participant_identity", "true_l3_aggressor_flag"],
      limitation: "Delta/CVD derived from Futures bars/ticks is PROXY unless true tick-side is provided.",
    },
    {
      stream: "OPTIONS",
      available: params.optCount > 0,
      evidence_class: params.optCount > 0 ? "OBSERVED" : "UNKNOWN",
      supported_fields: ["strike", "expiry", "option_type", "ltp", "oi", "volume"],
      unavailable_fields: ["full_historical_option_oi_tick_replay"],
      limitation: "Options chain quotes and 5m/1D historical candles cover ATM +/- strikes on nearest expiry.",
    },
    {
      stream: "EQUITY",
      available: eqCount > 0,
      evidence_class: eqCount > 0 ? "OBSERVED" : "UNKNOWN",
      supported_fields: ["ltp", "ohlc", "volume", "day_change_pct"],
      unavailable_fields: ["official_exchange_real_time_index_weight_feed"],
      limitation: "Constituent NSE cash equities use STARTER_WEIGHT_APPROX weights until official weight feed is configured.",
    },
    {
      stream: "DEPTH",
      available: params.depthCount > 0,
      evidence_class: params.depthCount > 0 ? "OBSERVED" : "UNKNOWN",
      supported_fields: ["best_5_bids", "best_5_asks", "level_qty", "orders_count", "additions_cancellations"],
      unavailable_fields: ["hidden_iceberg_liquidity", "full_market_by_order_l3"],
      limitation: "Displayed depth is cancellable limit quantity; missing depth disables depth metrics (never zero-filled).",
    },
    {
      stream: "GREEKS",
      available: params.hasGreeks,
      evidence_class: params.hasGreeks ? "OBSERVED" : "UNKNOWN",
      supported_fields: ["delta", "gamma", "theta", "vega", "implied_volatility"],
      unavailable_fields: ["broker_rho"],
      limitation: "Supplied via Angel One Option Greeks API; missing Greeks remain UNKNOWN.",
    },
    {
      stream: "INTERMARKET",
      available: params.hasIntermarket || eqCount > 0,
      evidence_class: params.hasIntermarket || params.hasVix || eqCount > 0 ? "DERIVED" : "UNKNOWN",
      supported_fields: [
        "BANKNIFTY_SPOT",
        "NIFTY_SPOT",
        ...(params.hasVix ? ["INDIA_VIX"] : []),
        ...(eqCount > 0 ? ["CONSTITUENT_STOCKS"] : []),
      ],
      unavailable_fields: ["GIFT_NIFTY", "USDINR", "DXY", "US_YIELDS", "CRUDE_OIL", "FII_DII"],
      limitation: "Unentitled external macro feeds stay explicitly UNKNOWN.",
    },
  ];
}

// E03 Bar Completeness & Late-Arrival Revision Auditing
export function assessBarCompleteness(params: {
  bars: RawRow[];
  timeframe: TimeframeKey;
  assetClass: "SPOT" | "FUTURES";
  expectedIntervalSec: number;
  nowMs?: number;
  lateRevisions?: number;
}): BarCompletenessRecord {
  const nowMs = params.nowMs ?? Date.now();
  const intervalMs = Math.max(60, params.expectedIntervalSec) * 1000;
  let confirmed = 0;
  let forming = 0;
  let lastConfirmed: string | null = null;
  let lastForming: string | null = null;

  for (const b of params.bars) {
    const startMs = Date.parse(b.timestamp);
    if (!Number.isFinite(startMs)) continue;
    if (startMs + intervalMs <= nowMs) {
      confirmed++;
      lastConfirmed = b.timestamp;
    } else {
      forming++;
      lastForming = b.timestamp;
    }
  }

  return {
    timeframe: params.timeframe,
    asset_class: params.assetClass,
    total_bars: params.bars.length,
    confirmed_closed_bars: confirmed,
    forming_bars: forming,
    last_confirmed_time: lastConfirmed,
    last_forming_time: lastForming,
    source_event_range: {
      from: params.bars.length ? params.bars[0].timestamp : null,
      to: params.bars.length ? params.bars[params.bars.length - 1].timestamp : null,
    },
    late_revisions: params.lateRevisions ?? 0,
  };
}

export function emitBarRevisionEvent(params: {
  instrument: string;
  assetClass: string;
  timeframe: TimeframeKey;
  barTime: string;
  prevClose: number;
  nextClose: number;
  receivedAt?: string;
}): BarRevisionEvent {
  const receivedAt = params.receivedAt || new Date().toISOString();
  return {
    revision_id: crypto
      .createHash("sha1")
      .update(`${params.instrument}|${params.timeframe}|${params.barTime}|${params.nextClose}|${receivedAt}`)
      .digest("hex")
      .slice(0, 16),
    instrument: params.instrument,
    asset_class: params.assetClass,
    timeframe: params.timeframe,
    bar_time: params.barTime,
    previous_close: Math.round(params.prevClose * 100) / 100,
    revised_close: Math.round(params.nextClose * 100) / 100,
    received_at: receivedAt,
    reason: "Late-arriving tick updated an earlier bar bucket without silent overwrite",
  };
}

// E04 Structured Liquidity Level Objects (strictly separate from E06 sweeps)
export function evaluateLiquidityLevels(
  bars: RawRow[],
  eqTol = 0.0005,
  assetClass: "SPOT" | "FUTURES" | "COMMODITY" | "EQUITY" | "OPTIONS" | string = "FUTURES"
): LiquidityLevelObject[] {
  const upAc = String(assetClass || "FUTURES").toUpperCase();
  const normalizedAsset: LiquidityLevelObject["asset_class"] =
    upAc === "SPOT" || upAc === "FUTURES" || upAc === "EQUITY" || upAc === "OPTIONS" || upAc === "COMMODITY"
      ? upAc
      : "FUTURES";
  if (bars.length < 7) return [];
  const levels: LiquidityLevelObject[] = [];
  const lb = 3;
  const highs: Array<{ idx: number; price: number; time: string }> = [];
  const lows: Array<{ idx: number; price: number; time: string }> = [];

  for (let i = lb; i < bars.length - lb; i++) {
    const hi = bars[i].high ?? bars[i].close;
    const lo = bars[i].low ?? bars[i].close;
    let isH = true;
    let isL = true;
    for (let j = i - lb; j <= i + lb; j++) {
      if (j === i) continue;
      if ((bars[j].high ?? bars[j].close) >= hi) isH = false;
      if ((bars[j].low ?? bars[j].close) <= lo) isL = false;
    }
    if (isH) highs.push({ idx: i, price: hi, time: bars[i].timestamp });
    if (isL) lows.push({ idx: i, price: lo, time: bars[i].timestamp });
  }

  const classifyHighState = (price: number, startIdx: number): { state: LiquidityLifecycleState; touches: number } => {
    let touches = 1;
    let state: LiquidityLifecycleState = "ACTIVE";
    for (let j = startIdx + 1; j < bars.length; j++) {
      const b = bars[j];
      const hi = b.high ?? b.close;
      if (b.close > price * (1 + eqTol)) {
        return { state: "CONSUMED", touches: touches + 1 };
      }
      if (hi >= price * (1 - eqTol)) {
        touches++;
        state = "INTERACTED";
      }
      if (j - startIdx > 120 && state === "ACTIVE") state = "EXPIRED";
    }
    return { state, touches };
  };

  const classifyLowState = (price: number, startIdx: number): { state: LiquidityLifecycleState; touches: number } => {
    let touches = 1;
    let state: LiquidityLifecycleState = "ACTIVE";
    for (let j = startIdx + 1; j < bars.length; j++) {
      const b = bars[j];
      const lo = b.low ?? b.close;
      if (b.close < price * (1 - eqTol)) {
        return { state: "CONSUMED", touches: touches + 1 };
      }
      if (lo <= price * (1 + eqTol)) {
        touches++;
        state = "INTERACTED";
      }
      if (j - startIdx > 120 && state === "ACTIVE") state = "EXPIRED";
    }
    return { state, touches };
  };

  // EQH / BSL from recent swing highs
  for (let i = Math.max(0, highs.length - 6); i < highs.length; i++) {
    const cur = highs[i];
    const prev = i > 0 ? highs[i - 1] : null;
    const isEqh = prev !== null && prev.price > 0 && Math.abs(cur.price - prev.price) / prev.price <= eqTol;
    const st = classifyHighState(cur.price, cur.idx);
    levels.push({
      level_id: `${isEqh ? "EQH" : "BSL"}_${cur.time}_${Math.round(cur.price * 100)}`,
      liquidity_type: isEqh ? "EQH" : "BSL",
      asset_class: normalizedAsset,
      price: Math.round(cur.price * 100) / 100,
      source_bar_time: cur.time,
      touches: isEqh ? Math.max(2, st.touches) : st.touches,
      state: st.state,
      evidence_class: "DERIVED",
    });
  }

  // EQL / SSL from recent swing lows
  for (let i = Math.max(0, lows.length - 6); i < lows.length; i++) {
    const cur = lows[i];
    const prev = i > 0 ? lows[i - 1] : null;
    const isEql = prev !== null && prev.price > 0 && Math.abs(cur.price - prev.price) / prev.price <= eqTol;
    const st = classifyLowState(cur.price, cur.idx);
    levels.push({
      level_id: `${isEql ? "EQL" : "SSL"}_${cur.time}_${Math.round(cur.price * 100)}`,
      liquidity_type: isEql ? "EQL" : "SSL",
      asset_class: normalizedAsset,
      price: Math.round(cur.price * 100) / 100,
      source_bar_time: cur.time,
      touches: isEql ? Math.max(2, st.touches) : st.touches,
      state: st.state,
      evidence_class: "DERIVED",
    });
  }

  // PDH & PDL over window
  let pdh = -Infinity;
  let pdhIdx = 0;
  let pdl = Infinity;
  let pdlIdx = 0;
  for (let i = 0; i < bars.length; i++) {
    const hi = bars[i].high ?? bars[i].close;
    const lo = bars[i].low ?? bars[i].close;
    if (hi > pdh) { pdh = hi; pdhIdx = i; }
    if (lo < pdl) { pdl = lo; pdlIdx = i; }
  }
  if (Number.isFinite(pdh)) {
    const st = classifyHighState(pdh, pdhIdx);
    levels.push({
      level_id: `PDH_${bars[pdhIdx].timestamp}`,
      liquidity_type: "PDH",
      asset_class: normalizedAsset,
      price: Math.round(pdh * 100) / 100,
      source_bar_time: bars[pdhIdx].timestamp,
      touches: st.touches,
      state: st.state,
      evidence_class: "DERIVED",
    });
  }
  if (Number.isFinite(pdl)) {
    const st = classifyLowState(pdl, pdlIdx);
    levels.push({
      level_id: `PDL_${bars[pdlIdx].timestamp}`,
      liquidity_type: "PDL",
      asset_class: normalizedAsset,
      price: Math.round(pdl * 100) / 100,
      source_bar_time: bars[pdlIdx].timestamp,
      touches: st.touches,
      state: st.state,
      evidence_class: "DERIVED",
    });
  }

  return levels;
}

// E05 Displayed Depth Concentration, Withdrawal, Replenishment & Persistence (all 5 book levels)
export function evaluateDepthResiliency(snapshots: DepthSnapshot[]): DepthResiliencySummary {
  if (!snapshots.length) {
    return {
      state: "DISABLED_MISSING_DEPTH",
      snapshots_analyzed: 0,
      replenishment_events: 0,
      withdrawal_events: 0,
      bid_additions: 0,
      bid_cancellations: 0,
      ask_additions: 0,
      ask_cancellations: 0,
      net_added_qty: 0,
      net_cancelled_qty: 0,
      persistence_ratio: null,
      top_bid_concentration: null,
      top_ask_concentration: null,
      limitation: "Mode 3 depth snapshots unavailable; depth outputs explicitly disabled (never treated as zero).",
    };
  }

  let replenishment = 0;
  let withdrawal = 0;
  let bidAdditions = 0;
  let bidCancellations = 0;
  let askAdditions = 0;
  let askCancellations = 0;
  let netAddedQty = 0;
  let netCancelledQty = 0;
  let persistentSteps = 0;

  for (let i = 1; i < snapshots.length; i++) {
    const prev = snapshots[i - 1];
    const cur = snapshots[i];
    let stepWithdrawn = false;

    const compareSide = (
      prevLevels: DepthSnapshot["bids"],
      curLevels: DepthSnapshot["bids"],
      isBid: boolean
    ) => {
      const prevMap = new Map<number, number>();
      const curMap = new Map<number, number>();
      for (const lv of prevLevels.slice(0, 5)) prevMap.set(lv.price, (prevMap.get(lv.price) || 0) + lv.quantity);
      for (const lv of curLevels.slice(0, 5)) curMap.set(lv.price, (curMap.get(lv.price) || 0) + lv.quantity);
      const prices = new Set<number>([...prevMap.keys(), ...curMap.keys()]);
      for (const px of prices) {
        const pq = prevMap.get(px) ?? 0;
        const cq = curMap.get(px) ?? 0;
        if (cq > pq) {
          replenishment++;
          netAddedQty += cq - pq;
          if (isBid) bidAdditions++;
          else askAdditions++;
        } else if (cq < pq) {
          withdrawal++;
          netCancelledQty += pq - cq;
          stepWithdrawn = true;
          if (isBid) bidCancellations++;
          else askCancellations++;
        }
      }
    };

    compareSide(prev.bids || [], cur.bids || [], true);
    compareSide(prev.asks || [], cur.asks || [], false);
    if (!stepWithdrawn) persistentSteps++;
  }

  const latest = snapshots[snapshots.length - 1];
  const topBid = latest.bids.length
    ? latest.bids.reduce((best, b) => (b.quantity > best.quantity ? b : best), latest.bids[0])
    : null;
  const topAsk = latest.asks.length
    ? latest.asks.reduce((best, a) => (a.quantity > best.quantity ? a : best), latest.asks[0])
    : null;

  return {
    state: "AVAILABLE",
    snapshots_analyzed: snapshots.length,
    replenishment_events: replenishment,
    withdrawal_events: withdrawal,
    bid_additions: bidAdditions,
    bid_cancellations: bidCancellations,
    ask_additions: askAdditions,
    ask_cancellations: askCancellations,
    net_added_qty: Math.round(netAddedQty),
    net_cancelled_qty: Math.round(netCancelledQty),
    persistence_ratio:
      snapshots.length > 1 ? Math.round((persistentSteps / (snapshots.length - 1)) * 100) / 100 : 1,
    top_bid_concentration: topBid ? { price: topBid.price, qty: topBid.quantity } : null,
    top_ask_concentration: topAsk ? { price: topAsk.price, qty: topAsk.quantity } : null,
    limitation: "Displayed order book reflects modifiable/cancellable visible quotes across top 5 levels, not executed trades or hidden liquidity.",
  };
}

// E13 Descriptive Non-Causal Market Impact Records
export function computeMarketImpactRecords(bars: RawRow[], windowSize = 5): MarketImpactRecord[] {
  const valid = bars.filter((b) => typeof b.volume === "number" && b.volume > 0);
  if (valid.length < windowSize) return [];
  const out: MarketImpactRecord[] = [];
  for (let i = 0; i + windowSize <= valid.length; i += windowSize) {
    const win = valid.slice(i, i + windowSize);
    const totalVol = win.reduce((acc, b) => acc + (b.volume || 0), 0);
    const startP = win[0].open ?? win[0].close;
    const endP = win[win.length - 1].close;
    const delta = Math.round((endP - startP) * 100) / 100;
    const impact = totalVol > 0 ? Math.round((Math.abs(delta) / totalVol) * 1000 * 1000) / 1000 : null;
    out.push({
      window_start: win[0].timestamp,
      window_end: win[win.length - 1].timestamp,
      bars_count: win.length,
      total_volume: Math.round(totalVol),
      price_change_pts: delta,
      impact_per_1k_vol: impact,
      causal_claim: false,
      method: "DERIVED_DESCRIPTIVE",
    });
  }
  return out;
}

// E19 Behaviour Research Hypotheses (strictly separated from observable facts & intent claims)
export function evaluateBehaviourHypotheses(params: {
  sweeps: Array<{ direction: string; time?: string; bar_start?: string; level?: number }>;
  cvdSlope: number;
  depthResiliency: DepthResiliencySummary;
  rangePosPct: number | null;
  displacements: Array<{ ratio: number; dir: number; is_displacement: boolean }>;
  nowIso: string;
}): BehaviourHypothesisRecord[] {
  const out: BehaviourHypothesisRecord[] = [];
  const latestDisp = [...params.displacements].reverse().find((d) => d.is_displacement);
  const lastSweep = params.sweeps[params.sweeps.length - 1];

  if (latestDisp) {
    const dir = latestDisp.dir > 0 ? "BULLISH" : "BEARISH";
    out.push({
      hypothesis_id: `HYP_URGENCY_${dir}`,
      hypothesis_type: "URGENCY",
      direction: dir,
      observable_evidence: [`Range expansion ${latestDisp.ratio}x ATR20 (${dir} close)`],
      boundary_note: "Describes observed range expansion only; never infers institutional urgency or participant identity.",
      evidence_class: "HYPOTHESIS",
      timestamp: params.nowIso,
    });
  } else {
    out.push({
      hypothesis_id: "HYP_HESITATION_RANGE",
      hypothesis_type: "HESITATION",
      direction: "NEUTRAL",
      observable_evidence: [
        "No >1.5x ATR displacement in window",
        ...(params.rangePosPct != null ? [`Range position ${params.rangePosPct}%`] : []),
      ],
      boundary_note: "Observed price compression only; competing continuation or reversal explanations remain valid.",
      evidence_class: "HYPOTHESIS",
      timestamp: params.nowIso,
    });
  }

  if (Math.abs(params.cvdSlope) > 0 && !latestDisp) {
    out.push({
      hypothesis_id: "HYP_ABSORPTION_LIKE",
      hypothesis_type: "ABSORPTION_LIKE",
      direction: params.cvdSlope > 0 ? "BULLISH" : "BEARISH",
      observable_evidence: [
        `CVD proxy slope ${params.cvdSlope > 0 ? "+" : ""}${Math.round(params.cvdSlope)} without displacement expansion`,
        `Depth resiliency: ${params.depthResiliency.state}`,
      ],
      boundary_note: "Positive/negative delta proxy without price progress remains PROXY/HYPOTHESIS, not institutional absorption fact.",
      evidence_class: "HYPOTHESIS",
      timestamp: params.nowIso,
    });
  }

  if (lastSweep) {
    out.push({
      hypothesis_id: `HYP_SWEEP_TRAPPED_${lastSweep.direction}`,
      hypothesis_type: lastSweep.direction === "BULLISH" ? "FAILED_PROGRESSION" : "TRAPPED_POSITION",
      direction: lastSweep.direction === "BULLISH" ? "BULLISH" : "BEARISH",
      observable_evidence: [
        `${lastSweep.direction} sweep near ${lastSweep.level ?? "--"} at ${lastSweep.time || lastSweep.bar_start || params.nowIso}`,
      ],
      boundary_note: "Candidate trapped-flow hypothesis only; cannot prove stop execution or trader intent.",
      evidence_class: "HYPOTHESIS",
      timestamp: params.nowIso,
    });
  }

  return out;
}

// E23 Candle & Event Attribution (links labels to source candle IDs + all 5 timestamps)
export function buildCandleAttributions(params: {
  bars: RawRow[];
  swings: Array<{ time: string; type: string; price: number }>;
  sweeps: Array<{ time?: string; bar_start?: string; event: string; level?: number }>;
  breaks: Array<{ time: string; event: string; price: number }>;
  zones: Array<{ time?: string; origin_time?: string; zone_type: string; lower: number; upper: number; source_candle_ids?: string[] }>;
  nowIso?: string;
}): CandleAttributionRecord[] {
  const nowIso = params.nowIso || new Date().toISOString();
  const barByTs = new Map(params.bars.map((b) => [b.timestamp, b]));
  const records: CandleAttributionRecord[] = [];

  for (const sw of params.swings.slice(-8)) {
    const bar = barByTs.get(sw.time);
    records.push({
      attribution_id: `ATTR_SWING_${sw.type}_${sw.time}`,
      label_type: "SWING",
      label_value: `${sw.type} @ ${sw.price}`,
      source_candle_ids: [sw.time],
      raw_ref: bar?.raw_ref || `${bar?.instrument || "SERIES"}:${sw.time}`,
      event_time: sw.time,
      receive_time: bar?.receive_time || sw.time,
      detection_time: nowIso,
      recording_time: nowIso,
      confirmation_time: nowIso,
      evidence_class: "DERIVED",
    });
  }

  for (const br of params.breaks.slice(-8)) {
    const bar = barByTs.get(br.time);
    records.push({
      attribution_id: `ATTR_BRK_${br.event}_${br.time}`,
      label_type: "STRUCTURE_BREAK",
      label_value: `${br.event} @ ${br.price}`,
      source_candle_ids: [br.time],
      raw_ref: bar?.raw_ref || `${bar?.instrument || "SERIES"}:${br.time}`,
      event_time: br.time,
      receive_time: bar?.receive_time || br.time,
      detection_time: nowIso,
      recording_time: nowIso,
      confirmation_time: br.time,
      evidence_class: "DERIVED",
    });
  }

  for (const swp of params.sweeps.slice(-6)) {
    const ts = swp.time || swp.bar_start || nowIso;
    const bar = barByTs.get(ts);
    records.push({
      attribution_id: `ATTR_SWP_${swp.event}_${ts}`,
      label_type: "SWEEP",
      label_value: `${swp.event} @ ${swp.level ?? "--"}`,
      source_candle_ids: [ts],
      raw_ref: bar?.raw_ref || `${bar?.instrument || "SERIES"}:${ts}`,
      event_time: ts,
      receive_time: bar?.receive_time || ts,
      detection_time: nowIso,
      recording_time: nowIso,
      confirmation_time: ts,
      evidence_class: "DERIVED",
    });
  }

  for (const z of params.zones.slice(-8)) {
    const ts = z.origin_time || z.time || nowIso;
    const bar = barByTs.get(ts);
    records.push({
      attribution_id: `ATTR_ZONE_${z.zone_type}_${ts}`,
      label_type: "ZONE",
      label_value: `${z.zone_type} [${z.lower}-${z.upper}]`,
      source_candle_ids: z.source_candle_ids?.length ? z.source_candle_ids : [ts],
      raw_ref: bar?.raw_ref || `${bar?.instrument || "SERIES"}:${ts}`,
      event_time: ts,
      receive_time: bar?.receive_time || ts,
      detection_time: nowIso,
      recording_time: nowIso,
      confirmation_time: ts,
      evidence_class: "DERIVED",
    });
  }

  return records;
}

// E25 Identical-Input Version Comparison (cfgA vs cfgB)
export function runReplayVersionComparison(
  bars: RawRow[],
  cfgA: ResearchConfig,
  cfgB: ResearchConfig
): ReplayVersionComparisonResult {
  const clean = bars.slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  const zonesA = evaluateZoneLifecycles(clean, 60);
  const zonesB = evaluateZoneLifecycles(clean, 40);
  const sweepsA = evaluateSweepLifecycle(clean, 12, cfgA.sweep_followup_bars);
  const sweepsB = evaluateSweepLifecycle(clean, 12, cfgB.sweep_followup_bars);

  const sweepDiff = Math.abs(sweepsA.length - sweepsB.length) +
    sweepsA.filter((s, idx) => sweepsB[idx]?.lifecycle_state !== s.lifecycle_state).length;
  const zoneDiff = Math.abs(zonesA.length - zonesB.length) +
    zonesA.filter((z, idx) => zonesB[idx]?.lifecycle_state !== z.lifecycle_state).length;

  return {
    version_a: `${cfgA.version} (followup=${cfgA.sweep_followup_bars}, expiry=60)`,
    version_b: `${cfgB.version} (followup=${cfgB.sweep_followup_bars}, expiry=40)`,
    bars_count: clean.length,
    zones_a: zonesA.length,
    zones_b: zonesB.length,
    sweeps_a: sweepsA.length,
    sweeps_b: sweepsB.length,
    diff_summary: `Zone state/count delta=${zoneDiff}, Sweep state/count delta=${sweepDiff} on identical ${clean.length}-bar dataset.`,
    limitations: ["Version comparison varies only declared ResearchConfig parameters on identical confirmed bars."],
  };
}

// E07 Structure Hierarchy (BOS vs CHoCH, Internal vs External, Protected High/Low Tracking)
export function evaluateStructureWithProtectedSwings(
  bars: RawRow[],
  swingLookback = 3
): {
  external_swings: Array<{ type: "HH" | "HL" | "LH" | "LL"; price: number; time: string; idx: number; hierarchy: "EXTERNAL" }>;
  internal_swings: Array<{ type: "HH" | "HL" | "LH" | "LL"; price: number; time: string; idx: number; hierarchy: "INTERNAL" }>;
  breaks: StructureBreakRecord[];
  protected_swings: ProtectedSwingRecord[];
  latest_protected_high: ProtectedSwingRecord | null;
  latest_protected_low: ProtectedSwingRecord | null;
  structure_bias: "BULLISH" | "BEARISH" | "NEUTRAL";
} {
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const detectPivots = (lb: number) => {
    const highs: Array<{ idx: number; price: number; time: string; type: "HH" | "LH" }> = [];
    const lows: Array<{ idx: number; price: number; time: string; type: "HL" | "LL" }> = [];
    for (let i = lb; i < bars.length - lb; i++) {
      const hi = bars[i].high ?? bars[i].close;
      const lo = bars[i].low ?? bars[i].close;
      let isH = true;
      let isL = true;
      for (let j = i - lb; j <= i + lb; j++) {
        if (j === i) continue;
        if ((bars[j].high ?? bars[j].close) >= hi) isH = false;
        if ((bars[j].low ?? bars[j].close) <= lo) isL = false;
      }
      if (isH) {
        const prev = highs[highs.length - 1];
        highs.push({ idx: i, price: round2(hi), time: bars[i].timestamp, type: !prev || hi >= prev.price ? "HH" : "LH" });
      }
      if (isL) {
        const prev = lows[lows.length - 1];
        lows.push({ idx: i, price: round2(lo), time: bars[i].timestamp, type: !prev || lo >= prev.price ? "HL" : "LL" });
      }
    }
    return { highs, lows };
  };

  const ext = detectPivots(Math.max(2, swingLookback));
  const intl = detectPivots(1);

  const externalSwings = [
    ...ext.highs.map((h) => ({ type: h.type, price: h.price, time: h.time, idx: h.idx, hierarchy: "EXTERNAL" as const })),
    ...ext.lows.map((l) => ({ type: l.type, price: l.price, time: l.time, idx: l.idx, hierarchy: "EXTERNAL" as const })),
  ].sort((a, b) => a.idx - b.idx);

  const internalSwings = [
    ...intl.highs.map((h) => ({ type: h.type, price: h.price, time: h.time, idx: h.idx, hierarchy: "INTERNAL" as const })),
    ...intl.lows.map((l) => ({ type: l.type, price: l.price, time: l.time, idx: l.idx, hierarchy: "INTERNAL" as const })),
  ].sort((a, b) => a.idx - b.idx);

  const breaks: StructureBreakRecord[] = [];
  const protectedSwings: ProtectedSwingRecord[] = [];
  let trend: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL";
  let protHigh: ProtectedSwingRecord | null = null;
  let protLow: ProtectedSwingRecord | null = null;

  const startIdx = Math.max(2, swingLookback * 2);
  for (let i = startIdx; i < bars.length; i++) {
    const b = bars[i];
    const prev = bars[i - 1];
    const pH = ext.highs.filter((s) => s.idx < i - swingLookback).slice(-1)[0];
    const pL = ext.lows.filter((s) => s.idx < i - swingLookback).slice(-1)[0];
    const intH = intl.highs.filter((s) => s.idx < i - 1).slice(-1)[0];
    const intL = intl.lows.filter((s) => s.idx < i - 1).slice(-1)[0];

    if (pH && prev.close <= pH.price && b.close > pH.price) {
      const kind: "BOS" | "CHOCH" = trend === "BULLISH" ? "BOS" : "CHOCH";
      const event: StructureBreakRecord["event"] = kind === "BOS" ? "BULLISH_BOS" : "BULLISH_CHOCH";
      if (protHigh && protHigh.status === "ACTIVE" && b.close > protHigh.price) {
        protHigh.status = "BROKEN";
      }
      if (pL) {
        protLow = {
          kind: "PROTECTED_LOW",
          price: pL.price,
          time: pL.time,
          confirmed_by_event: event,
          status: "ACTIVE",
        };
        protectedSwings.push({ ...protLow });
      }
      trend = "BULLISH";
      breaks.push({
        event,
        break_kind: kind,
        hierarchy: "EXTERNAL",
        direction: "BULLISH",
        time: b.timestamp,
        price: round2(b.close),
        reference: pH.price,
        reference_time: pH.time,
        reference_idx: pH.idx,
        protected_ref: protLow?.price ?? null,
        idx: i,
        evidence: "DERIVED",
      });
    } else if (pL && prev.close >= pL.price && b.close < pL.price) {
      const kind: "BOS" | "CHOCH" = trend === "BEARISH" ? "BOS" : "CHOCH";
      const event: StructureBreakRecord["event"] = kind === "BOS" ? "BEARISH_BOS" : "BEARISH_CHOCH";
      if (protLow && protLow.status === "ACTIVE" && b.close < protLow.price) {
        protLow.status = "BROKEN";
      }
      if (pH) {
        protHigh = {
          kind: "PROTECTED_HIGH",
          price: pH.price,
          time: pH.time,
          confirmed_by_event: event,
          status: "ACTIVE",
        };
        protectedSwings.push({ ...protHigh });
      }
      trend = "BEARISH";
      breaks.push({
        event,
        break_kind: kind,
        hierarchy: "EXTERNAL",
        direction: "BEARISH",
        time: b.timestamp,
        price: round2(b.close),
        reference: pL.price,
        reference_time: pL.time,
        reference_idx: pL.idx,
        protected_ref: protHigh?.price ?? null,
        idx: i,
        evidence: "DERIVED",
      });
    } else if (intH && prev.close <= intH.price && b.close > intH.price) {
      const kind: "BOS" | "CHOCH" = trend === "BEARISH" ? "CHOCH" : "BOS";
      breaks.push({
        event: kind === "BOS" ? "BULLISH_BOS" : "BULLISH_CHOCH",
        break_kind: kind,
        hierarchy: "INTERNAL",
        direction: "BULLISH",
        time: b.timestamp,
        price: round2(b.close),
        reference: intH.price,
        reference_time: intH.time,
        reference_idx: intH.idx,
        protected_ref: protLow?.price ?? intL?.price ?? null,
        idx: i,
        evidence: "DERIVED",
      });
    } else if (intL && prev.close >= intL.price && b.close < intL.price) {
      const kind: "BOS" | "CHOCH" = trend === "BULLISH" ? "CHOCH" : "BOS";
      breaks.push({
        event: kind === "BOS" ? "BEARISH_BOS" : "BEARISH_CHOCH",
        break_kind: kind,
        hierarchy: "INTERNAL",
        direction: "BEARISH",
        time: b.timestamp,
        price: round2(b.close),
        reference: intL.price,
        reference_time: intL.time,
        reference_idx: intL.idx,
        protected_ref: protHigh?.price ?? intH?.price ?? null,
        idx: i,
        evidence: "DERIVED",
      });
    }
  }

  return {
    external_swings: externalSwings,
    internal_swings: internalSwings,
    breaks,
    protected_swings: protectedSwings.slice(-16),
    latest_protected_high: protHigh,
    latest_protected_low: protLow,
    structure_bias: trend,
  };
}

// E08 Separate FVG & OB objects
export function splitSeparatedZones<T extends { zone_type?: unknown }>(zones: T[]): {
  fvg_zones: T[];
  ob_zones: T[];
} {
  return {
    fvg_zones: zones.filter((z) => String(z.zone_type || "").includes("FVG")),
    ob_zones: zones.filter((z) => String(z.zone_type || "").includes("OB")),
  };
}

// E11 / E12 / Checklist §5 Order-Flow Footprint (DERIVED via Lee-Ready on live ticks; PROXY on OHLCV bars), Stacked Imbalance, & Divergence
export function evaluateOrderFlowExtras(params: {
  futBars: RawRow[];
  latestDepth: DepthSnapshot | null;
  vwapSeries: Array<{ time: string; price: number; vwap: number; cvd: number; volume: number }>;
  liveQuoteTicks?: RawRow[];
  bins?: number;
}): {
  trade_side_method: TradeSideMethod;
  derived_buy_vol: number | null;
  derived_sell_vol: number | null;
  derived_cvd: number | null;
  footprint_proxy: FootprintLevelProxy[];
  stacked_imbalance: StackedImbalanceSummary;
  order_flow_divergence: OrderFlowDivergenceSummary;
} {
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const recentBars = params.futBars.slice(-40);
  const binCount = params.bins ?? 12;
  const hasVolume = recentBars.some((b) => typeof b.volume === "number" && b.volume > 0);

  // Check if live Mode 3 ticks have true quote + trade prices for Lee-Ready classification
  const validQuoteTicks = (params.liveQuoteTicks || []).filter(
    (t) =>
      typeof t.bid === "number" &&
      typeof t.ask === "number" &&
      t.bid > 0 &&
      t.ask >= t.bid &&
      typeof (t.trade_price ?? t.close) === "number" &&
      Number(t.trade_price ?? t.close) > 0 &&
      typeof t.volume === "number" &&
      t.volume > 0
  );
  const hasLiveLeeReady = validQuoteTicks.length >= 3;
  const tradeSideMethod: TradeSideMethod = hasLiveLeeReady
    ? "DERIVED"
    : hasVolume
    ? "PROXY"
    : "UNKNOWN";

  let derivedBuyVol: number | null = null;
  let derivedSellVol: number | null = null;
  let derivedCvd: number | null = null;
  const footprintProxy: FootprintLevelProxy[] = [];

  if (hasLiveLeeReady) {
    const sliceTicks = validQuoteTicks.slice(-300);
    const minP = Math.min(...sliceTicks.map((t) => Number(t.trade_price ?? t.close)));
    const maxP = Math.max(...sliceTicks.map((t) => Number(t.trade_price ?? t.close)));
    const step = maxP > minP ? (maxP - minP) / binCount : 1;
    const buckets = Array.from({ length: binCount }, (_, idx) => ({
      price_low: round2(minP + idx * step),
      price_high: round2(minP + (idx + 1) * step),
      midpoint: round2(minP + (idx + 0.5) * step),
      buy_vol_proxy: 0,
      sell_vol_proxy: 0,
    }));

    let buySum = 0;
    let sellSum = 0;
    let prevTradePx = Number(sliceTicks[0].trade_price ?? sliceTicks[0].close);
    let lastDir: 1 | -1 = 1;

    for (const t of sliceTicks) {
      const vol = Number(t.volume || 0);
      if (vol <= 0) continue;
      const px = Number(t.trade_price ?? t.close);
      const bid = Number(t.bid);
      const ask = Number(t.ask);
      const mid = (bid + ask) / 2;

      // Lee-Ready Quote + Tick Rule:
      // >= ask -> buyer initiated; <= bid -> seller initiated; inside spread -> compare midpoint & prior trade price
      let side: 1 | -1;
      if (px >= ask) side = 1;
      else if (px <= bid) side = -1;
      else if (px > mid) side = 1;
      else if (px < mid) side = -1;
      else if (px > prevTradePx) side = 1;
      else if (px < prevTradePx) side = -1;
      else side = lastDir;

      lastDir = side;
      prevTradePx = px;

      const idx = maxP > minP ? Math.min(binCount - 1, Math.max(0, Math.floor(((px - minP) / (maxP - minP)) * binCount))) : 0;
      if (side > 0) {
        buySum += vol;
        buckets[idx].buy_vol_proxy += vol;
      } else {
        sellSum += vol;
        buckets[idx].sell_vol_proxy += vol;
      }
    }

    derivedBuyVol = Math.round(buySum);
    derivedSellVol = Math.round(sellSum);
    derivedCvd = Math.round(buySum - sellSum);

    for (const bk of buckets) {
      if (bk.buy_vol_proxy > 0 || bk.sell_vol_proxy > 0) {
        footprintProxy.push({
          price_low: bk.price_low,
          price_high: bk.price_high,
          midpoint: bk.midpoint,
          buy_vol_proxy: Math.round(bk.buy_vol_proxy),
          sell_vol_proxy: Math.round(bk.sell_vol_proxy),
          delta_proxy: Math.round(bk.buy_vol_proxy - bk.sell_vol_proxy),
          evidence_class: "DERIVED",
        });
      }
    }
  } else if (recentBars.length && hasVolume) {
    // Footprint proxy buckets (buy_vol_proxy / sell_vol_proxy inferred only from bar close vs open)
    const minP = Math.min(...recentBars.map((b) => b.low ?? b.close));
    const maxP = Math.max(...recentBars.map((b) => b.high ?? b.close));
    const step = maxP > minP ? (maxP - minP) / binCount : 0;
    if (step > 0) {
      const buckets = Array.from({ length: binCount }, (_, idx) => ({
        price_low: round2(minP + idx * step),
        price_high: round2(minP + (idx + 1) * step),
        midpoint: round2(minP + (idx + 0.5) * step),
        buy_vol_proxy: 0,
        sell_vol_proxy: 0,
      }));
      for (const b of recentBars) {
        const vol = typeof b.volume === "number" && b.volume > 0 ? b.volume : 0;
        if (!vol) continue;
        const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((b.close - minP) / (maxP - minP)) * binCount)));
        if (b.close >= (b.open ?? b.close)) buckets[idx].buy_vol_proxy += vol;
        else buckets[idx].sell_vol_proxy += vol;
      }
      for (const bk of buckets) {
        if (bk.buy_vol_proxy > 0 || bk.sell_vol_proxy > 0) {
          footprintProxy.push({
            price_low: bk.price_low,
            price_high: bk.price_high,
            midpoint: bk.midpoint,
            buy_vol_proxy: Math.round(bk.buy_vol_proxy),
            sell_vol_proxy: Math.round(bk.sell_vol_proxy),
            delta_proxy: Math.round(bk.buy_vol_proxy - bk.sell_vol_proxy),
            evidence_class: "PROXY",
          });
        }
      }
    }
  }

  // Stacked Imbalance from displayed Mode 3 Depth (>= 3 consecutive levels with >= 1.5x ratio)
  let stackedImbalance: StackedImbalanceSummary = {
    state: "DISABLED_MISSING_DEPTH",
    consecutive_levels: 0,
    side: "NONE",
    evidence_class: "UNKNOWN",
    detail: "Missing Mode 3 depth disables stacked imbalance (never treated as zero).",
  };
  if (params.latestDepth && (params.latestDepth.bids.length || params.latestDepth.asks.length)) {
    const levels = Math.min(params.latestDepth.bids.length, params.latestDepth.asks.length);
    let bidStreak = 0;
    let askStreak = 0;
    let maxBidStreak = 0;
    let maxAskStreak = 0;
    for (let i = 0; i < levels; i++) {
      const bq = params.latestDepth.bids[i]?.quantity || 0;
      const aq = params.latestDepth.asks[i]?.quantity || 0;
      if (aq > 0 && bq / aq >= 1.5) {
        bidStreak++;
        askStreak = 0;
      } else if (bq > 0 && aq / bq >= 1.5) {
        askStreak++;
        bidStreak = 0;
      } else {
        bidStreak = 0;
        askStreak = 0;
      }
      maxBidStreak = Math.max(maxBidStreak, bidStreak);
      maxAskStreak = Math.max(maxAskStreak, askStreak);
    }
    if (maxBidStreak >= 3) {
      stackedImbalance = {
        state: "BULLISH_STACKED",
        consecutive_levels: maxBidStreak,
        side: "BID",
        evidence_class: "OBSERVED",
        detail: `${maxBidStreak} consecutive displayed bid levels >= 1.5x ask quantity (cancellable book).`,
      };
    } else if (maxAskStreak >= 3) {
      stackedImbalance = {
        state: "BEARISH_STACKED",
        consecutive_levels: maxAskStreak,
        side: "ASK",
        evidence_class: "OBSERVED",
        detail: `${maxAskStreak} consecutive displayed ask levels >= 1.5x bid quantity (cancellable book).`,
      };
    } else {
      stackedImbalance = {
        state: "NONE",
        consecutive_levels: Math.max(maxBidStreak, maxAskStreak),
        side: "NONE",
        evidence_class: "OBSERVED",
        detail: "Displayed depth balanced; < 3 consecutive >= 1.5x levels.",
      };
    }
  }

  // Order-flow divergence (compare first half vs second half of recent VWAP/CVD window)
  const divEvidenceClass: EvidenceLabel = hasLiveLeeReady ? "DERIVED" : hasVolume && params.vwapSeries.length >= 10 ? "PROXY" : "UNKNOWN";
  let divergence: OrderFlowDivergenceSummary = {
    state: hasVolume && params.vwapSeries.length >= 10 ? "NONE" : "UNKNOWN",
    trade_side_method: tradeSideMethod,
    evidence_class: divEvidenceClass,
    detail: hasVolume && params.vwapSeries.length >= 10
      ? `No price vs ${hasLiveLeeReady ? "Lee-Ready derived CVD" : "CVD proxy"} divergence across recent halves.`
      : "Insufficient Futures volume bars for CVD divergence.",
  };
  if (hasVolume && params.vwapSeries.length >= 10) {
    const win = params.vwapSeries.slice(-20);
    const mid = Math.floor(win.length / 2);
    const first = win.slice(0, mid);
    const second = win.slice(mid);
    const p1High = Math.max(...first.map((x) => x.price));
    const p2High = Math.max(...second.map((x) => x.price));
    const p1Low = Math.min(...first.map((x) => x.price));
    const p2Low = Math.min(...second.map((x) => x.price));
    const c1End = first[first.length - 1].cvd;
    const c2End = second[second.length - 1].cvd;
    if (p2High > p1High && c2End < c1End) {
      divergence = {
        state: "BEARISH_DIVERGENCE",
        trade_side_method: tradeSideMethod,
        evidence_class: divEvidenceClass,
        detail: `Price made higher high while ${hasLiveLeeReady ? "Lee-Ready derived CVD" : "bar-close CVD proxy"} fell.`,
      };
    } else if (p2Low < p1Low && c2End > c1End) {
      divergence = {
        state: "BULLISH_DIVERGENCE",
        trade_side_method: tradeSideMethod,
        evidence_class: divEvidenceClass,
        detail: `Price made lower low while ${hasLiveLeeReady ? "Lee-Ready derived CVD" : "bar-close CVD proxy"} rose.`,
      };
    }
  }

  return {
    trade_side_method: tradeSideMethod,
    derived_buy_vol: derivedBuyVol,
    derived_sell_vol: derivedSellVol,
    derived_cvd: derivedCvd,
    footprint_proxy: footprintProxy,
    stacked_imbalance: stackedImbalance,
    order_flow_divergence: divergence,
  };
}

// E10 Developing POC checkpoint progression (25%, 50%, 75%, 100%)
export function computeDevelopingPocSeries(bars: RawRow[], binCount = 20): DevelopingPocPoint[] {
  if (bars.length < 4) return [];
  const vpMin = Math.min(...bars.map((r) => r.low ?? r.close));
  const vpMax = Math.max(...bars.map((r) => r.high ?? r.close));
  const binStep = vpMax > vpMin ? (vpMax - vpMin) / binCount : 0;
  if (binStep <= 0) return [];
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const checkpoints = [25, 50, 75, 100];
  const out: DevelopingPocPoint[] = [];

  for (const pct of checkpoints) {
    const endIdx = Math.max(1, Math.min(bars.length, Math.round((bars.length * pct) / 100)));
    const slice = bars.slice(0, endIdx);
    const bins = new Array<number>(binCount).fill(0);
    let totalVol = 0;
    for (const r of slice) {
      const vol = typeof r.volume === "number" && r.volume > 0 ? r.volume : 1;
      const idx = Math.min(binCount - 1, Math.max(0, Math.floor(((r.close - vpMin) / (vpMax - vpMin)) * binCount)));
      bins[idx] += vol;
      totalVol += vol;
    }
    const pocBin = bins.indexOf(Math.max(...bins));
    const poc = round2(vpMin + (pocBin + 0.5) * binStep);
    let vaLowBin = pocBin;
    let vaHighBin = pocBin;
    let vaVol = bins[pocBin] || 0;
    const vaTarget = totalVol * 0.7;
    while (vaVol < vaTarget && (vaLowBin > 0 || vaHighBin < binCount - 1)) {
      const lv = vaLowBin > 0 ? bins[vaLowBin - 1] : -1;
      const rv = vaHighBin < binCount - 1 ? bins[vaHighBin + 1] : -1;
      if (rv >= lv && vaHighBin < binCount - 1) {
        vaHighBin++;
        vaVol += bins[vaHighBin];
      } else if (vaLowBin > 0) {
        vaLowBin--;
        vaVol += bins[vaLowBin];
      } else {
        break;
      }
    }
    out.push({
      checkpoint_pct: pct,
      bar_count: slice.length,
      time: slice[slice.length - 1].timestamp,
      poc,
      vah: round2(vpMin + (vaHighBin + 1) * binStep),
      val: round2(vpMin + vaLowBin * binStep),
    });
  }
  return out;
}

// E10 Gap Classification (Checklist §1 / §7)
export function computeGapClassification(
  sessionOpen: number | null,
  prevClose: number | null,
  dayHigh: number | null,
  dayLow: number | null
): GapClassification {
  if (sessionOpen == null || prevClose == null || prevClose <= 0) {
    return {
      gap_type: "UNKNOWN",
      gap_pts: null,
      gap_pct: null,
      gap_filled: null,
      prev_close: prevClose,
      session_open: sessionOpen,
      evidence_class: "UNKNOWN",
    };
  }
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const gapPts = round2(sessionOpen - prevClose);
  const gapPct = round2((gapPts / prevClose) * 100);
  const gapType: GapClassification["gap_type"] =
    gapPct >= 0.15 ? "GAP_UP" : gapPct <= -0.15 ? "GAP_DOWN" : "FLAT_OPEN";
  let gapFilled: boolean | null = null;
  if (gapType === "GAP_UP" && dayLow != null) gapFilled = dayLow <= prevClose;
  else if (gapType === "GAP_DOWN" && dayHigh != null) gapFilled = dayHigh >= prevClose;
  else if (gapType === "FLAT_OPEN") gapFilled = true;

  return {
    gap_type: gapType,
    gap_pts: gapPts,
    gap_pct: gapPct,
    gap_filled: gapFilled,
    prev_close: round2(prevClose),
    session_open: round2(sessionOpen),
    evidence_class: "DERIVED",
  };
}

// E17 Constituent Stock Breadth Calculator
export function computeConstituentBreadth(stocks: ConstituentStockSnapshot[]): ConstituentBreadthSummary {
  const known = stocks.filter((s) => s.status === "OBSERVED" && s.day_change_pct != null);
  const advancing = known.filter((s) => (s.day_change_pct || 0) > 0.05).length;
  const declining = known.filter((s) => (s.day_change_pct || 0) < -0.05).length;
  const unchanged = known.length - advancing - declining;
  const unknown = stocks.length - known.length;

  let bnfNum = 0;
  let bnfDen = 0;
  let ntyNum = 0;
  let ntyDen = 0;
  for (const s of known) {
    const chg = s.day_change_pct || 0;
    if (s.starter_weight_bnf_pct > 0) {
      bnfNum += chg * s.starter_weight_bnf_pct;
      bnfDen += s.starter_weight_bnf_pct;
    }
    if (s.starter_weight_nifty_pct > 0) {
      ntyNum += chg * s.starter_weight_nifty_pct;
      ntyDen += s.starter_weight_nifty_pct;
    }
  }

  return {
    available: known.length > 0,
    total_tracked: stocks.length,
    advancing,
    declining,
    unchanged,
    unknown,
    weighted_bnf_score_pct: bnfDen > 0 ? Math.round((bnfNum / bnfDen) * 100) / 100 : null,
    weighted_nifty_score_pct: ntyDen > 0 ? Math.round((ntyNum / ntyDen) * 100) / 100 : null,
    evidence_class: known.length > 0 ? "DERIVED" : "UNKNOWN",
    weight_note: "Starter constituent weights tagged STARTER_WEIGHT_APPROX (exchange live free-float weights not streamed).",
    stocks,
  };
}

// Unified Engine Contract Runtime Standard (Spec §3.D)
export interface EngineExecutionContext {
  bars?: RawRow[];
  rows?: RawRow[];
  depth_snapshots?: DepthSnapshot[];
  instrument_map?: Record<string, InstrumentMeta>;
  config?: ResearchConfig;
  reference_date?: string;
  now_ms?: number;
  last_quote_iso?: string | null;
  last_depth_iso?: string | null;
  has_greeks?: boolean;
  available_streams?: Array<"SPOT" | "FUTURES" | "OPTIONS" | "EQUITY" | "COMMODITY" | "DEPTH" | "GREEKS">;
}

export interface EngineExecutionResult {
  engine_id: string;
  engine_name: string;
  engine_version: string;
  config_version: string;
  execution_state: "EXECUTED" | "SKIPPED_NO_DATA" | "BLOCKED_QUALITY" | "PARTIAL";
  quality_requirements: {
    requires_valid_ohlc: boolean;
    requires_depth: boolean;
    requires_greeks: boolean;
    min_bars: number;
  };
  failure_policy: {
    on_missing_data: "RETURN_UNKNOWN" | "BLOCK_DEPENDENT" | "QUARANTINE";
    detail: string;
  };
  provenance: {
    evidence_class: EvidenceLabel;
    source_count: number;
    code_version: string;
    executed_at: string;
    input_hash: string;
  };
  metrics: {
    duration_ms: number;
    input_records: number;
    output_records: number;
  };
  output: unknown;
}

export interface RuntimeEngineContract {
  engine_id: string;
  engine_version: string;
  spec: EngineContractSpec;
  quality_requirements: EngineExecutionResult["quality_requirements"];
  failure_policy: EngineExecutionResult["failure_policy"];
  execute: (ctx: EngineExecutionContext) => EngineExecutionResult;
}

const MIN_BARS_BY_ENGINE: Record<string, number> = {
  E00: 0,
  E01: 0,
  E02: 0,
  E03: 1,
  E04: 5,
  E05: 0,
  E06: 14,
  E07: 7,
  E08: 5,
  E09: 20,
  E10: 4,
  E11: 1,
  E12: 0,
  E13: 5,
  E14: 20,
  E15: 1,
  E16: 0,
  E17: 1,
  E18: 0,
  E19: 5,
  E20: 1,
  E21: 5,
  E22: 0,
  E23: 1,
  E24: 0,
  E25: 5,
  E26: 0,
  E27: 0,
  E28: 2,
  E29: 5,
  E30: 5,
  E31: 5,
  E32: 2,
  E33: 5,
  E34: 1,
  E35: 7,
  E36: 0,
};

export function getEngineRuntimeContract(engineId: string): RuntimeEngineContract | null {
  const id = String(engineId || "").toUpperCase();
  const spec = ALL_ENGINE_CONTRACTS.find((c) => c.id === id);
  if (!spec) return null;
  const requiresDepth = id === "E05" || id === "E12";
  const requiresGreeks = id === "E16";
  const minBars = MIN_BARS_BY_ENGINE[id] ?? 1;
  const qualityRequirements: EngineExecutionResult["quality_requirements"] = {
    requires_valid_ohlc: !["E00", "E05", "E16", "E18", "E22", "E24", "E26", "E27"].includes(id),
    requires_depth: requiresDepth,
    requires_greeks: requiresGreeks,
    min_bars: minBars,
  };
  const failurePolicy: EngineExecutionResult["failure_policy"] = {
    on_missing_data: id === "E02" || id === "E00" ? "QUARANTINE" : id === "E35" ? "BLOCK_DEPENDENT" : "RETURN_UNKNOWN",
    detail: spec.failure_behaviour,
  };

  return {
    engine_id: spec.id,
    engine_version: CODE_VERSION,
    spec,
    quality_requirements: qualityRequirements,
    failure_policy: failurePolicy,
    execute: (ctx: EngineExecutionContext): EngineExecutionResult => {
      const startNs = Date.now();
      const bars = Array.isArray(ctx.bars) ? ctx.bars : [];
      const rows = Array.isArray(ctx.rows) && ctx.rows.length ? ctx.rows : bars;
      const depth = Array.isArray(ctx.depth_snapshots) ? ctx.depth_snapshots : [];
      const cfgVersion = ctx.config?.version || "1.0.0";
      const inputHash = crypto
        .createHash("sha256")
        .update(`${spec.id}|${rows.length}|${bars.length}|${depth.length}|${bars[bars.length - 1]?.timestamp || ""}`)
        .digest("hex")
        .slice(0, 16);

      let executionState: EngineExecutionResult["execution_state"] = "EXECUTED";
      let output: unknown = null;
      let outputCount = 0;

      if (bars.length < minBars && !requiresDepth && id !== "E00" && id !== "E02") {
        executionState = "SKIPPED_NO_DATA";
        output = { status: "UNKNOWN", reason: `Requires at least ${minBars} confirmed bars (received ${bars.length}).` };
      } else if (requiresDepth && !depth.length) {
        executionState = "SKIPPED_NO_DATA";
        output = evaluateDepthResiliency([]);
      } else if (id === "E00") {
        const map = ctx.instrument_map || {};
        const checks = rows.slice(-20).map((r) => validateInstrumentContract(r, map, ctx.reference_date));
        output = { validated: checks.length, rejected: checks.filter((c) => !c.valid).length, checks };
        outputCount = checks.length;
      } else if (id === "E02") {
        const qg = evaluateQualityGate({
          rows,
          lastQuoteIso: ctx.last_quote_iso ?? (rows[rows.length - 1]?.timestamp || null),
          lastDepthIso: ctx.last_depth_iso ?? (depth[depth.length - 1]?.timestamp || null),
          hasGreeks: Boolean(ctx.has_greeks),
          instrumentMap: ctx.instrument_map,
          nowMs: ctx.now_ms,
        });
        executionState = qg.overall_state === "INVALID" ? "BLOCKED_QUALITY" : "EXECUTED";
        output = qg;
        outputCount = qg.issues.length;
      } else if (id === "E04") {
        const lv = evaluateLiquidityLevels(bars);
        output = lv;
        outputCount = lv.length;
      } else if (id === "E05") {
        const dRep = evaluateDepthResiliency(depth);
        output = dRep;
        outputCount = dRep.snapshots_analyzed;
      } else if (id === "E06") {
        const swp = evaluateSweepLifecycle(bars);
        output = swp;
        outputCount = swp.length;
      } else if (id === "E07") {
        const st = evaluateStructureWithProtectedSwings(bars);
        output = st;
        outputCount = st.external_swings.length + st.breaks.length;
      } else if (id === "E08") {
        const zn = evaluateZoneLifecycles(bars);
        output = { zones: zn, opposing_overlaps: detectOverlappingOpposingZones(zn) };
        outputCount = zn.length;
      } else if (id === "E10") {
        const poc = computeDevelopingPocSeries(bars);
        output = poc;
        outputCount = poc.length;
      } else if (id === "E13") {
        const imp = computeMarketImpactRecords(bars);
        output = imp;
        outputCount = imp.length;
      } else {
        output = {
          engine_id: spec.id,
          engine: spec.engine,
          state_model: spec.state_model,
          category: spec.category,
          input_bars: bars.length,
        };
        outputCount = bars.length > 0 ? 1 : 0;
      }

      return {
        engine_id: spec.id,
        engine_name: spec.engine,
        engine_version: CODE_VERSION,
        config_version: cfgVersion,
        execution_state: executionState,
        quality_requirements: qualityRequirements,
        failure_policy: failurePolicy,
        provenance: {
          evidence_class: spec.evidence_class,
          source_count: rows.length,
          code_version: CODE_VERSION,
          executed_at: new Date().toISOString(),
          input_hash: inputHash,
        },
        metrics: {
          duration_ms: Math.max(0, Date.now() - startNs),
          input_records: rows.length,
          output_records: outputCount,
        },
        output,
      };
    },
  };
}

export function executeEngineContract(engineId: string, ctx: EngineExecutionContext): EngineExecutionResult {
  const contract = getEngineRuntimeContract(engineId);
  if (!contract) {
    throw new Error(`Unknown engine contract: ${engineId}`);
  }
  return contract.execute(ctx);
}

// Explicit Source Capability Register (Spec §3.C)
export interface SourceCapabilityRegister {
  generated_at: string;
  read_only: true;
  capabilities: {
    index_spot_ohlcv: { supported: boolean; asset_class: "SPOT"; evidence: "OBSERVED"; supported_fields: string[]; unavailable_fields: string[] };
    index_futures_ohlcv_oi: { supported: boolean; asset_class: "FUTURES"; evidence: "OBSERVED"; supported_fields: string[]; unavailable_fields: string[] };
    nse_equity_ohlcv: { supported: boolean; asset_class: "EQUITY"; evidence: "OBSERVED"; supported_fields: string[]; unavailable_fields: string[]; limitation: string };
    mcx_commodity_futures: { supported: boolean; asset_class: "COMMODITY"; evidence: "OBSERVED"; supported_fields: string[]; unavailable_fields: string[]; limitation: string };
    options_greeks_oi: { supported: boolean; asset_class: "OPTIONS"; evidence: "OBSERVED"; supported_fields: string[]; unavailable_fields: string[]; limitation: string };
    l2_market_depth: { supported: boolean; asset_class: "FUTURES|COMMODITY|EQUITY"; evidence: "OBSERVED"; supported_fields: string[]; unavailable_fields: string[]; limitation: string };
    india_vix: { supported: boolean; evidence: "OBSERVED"; unavailable_when_missing: "UNKNOWN" };
    participant_identity: { supported: false; reason: "Broker feed never discloses participant/institutional identity (FII/DII/retail)." };
    exchange_aggressor_flag: { supported: false; reason: "Exchange feed omits true trade-aggressor side; only Mode-3 Lee-Ready DERIVED or bar-close PROXY allowed." };
    order_execution: { supported: false; reason: "Strictly read-only market research terminal; zero broker order execution APIs." };
  };
}

export function buildSourceCapabilityRegister(observed?: {
  hasSpot?: boolean;
  hasFutures?: boolean;
  hasEquity?: boolean;
  hasCommodity?: boolean;
  hasGreeks?: boolean;
  hasDepth?: boolean;
  hasVix?: boolean;
}): SourceCapabilityRegister {
  const o = observed || {};
  return {
    generated_at: new Date().toISOString(),
    read_only: true,
    capabilities: {
      index_spot_ohlcv: {
        supported: Boolean(o.hasSpot),
        asset_class: "SPOT",
        evidence: "OBSERVED",
        supported_fields: ["open", "high", "low", "close", "ltp"],
        unavailable_fields: ["volume", "oi", "bid", "ask", "depth"],
      },
      index_futures_ohlcv_oi: {
        supported: Boolean(o.hasFutures),
        asset_class: "FUTURES",
        evidence: "OBSERVED",
        supported_fields: ["open", "high", "low", "close", "volume", "oi"],
        unavailable_fields: ["exchange_aggressor_flag", "participant_identity"],
      },
      nse_equity_ohlcv: {
        supported: Boolean(o.hasEquity),
        asset_class: "EQUITY",
        evidence: "OBSERVED",
        supported_fields: ["open", "high", "low", "close", "volume"],
        unavailable_fields: ["oi", "option_chain", "greeks", "l2_depth_on_rest"],
        limitation: "Cash NSE equities do not carry open interest or options Greeks; live depth requires Mode 3 WS subscription.",
      },
      mcx_commodity_futures: {
        supported: Boolean(o.hasCommodity),
        asset_class: "COMMODITY",
        evidence: "OBSERVED",
        supported_fields: ["open", "high", "low", "close", "volume", "oi", "tick_size", "lot_size", "multiplier"],
        unavailable_fields: ["option_chain", "equity_breadth", "exchange_aggressor_flag"],
        limitation: "MCX futures have extended evening session windows (09:00–23:30/23:55 IST) and commodity-specific contract multipliers.",
      },
      options_greeks_oi: {
        supported: Boolean(o.hasGreeks),
        asset_class: "OPTIONS",
        evidence: "OBSERVED",
        supported_fields: ["delta", "gamma", "theta", "vega", "iv", "oi"],
        unavailable_fields: ["rho", "synthetic_greeks"],
        limitation: "Rho is not returned by Angel One optionGreek API and remains explicitly UNAVAILABLE.",
      },
      l2_market_depth: {
        supported: Boolean(o.hasDepth),
        asset_class: "FUTURES|COMMODITY|EQUITY",
        evidence: "OBSERVED",
        supported_fields: ["bids_top5", "asks_top5"],
        unavailable_fields: ["hidden_iceberg_orders", "executed_footprint_side"],
        limitation: "Mode 3 depth shows displayed top-5 levels only (cancellable resting quotes).",
      },
      india_vix: {
        supported: Boolean(o.hasVix),
        evidence: "OBSERVED",
        unavailable_when_missing: "UNKNOWN",
      },
      participant_identity: {
        supported: false,
        reason: "Broker feed never discloses participant/institutional identity (FII/DII/retail).",
      },
      exchange_aggressor_flag: {
        supported: false,
        reason: "Exchange feed omits true trade-aggressor side; only Mode-3 Lee-Ready DERIVED or bar-close PROXY allowed.",
      },
      order_execution: {
        supported: false,
        reason: "Strictly read-only market research terminal; zero broker order execution APIs.",
      },
    },
  };
}



