import {
  state,
  esc,
  fmtNum,
  fmtPrice,
  fmtSigned,
  fmtInt,
  fmtTs,
  stateTag,
  provenanceTag,
  guardBox,
  apiGet,
  apiPost,
  showToast,
} from "./core.js";
import { renderEquityBarMini } from "./chart.js";

let paperVariant = "CLOSE_CONFIRMATION";
let niftySearch = "";
let niftySector = "ALL";
let selectedMcxSymbol = "";

export function renderValidationWorkspace(pageId, host, refreshFn) {
  switch (pageId) {
    case "replay-studio":
      return renderReplayStudio(host, refreshFn);
    case "paper-research":
      return renderPaperResearch(host, refreshFn);
    case "outcome-attribution":
      return renderOutcomeAttribution(host);
    case "probability-calibration":
      return renderProbabilityCalibration(host, refreshFn);
    case "no-lookahead-auditor":
      return renderNoLookaheadAuditor(host);
    case "historical-performance":
      return renderHistoricalPerformance(host, refreshFn);
    case "version-comparison":
      return renderVersionComparison(host);
  }
}

export function renderUniverseWorkspace(pageId, host, refreshFn) {
  switch (pageId) {
    case "nifty500-universe":
      return renderNifty500Universe(host, refreshFn);
    case "sector-intel":
      return renderSectorIntel(host);
    case "market-breadth":
      return renderMarketBreadth(host, refreshFn);
    case "mcx-commodities":
      return renderMcxCommodities(host, refreshFn);
    case "intermarket-feeds":
      return renderIntermarketFeeds(host, refreshFn);
    case "calendar-sessions":
      return renderCalendarSessions(host, refreshFn);
    case "instrument-registry":
      return renderInstrumentRegistry(host);
  }
}

// ======================= WORKSPACE 04: RESEARCH VALIDATION =======================

