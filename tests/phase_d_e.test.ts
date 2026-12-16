import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { evaluateQualityGate } from "../src/engines_core.js";
import {
  buildExternalFeedsSnapshot,
  createEmptyExternalPayload,
  resolveConfinedWorkspaceFile,
  sanitizeExternalIngestPayload,
} from "../src/external_feeds.js";
import {
  SCENARIO_CATALOGUE,
  assertProvisionalCannotAutoPromote,
  buildScenarioFixtures,
  evaluateVisualObservationReconciliations,
  matchScenariosAndCompete,
} from "../src/scenario_engine.js";

test("Phase D1: All 96 canonical A01-J12 + 6 VIS scenarios have complete non-pending specs & fixtures", () => {
  assert.equal(SCENARIO_CATALOGUE.length, 102);
  const canonical = SCENARIO_CATALOGUE.filter((s) => !s.scenario_id.startsWith("VIS_"));
  const visual = SCENARIO_CATALOGUE.filter((s) => s.scenario_id.startsWith("VIS_"));
  assert.equal(canonical.length, 96);
  assert.equal(visual.length, 6);

  const newlyCompleted = [
    "A03", "A04", "B08", "B09", "C05", "C06", "D03", "D04", "D08",
    "E07", "E10", "F05", "F09", "G14", "H06", "I03", "I05", "I09", "I10", "J04",
  ];
  for (const id of newlyCompleted) {
    const spec = SCENARIO_CATALOGUE.find((s) => s.scenario_id === id);
    assert.ok(spec, `Expected scenario ${id} in SCENARIO_CATALOGUE`);
    assert.equal(spec.status, "APPROVED", `Scenario ${id} must be APPROVED (not PENDING_DEFINITION)`);
    assert.ok(spec.prerequisites.length >= 1, `${id} must define measurable prerequisites`);
    assert.ok(spec.trigger_events.length >= 1, `${id} must define measurable trigger_events`);
    assert.ok(spec.confirmation_events.length >= 1, `${id} must define confirmation_events`);
    assert.ok(spec.contradiction_events.length >= 1, `${id} must define contradiction_events`);
    assert.ok(spec.evidence_labels.length >= 1, `${id} must define evidence_labels`);
    assert.ok(spec.limitations.length >= 1, `${id} must define limitations`);
  }

  for (const spec of canonical) {
    assert.notEqual(spec.status, "PENDING_DEFINITION", `${spec.scenario_id} must not remain PENDING_DEFINITION`);
  }

  const fixtures = buildScenarioFixtures();
  assert.equal(fixtures.length, 102);
  for (const fx of fixtures) {
    assert.equal(fx.source, "SYNTHETIC");
    assert.ok(fx.bars.length >= 2);
  }
});

