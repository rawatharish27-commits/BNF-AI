import test from "node:test";
import assert from "node:assert/strict";
import {
  computeProbabilityCalibrations,
  matchScenariosAndCompete,
  runComprehensiveScenarioMatrix,
} from "../src/scenario_engine.js";
import { evaluateQualityGate } from "../src/engines_core.js";
import type { OutcomeAttributionRecord, RawRow } from "../src/types.js";

function makeSeries(count: number, startPrice = 52000, step = 20): RawRow[] {
  const baseMs = Date.parse("2026-12-10T03:45:00.000Z");
  let px = startPrice;
  return Array.from({ length: count }, (_, i) => {
    const open = px;
    const delta = i % 7 === 4 ? -step * 0.6 : step;
    const close = Math.round((open + delta) * 100) / 100;
    px = close;
    return {
      instrument: "BANKNIFTY-FUT",
      asset_class: "FUTURES",
      timestamp: new Date(baseMs + i * 300_000).toISOString(),
      open,
      high: Math.max(open, close) + 18,
      low: Math.min(open, close) - 18,
      close,
      volume: 2000 + (i % 5) * 300,
    };
  });
}

function makeAttrib(
  id: string,
  scenarioId: string,
  outcome: "FAVORABLE" | "ADVERSE",
  offsetMin: number,
  regimeTag = "HIST_INTRADAY_5M"
): OutcomeAttributionRecord {
  const sigMs = Date.parse("2026-12-01T04:00:00.000Z") + offsetMin * 60_000;
  return {
    attribution_id: id,
    case_id: `CASE_${id}`,
    scenario_id: scenarioId,
    signal_time: new Date(sigMs).toISOString(),
    outcome_window_bars: 12,
    resolved_at: new Date(sigMs + 12 * 300_000).toISOString(),
    max_favorable_excursion: outcome === "FAVORABLE" ? 80 : 15,
    max_adverse_excursion: outcome === "FAVORABLE" ? 15 : 80,
    forward_return_pts: outcome === "FAVORABLE" ? 65 : -65,
    outcome_label: outcome,
    regime_tag: regimeTag,
    evidence_class: "DERIVED",
  };
}

test("Phase E: computeProbabilityCalibrations separates OOS Laplace calibrated_probability from pooled empirical_frequency", () => {
  // 12 rows ordered chronologically:
  // train (first 6): 6/6 FAVORABLE (100% in-sample)
  // val   (next 3): 1/3 FAVORABLE
  // test  (last 3): 2/3 FAVORABLE -> OOS = 3/6 FAVORABLE
  const rows: OutcomeAttributionRecord[] = [
    ...Array.from({ length: 6 }, (_, i) => makeAttrib(`TR_${i}`, "A01", "FAVORABLE", i * 60)),
    makeAttrib("VA_0", "A01", "FAVORABLE", 10 * 60),
    makeAttrib("VA_1", "A01", "ADVERSE", 11 * 60),
    makeAttrib("VA_2", "A01", "ADVERSE", 12 * 60),
    makeAttrib("TE_0", "A01", "FAVORABLE", 20 * 60),
    makeAttrib("TE_1", "A01", "FAVORABLE", 21 * 60),
    makeAttrib("TE_2", "A01", "ADVERSE", 22 * 60),
  ];

  const cals = computeProbabilityCalibrations(rows, 10);
  const a01 = cals.find((c) => c.scenario_id === "A01")!;
  assert.equal(a01.probability_status, "CALIBRATED");
  assert.equal(a01.oos_validated, true);
  assert.deepEqual(a01.split_counts, { train: 6, validation: 3, test: 3 });
  assert.equal(a01.empirical_frequency, 75); // 9/12 pooled
  // OOS Laplace = (3 + 1) / (6 + 2) = 4/8 = 50% (distinct from pooled 75%!)
  assert.equal(a01.calibrated_probability, 50);
  assert.notEqual(a01.calibrated_probability, a01.empirical_frequency);
  assert.ok((a01.calibration_error ?? 0) >= 25);
});

