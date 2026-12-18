export const WORKSPACES = [
  {
    id: "command-center",
    code: "01",
    label: "Command Center",
    description: "Complete executive synthesis of market state, structure, families, scenarios, evidence, engines & system health.",
    pages: [
      { id: "executive-overview", label: "Executive Overview", subtitle: "Unified command view across live/historical market, scenarios, engines, and health" },
      { id: "market-pulse", label: "Market Pulse", subtitle: "Cross-asset pulse across NIFTY Spot, BANKNIFTY Spot/Futures, India VIX & MCX" },
      { id: "global-context", label: "Global Context", subtitle: "Intermarket context: GIFT NIFTY, macro feeds & constituent breadth alignment" },
      { id: "research-readiness", label: "Research Readiness", subtitle: "Readiness of E00–E36 pipelines, four research families & data contract status" },
      { id: "system-readiness", label: "System Readiness", subtitle: "Infrastructure, SmartAPI WebSocket, SQLite WAL, supervisor & alert gate readiness" },
    ],
  },
  {
    id: "market-intelligence",
    code: "02",
    label: "Market Intelligence",
    description: "Market Monitor, multi-timeframe Chart Studio, Structure, Liquidity, Futures OI, Options Chain, Greeks, Order Flow & Auction Profile.",
    pages: [
      { id: "market-monitor", label: "Market Monitor", subtitle: "Live vs historical contract inventory, quotes & timeframe feed availability" },
      { id: "chart-studio", label: "Chart Studio", subtitle: "Interactive candlestick studio across 1m–1W with SMC overlays & historical replay" },
      { id: "structure-lab", label: "Market Structure Lab", subtitle: "Swings (HH/HL/LH/LL), protected pivots, BOS/CHoCH & separated FVG/OB zones" },
      { id: "liquidity-intel", label: "Liquidity Intelligence", subtitle: "EQH/EQL clusters, BSL/SSL levels & sweep reclaim/continuation lifecycles" },
      { id: "futures-positioning", label: "Futures & Positioning", subtitle: "Near/next futures, spot-futures basis reconciliation, OI regime & calendar spread" },
      { id: "options-intel", label: "Options Intelligence", subtitle: "ATM-anchored CE/PE chain, OI/Volume PCR, Max Pain, strike migration & spread warnings" },
      { id: "greeks-volatility", label: "Greeks & Volatility", subtitle: "Observed Angel One Option Greeks (Rho explicitly UNKNOWN), IV skew, RV & ATR regimes" },
      { id: "orderflow-research", label: "Order Flow Research", subtitle: "Mode 3 depth, bid/ask imbalance, resiliency & strictly tagged PROXY CVD/footprint" },
      { id: "auction-profile", label: "Auction & Volume Profile", subtitle: "POC, developing POC, VAH/VAL, HVN/LVN, Initial Balance & failed auction tracking" },
      { id: "mtf-analysis", label: "Multi-Timeframe Analysis", subtitle: "Independent 1D to 1m trend rows, alignment score & HTF/LTF conflict notes" },
    ],
  },
  {
    id: "research-intelligence",
    code: "03",
    label: "Research Intelligence",
    description: "37 Engines E00–E36, Four Research Families, Scenario Competition, Full A01–J12 + VIS Catalogue, Psychology & Relationship Graphs.",
    pages: [
      { id: "engine-observatory", label: "37 Engine Observatory", subtitle: "Real-time execution telemetry, dependency contracts & failure details for E00–E36" },
      { id: "four-families", label: "Four Research Families", subtitle: "Bullish/Bearish Reversal & Continuation eligibility, P1–P6 & governance gates" },
      { id: "scenario-intel", label: "Scenario Intelligence", subtitle: "Active scenario evaluations, confidence tiers, evidence gaps & batch verification" },
      { id: "scenario-catalogue", label: "Scenario Catalogue", subtitle: "Searchable registry of 96 A01–J12 + 6 VIS scenarios & synthetic fixture matrix" },
      { id: "competing-hypotheses", label: "Competing Hypotheses", subtitle: "Simultaneous opposing hypotheses & human-reviewed provisional discovery staging" },
      { id: "psychology-intel", label: "Psychology Intelligence", subtitle: "Candle, big-player, chart & trap behavioural observations plus baseline comparison" },
      { id: "evidence-explorer", label: "Evidence Explorer", subtitle: "Provenance taxonomy (OBSERVED/DERIVED/PROXY/HYPOTHESIS/UNKNOWN) & SQLite ledgers" },
      { id: "relationship-graph", label: "Relationship Graph", subtitle: "Chronological event relationship chains (Sweep -> CHoCH -> Zone) via E28" },
      { id: "regime-transitions", label: "Regime Transitions", subtitle: "E32 market regime transitions across trend, volatility & session phases" },
    ],
  },
  {
    id: "research-validation",
    code: "04",
    label: "Research Validation",
    description: "Deterministic Replay, Cost-Adjusted Paper Simulation, Outcome Attribution, Wilson Calibration, No-Lookahead & Config Comparison.",
    pages: [
      { id: "replay-studio", label: "Replay Studio", subtitle: "E25 SHA-256 deterministic replay check, train/val/test split & dataset bundle export" },
      { id: "paper-research", label: "Paper Research Lab", subtitle: "Cost-adjusted execution simulation (slippage, fees, spread, gap exits) & strategy runs" },
      { id: "outcome-attribution", label: "Outcome Attribution", subtitle: "E33 post-event MFE/MAE forward evaluations with explicit UNRESOLVED handling" },
      { id: "probability-calibration", label: "Probability Calibration", subtitle: "E34 cohort-isolated Wilson 95% CI calibration with NO SAMPLE < 10 guard" },
      { id: "no-lookahead-auditor", label: "No-Lookahead Auditor", subtitle: "E35 prefix-invariance leakage auditor & failure attribution inspector" },
      { id: "historical-performance", label: "Historical Performance", subtitle: "Saved strategy suite runs, active signals ledger & benchmark condition library" },
      { id: "version-comparison", label: "Research Version Comparison", subtitle: "Compare baseline vs alternate threshold profile outputs across identical bars" },
    ],
  },
  {
    id: "market-universe",
    code: "05",
    label: "Market Universe",
    description: "NIFTY 500 Members, Sector Intelligence, Market Breadth, MCX Commodities, Intermarket Feeds, Calendars & Instrument Registry.",
    pages: [
      { id: "nifty500-universe", label: "NIFTY 500 Universe", subtitle: "500 constituents token resolution, freshness states & queued batch evaluation" },
      { id: "sector-intel", label: "Sector Intelligence", subtitle: "Sector participation & weighted breadth with explicit provenance disclosure" },
      { id: "market-breadth", label: "Market Breadth", subtitle: "Advancing/Declining ratios & BANKNIFTY/NIFTY starter vs universe breadth" },
      { id: "mcx-commodities", label: "MCX Commodities", subtitle: "14 MCX contracts (Bullion, Energy, Base Metals), lot/tick specs & contract analytics" },
      { id: "intermarket-feeds", label: "Intermarket Feeds", subtitle: "GIFT NIFTY, macro proxies & event calendar (strict UNKNOWN when unconfigured)" },
      { id: "calendar-sessions", label: "Calendar & Sessions", subtitle: "NSE F&O and MCX holiday calendars, market session state & official refresh" },
      { id: "instrument-registry", label: "Instrument Registry", subtitle: "Active instrument master versions, tokens & point-in-time historical resolver" },
    ],
  },
  {
    id: "automation-supervision",
    code: "06",
    label: "Automation & Supervision",
    description: "AI Supervisor Diagnosis, 17 Agents Observatory, Diagnostics, Incident Centre, Proposal Approval, Telegram Delivery & Audit Trail.",
    pages: [
      { id: "ai-supervisor", label: "AI Supervisor", subtitle: "Central supervisor telemetry, autonomous diagnostics & safe bounded self-heal controls" },
      { id: "agent-observatory", label: "Agent Observatory", subtitle: "Status, scope, and permission levels for all 17 supervisor agents (AG01–AG17)" },
      { id: "diagnostics", label: "Diagnostics", subtitle: "Cross-feed dependency checks, psychology validator audits & freshness policies" },
      { id: "incident-centre", label: "Incident Centre", subtitle: "Open/resolved system incidents, supervisor findings & quarantine records" },
      { id: "proposal-review", label: "Proposal Review", subtitle: "Sandbox-test and human approve/reject gate for LEVEL_3_PROPOSE_ONLY changes" },
      { id: "telegram-delivery", label: "Telegram Delivery", subtitle: "Operator pause/resume controls, manual summary/health dispatch & validator blocks" },
      { id: "audit-trail", label: "Audit Trail", subtitle: "Immutable supervisor decisions, lifecycle transitions & persisted SQLite audit logs" },
    ],
  },
  {
    id: "platform-control",
    code: "07",
    label: "Platform Control",
    description: "Data Source Manager, Data Quality, Service Monitor, SQLite Storage & Backups, Configuration/Setup Wizards, Security & Logs.",
    pages: [
      { id: "data-source-manager", label: "Data Source Manager", subtitle: "Angel One WebSocket/REST lifecycle, capability matrix & scoped historical sync" },
      { id: "data-quality-centre", label: "Data Quality Centre", subtitle: "Tick telemetry, rejected ticks ledger, ingestion gaps & bar completeness checks" },
      { id: "service-monitor", label: "Service Monitor", subtitle: "Live services health matrix, Node CPU/RAM watermarks & bounded queue depths" },
      { id: "database-storage", label: "Database & Storage", subtitle: "SQLite WAL statistics, schema migrations, backups, compaction & retention policy" },
      { id: "configuration-centre", label: "Configuration Centre", subtitle: "SmartAPI/Telegram/LLM setup wizards, model discovery, research parameters & Cloud Sync" },
      { id: "security-access", label: "Security & Access", subtitle: "Read-only boundary verification, Origin/CSRF protection, bearer auth & key masking" },
      { id: "system-logs", label: "System Logs", subtitle: "Live structured application logs & alert event stream with severity filtering" },
    ],
  },
];

export const PAGE_MAP = new Map();
for (const ws of WORKSPACES) {
  for (const p of ws.pages) {
    PAGE_MAP.set(p.id, { ...p, workspaceId: ws.id, workspaceCode: ws.code, workspaceLabel: ws.label });
  }
}

export const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "4h", "1D", "1W"];