test("Phase D2: Newly completed structural/auction/flow scenarios match deterministically and gate UNKNOWN adapters strictly", () => {
  const nowIso = "2026-12-16T05:30:00.000Z";
  const quality = evaluateQualityGate({
    rows: [],
    lastQuoteIso: nowIso,
    lastDepthIso: nowIso,
    hasGreeks: true,
    nowMs: Date.parse(nowIso),
  });

  // Case A: Compression + no displacement triggers A03 while unconfigured external feeds keep G14/H06/I03/I05/I09/I10 absent
  const compressionA03 = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso,
    htfTrend: "BULLISH",
    quality,
    sweeps: [],
    breaks: [],
    zones: [],
    displacements: [],
    lastPrice: 52115,
    hasDepth: true,
    hasGreeks: true,
    oiPcr: 1.1,
    volPcr: 1.05,
    cvdSlope: 0,
    priceChangeWindow: 15,
    rangePosPct: 50,
    attributions: [],
    volRegimeState: "COMPRESSION",
    swingLabels: [{ type: "HH" }, { type: "HL" }],
    calendarSpreadPts: null,
    strikeMigrationEvents: 0,
    constituentObservedCount: 0,
    constituentBreadthScore: null,
    externalGiftNiftyDeltaPct: null,
    activeCalendarEventsCount: 0,
    macroObservedCount: 0,
  });
  const idsComp = new Set(compressionA03.candidates.map((c) => c.scenario_id));
  assert.ok(idsComp.has("A03"), "A03 Trend Compression Pause expected");
  for (const gated of ["G14", "H06", "I03", "I05", "I09", "I10"]) {
    assert.equal(idsComp.has(gated), false, `Unconfigured ${gated} must NOT be fabricated`);
  }

  // Case A2: Unconfigured external feeds with sweeps + CHoCH + displacement + zones -> B08, B09, C05, D03, F05
  const unconfigured = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso,
    htfTrend: "BULLISH",
    quality,
    sweeps: [{ time: nowIso, event: "SSL_SWEEP", direction: "BULLISH", level: 52000 }],
    breaks: [
      { time: "2026-12-16T05:10:00.000Z", event: "BULLISH_BOS", reference: 52050, price: 52120 },
      { time: "2026-12-16T05:25:00.000Z", event: "BULLISH_CHOCH", reference: 52140, price: 52220 },
    ],
    zones: [
      { time: "2026-12-16T05:15:00.000Z", zone_type: "BULL_FVG", lower: 52080, upper: 52120, status: "ACTIVE" },
      { time: "2026-12-16T05:15:00.000Z", zone_type: "BULL_OB", lower: 52060, upper: 52110, status: "ACTIVE" },
    ],
    displacements: [
      { ratio: 1.9, dir: 1, is_displacement: true },
      { ratio: 1.7, dir: 1, is_displacement: true },
    ],
    lastPrice: 52115,
    hasDepth: true,
    hasGreeks: true,
    oiPcr: 1.22,
    volPcr: 1.15,
    cvdSlope: 180,
    priceChangeWindow: 150,
    rangePosPct: 58,
    attributions: [],
    protectedHigh: 52300,
    protectedLow: 51980,
    vah: 52250,
    val: 52020,
    ibHigh: 52200,
    ibLow: 52000,
    volRegimeState: "NORMAL",
    oiRegime: "LONG_BUILDUP",
    oiDelta: 4200,
    basisPct: 0.12,
    depthImbalance: 0.42,
    depthWithdrawals: 2,
    depthReplenishments: 4,
    swingLabels: [{ type: "HH" }, { type: "HL" }, { type: "HH" }, { type: "HL" }],
    eqhCount: 2,
    eqlCount: 1,
    maxLevelTouches: 3,
    calendarSpreadPts: null,
    strikeMigrationEvents: 0,
    constituentObservedCount: 0,
    constituentBreadthScore: null,
    externalGiftNiftyDeltaPct: null,
    activeCalendarEventsCount: 0,
    macroObservedCount: 0,
  });

  const idsA = new Set(unconfigured.candidates.map((c) => c.scenario_id));
  for (const gated of ["G14", "H06", "I03", "I05", "I09", "I10"]) {
    assert.equal(idsA.has(gated), false, `Unconfigured ${gated} must NOT be fabricated`);
  }
  assert.ok(idsA.has("B08"), "B08 Stacked Liquidity + Sweep expected");
  assert.ok(idsA.has("B09"), "B09 Opposite Displacement Reclaim expected");
  assert.ok(idsA.has("D03"), "D03 Shallow Bull Pullback expected");
  assert.ok(idsA.has("F05"), "F05 Consecutive Displacement Imbalance expected");

  // Case B1: Extreme expansion + shock spike + observed adapters unlock C05, C06, E10, F09, G14, H06, I03, I05, I09, I10, J04
  const observedExtreme = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso,
    htfTrend: "BEARISH",
    quality,
    sweeps: [{ time: nowIso, event: "BSL_SWEEP", direction: "BEARISH", level: 52300 }],
    breaks: [
      { time: "2026-12-16T05:10:00.000Z", event: "BEARISH_CHOCH", reference: 52120, price: 52040 },
    ],
    zones: [
      { time: "2026-12-16T05:15:00.000Z", zone_type: "BEAR_OB", lower: 52080, upper: 52140, status: "ACTIVE" },
      { time: "2026-12-16T05:18:00.000Z", zone_type: "BEAR_FVG", lower: 52040, upper: 52090, status: "ACTIVE" },
    ],
    displacements: [
      { ratio: 1.8, dir: 1, is_displacement: true },
      { ratio: 3.7, dir: -1, is_displacement: true },
    ],
    lastPrice: 52290,
    hasDepth: true,
    hasGreeks: true,
    oiPcr: 0.78,
    volPcr: 0.8,
    cvdSlope: -210,
    priceChangeWindow: -180,
    rangePosPct: 92,
    attributions: [],
    protectedHigh: 52320,
    protectedLow: 51950,
    vah: 52250,
    val: 52000,
    ibHigh: 52220,
    ibLow: 52010,
    volRegimeState: "EXPANSION",
    oiRegime: "SHORT_BUILDUP",
    oiDelta: 5000,
    basisPct: 0.14,
    calendarSpreadPts: 145,
    strikeMigrationEvents: 2,
    constituentObservedCount: 6,
    constituentBreadthScore: 68,
    externalGiftNiftyDeltaPct: 0.48,
    activeCalendarEventsCount: 1,
    macroObservedCount: 3,
    swingLabels: [{ type: "LH" }, { type: "LL" }],
    eqhCount: 1,
    eqlCount: 2,
    maxLevelTouches: 2,
  });

  const idsB1 = new Set(observedExtreme.candidates.map((c) => c.scenario_id));
  for (const expected of ["C05", "C06", "E10", "F09", "G14", "H06", "I03", "I05", "I09", "I10", "J04"]) {
    assert.ok(idsB1.has(expected), `Observed inputs should activate ${expected}`);
  }

  // Case B2: Equilibrium CHoCH (A04) + Bearish shallow pullback (D04) + Inside VA rotation (E07) + Aligned BOS resumption (D08)
  const observedChoch = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso,
    htfTrend: "BEARISH",
    quality,
    sweeps: [],
    breaks: [{ time: "2026-12-16T05:10:00.000Z", event: "BEARISH_CHOCH", reference: 52120, price: 52040 }],
    zones: [{ time: "2026-12-16T05:15:00.000Z", zone_type: "BEAR_OB", lower: 52080, upper: 52140, status: "ACTIVE" }],
    displacements: [{ ratio: 1.8, dir: -1, is_displacement: true }],
    lastPrice: 52100,
    hasDepth: false,
    hasGreeks: false,
    oiPcr: null,
    volPcr: null,
    cvdSlope: -120,
    priceChangeWindow: -45,
    rangePosPct: 44,
    attributions: [],
    protectedHigh: 52300,
    vah: 52250,
    val: 52000,
    swingLabels: [{ type: "LH" }, { type: "LL" }],
  });
  const idsB2 = new Set(observedChoch.candidates.map((c) => c.scenario_id));
  for (const expected of ["A04", "D04", "E07"]) {
    assert.ok(idsB2.has(expected), `Equilibrium snapshot should activate ${expected}`);
  }

  const observedBos = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso,
    htfTrend: "BEARISH",
    quality,
    sweeps: [],
    breaks: [{ time: "2026-12-16T05:25:00.000Z", event: "BEARISH_BOS", reference: 52040, price: 51960 }],
    zones: [],
    displacements: [{ ratio: 1.9, dir: -1, is_displacement: true }],
    lastPrice: 51960,
    hasDepth: false,
    hasGreeks: false,
    oiPcr: null,
    volPcr: null,
    cvdSlope: -140,
    priceChangeWindow: -80,
    rangePosPct: 25,
    attributions: [],
    swingLabels: [{ type: "LH" }, { type: "LL" }],
  });
  assert.ok(observedBos.candidates.some((c) => c.scenario_id === "D08"), "D08 aligned BOS resumption expected");
});

