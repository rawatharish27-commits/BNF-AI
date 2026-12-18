import {
  state,
  esc,
  fmtNum,
  fmtInt,
  fmtTs,
  stateTag,
  provenanceTag,
  guardBox,
  apiPost,
  showToast,
} from "./core.js";

let engineFilter = "ALL";
let catSearch = "";
let catFamily = "ALL";
let evFilter = "ALL";

export function renderResearchWorkspace(pageId, host, refreshFn) {
  switch (pageId) {
    case "engine-observatory":
      return renderEngineObservatory(host);
    case "four-families":
      return renderFourFamilies(host);
    case "scenario-intel":
      return renderScenarioIntel(host, refreshFn);
    case "scenario-catalogue":
      return renderScenarioCatalogue(host);
    case "competing-hypotheses":
      return renderCompetingHypotheses(host, refreshFn);
    case "psychology-intel":
      return renderPsychologyIntel(host, refreshFn);
    case "evidence-explorer":
      return renderEvidenceExplorer(host);
    case "relationship-graph":
      return renderRelationshipGraph(host);
    case "regime-transitions":
      return renderRegimeTransitions(host);
  }
}

function renderEngineObservatory(host) {
  const eng = state.data.engines || {};
  const list = Array.isArray(eng.engines) ? eng.engines : [];
  const c = eng.counts || {};
  const ec = eng.execution_counts || {};

  const filtered = list.filter((e) => {
    if (engineFilter === "ALL") return true;
    if (engineFilter === "UNEXECUTED") return !e.executed;
    return String(e.status || "").toUpperCase() === engineFilter;
  });

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Registered Contracts</div><div class="kpi-val">${fmtInt(eng.registered_engines_count ?? list.length, "37")}</div><div class="kpi-note">Registration ≠ Execution</div></div>
        <div class="kpi-tile"><div class="kpi-label">Executed in Runtime</div><div class="kpi-val c-accent">${fmtInt(eng.executed_engines_count, "0")} / ${fmtInt(list.length, "37")}</div><div class="kpi-note">Unexecuted: ${fmtInt(eng.unexecuted_engines_count, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Health Breakdown</div><div class="kpi-val"><span class="c-bull">${c.PASS || 0}</span> · <span class="c-warn">${c.WARN || 0}</span> · <span class="c-bear">${c.FAIL || 0}</span></div><div class="kpi-note">PASS · WARN · FAIL</div></div>
        <div class="kpi-tile"><div class="kpi-label">Execution States</div><div class="kpi-val">OK ${ec.SUCCEEDED || 0} · NOT RUN ${ec.NOT_EXECUTED || 0}</div><div class="kpi-note">Failed: ${ec.FAILED || 0}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">E00–E36 Engine Observatory (${filtered.length} shown)</h3>
            <span class="panel-sub">Provenance, dependencies, execution ledger, errors &amp; last run timestamp</span>
          </div>
          <div class="segmented" id="eng-filter-bar">
            ${["ALL", "PASS", "WARN", "FAIL", "UNEXECUTED"]
              .map((f) => `<button class="seg-btn ${engineFilter === f ? "active" : ""}" data-eng-filter="${f}">${f}</button>`)
              .join("")}
          </div>
        </div>
        <div class="panel-body tight">
          ${
            filtered.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Engine Name</th><th>Category</th><th>Registration</th><th>Execution</th><th>Status</th><th>Inputs</th><th class="num">Runs / Fails</th><th>Last Run</th><th>Detail / Error</th></tr></thead>
                  <tbody>
                    ${filtered
                      .map(
                        (e) => `<tr>
                          <td class="mono"><strong>${esc(e.id)}</strong></td>
                          <td><strong>${esc(e.engine)}</strong><br/><span class="c-muted" style="font-size:10.5px;">${esc(e.module || "")}</span></td>
                          <td class="mono">${esc(e.category || "—")}</td>
                          <td>${stateTag(e.registration_state || "REGISTERED")}</td>
                          <td>${stateTag(e.execution_state || (e.executed ? "SUCCEEDED" : "NOT_EXECUTED"))}</td>
                          <td>${stateTag(e.status)}</td>
                          <td style="font-size:11px;">${stateTag(e.input_availability || "UNKNOWN")}<br/><span class="c-muted">${esc(e.input_freshness || "")}</span></td>
                          <td class="num">${fmtInt(e.execution_count, "0")} / ${fmtInt(e.failure_count, "0")}</td>
                          <td class="mono">${esc(fmtTs(e.last_successful_execution))}</td>
                          <td style="max-width:260px;font-size:11px;">${esc(e.error_or_blocker || e.detail || "—")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Engines Match Filter", "Change filter tab above to inspect all 37 engine contracts.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.querySelectorAll("[data-eng-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      engineFilter = btn.dataset.engFilter;
      renderEngineObservatory(host);
    });
  });
}

function renderFourFamilies(host) {
  const scen = state.data.scenarios || {};
  const an = state.data.analytics || {};
  const dec = an.decision || {};
  const ad = state.data.adaptiveDecision || dec.adaptive_decision || {};
  const families = Array.isArray(scen.four_families) ? scen.four_families : [];
  const pillars = Array.isArray(dec.pillars) ? dec.pillars : [];
  const rec = dec.decision_reconciliation || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Adaptive Status</div><div class="kpi-val">${stateTag(ad.overall_status || "UNKNOWN")}</div><div class="kpi-note">${esc(ad.explanation || "")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Legacy vs Adaptive Reconciliation</div><div class="kpi-val">${stateTag(rec.reconciliation_state || "UNKNOWN")}</div><div class="kpi-note">${esc((rec.conflict_notes || [])[0] || "Canonical source: Adaptive Multi-Scenario Engine")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Verified Families Evaluated</div><div class="kpi-val">${fmtInt(families.length, "0")} / 4</div><div class="kpi-note">Evaluated independently without false bias</div></div>
      </div>

      <div class="grid-2">
        ${
          families.length
            ? families
                .map(
                  (f) => `<section class="panel">
                    <div class="panel-head">
                      <h3 class="panel-title">${esc(f.family_name || f.family)}</h3>
                      ${stateTag(f.state)}
                    </div>
                    <div class="panel-body kv-list">
                      <div class="kv-item"><span class="kv-k">Completeness</span><span class="kv-v">${f.completeness_pct != null ? `${Math.round(f.completeness_pct)}%` : "UNKNOWN"}</span></div>
                      <div class="kv-item"><span class="kv-k">Matched Evidence</span><span class="kv-v" style="font-size:11px;font-weight:400;">${esc((f.supporting_conditions || f.present || []).join(", ") || "None")}</span></div>
                      <div class="kv-item"><span class="kv-k">Missing Requirements</span><span class="kv-v c-muted" style="font-size:11px;font-weight:400;">${esc((f.missing_conditions || f.missing || []).join(", ") || "None")}</span></div>
                      <div class="kv-item"><span class="kv-k">Invalidation Anchor</span><span class="kv-v c-bear" style="font-size:11px;font-weight:400;">${esc(f.invalidation || "—")}</span></div>
                    </div>
                  </section>`
                )
                .join("")
            : guardBox("Four Research Families Not Evaluated", "Requires bar structure from /scenarios endpoint.", "NO SAMPLE")
        }
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Strategy Pillar Matrix (P1–P6)</h3><span class="panel-sub">${dec.confirmed_pillars ?? 0}/${dec.total_pillars ?? 6} confirmed</span></div>
        <div class="panel-body tight">
          ${
            pillars.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Pillar</th><th>Direction</th><th>Status</th><th>Evidence Summary</th></tr></thead>
                  <tbody>
                    ${pillars
                      .map(
                        (p) => `<tr>
                          <td><strong>${esc(p.name || p.pillar)}</strong></td>
                          <td>${stateTag(p.direction || "NEUTRAL")}</td>
                          <td>${stateTag(p.confirmed ? "CONFIRMED" : "UNRESOLVED")}</td>
                          <td class="c-muted">${esc(p.detail || p.reason || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Pillar Breakdown Available", "P1–P6 evaluate alongside decision compilation.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;
}

function renderScenarioIntel(host, refreshFn) {
  const scen = state.data.scenarios || {};
  const ad = state.data.adaptiveDecision || {};
  const candidates = Array.isArray(scen.active_candidates) ? scen.active_candidates : [];
  const ranked = Array.isArray(ad.ranked_scenarios) ? ad.ranked_scenarios : [];
  const invalidHist = Array.isArray(scen.invalidated_history) ? scen.invalidated_history : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;">
        <div class="c-muted" style="font-size:12px;">Snapshot: <span class="mono">${esc(scen.snapshot_meta?.snapshot_version || "—")}</span> · Underlying: <strong>${esc(state.underlying)} ${esc(state.tf)}</strong></div>
        <button class="btn primary sm" id="btn-run-scen-batch">Run Batch Scenario Verification (POST)</button>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Adaptive Multi-Scenario Competition (S01–S15)</h3><span class="panel-sub">${ranked.length} evaluated</span></div>
        <div class="panel-body tight">
          ${
            ranked.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Scenario</th><th>Dir</th><th>Status</th><th class="num">Evidence Score</th><th>Calibration</th><th>Policy / Explanation</th></tr></thead>
                  <tbody>
                    ${ranked
                      .map(
                        (r) => `<tr>
                          <td class="mono"><strong>${esc(r.scenario_id)}</strong></td>
                          <td>${esc(r.scenario_name)}</td>
                          <td>${stateTag(r.direction)}</td>
                          <td>${stateTag(r.status)}</td>
                          <td class="num">${fmtNum(r.evidence_score, 1)}</td>
                          <td>${stateTag(r.probability_status || "UNKNOWN")} ${r.calibrated_probability != null ? `${r.calibrated_probability}%` : ""}</td>
                          <td style="font-size:11px;">${esc(r.explanation || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Ranked Adaptive Scenarios", "Evaluate active bars to score S01–S15.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Active Canonical Scenario Candidates (A01–J12)</h3><span class="panel-sub">${candidates.length} candidates</span></div>
        <div class="panel-body tight">
          ${
            candidates.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Name</th><th>Family</th><th>Lifecycle</th><th class="num">Completeness</th><th>Supporting</th><th>Missing / Invalidation</th></tr></thead>
                  <tbody>
                    ${candidates
                      .map(
                        (c) => `<tr>
                          <td class="mono"><strong>${esc(c.scenario_id)}</strong></td>
                          <td>${esc(c.name)}</td>
                          <td class="mono">${esc(c.family)}</td>
                          <td>${stateTag(c.lifecycle_state)}</td>
                          <td class="num">${Math.round((c.evidence_completeness || 0) * 100)}%</td>
                          <td style="font-size:11px;">${esc((c.supporting_evidence || []).map((e) => e.label).join(", ") || "—")}</td>
                          <td style="font-size:11px;" class="c-muted">${esc((c.missing_evidence || []).map((m) => m.label).join(", ") || c.invalidation_ref || "—")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Active Scenario Candidates", "Run Batch Verification or await structure triggers.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Recently Invalidated &amp; Expired Scenarios</h3></div>
        <div class="panel-body tight">
          ${
            invalidHist.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Time</th><th>Scenario</th><th>State</th><th>Reason / Limitation</th></tr></thead>
                  <tbody>
                    ${invalidHist.slice(0, 10).map((ih) => `<tr><td class="mono">${esc(fmtTs(ih.detected_at))}</td><td class="mono">${esc(ih.scenario_id)}</td><td>${stateTag(ih.lifecycle_state)}</td><td class="c-muted">${esc((ih.limitations || [])[0] || "—")}</td></tr>`).join("")}
                  </tbody>
                </table></div>`
              : `<div class="c-muted" style="padding:8px;">No invalidated scenario cases in current slice.</div>`
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-run-scen-batch")?.addEventListener("click", async () => {
    try {
      const res = await apiPost("/scenarios/run-batch");
      showToast(`Scenario batch verified: ${res.saved_cases ?? res.cases_saved ?? "complete"}`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderScenarioCatalogue(host) {
  const scen = state.data.scenarios || {};
  const cat = Array.isArray(scen.scenario_catalogue) ? scen.scenario_catalogue : [];
  const fixtures = state.data.fixtures?.fixtures || [];
  const families = ["ALL", ...new Set(cat.map((s) => s.family))];

  const filtered = cat.filter((s) => {
    if (catFamily !== "ALL" && s.family !== catFamily) return false;
    if (catSearch) {
      const q = catSearch.toUpperCase();
      if (!String(s.scenario_id).toUpperCase().includes(q) && !String(s.name).toUpperCase().includes(q)) return false;
    }
    return true;
  });

  host.innerHTML = `
    <div class="stack-gap">
      <section class="panel">
        <div class="panel-head">
          <div><h3 class="panel-title">Canonical Scenario Catalogue (${filtered.length} / ${cat.length})</h3><span class="panel-sub">96 A01–J12 + 6 Visual Observations (VIS_01–06)</span></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <input class="inp" id="cat-search-inp" placeholder="Search ID or name…" value="${esc(catSearch)}"/>
            <select class="sel" id="cat-family-sel">
              ${families.map((f) => `<option value="${esc(f)}" ${catFamily === f ? "selected" : ""}>${esc(f)}</option>`).join("")}
            </select>
          </div>
        </div>
        <div class="panel-body tight">
          ${
            filtered.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Scenario Name</th><th>Family</th><th>Dir</th><th>Trigger Events</th><th>Invalidation</th><th>Status</th></tr></thead>
                  <tbody>
                    ${filtered
                      .map(
                        (s) => `<tr>
                          <td class="mono"><strong>${esc(s.scenario_id)}</strong></td>
                          <td>${esc(s.name)}</td>
                          <td class="mono">${esc(s.family)}</td>
                          <td>${stateTag(s.direction)}</td>
                          <td style="font-size:11px;">${esc((s.trigger_events || []).join(", "))}</td>
                          <td style="font-size:11px;" class="c-muted">${esc((s.invalidation_conditions || []).join("; "))}</td>
                          <td>${stateTag(s.status)}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Catalogue Matches", "Adjust family filter or search term.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Synthetic Verification Fixtures</h3>${stateTag("DEGRADED", "SYNTHETIC TEST ONLY")}</div>
        <div class="panel-body tight">
          ${
            fixtures.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Fixture ID</th><th>Scenario</th><th>Family</th><th class="num">Bars</th><th>Description</th></tr></thead>
                  <tbody>
                    ${fixtures.map((f) => `<tr><td class="mono">${esc(f.fixture_id)}</td><td class="mono">${esc(f.scenario_id)}</td><td>${esc(f.family)}</td><td class="num">${fmtInt(f.bars_count)}</td><td class="c-muted">${esc(f.description)}</td></tr>`).join("")}
                  </tbody>
                </table></div>`
              : `<div class="c-muted" style="padding:8px;">Loading fixture index…</div>`
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("cat-search-inp")?.addEventListener("input", (e) => {
    catSearch = e.target.value;
    renderScenarioCatalogue(host);
  });
  document.getElementById("cat-family-sel")?.addEventListener("change", (e) => {
    catFamily = e.target.value;
    renderScenarioCatalogue(host);
  });
}

function renderCompetingHypotheses(host, refreshFn) {
  const scen = state.data.scenarios || {};
  const hyps = Array.isArray(scen.competing_hypotheses) ? scen.competing_hypotheses : [];
  const prov = Array.isArray(scen.provisional_discoveries) ? scen.provisional_discoveries : [];
  const visRec = Array.isArray(scen.visual_reconciliations) ? scen.visual_reconciliations : [];

  host.innerHTML = `
    <div class="stack-gap">
      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Simultaneous Competing Hypotheses</h3><span class="panel-sub">Opposing interpretations coexist transparently; never forces single winner</span></div>
        <div class="panel-body tight">
          ${
            hyps.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Hypothesis</th><th>Direction</th><th>State</th><th class="num">Score / Completeness</th><th>For / Against Evidence</th></tr></thead>
                  <tbody>
                    ${hyps
                      .map(
                        (h) => `<tr>
                          <td><strong>${esc(h.title || h.scenario_id)}</strong></td>
                          <td>${stateTag(h.direction)}</td>
                          <td>${stateTag(h.status || h.state)}</td>
                          <td class="num">${fmtNum(h.score ?? h.evidence_completeness, 2)}</td>
                          <td style="font-size:11px;">${esc(h.summary || h.reason || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Active Competing Hypotheses", "Coexisting bull vs bear hypotheses populate when multiple scenarios qualify.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Provisional Discovery Candidates (Human Review Gate)</h3><span class="panel-sub">Never auto-promoted into live truth</span></div>
        <div class="panel-body tight">
          ${
            prov.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Pattern</th><th>Status</th><th>Holdout Note</th><th>Human Review Actions</th></tr></thead>
                  <tbody>
                    ${prov
                      .map(
                        (p) => `<tr>
                          <td class="mono">${esc(p.candidate_id)}</td>
                          <td><strong>${esc(p.name || p.description)}</strong></td>
                          <td>${stateTag(p.review_status || "PROVISIONAL")}</td>
                          <td class="c-muted" style="font-size:11px;">${esc(p.review_note || p.validation_summary || "Requires operator sign-off")}</td>
                          <td style="display:flex;gap:5px;">
                            <button class="btn sm" data-prov-id="${esc(p.candidate_id)}" data-prov-action="REVIEWED_APPROVED">Approve</button>
                            <button class="btn danger sm" data-prov-id="${esc(p.candidate_id)}" data-prov-action="REJECTED_NOISE">Reject</button>
                          </td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Provisional Discoveries Queued", "E30 candidate patterns require out-of-sample discovery triggers.", "NO SAMPLE")
          }
        </div>
      </section>

      ${
        visRec.length
          ? `<section class="panel"><div class="panel-head"><h3 class="panel-title">Visual Observation Reconciliations (VIS_01–VIS_06)</h3></div><div class="panel-body tight"><table class="dt">
              <thead><tr><th>ID</th><th>Observation</th><th>Status</th><th>Summary</th></tr></thead>
              <tbody>${visRec.map((v) => `<tr><td class="mono">${esc(v.vis_id || v.id)}</td><td>${esc(v.title || v.name)}</td><td>${stateTag(v.status)}</td><td class="c-muted">${esc(v.detail || v.note || "")}</td></tr>`).join("")}</tbody>
            </table></div></section>`
          : ""
      }
    </div>
  `;

  document.querySelectorAll("[data-prov-action]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await apiPost("/scenarios/provisional/review", {
          candidate_id: btn.dataset.provId,
          review_status: btn.dataset.provAction,
        });
        showToast(`Marked ${btn.dataset.provId} as ${btn.dataset.provAction}.`);
        refreshFn();
      } catch (e) {
        showToast(e.message, true);
      }
    });
  });
}

function renderPsychologyIntel(host) {
  const psy = state.data.psychology || {};
  const cmp = state.data.psychologyCompare?.comparison || null;
  const cp = psy.candle_psychology || {};
  const bp = psy.big_player_behaviour || {};
  const ch = psy.chart_psychology || {};
  const tr = psy.trap_psychology || {};
  const traps = [...(tr.active_traps || []), ...(tr.invalidated_or_expired_traps || [])];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="guard-box" style="text-align:left;padding:10px 13px;">
        <strong>Descriptive Research Layer Only (P1–P4)</strong>
        <span class="c-muted" style="font-size:11.5px;">Psychology modules measure reaction, liquidity sweeps &amp; traps without asserting buyer/seller identity or granting standalone signal authority.</span>
      </div>

      <div class="grid-4">
        <div class="kpi-tile"><div class="kpi-label">P1 · Candle Psychology</div><div class="kpi-val">${stateTag(cp.classification || "UNKNOWN")}</div><div class="kpi-note">${esc(cp.pattern_context?.pattern || "NONE")} · Body ${cp.metrics?.body_ratio != null ? fmtNum(cp.metrics.body_ratio * 100, 0) + "%" : "—"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">P2 · Big Player Context</div><div class="kpi-val">${stateTag(bp.state || "UNKNOWN")}</div><div class="kpi-note">${fmtInt((bp.observations || []).length, "0")} behavioural observations</div></div>
        <div class="kpi-tile"><div class="kpi-label">P3 · Chart Psychology</div><div class="kpi-val">${stateTag(ch.dominant_state || "UNKNOWN")}</div><div class="kpi-note">${esc(ch.narrative || "Auction structure")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">P4 · Trap Psychology</div><div class="kpi-val">${fmtInt((tr.active_traps || []).length, "0")} Active Traps</div><div class="kpi-note">${fmtInt((tr.invalidated_or_expired_traps || []).length, "0")} invalidated/expired</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Active &amp; Historical Trap Lifecycles</h3></div>
          <div class="panel-body tight">
            ${
              traps.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Trap Type</th><th>Stage</th><th class="num">Level</th><th>Narrative</th></tr></thead>
                    <tbody>
                      ${traps.slice(0, 12).map((t) => `<tr><td class="mono"><strong>${esc(t.trap_type)}</strong></td><td>${stateTag(t.lifecycle_stage)}</td><td class="num">${fmtNum(t.trigger_price)}</td><td style="font-size:11px;">${esc(t.explanation || "")}</td></tr>`).join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Traps Detected", "No bull/bear traps identified in current window.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Baseline vs Psychology Incremental Comparison</h3></div>
          <div class="panel-body kv-list">
            ${
              cmp
                ? `
                  <div class="kv-item"><span class="kv-k">Bars Evaluated</span><span class="kv-v">${fmtInt(cmp.bars_evaluated)}</span></div>
                  <div class="kv-item"><span class="kv-k">Baseline Expectancy</span><span class="kv-v">${fmtSigned(cmp.baseline?.expectancy_pts, 2, " pts")}</span></div>
                  <div class="kv-item"><span class="kv-k">Psychology Enhanced Expectancy</span><span class="kv-v">${fmtSigned(cmp.psychology_enhanced?.expectancy_pts, 2, " pts")}</span></div>
                  <div class="kv-item"><span class="kv-k">False Positive Reduction</span><span class="kv-v">${fmtNum(cmp.incremental_value?.false_positive_reduction, 1)}%</span></div>
                  <div class="kv-item"><span class="kv-k">Verdict</span><span class="kv-v">${stateTag(cmp.incremental_value?.verdict)}</span></div>
                `
                : guardBox("Comparison Loading", "Evaluating baseline vs psychology incremental value across historical bars.", "LOADING")
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderEvidenceExplorer(host) {
  const scen = state.data.scenarios || {};
  const evSum = scen.evidence_summary || {};
  const openDecs = Array.isArray(scen.open_decisions) ? scen.open_decisions : [];
  const ledger = state.data.signalsLedger || {};
  const evRows = Array.isArray(ledger.evidence) ? ledger.evidence : [];
  const filteredEv = evRows.filter((e) => evFilter === "ALL" || String(e.evidence_class || "").toUpperCase() === evFilter);

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">OBSERVED</div><div class="kpi-val c-bull">${fmtInt(evSum.observed, "0")}</div><div class="kpi-note">Direct source fields</div></div>
        <div class="kpi-tile"><div class="kpi-label">DERIVED</div><div class="kpi-val c-accent">${fmtInt(evSum.derived, "0")}</div><div class="kpi-note">Deterministic math</div></div>
        <div class="kpi-tile"><div class="kpi-label">PROXY</div><div class="kpi-val c-warn">${fmtInt(evSum.proxy, "0")}</div><div class="kpi-note">Approximation (disclosed)</div></div>
        <div class="kpi-tile"><div class="kpi-label">HYPOTHESIS / UNKNOWN</div><div class="kpi-val">${fmtInt(evSum.hypothesis, "0")} / <span class="c-muted">${fmtInt(evSum.unknown, "0")}</span></div><div class="kpi-note">Competing / Unentitled</div></div>
      </div>

      <section class="panel">
        <div class="panel-head">
          <h3 class="panel-title">Persisted Evidence Ledger</h3>
          <div class="segmented">
            ${["ALL", "OBSERVED", "DERIVED", "PROXY", "HYPOTHESIS", "UNKNOWN"]
              .map((f) => `<button class="seg-btn ${evFilter === f ? "active" : ""}" data-ev-filter="${f}">${f}</button>`)
              .join("")}
          </div>
        </div>
        <div class="panel-body tight">
          ${
            filteredEv.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Time</th><th>Label</th><th>Class</th><th>Instrument</th><th>Summary / Reason</th></tr></thead>
                  <tbody>
                    ${filteredEv
                      .slice(0, 35)
                      .map(
                        (r) => `<tr>
                          <td class="mono">${esc(fmtTs(r.created_at || r.event_time))}</td>
                          <td class="mono">${esc(r.label || r.evidence_id)}</td>
                          <td>${provenanceTag(r.evidence_class)}</td>
                          <td class="mono">${esc(r.instrument || "—")}</td>
                          <td style="font-size:11px;">${esc(r.detail || r.reason || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Persisted Evidence Items for Filter", "Evidence records persist as signals & scenarios are evaluated.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Open Research Decisions &amp; Methodology Disclosures (OD-01–OD-14)</h3></div>
        <div class="panel-body tight">
          <div class="tbl-wrap"><table class="dt">
            <thead><tr><th>ID</th><th>Topic</th><th>Status</th><th>Disclosure</th></tr></thead>
            <tbody>
              ${openDecs.map((d) => `<tr><td class="mono"><strong>${esc(d.id)}</strong></td><td>${esc(d.decision)}</td><td>${stateTag(d.status)}</td><td class="c-muted">${esc(d.resolution)}</td></tr>`).join("")}
            </tbody>
          </table></div>
        </div>
      </section>
    </div>
  `;

  document.querySelectorAll("[data-ev-filter]").forEach((b) => {
    b.addEventListener("click", () => {
      evFilter = b.dataset.evFilter;
      renderEvidenceExplorer(host);
    });
  });
}

function renderRelationshipGraph(host) {
  const scen = state.data.scenarios || {};
  const rels = Array.isArray(scen.event_relationships) ? [...scen.event_relationships].reverse() : [];

  host.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h3 class="panel-title">E28 Chronological Event Relationship Graph</h3><span class="panel-sub">${rels.length} causal chains tracked</span></div>
      <div class="panel-body tight">
        ${
          rels.length
            ? `<div class="tbl-wrap"><table class="dt">
                <thead><tr><th>Time</th><th>Source Event</th><th>Relationship</th><th>Target Event</th><th class="num">Lag Bars</th><th>Classification</th></tr></thead>
                <tbody>
                  ${rels
                    .map(
                      (r) => `<tr>
                        <td class="mono">${esc(fmtTs(r.target_time || r.created_at))}</td>
                        <td class="mono">${esc(r.source_event || r.from_event)}</td>
                        <td>${stateTag("ACCENT", r.relationship || r.relation_type)}</td>
                        <td class="mono">${esc(r.target_event || r.to_event)}</td>
                        <td class="num">${fmtInt(r.bars_between ?? r.lag_bars, "0")}</td>
                        <td>${provenanceTag(r.evidence_class || "DERIVED")}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table></div>`
            : guardBox("No Event Relationship Chains", "Causal event pairs (e.g. SSL Sweep -> Bullish CHoCH -> FVG) populate as bars unfold.", "NO SAMPLE")
        }
      </div>
    </section>
  `;
}

function renderRegimeTransitions(host) {
  const scen = state.data.scenarios || {};
  const an = state.data.analytics || {};
  const reg = an.market_regime || {};
  const trans = Array.isArray(scen.regime_transitions) ? [...scen.regime_transitions].reverse() : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Active Primary Regime</div><div class="kpi-val">${stateTag(reg.primary_regime || "UNKNOWN")}</div><div class="kpi-note">${esc(reg.summary || "")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Trend State</div><div class="kpi-val">${esc(reg.trend_state || "UNKNOWN")}</div><div class="kpi-note">Confidence: ${reg.confidence != null ? `${Math.round(reg.confidence * 100)}%` : "—"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Volatility State</div><div class="kpi-val">${esc(reg.volatility_state || an.volatility?.volatility_regime_state || "UNKNOWN")}</div><div class="kpi-note">E32 transition monitor</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">E32 Market Regime Transition Ledger</h3></div>
        <div class="panel-body tight">
          ${
            trans.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Timestamp</th><th>Previous Regime</th><th>New Regime</th><th>Driver / Reason</th></tr></thead>
                  <tbody>
                    ${trans
                      .map(
                        (t) => `<tr>
                          <td class="mono">${esc(fmtTs(t.timestamp || t.transition_time))}</td>
                          <td>${stateTag(t.from_regime || "UNKNOWN")}</td>
                          <td>${stateTag(t.to_regime || "UNKNOWN")}</td>
                          <td class="c-muted">${esc(t.reason || t.trigger || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Regime Shifts Recorded", "Transitions log automatically when trend, volatility, or session regime shifts.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;
}