function renderReplayStudio(host, refreshFn) {
  const rep = state.data.replay;
  if (!rep) {
    host.innerHTML = guardBox("Running E25 Deterministic Replay Check…", "Loading /scenarios/replay across chronological historical slice.", "LOADING");
    return;
  }
  const r = rep.replay || {};
  const ar = rep.adaptive_replay || {};
  const bundles = Array.isArray(state.data.exportsList?.bundles) ? state.data.exportsList.bundles : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <span class="c-muted" style="font-size:12px;">Config Hash: <span class="mono">${esc(rep.config_hash || "—")}</span> · Version ${esc(rep.config_version || "—")}</span>
        <button class="btn primary sm" id="btn-export-bundle">Export Signed Replay Bundle (POST)</button>
      </div>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">E25 Audit Status</div><div class="kpi-val">${stateTag(rep.audit_status || "UNKNOWN")}</div><div class="kpi-note">Determinism: ${r.deterministic ? "SHA-256 IDENTICAL" : "CHECK"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Bars Replayed</div><div class="kpi-val">${fmtInt(rep.bars_replayed, "0")}</div><div class="kpi-note">${esc(fmtTs(rep.data_range?.from))} -> ${esc(fmtTs(rep.data_range?.to))}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Replay Hash</div><div class="kpi-val" style="font-size:12px;">${esc(String(r.run1_hash || "—").slice(0, 18))}…</div><div class="kpi-note">Repeat-run invariant verification</div></div>
        <div class="kpi-tile"><div class="kpi-label">Adaptive Signals Emitted</div><div class="kpi-val">${fmtInt(ar.signals_emitted, "0")}</div><div class="kpi-note">Train/Val/Test split enforced</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Signed Dataset Replay Bundles</h3></div>
        <div class="panel-body tight">
          ${
            bundles.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Bundle File</th><th>Underlying / TF</th><th class="num">Size</th><th>SHA-256</th><th>Created</th></tr></thead>
                  <tbody>
                    ${bundles
                      .map(
                        (b) => `<tr>
                          <td class="mono">${esc(b.bundle_file)}</td>
                          <td>${esc(b.underlying)} ${esc(b.timeframe)}</td>
                          <td class="num">${fmtNum((b.size_bytes || 0) / 1024, 1)} KB</td>
                          <td class="mono" style="font-size:10.5px;">${esc(String(b.sha256 || "").slice(0, 20))}…</td>
                          <td class="mono">${esc(fmtTs(b.created_at))}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Exported Replay Bundles", "Click 'Export Signed Replay Bundle' to snapshot bars + events with SHA-256 manifest.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-export-bundle")?.addEventListener("click", async () => {
    try {
      const m = await apiPost("/exports/bundle", { underlying: state.underlying, tf: state.tf });
      showToast(`Exported bundle ${m.bundle_file}`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderPaperResearch(host, refreshFn) {
  const sim = state.data.paperEval;
  if (!sim) {
    host.innerHTML = guardBox("Running Chronological Paper Simulation…", "Evaluating cost-adjusted slippage, spread, fees & bar-open gaps.", "LOADING");
    return;
  }
  const trades = Array.isArray(sim.trades) ? [...sim.trades].reverse() : [];
  const cmp = Array.isArray(sim.variant_comparison) ? sim.variant_comparison : [];
  const metrics = sim.summary || sim;
  const hasTrades = trades.length > 0;

  host.innerHTML = `
    <div class="stack-gap">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div style="display:flex;align-items:center;gap:8px;">
          <label class="c-muted" style="font-size:11.5px;">Fill Variant:</label>
          <select class="sel" id="paper-var-sel">
            ${["CLOSE_CONFIRMATION", "NEXT_BAR_OPEN", "MIDPOINT_LIMIT"]
              .map((v) => `<option value="${v}" ${paperVariant === v ? "selected" : ""}>${v}</option>`)
              .join("")}
          </select>
        </div>
        <button class="btn primary sm" id="btn-run-paper-save">Save Strategy Run to Ledger (POST)</button>
      </div>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Instrument / Variant</div><div class="kpi-val">${esc(sim.instrument || state.underlying)}</div><div class="kpi-note">${esc(sim.expiry_context || paperVariant)}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Simulated Trades</div><div class="kpi-val">${hasTrades ? fmtInt(trades.length) : stateTag("NO_SAMPLE", "NO SAMPLE")}</div><div class="kpi-note">Slippage ${sim.slippage_points ?? 2} pts · Cost modeled</div></div>
        <div class="kpi-tile"><div class="kpi-label">Net Expectancy</div><div class="kpi-val">${hasTrades && metrics.net_expectancy != null ? fmtSigned(metrics.net_expectancy, 2, " pts") : "NO SAMPLE"}</div><div class="kpi-note">Win Rate: ${hasTrades && metrics.win_rate != null ? `${fmtNum(metrics.win_rate, 1)}%` : "NO SAMPLE"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Total Net Points</div><div class="kpi-val">${hasTrades && metrics.total_net_points != null ? fmtSigned(metrics.total_net_points, 2) : "NO SAMPLE"}</div><div class="kpi-note">Gross - Spread - Fees - Slippage</div></div>
      </div>

      ${
        cmp.length
          ? `<section class="panel"><div class="panel-head"><h3 class="panel-title">Execution Variant Comparison (Cost Sensitivity)</h3></div>
              <div class="panel-body tight"><div class="tbl-wrap"><table class="dt">
                <thead><tr><th>Variant</th><th class="num">Trades</th><th class="num">Win Rate %</th><th class="num">Net Expectancy</th><th class="num">Total Net Pts</th></tr></thead>
                <tbody>
                  ${cmp.map((c) => `<tr><td class="mono">${esc(c.variant)}</td><td class="num">${fmtInt(c.trades_count)}</td><td class="num">${c.trades_count ? `${fmtNum(c.win_rate, 1)}%` : "NO SAMPLE"}</td><td class="num">${c.trades_count ? fmtSigned(c.net_expectancy, 2) : "NO SAMPLE"}</td><td class="num">${c.trades_count ? fmtSigned(c.total_net_points, 2) : "—"}</td></tr>`).join("")}
                </tbody>
              </table></div></div></section>`
          : ""
      }

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Simulated Paper Executions Ledger</h3><span class="panel-sub">Zero broker order capability — purely chronological cost-adjusted paper fills</span></div>
        <div class="panel-body tight">
          ${
            hasTrades
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Signal Time</th><th>Dir</th><th class="num">Ref Fill</th><th class="num">Exit Price</th><th>Outcome</th><th class="num">Costs</th><th class="num">Net Pts</th><th>Split</th></tr></thead>
                  <tbody>
                    ${trades
                      .slice(0, 30)
                      .map(
                        (t) => `<tr>
                          <td class="mono">${esc(fmtTs(t.signal_time))}</td>
                          <td>${stateTag(t.direction)}</td>
                          <td class="num">${fmtNum(t.simulated_fill_price)}</td>
                          <td class="num">${fmtNum(t.exit_price)}</td>
                          <td>${stateTag(t.outcome)}</td>
                          <td class="num c-muted">${fmtNum((t.spread_cost || 0) + (t.fee_cost || 0) + (t.slippage_cost || 0), 2)}</td>
                          <td class="num ${t.net_points >= 0 ? "c-bull" : "c-bear"}">${fmtSigned(t.net_points, 2)}</td>
                          <td class="mono">${esc(t.split || "—")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("NO SAMPLE — Zero Simulated Fills", "Insufficient setup triggers or historical bars in active window.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("paper-var-sel")?.addEventListener("change", async (e) => {
    paperVariant = e.target.value;
    state.data.paperEval = await apiGet(`/scenarios/paper-eval?underlying=${encodeURIComponent(state.underlying)}&tf=${encodeURIComponent(state.tf)}&variant=${paperVariant}&compare=1`);
    renderPaperResearch(host, refreshFn);
  });

  document.getElementById("btn-run-paper-save")?.addEventListener("click", async () => {
    try {
      const r = await apiPost("/strategy/run", {
        underlying: state.underlying,
        timeframe: state.tf,
        variant: paperVariant,
        include_variant_comparison: true,
      });
      showToast(`Saved strategy run ${r.run_id || "complete"}.`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderOutcomeAttribution(host) {
  const scen = state.data.scenarios || {};
  const attribs = Array.isArray(scen.outcome_attributions) ? scen.outcome_attributions : [];

  host.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h3 class="panel-title">E33 Post-Event Outcome Attribution (${attribs.length})</h3><span class="panel-sub">Forward 12-bar MFE / MAE / Outcome evaluation</span></div>
      <div class="panel-body tight">
        ${
          attribs.length
            ? `<div class="tbl-wrap"><table class="dt">
                <thead><tr><th>Signal Time</th><th>Scenario</th><th>Instrument</th><th>Dir</th><th>Outcome</th><th class="num">MFE (pts)</th><th class="num">MAE (pts)</th><th>Regime</th></tr></thead>
                <tbody>
                  ${attribs
                    .map(
                      (a) => `<tr>
                        <td class="mono">${esc(fmtTs(a.signal_time))}</td>
                        <td class="mono"><strong>${esc(a.scenario_id)}</strong></td>
                        <td class="mono">${esc(a.instrument)}</td>
                        <td>${stateTag(a.direction)}</td>
                        <td>${stateTag(a.outcome_label)}</td>
                        <td class="num c-bull">${fmtNum(a.mfe_points)}</td>
                        <td class="num c-bear">${fmtNum(a.mae_points)}</td>
                        <td class="c-muted">${esc(a.regime_tag || "—")}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table></div>`
            : guardBox("NO SAMPLE — Outcome Attribution Empty", "Resolved MFE/MAE outcomes appear once enough forward bars elapse after scenario events.", "NO SAMPLE")
        }
      </div>
    </section>
  `;
}

function renderProbabilityCalibration(host) {
  const scen = state.data.scenarios || {};
  const cals = Array.isArray(scen.probability_calibrations) ? scen.probability_calibrations : [];
  const wf = state.data.calibration || scen.threshold_calibration || null;

  host.innerHTML = `
    <div class="stack-gap">
      <div class="guard-box" style="text-align:left;padding:10px 13px;">
        <strong>Strict Calibration Guard (Cohort-Isolated · n ≥ 10)</strong>
        <span class="c-muted" style="font-size:11.5px;">Empirical probabilities are suppressed to NO SAMPLE / UNKNOWN whenever cohort sample size &lt; 10. Wilson 95% CI prevents overconfident point estimates.</span>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">E34 Empirical Scenario Probability Calibration</h3></div>
        <div class="panel-body tight">
          ${
            cals.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Scenario</th><th>Status</th><th class="num">Sample Size</th><th class="num">Calibrated Prob %</th><th>Wilson 95% CI</th><th>Stage</th></tr></thead>
                  <tbody>
                    ${cals
                      .map((c) => {
                        const blocked = (c.sample_size || 0) < 10 || c.probability_status === "UNKNOWN";
                        return `<tr>
                          <td class="mono"><strong>${esc(c.scenario_id)}</strong></td>
                          <td>${stateTag(blocked ? "NO_SAMPLE" : c.probability_status)}</td>
                          <td class="num">${fmtInt(c.sample_size, "0")}</td>
                          <td class="num">${blocked || c.calibrated_probability == null ? "NO SAMPLE (<10)" : `${fmtNum(c.calibrated_probability, 1)}%`}</td>
                          <td class="mono">${!blocked && Array.isArray(c.wilson_ci_95) ? `${c.wilson_ci_95[0]}% – ${c.wilson_ci_95[1]}%` : "INSUFFICIENT DATA"}</td>
                          <td>${stateTag(c.calibration_stage || "UNSPECIFIED")}</td>
                        </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("NO SAMPLE — Zero Calibration Cohorts", "Requires at least 10 resolved scenario cases per cohort.", "NO SAMPLE")
          }
        </div>
      </section>

      ${
        wf
          ? `<section class="panel"><div class="panel-head"><h3 class="panel-title">Walk-Forward Threshold Calibration (${esc(wf.cohort || "INDEX")})</h3></div>
              <div class="panel-body kv-list">
                <div class="kv-item"><span class="kv-k">Profile Selected</span><span class="kv-v">${esc(wf.selected_profile || wf.best_profile || "STARTER")}</span></div>
                <div class="kv-item"><span class="kv-k">Status</span><span class="kv-v">${stateTag(wf.status || "UNKNOWN")}</span></div>
                <div class="kv-item"><span class="kv-k">Summary</span><span class="kv-v" style="font-size:11px;font-weight:400;">${esc(wf.summary || wf.note || "")}</span></div>
              </div></section>`
          : ""
      }
    </div>
  `;
}

function renderNoLookaheadAuditor(host) {
  const rep = state.data.replay;
  const scen = state.data.scenarios || {};
  const audit = rep?.no_lookahead_audit || scen.no_lookahead_audit || {};
  const violations = Array.isArray(audit.violations) ? audit.violations : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">E35 Leakage Audit</div><div class="kpi-val">${stateTag(audit.passed ? "PASS" : audit.violations ? "FAIL" : "UNKNOWN")}</div><div class="kpi-note">Prefix invariance &amp; future bar isolation</div></div>
        <div class="kpi-tile"><div class="kpi-label">Detected Violations</div><div class="kpi-val ${violations.length ? "c-bear" : "c-bull"}">${fmtInt(violations.length, "0")}</div><div class="kpi-note">Must equal zero for production acceptance</div></div>
        <div class="kpi-tile"><div class="kpi-label">Checks Evaluated</div><div class="kpi-val">${fmtInt((audit.checks || []).length, "—")}</div><div class="kpi-note">Swings, Transitions, Attributions, Paper</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">No-Lookahead Verification Checks &amp; Violations</h3></div>
        <div class="panel-body tight">
          ${
            violations.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Violation Type</th><th>Object</th><th>Detail</th></tr></thead>
                  <tbody>${violations.map((v) => `<tr><td>${stateTag("FAIL", v.type)}</td><td class="mono">${esc(v.id || v.object)}</td><td>${esc(v.detail || v.reason)}</td></tr>`).join("")}</tbody>
                </table></div>`
              : `<div class="c-bull" style="padding:12px;">Zero lookahead leakage violations detected across causal swings, lifecycle transitions, outcome attributions &amp; simulated fills.</div>`
          }
        </div>
      </section>
    </div>
  `;
}

function renderHistoricalPerformance(host, refreshFn) {
  const runs = Array.isArray(state.data.strategyRuns?.runs) ? state.data.strategyRuns.runs : [];
  const sigData = state.data.signals || {};
  const conds = Array.isArray(state.data.conditions?.conditions) ? state.data.conditions.conditions : [];
  const an = sigData.analytics || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div class="c-muted" style="font-size:12px;">Saved Strategy Runs: <strong>${runs.length}</strong> · Tracked Signals: <strong>${(sigData.signals || []).length}</strong></div>
        <div style="display:flex;gap:8px;">
          <button class="btn sm" id="btn-seed-library">Seed Synthetic Benchmark Pack (POST)</button>
          <button class="btn primary sm" id="btn-run-suite">Run Full Strategy Suite (POST)</button>
        </div>
      </div>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Signals Tracked</div><div class="kpi-val">${fmtInt(an.total_signals, "0")}</div><div class="kpi-note">Active: ${fmtInt((sigData.active_signals || []).length, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Target Hits vs SL Hits</div><div class="kpi-val">${fmtInt(an.target_hits, "0")} / ${fmtInt(an.initial_sl_hits, "0")}</div><div class="kpi-note">Win Rate: ${an.total_signals ? `${fmtNum(an.win_rate, 1)}%` : "NO SAMPLE"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Net Expectancy</div><div class="kpi-val">${an.total_signals ? fmtSigned(an.net_expectancy_points, 2, " pts") : "NO SAMPLE"}</div><div class="kpi-note">After estimated costs</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Persisted Strategy Backtest Runs</h3></div>
        <div class="panel-body tight">
          ${
            runs.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Run Time</th><th>Instrument</th><th>TF / Variant</th><th class="num">Trades</th><th class="num">Win Rate</th><th class="num">Net Pts</th></tr></thead>
                  <tbody>
                    ${runs
                      .slice(0, 20)
                      .map(
                        (r) => `<tr>
                          <td class="mono">${esc(fmtTs(r.created_at || r.ran_at))}</td>
                          <td class="mono"><strong>${esc(r.instrument)}</strong></td>
                          <td>${esc(r.timeframe)} · ${esc(r.variant)}</td>
                          <td class="num">${fmtInt(r.trades_count)}</td>
                          <td class="num">${r.trades_count ? `${fmtNum(r.win_rate, 1)}%` : "NO SAMPLE"}</td>
                          <td class="num ${(r.net_points ?? 0) >= 0 ? "c-bull" : "c-bear"}">${r.trades_count ? fmtSigned(r.net_points, 2) : "—"}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("NO SAMPLE — No Strategy Suite Runs Persisted", "Run Paper Research or Full Strategy Suite to record performance benchmarks.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Inbuilt Synthetic Benchmark Conditions</h3>${stateTag("DEGRADED", "SYNTHETIC BENCHMARK")}</div>
        <div class="panel-body tight">
          ${
            conds.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Condition Name</th><th>Category</th><th class="num">Bars</th><th>Expected Direction</th></tr></thead>
                  <tbody>${conds.slice(0, 15).map((c) => `<tr><td class="mono">${esc(c.condition_id)}</td><td>${esc(c.name)}</td><td>${esc(c.category)}</td><td class="num">${fmtInt(c.bars_count)}</td><td>${stateTag(c.expected_direction || "NEUTRAL")}</td></tr>`).join("")}</tbody>
                </table></div>`
              : `<div class="c-muted" style="padding:8px;">Click 'Seed Synthetic Benchmark Pack' to inspect canonical regime benchmark packs.</div>`
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-run-suite")?.addEventListener("click", async () => {
    try {
      const res = await apiPost("/strategy/run-suite");
      showToast(`Completed suite across ${(res.runs || []).length} runs.`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-seed-library")?.addEventListener("click", async () => {
    try {
      await apiPost("/library/seed", { force: false });
      showToast("Seeded synthetic market condition benchmark pack.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderVersionComparison(host) {
  const vc = state.data.replay?.version_comparison || null;
  host.innerHTML = vc
    ? `<div class="stack-gap">
        <div class="kpi-row">
          <div class="kpi-tile"><div class="kpi-label">Baseline Profile</div><div class="kpi-val">${esc(vc.baseline_version || "v1")}</div><div class="kpi-note">Events: ${fmtInt(vc.baseline_events_count)}</div></div>
          <div class="kpi-tile"><div class="kpi-label">Alternate Candidate</div><div class="kpi-val">${esc(vc.candidate_version || "alt")}</div><div class="kpi-note">Events: ${fmtInt(vc.candidate_events_count)}</div></div>
          <div class="kpi-tile"><div class="kpi-label">Delta Drift</div><div class="kpi-val">${stateTag(vc.identical ? "ALIGNED" : "PARTIAL", vc.identical ? "IDENTICAL" : "DIVERGENT")}</div><div class="kpi-note">${esc(vc.summary || "")}</div></div>
        </div>
        <section class="panel"><div class="panel-head"><h3 class="panel-title">Config Version Delta Breakdown</h3></div>
          <div class="panel-body"><pre class="mono" style="margin:0;font-size:11.5px;overflow:auto;">${esc(JSON.stringify(vc, null, 2))}</pre></div>
        </section>
      </div>`
    : guardBox("Version Comparison Loading", "Executing E25 side-by-side config comparison in /scenarios/replay.", "LOADING");
}

// ======================= WORKSPACE 05: MARKET UNIVERSE =======================

function renderNifty500Universe(host, refreshFn) {
  const uData = state.data.nifty500 || {};
  const batch = state.data.nifty500Batch || {};
  const members = Array.isArray(uData.members) ? uData.members : [];
  const sectors = ["ALL", ...(Array.isArray(uData.sectors) ? uData.sectors : [])];

  const filtered = members.filter((m) => {
    if (niftySector !== "ALL" && m.sector !== niftySector) return false;
    if (niftySearch) {
      const q = niftySearch.toUpperCase();
      if (!String(m.nse_symbol).toUpperCase().includes(q) && !String(m.company_name).toUpperCase().includes(q)) return false;
    }
    return true;
  });

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Configured / Active</div><div class="kpi-val">${fmtInt(uData.active_members, "0")} / ${fmtInt(uData.total_members, "0")}</div><div class="kpi-note">Version: ${esc(uData.universe_version || "—")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Weight Provenance</div><div class="kpi-val">${provenanceTag(uData.weight_source || "UNKNOWN")}</div><div class="kpi-note">${esc(uData.weighted_breadth_label || "Equal / proxy disclosed")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Batch Queue Cursor</div><div class="kpi-val">${fmtInt(batch.next_cursor ?? batch.cursor, "0")}</div><div class="kpi-note">Evaluated: ${fmtInt(batch.evaluated_total ?? 0)}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Actions</div><div style="display:flex;gap:6px;margin-top:4px;"><button class="btn primary sm" id="btn-n500-batch">Evaluate Next 25 Batch (POST)</button></div></div>
      </div>

      <section class="panel">
        <div class="panel-head">
          <h3 class="panel-title">NIFTY 500 Constituents (${filtered.length})</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input class="inp" id="n500-search" placeholder="Search NSE symbol…" value="${esc(niftySearch)}"/>
            <select class="sel" id="n500-sector">${sectors.map((s) => `<option value="${esc(s)}" ${niftySector === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select>
          </div>
        </div>
        <div class="panel-body tight">
          ${
            filtered.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Symbol</th><th>Company</th><th>Sector</th><th>Token</th><th>Status</th><th class="num">LTP</th><th class="num">Day %</th></tr></thead>
                  <tbody>
                    ${filtered
                      .slice(0, 100)
                      .map(
                        (m) => `<tr>
                          <td class="mono"><strong>${esc(m.nse_symbol)}</strong></td>
                          <td>${esc(m.company_name)}</td>
                          <td class="mono" style="font-size:11px;">${esc(m.sector)}</td>
                          <td class="mono">${esc(m.exchange_token || "MISSING")}</td>
                          <td>${stateTag(m.status || "UNKNOWN")}</td>
                          <td class="num">${m.ltp != null ? fmtNum(m.ltp) : "UNKNOWN"}</td>
                          <td class="num ${(m.change_pct ?? 0) >= 0 ? "c-bull" : "c-bear"}">${m.change_pct != null ? fmtSigned(m.change_pct, 2, "%") : "—"}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Matching NIFTY 500 Members", "Clear filters or import full 500 CSV/JSON manifest.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("n500-search")?.addEventListener("input", (e) => {
    niftySearch = e.target.value;
    renderNifty500Universe(host, refreshFn);
  });
  document.getElementById("n500-sector")?.addEventListener("change", (e) => {
    niftySector = e.target.value;
    renderNifty500Universe(host, refreshFn);
  });
  document.getElementById("btn-n500-batch")?.addEventListener("click", async () => {
    try {
      const r = await apiPost("/universe/nifty500/evaluate-batch", { batch_size: 25 });
      showToast(`Evaluated ${r.processed_count ?? 25} NIFTY 500 constituents.`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderSectorIntel(host) {
  const b = state.data.nifty500Breadth || {};
  const sectors = Array.isArray(b.sectors) ? b.sectors : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="guard-box" style="text-align:left;padding:10px 13px;">
        <strong>Sector Weight Disclosure</strong>
        <span class="c-muted" style="font-size:11.5px;">${esc(b.weight_disclosure || "Official index free-float weights vs equal/proxy fallback weights are explicitly tagged.")}</span>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Sector Participation &amp; Breadth Matrix</h3>${provenanceTag(b.weight_source || "UNKNOWN")}</div>
        <div class="panel-body tight">
          ${
            sectors.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Sector</th><th class="num">Total</th><th class="num">Observed</th><th class="num">Advancing</th><th class="num">Declining</th><th class="num">Breadth %</th></tr></thead>
                  <tbody>
                    ${sectors
                      .map(
                        (s) => `<tr>
                          <td><strong>${esc(s.sector)}</strong></td>
                          <td class="num">${fmtInt(s.total)}</td>
                          <td class="num">${fmtInt(s.observed)}</td>
                          <td class="num c-bull">${fmtInt(s.advancing)}</td>
                          <td class="num c-bear">${fmtInt(s.declining)}</td>
                          <td class="num">${s.breadth_pct != null ? fmtSigned(s.breadth_pct, 1, "%") : "UNKNOWN"}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("Sector Breakdown Pending", "Loading NIFTY 500 breadth statistics.", "LOADING")
          }
        </div>
      </section>
    </div>
  `;
}

function renderMarketBreadth(host, refreshFn) {
  const st = state.data.stocks || {};
  const n5 = state.data.nifty500Breadth || {};
  const rows = Array.isArray(st.stocks) ? st.stocks : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <span class="c-muted" style="font-size:12px;">Weighted Index Breadth: <strong>BNF ${st.weighted_bnf_score_pct != null ? fmtSigned(st.weighted_bnf_score_pct, 1, "%") : "UNKNOWN"}</strong> · <strong>NIFTY ${st.weighted_nifty_score_pct != null ? fmtSigned(st.weighted_nifty_score_pct, 1, "%") : "UNKNOWN"}</strong></span>
        <button class="btn primary sm" id="btn-sync-stocks">Sync Constituent Stocks (POST)</button>
      </div>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Universe Advancing</div><div class="kpi-val c-bull">${fmtInt(n5.advancing ?? st.advancing, "0")}</div><div class="kpi-note">Universe Observed: ${fmtInt(n5.observed_count ?? st.observed_count, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Universe Declining</div><div class="kpi-val c-bear">${fmtInt(n5.declining ?? st.declining, "0")}</div><div class="kpi-note">A/D Ratio: ${n5.ad_ratio != null ? fmtNum(n5.ad_ratio, 2) : "—"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Unknown / Unsynced</div><div class="kpi-val c-muted">${fmtInt(n5.unknown_count, "0")}</div><div class="kpi-note">Never coerced to flat</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Tracked Index Constituent Stocks (${rows.length})</h3></div>
        <div class="panel-body tight">
          ${
            rows.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Symbol</th><th>Status</th><th class="num">LTP</th><th class="num">Change %</th><th class="num">BNF Wt</th><th>Updated</th></tr></thead>
                  <tbody>
                    ${rows
                      .map(
                        (s) => `<tr>
                          <td class="mono"><strong>${esc(s.symbol || s.nse_symbol)}</strong></td>
                          <td>${stateTag(s.status)}</td>
                          <td class="num">${s.ltp != null ? fmtNum(s.ltp) : "UNKNOWN"}</td>
                          <td class="num ${(s.change_pct ?? 0) >= 0 ? "c-bull" : "c-bear"}">${s.change_pct != null ? fmtSigned(s.change_pct, 2, "%") : "—"}</td>
                          <td class="num">${s.bnf_weight != null ? `${fmtNum(s.bnf_weight, 1)}%` : "—"}</td>
                          <td class="mono">${esc(fmtTs(s.updated_at))}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Constituent Quotes Synced", "Click Sync Constituent Stocks when SmartAPI session is online.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-sync-stocks")?.addEventListener("click", async () => {
    try {
      await apiPost("/stocks/sync");
      showToast("Started constituent stocks background sync.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderMcxCommodities(host, refreshFn) {
  const rep = state.data.commodities || {};
  const list = Array.isArray(rep.contracts) ? rep.contracts : [];
  const detail = state.data.commodityDetail || null;

  host.innerHTML = `
    <div class="stack-gap">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div>${stateTag(rep.session_phase || "UNKNOWN")} · Calendar: ${stateTag(rep.calendar_status || "UNKNOWN")} · ${esc(rep.calendar_note || "")}</div>
        <button class="btn primary sm" id="btn-sync-mcx">Sync MCX Commodities (POST)</button>
      </div>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">MCX Contracts Configured</div><div class="kpi-val">${fmtInt(rep.total_contracts ?? list.length, "14")}</div><div class="kpi-note">Bullion · Energy · Base Metals</div></div>
        <div class="kpi-tile"><div class="kpi-label">Resolved Tokens</div><div class="kpi-val">${fmtInt(rep.resolved_tokens, "0")}</div><div class="kpi-note">Active: ${fmtInt(rep.active_contracts_count, "0")} · Expired: ${fmtInt(rep.expired_contracts_count, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Live / Historical</div><div class="kpi-val">${fmtInt(rep.live_fresh_count, "0")} / ${fmtInt(rep.historical_count, "0")}</div><div class="kpi-note">Unknown: ${fmtInt(rep.unknown_count, "0")}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">MCX Contract Registry &amp; Session Status</h3><span class="panel-sub">Click a contract to load contract-level analytics</span></div>
        <div class="panel-body tight">
          ${
            list.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Instrument</th><th>Category</th><th>Expiry</th><th>Lot / Tick / Mult</th><th>Status</th><th class="num">LTP</th><th>Action</th></tr></thead>
                  <tbody>
                    ${list
                      .map(
                        (c) => `<tr>
                          <td class="mono"><strong>${esc(c.instrument)}</strong></td>
                          <td>${esc(c.category)}</td>
                          <td class="mono">${esc(c.expiry || "—")}</td>
                          <td class="mono" style="font-size:11px;">${c.lot_size} / ${c.tick_size} / ${c.contract_multiplier}</td>
                          <td>${stateTag(c.feed_quality || c.contract_status)}</td>
                          <td class="num">${c.ltp != null ? fmtNum(c.ltp) : "UNKNOWN"}</td>
                          <td><button class="btn sm" data-mcx-sym="${esc(c.instrument)}">Inspect</button></td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No MCX Contracts Loaded", "Check /config/mcx_contracts.example.json or click Sync MCX.", "NO SAMPLE")
          }
        </div>
      </section>

      ${
        detail
          ? `<section class="panel"><div class="panel-head"><h3 class="panel-title">MCX Analytics: ${esc(detail.instrument || selectedMcxSymbol)}</h3></div>
              <div class="panel-body"><pre class="mono" style="margin:0;font-size:11px;max-height:240px;overflow:auto;">${esc(JSON.stringify(detail, null, 2))}</pre></div></section>`
          : ""
      }
    </div>
  `;

  document.getElementById("btn-sync-mcx")?.addEventListener("click", async () => {
    try {
      await apiPost("/commodities/sync");
      showToast("Started MCX commodities historical sync.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.querySelectorAll("[data-mcx-sym]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      selectedMcxSymbol = btn.dataset.mcxSym;
      try {
        state.data.commodityDetail = await apiGet(`/commodities/${encodeURIComponent(selectedMcxSymbol)}/analytics`);
        renderMcxCommodities(host, refreshFn);
      } catch (e) {
        showToast(e.message, true);
      }
    });
  });
}

function renderIntermarketFeeds(host, refreshFn) {
  const ext = state.data.externalFeeds || {};
  const macro = ext.macro || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Observed Feeds</div><div class="kpi-val c-bull">${fmtInt(ext.observed_count, "0")} / 7</div><div class="kpi-note">Unknown stays explicitly UNKNOWN</div></div>
        <div class="kpi-tile"><div class="kpi-label">GIFT NIFTY</div><div class="kpi-val">${ext.gift_nifty?.available ? fmtNum(ext.gift_nifty.ltp) : stateTag("UNKNOWN")}</div><div class="kpi-note">${esc(ext.gift_nifty?.source || "Not configured")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Upstox Refresh</div><div style="display:flex;gap:6px;margin-top:4px;"><button class="btn sm" id="btn-upstox-refresh">Refresh GIFT NIFTY (POST)</button><button class="btn danger sm" id="btn-clear-ext">Clear Feeds</button></div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">External Macro &amp; Intermarket Feed Registry</h3></div>
        <div class="panel-body tight">
          <div class="tbl-wrap"><table class="dt">
            <thead><tr><th>Feed</th><th>Status</th><th class="num">Value</th><th>Source</th><th>Updated</th></tr></thead>
            <tbody>
              ${Object.entries(macro)
                .map(
                  ([k, v]) => `<tr>
                    <td class="mono"><strong>${esc(k)}</strong></td>
                    <td>${stateTag(v?.available ? "OBSERVED" : "UNKNOWN")}</td>
                    <td class="num">${v?.available && v.value != null ? fmtNum(v.value, 2) : "UNKNOWN"}</td>
                    <td>${esc(v?.source || "Not configured")}</td>
                    <td class="mono">${esc(fmtTs(v?.updated_at))}</td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table></div>
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-upstox-refresh")?.addEventListener("click", async () => {
    try {
      await apiPost("/external-feeds/upstox/refresh", {});
      showToast("Upstox GIFT NIFTY quote refreshed.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-clear-ext")?.addEventListener("click", async () => {
    try {
      await apiPost("/external-feeds/clear", {});
      showToast("Cleared external feed cache.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderCalendarSessions(host, refreshFn) {
  const mkt = state.data.market || {};
  const mcx = state.data.mcxCalendar || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">NSE Equity &amp; F&amp;O State</div><div class="kpi-val">${stateTag(mkt.state || "UNKNOWN")}</div><div class="kpi-note">Holiday calendar: ${mkt.holiday_calendar_configured ? "CONFIGURED" : "UNCONFIGURED"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">MCX Calendar Provenance</div><div class="kpi-val">${stateTag(mcx.calendar_status || "UNKNOWN")}</div><div class="kpi-note">Source: ${esc(mcx.source || "Local calendar file")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Refresh Official MCX</div><div style="margin-top:4px;"><button class="btn primary sm" id="btn-refresh-mcx-cal">Refresh MCX Calendar (POST)</button></div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">MCX &amp; NSE Holiday Provenance Details</h3></div>
        <div class="panel-body"><pre class="mono" style="margin:0;font-size:11.5px;max-height:320px;overflow:auto;">${esc(JSON.stringify({ nse_market: mkt, mcx_calendar: mcx }, null, 2))}</pre></div>
      </section>
    </div>
  `;

  document.getElementById("btn-refresh-mcx-cal")?.addEventListener("click", async () => {
    try {
      await apiPost("/calendar/mcx/refresh", { year: 2026 });
      showToast("Refreshed MCX holiday calendar check.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderInstrumentRegistry(host) {
  const instPairs = Array.isArray(state.data.instruments) ? state.data.instruments : [];
  const ver = state.data.instrumentVersions || {};
  const versions = Array.isArray(ver.versions) ? ver.versions : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Active Master Version</div><div class="kpi-val">${esc(ver.active_master_version || "—")}</div><div class="kpi-note">Provenance: ${esc(ver.active_source_provenance || "—")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Registered Instruments</div><div class="kpi-val">${fmtInt(ver.registered_count, "0")}</div><div class="kpi-note">Point-in-time token history preserved</div></div>
        <div class="kpi-tile"><div class="kpi-label">Active Event Series</div><div class="kpi-val">${fmtInt(instPairs.length, "0")}</div><div class="kpi-note">Distinct Asset::Instrument pairs</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Observed Asset::Instrument Registry</h3></div>
          <div class="panel-body tight">
            ${
              instPairs.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Asset Class</th><th>Instrument Symbol</th></tr></thead>
                    <tbody>${instPairs.slice(0, 80).map(([a, sym]) => `<tr><td>${stateTag(a)}</td><td class="mono">${esc(sym)}</td></tr>`).join("")}</tbody>
                  </table></div>`
                : guardBox("No Active Raw Events Series", "Instruments register automatically upon history sync or tick stream.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Master Version History</h3></div>
          <div class="panel-body tight">
            ${
              versions.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Version</th><th>Provenance</th><th>Loaded</th></tr></thead>
                    <tbody>${versions.map((v) => `<tr><td class="mono">${esc(v.version)}</td><td>${esc(v.provenance || v.source)}</td><td class="mono">${esc(fmtTs(v.loaded_at || v.created_at))}</td></tr>`).join("")}</tbody>
                  </table></div>`
                : `<div class="c-muted" style="padding:8px;">Single starter instrument master version active.</div>`
            }
          </div>
        </section>
      </div>
    </div>
  `;
}