test("Phase D3: Visual observation reconciliations & E30 non-auto-promotion guard", () => {
  const reconciliations = evaluateVisualObservationReconciliations(
    [
      {
        case_id: "C01_TEST",
        scenario_id: "C01",
        semantic_version: "test",
        name: "Bullish Reversal",
        family: "LIQUIDITY_REVERSAL",
        direction: "BULLISH",
        lifecycle_state: "CONFIRMED-AS-RESEARCH",
        supporting_evidence: [{ label: "BULLISH_CHOCH_BOS", evidence_class: "DERIVED", reason: "test" }],
        contradictory_evidence: [],
        missing_evidence: [],
        evidence_completeness: 0.9,
        confirmation_count: 3,
        probability_status: "UNKNOWN",
        calibrated_probability: null,
        invalidation_ref: 51900,
        detected_at: new Date().toISOString(),
        limitations: [],
      },
    ],
    2
  );
  assert.equal(reconciliations.length, 6);
  assert.ok(reconciliations.every((r) => r.enforced === true));

  const autoAttempt = assertProvisionalCannotAutoPromote("AUTOMATED_PIPELINE", "REVIEWED_APPROVED");
  assert.equal(autoAttempt.allowed, false);
  const manualAttempt = assertProvisionalCannotAutoPromote("MANUAL_OPERATOR_REVIEW", "REVIEWED_APPROVED");
  assert.equal(manualAttempt.allowed, true);
});

