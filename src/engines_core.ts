import crypto from "node:crypto";
import type {
  EngineContractSpec,
  EvidenceLabel,
  InstrumentMeta,
  LifecycleTransitionRecord,
  QualityState,
  RawRow,
  ResearchConfig,
  SweepLifecycleState,
  ZoneLifecycleState,
} from "./types.js";

export const CODE_VERSION = "2.7.0-blueprint";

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
  // Proposed E27-E36 Scenario Intelligence Extensions
  {
    id: "E27",
    engine: "Scenario Registry*",
    category: "PROPOSED_E27_E36",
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
    engine: "Event Relationship Engine*",
    category: "PROPOSED_E27_E36",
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
    engine: "Scenario Matcher*",
    category: "PROPOSED_E27_E36",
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
    engine: "Scenario Discovery*",
    category: "PROPOSED_E27_E36",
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
    engine: "Scenario Competition*",
    category: "PROPOSED_E27_E36",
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
    engine: "Regime Transition*",
    category: "PROPOSED_E27_E36",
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
    engine: "Outcome Attribution*",
    category: "PROPOSED_E27_E36",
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
    engine: "Probability Calibration*",
    category: "PROPOSED_E27_E36",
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
    engine: "No-Lookahead Auditor*",
    category: "PROPOSED_E27_E36",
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
    engine: "Scenario Dashboard*",
    category: "PROPOSED_E27_E36",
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
  asset_class: "SPOT" | "FUTURES" | "OPTIONS" | string;
  state: "ACTIVE" | "EXPIRED" | "ROLLOVER" | "REJECTED";
  reason: string;
}