test("Phase E: computeProbabilityCalibrations stays UNKNOWN when OOS val/test splits have < 2 samples", () => {
  const rows: OutcomeAttributionRecord[] = Array.from({ length: 6 }, (_, i) =>
    makeAttrib(`SMALL_${i}`, "A01", "FAVORABLE", i * 60)
  );
  // Even if someone passes minRequiredSamples = 4, 6 rows -> train=3, val=1, test=2 -> val < 2!
  const cals = computeProbabilityCalibrations(rows, 4);
  const a01 = cals.find((c) => c.scenario_id === "A01")!;
  assert.equal(a01.probability_status, "UNKNOWN");
  assert.equal(a01.oos_validated, false);
  assert.equal(a01.calibrated_probability, null);
});

test("Phase E: matchScenariosAndCompete excludes SYNTHETIC_BENCHMARK attributions by default at runtime", () => {
  const bars = makeSeries(30);
  const q = evaluateQualityGate({
    rows: bars,
    lastQuoteIso: bars[bars.length - 1].timestamp,
    lastDepthIso: null,
    hasGreeks: false,
    nowMs: Date.parse(bars[bars.length - 1].timestamp),
  });
  const synthRows: OutcomeAttributionRecord[] = Array.from({ length: 12 }, (_, i) =>
    makeAttrib(`SYN_${i}`, "A01", "FAVORABLE", i * 60, "SYNTHETIC_BENCHMARK|COND_A01|BULLISH_5m")
  );
  const res = matchScenariosAndCompete({
    underlying: "BANKNIFTY",
    timeframe: "5m",
    nowIso: bars[bars.length - 1].timestamp,
    htfTrend: "BULLISH",
    quality: q,
    sweeps: [],
    breaks: [],
    zones: [],
    displacements: [],
    lastPrice: bars[bars.length - 1].close,
    hasDepth: false,
    hasGreeks: false,
    oiPcr: null,
    cvdSlope: 0,
    rangePosPct: 80,
    attributions: synthRows,
  });
  const a01Cal = res.calibrations.find((c) => c.scenario_id === "A01")!;
  assert.equal(a01Cal.sample_size, 0);
  assert.equal(a01Cal.probability_status, "UNKNOWN");
  assert.equal(a01Cal.calibrated_probability, null);
});

test("Phase E: runComprehensiveScenarioMatrix enforces non-overlapping attribution spacing >= horizon bars", () => {
  const bars = makeSeries(85);
  const batch = runComprehensiveScenarioMatrix({
    realSeriesList: [
      {
        label: "BNF_TEST_SERIES",
        underlying: "BANKNIFTY",
        timeframe: "5m",
        bars,
        sourceType: "HISTORICAL_OBSERVED",
      },
    ],
    swingLookback: 3,
    sweepFollowupBars: 6,
    displacementMultiple: 1.5,
    equalLevelTolerance: 0.0005,
  });

  assert.ok(batch.total_tested >= 300);
  assert.ok(batch.confirmed_count >= 100);
  assert.equal(batch.no_lookahead_passed, true);

  // Verify no two attributions for the same series+scenario overlap in signal/outcome window
  const bySeriesScenario = new Map<string, OutcomeAttributionRecord[]>();
  for (const attr of batch.attributions) {
    const seriesLabel = (attr.regime_tag || "").split("|")[1] || "DEFAULT";
    const key = `${seriesLabel}:${attr.scenario_id}`;
    const list = bySeriesScenario.get(key) || [];
    list.push(attr);
    bySeriesScenario.set(key, list);
  }
  for (const [key, list] of bySeriesScenario.entries()) {
    const sorted = list.slice().sort((a, b) => Date.parse(a.signal_time) - Date.parse(b.signal_time));
    for (let i = 1; i < sorted.length; i++) {
      const prevResolved = Date.parse(sorted[i - 1].resolved_at);
      const currSignal = Date.parse(sorted[i].signal_time);
      assert.ok(
        currSignal >= prevResolved,
        `Overlapping outcome window detected for ${key}: prev resolved ${sorted[i - 1].resolved_at} > next signal ${sorted[i].signal_time}`
      );
    }
  }
});