test("Phase E1: External feeds enforce UNKNOWN when unconfigured, path confinement, and non-stale OBSERVED parsing", () => {
  const root = process.cwd();
  assert.equal(resolveConfinedWorkspaceFile(root, "../../../etc/passwd"), null);
  assert.equal(resolveConfinedWorkspaceFile(root, "/etc/passwd"), null);
  assert.equal(
    resolveConfinedWorkspaceFile(root, "config/research.json"),
    path.resolve(root, "config/research.json")
  );

  const emptySnap = buildExternalFeedsSnapshot({
    rootDir: root,
    config: {},
    inMemoryPayload: createEmptyExternalPayload(),
    nowMs: Date.parse("2026-12-16T06:00:00.000Z"),
  });
  assert.equal(emptySnap.summary_status, "ALL_UNKNOWN");
  assert.equal(emptySnap.gift_nifty.status, "UNKNOWN");
  assert.equal(emptySnap.gift_nifty.ltp, null);
  assert.equal(emptySnap.macro.USDINR.status, "UNKNOWN");
  assert.equal(emptySnap.macro.USDINR.value, null);
  assert.equal(emptySnap.macro.FII_DII.status, "UNKNOWN");
  assert.equal(emptySnap.event_calendar.status, "UNKNOWN");

  // Prototype-pollution & NaN sanitization + valid OBSERVED + stale handling
  const nowMs = Date.parse("2026-12-16T06:00:00.000Z");
  const sanitized = sanitizeExternalIngestPayload(
    JSON.parse(
      JSON.stringify({
        gift_nifty: { ltp: 24580, prev_close: 24450, updated_at: "2026-12-16T05:55:00.000Z", source: "NSE_IFSC" },
        macro: {
          __proto__: { evil: true },
          USDINR: { value: 84.85, change_pct: 0.12, updated_at: "2026-12-16T05:50:00.000Z" },
          CRUDE: { value: Number.NaN },
        },
        event_calendar: [
          { timestamp: "2026-12-16T08:30:00.000Z", title: "RBI MPC Minutes", source: "RBI", impact: "HIGH" },
        ],
      })
    )
  );
  const obsSnap = buildExternalFeedsSnapshot({
    rootDir: root,
    config: {},
    inMemoryPayload: sanitized,
    nowMs,
  });
  assert.equal(obsSnap.gift_nifty.status, "OBSERVED");
  assert.equal(obsSnap.gift_nifty.available, true);
  assert.equal(obsSnap.gift_nifty.ltp, 24580);
  assert.equal(obsSnap.macro.USDINR.status, "OBSERVED");
  assert.equal(obsSnap.macro.USDINR.value, 84.85);
  assert.equal(obsSnap.macro.DXY.status, "UNKNOWN");
  assert.equal(obsSnap.event_calendar.status, "OBSERVED");
  assert.equal(obsSnap.event_calendar.upcoming_24h_count, 1);

  // Stale GIFT_NIFTY (> 1800s old) downgrades to STALE / UNKNOWN evidence
  const staleSnap = buildExternalFeedsSnapshot({
    rootDir: root,
    config: {},
    inMemoryPayload: sanitized,
    nowMs: nowMs + 7200_000,
    staleAfterSeconds: 1800,
  });
  assert.equal(staleSnap.gift_nifty.status, "STALE");
  assert.equal(staleSnap.gift_nifty.evidence_class, "UNKNOWN");
  assert.equal(staleSnap.gift_nifty.available, false);
});

test("Phase E2: MemoryStore external feed ingest/clear round-trip updates intelligence and clears cleanly", async () => {
  const { store } = await import("../src/store.js");
  const base = store.clearExternalFeeds();
  assert.equal(base.summary_status, "ALL_UNKNOWN");

  const ingested = store.ingestExternalFeeds({
    gift_nifty: { ltp: 24610, prev_close: 24500, updated_at: new Date().toISOString(), source: "TEST_ADAPTER" },
    macro: { FII_DII: { value: 1450, updated_at: new Date().toISOString(), source: "TEST_NSDL" } },
  });
  assert.equal(ingested.gift_nifty.status, "OBSERVED");
  assert.equal(ingested.macro.FII_DII.status, "OBSERVED");
  assert.equal(ingested.macro.DXY.status, "UNKNOWN");

  const intel = store.getScenarioIntelligence("BANKNIFTY", "5m") as Record<string, unknown>;
  assert.ok(Array.isArray(intel.visual_reconciliations));
  const ext = intel.external_feeds as { gift_nifty: { status: string } };
  assert.equal(ext.gift_nifty.status, "OBSERVED");

  const cleared = store.clearExternalFeeds();
  assert.equal(cleared.summary_status, "ALL_UNKNOWN");
});