export function validateInstrumentContract(
  row: Pick<RawRow, "instrument" | "asset_class" | "expiry" | "strike" | "option_type" | "underlying" | "timestamp">,
  instrumentMap: Record<string, InstrumentMeta>,
  referenceDateIso?: string
): InstrumentValidationResult {
  const inst = String(row.instrument || "").trim();
  if (!inst) {
    return { valid: false, instrument: inst, asset_class: row.asset_class, state: "REJECTED", reason: "Empty instrument symbol." };
  }
  if (!["SPOT", "FUTURES", "OPTIONS"].includes(row.asset_class)) {
    return { valid: false, instrument: inst, asset_class: row.asset_class, state: "REJECTED", reason: "Unsupported asset_class." };
  }
  if (row.asset_class === "SPOT" && (inst.includes("-FUT") || inst.includes("-CE") || inst.includes("-PE"))) {
    return { valid: false, instrument: inst, asset_class: row.asset_class, state: "REJECTED", reason: "Spot identity contaminated with derivative suffix." };
  }
  if (row.asset_class === "FUTURES" && inst.endsWith("-SPOT")) {
    return { valid: false, instrument: inst, asset_class: row.asset_class, state: "REJECTED", reason: "Futures identity cannot merge with Spot identity." };
  }
  if (row.asset_class === "OPTIONS") {
    const meta = Object.values(instrumentMap).find((m) => m.instrument === inst);
    const exp = row.expiry || meta?.expiry;
    const strike = row.strike ?? meta?.strike;
    const optType = row.option_type || meta?.option_type;
    if (!exp || strike == null || (optType !== "CE" && optType !== "PE")) {
      return {
        valid: false,
        instrument: inst,
        asset_class: row.asset_class,
        state: "REJECTED",
        reason: "Options contract requires explicit expiry, strike, and CE/PE type.",
      };
    }
  }

  // Expiry validation
  const meta = Object.values(instrumentMap).find((m) => m.instrument === inst);
  const expiryStr = row.expiry || meta?.expiry;
  if (expiryStr && (row.asset_class === "FUTURES" || row.asset_class === "OPTIONS")) {
    const refMs = referenceDateIso ? Date.parse(referenceDateIso) : Date.parse(row.timestamp) || Date.now();
    const expMs = Date.parse(expiryStr);
    if (Number.isFinite(expMs) && Number.isFinite(refMs)) {
      const refDay = new Date(refMs).toISOString().slice(0, 10);
      const expDay = new Date(expMs).toISOString().slice(0, 10);
      if (expDay < refDay) {
        return {
          valid: false,
          instrument: inst,
          asset_class: row.asset_class,
          state: "EXPIRED",
          reason: `Wrong/expired contract: expiry ${expDay} is before ${refDay}.`,
        };
      }
      if (expDay === refDay) {
        return { valid: true, instrument: inst, asset_class: row.asset_class, state: "ROLLOVER", reason: `Expiry day (${expDay}) rollover active.` };
      }
    }
  }

  return { valid: true, instrument: inst, asset_class: row.asset_class, state: "ACTIVE", reason: "Valid isolated contract identity." };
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
    if (prevTs && r.timestamp < prevTs) {
      issues.push({ row: rowNum, code: "OUT_OF_ORDER", severity: "WARNING" });
    }
    if (!prevTs || r.timestamp > prevTs) lastByStream.set(sk, r.timestamp);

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
export interface ZoneLifecycleObject {
  zone_id: string;
  zone_type: "BULLISH_OB" | "BEARISH_OB" | "BULLISH_FVG" | "BEARISH_FVG";
  origin_time: string;
  lower: number;
  upper: number;
  midpoint: number;
  lifecycle_state: ZoneLifecycleState;
  touches: number;
  first_tested_time: string | null;
  invalidated_time: string | null;
  transitions: Array<{ from: ZoneLifecycleState | null; to: ZoneLifecycleState; time: string; reason: string }>;
  evidence_class: EvidenceLabel;
}

export function evaluateZoneLifecycles(
  bars: RawRow[],
  expiryBars = 60
): ZoneLifecycleObject[] {
  if (bars.length < 5) return [];
  const zones: ZoneLifecycleObject[] = [];

  for (let i = 2; i < bars.length; i++) {
    const b0 = bars[i - 2], b1 = bars[i - 1], b2 = bars[i];
    const h0 = b0.high ?? b0.close, l0 = b0.low ?? b0.close;
    const h2 = b2.high ?? b2.close, l2 = b2.low ?? b2.close;
    const o1 = b1.open ?? b1.close, c1 = b1.close;

    const candidates: Array<Pick<ZoneLifecycleObject, "zone_type" | "lower" | "upper" | "origin_time">> = [];
    if (l2 > h0) {
      candidates.push({ zone_type: "BULLISH_FVG", lower: h0, upper: l2, origin_time: b2.timestamp });
    }
    if (h2 < l0) {
      candidates.push({ zone_type: "BEARISH_FVG", lower: h2, upper: l0, origin_time: b2.timestamp });
    }
    if (c1 < o1 && b2.close > (b1.high ?? b1.close)) {
      candidates.push({ zone_type: "BULLISH_OB", lower: b1.low ?? b1.close, upper: b1.high ?? b1.close, origin_time: b1.timestamp });
    }
    if (c1 > o1 && b2.close < (b1.low ?? b1.close)) {
      candidates.push({ zone_type: "BEARISH_OB", lower: b1.low ?? b1.close, upper: b1.high ?? b1.close, origin_time: b1.timestamp });
    }

    for (const c of candidates) {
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

      zones.push({
        zone_id: `${c.zone_type}_${c.origin_time}_${Math.round(c.lower * 100)}`,
        zone_type: c.zone_type,
        origin_time: c.origin_time,
        lower: Math.round(c.lower * 100) / 100,
        upper: Math.round(c.upper * 100) / 100,
        midpoint: Math.round(mid * 100) / 100,
        lifecycle_state: state,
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
  direction: "BULLISH" | "BEARISH";
  reference_level: number;
  breach_time: string;
  lifecycle_state: SweepLifecycleState;
  evidence_class: EvidenceLabel;
  detail: string;
}

export function evaluateSweepLifecycle(
  bars: RawRow[],
  lookback = 12,
  followBars = 4
): SweepLifecycleObject[] {
  const out: SweepLifecycleObject[] = [];
  if (bars.length <= lookback + 1) return out;
  for (let i = lookback; i < bars.length; i++) {
    const window = bars.slice(i - lookback, i);
    const refHigh = Math.max(...window.map((x) => x.high ?? x.close));
    const refLow = Math.min(...window.map((x) => x.low ?? x.close));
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
      out.push({
        sweep_id: `SSL_${cur.timestamp}_${Math.round(refLow * 100)}`,
        direction: "BULLISH",
        reference_level: Math.round(refLow * 100) / 100,
        breach_time: cur.timestamp,
        lifecycle_state: state,
        evidence_class: "DERIVED",
        detail: `SSL breach below ${refLow.toFixed(2)} -> ${state}`,
      });
    } else if (curHi > refHigh) {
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
      out.push({
        sweep_id: `BSL_${cur.timestamp}_${Math.round(refHigh * 100)}`,
        direction: "BEARISH",
        reference_level: Math.round(refHigh * 100) / 100,
        breach_time: cur.timestamp,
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
  if (params.qualityState === "INVALID") {
    return (["BULLISH_REVERSAL", "BEARISH_REVERSAL", "BULLISH_CONTINUATION", "BEARISH_CONTINUATION"] as const).map((f) => ({
      family: f,
      state: "DATA_WARNING",
      supporting: [],
      contradictory: ["Data quality gate INVALID"],
      missing: [],
      evidence_class: "UNKNOWN",
    }));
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
    { family: "BULLISH_REVERSAL", state: bullRevState, supporting: bullRevSup, contradictory: bullRevCon, missing: bullRevMis, evidence_class: "HYPOTHESIS" },
    { family: "BEARISH_REVERSAL", state: bearRevState, supporting: bearRevSup, contradictory: bearRevCon, missing: bearRevMis, evidence_class: "HYPOTHESIS" },
    { family: "BULLISH_CONTINUATION", state: bullContState, supporting: bullContSup, contradictory: bullContCon, missing: bullContMis, evidence_class: "HYPOTHESIS" },
    { family: "BEARISH_CONTINUATION", state: bearContState, supporting: bearContSup, contradictory: bearContCon, missing: bearContMis, evidence_class: "HYPOTHESIS" },
  ];
}

// E25 Deterministic Replay Verifier
export function runDeterministicReplayCheck(
  rows: RawRow[],
  config: ResearchConfig
): {
  deterministic: boolean;
  run1_hash: string;
  run2_hash: string;
  bars_count: number;
  zones_count: number;
  sweeps_count: number;
} {
  const executeOnce = () => {
    const clean = rows.slice().sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    const zones = evaluateZoneLifecycles(clean, 60);
    const sweeps = evaluateSweepLifecycle(clean, 12, config.sweep_followup_bars);
    const payload = JSON.stringify({ config_hash: config.config_hash, zones, sweeps });
    return {
      hash: crypto.createHash("sha256").update(payload).digest("hex"),
      zonesCount: zones.length,
      sweepsCount: sweeps.length,
    };
  };
  const r1 = executeOnce();
  const r2 = executeOnce();
  return {
    deterministic: r1.hash === r2.hash,
    run1_hash: r1.hash,
    run2_hash: r2.hash,
    bars_count: rows.length,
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
