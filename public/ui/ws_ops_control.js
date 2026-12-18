import {
  state,
  esc,
  fmtNum,
  fmtInt,
  fmtTs,
  stateTag,
  guardBox,
  apiPost,
  showToast,
  savePrefs,
} from "./core.js";

let logLevelFilter = "ALL";
let discoveredModels = [];

export function renderAutomationWorkspace(pageId, host, refreshFn) {
  switch (pageId) {
    case "ai-supervisor":
      return renderAiSupervisor(host, refreshFn);
    case "agent-observatory":
      return renderAgentObservatory(host);
    case "diagnostics":
      return renderDiagnostics(host);
    case "incident-centre":
      return renderIncidentCentre(host);
    case "proposal-review":
      return renderProposalReview(host, refreshFn);
    case "telegram-delivery":
      return renderTelegramDelivery(host, refreshFn);
    case "audit-trail":
      return renderAuditTrail(host);
  }
}

export function renderPlatformWorkspace(pageId, host, refreshFn) {
  switch (pageId) {
    case "data-source-manager":
      return renderDataSourceManager(host, refreshFn);
    case "data-quality-centre":
      return renderDataQualityCentre(host);
    case "service-monitor":
      return renderServiceMonitor(host);
    case "database-storage":
      return renderDatabaseStorage(host, refreshFn);
    case "configuration-centre":
      return renderConfigurationCentre(host, refreshFn);
    case "security-access":
      return renderSecurityAccess(host);
    case "system-logs":
      return renderSystemLogs(host);
  }
}

// ======================= WORKSPACE 06: AUTOMATION & SUPERVISION =======================

function renderAiSupervisor(host, refreshFn) {
  const sup = state.data.supervisorStatus || {};
  const agents = Array.isArray(sup.agents) ? sup.agents : [];
  const findings = Array.isArray(sup.findings) ? sup.findings : [];
  const props = Array.isArray(sup.proposals) ? sup.proposals : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Supervisor Overall State</div><div class="kpi-val">${stateTag(sup.overall_status || "UNKNOWN")}</div><div class="kpi-note">Evaluated: ${esc(fmtTs(sup.evaluated_at))}</div></div>
        <div class="kpi-tile"><div class="kpi-label">17 Autonomous Agents</div><div class="kpi-val">${agents.filter((a) => a.status === "HEALTHY").length} / ${fmtInt(sup.agent_count ?? agents.length, "17")}</div><div class="kpi-note">Zero unrestricted code mutations</div></div>
        <div class="kpi-tile"><div class="kpi-label">Open Findings / Proposals</div><div class="kpi-val">${findings.length} / ${props.filter((p) => p.status === "PROPOSED").length}</div><div class="kpi-note">Human-gated LEVEL_3 changes</div></div>
      </div>

      <section class="panel">
        <div class="panel-head">
          <h3 class="panel-title">Supervisor Diagnosis &amp; Bounded Self-Heal Controls</h3>
          <button class="btn primary sm" id="btn-sup-diagnose">Run Full Supervisor Diagnosis (POST)</button>
        </div>
        <div class="panel-body">
          <div style="display:flex;flex-wrap:wrap;gap:8px;">
            ${[
              ["ALL", "Safe Self-Heal All"],
              ["REBUILD_DERIVED_CACHE", "Rebuild Derived Caches"],
              ["RUN_RETENTION_POLICY", "Run Retention Policy"],
              ["VERIFY_BACKUP_INTEGRITY", "Verify Backup Integrity"],
              ["SAFE_RETRY_ALERTS", "Retry Failed Alerts"],
              ["SAFE_RECONNECT_STREAM", "Safe Reconnect Stream"],
            ]
              .map(([act, lbl]) => `<button class="btn sm" data-heal-act="${act}">${lbl}</button>`)
              .join("")}
          </div>
          ${sup.summary ? `<p class="c-secondary" style="margin-top:10px;font-size:12px;">${esc(sup.summary)}</p>` : ""}
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Latest Supervisor Findings</h3></div>
        <div class="panel-body tight">
          ${
            findings.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Agent</th><th>Severity</th><th>Finding</th><th>Remediation</th></tr></thead>
                  <tbody>${findings.slice(0, 15).map((f) => `<tr><td class="mono">${esc(f.agent_id || "")}</td><td>${stateTag(f.severity || "WARN")}</td><td>${esc(f.message || f.title)}</td><td class="c-muted">${esc(f.recommendation || "—")}</td></tr>`).join("")}</tbody>
                </table></div>`
              : `<div class="c-bull" style="padding:10px;">Zero critical supervisor findings reported.</div>`
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-sup-diagnose")?.addEventListener("click", async () => {
    try {
      await apiPost("/supervisor/diagnose", { underlying: state.underlying });
      showToast("AI Supervisor full diagnostic pass completed.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.querySelectorAll("[data-heal-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await apiPost("/supervisor/self-heal", { action: btn.dataset.healAct });
        showToast(`Executed bounded self-heal: ${btn.dataset.healAct}`);
        refreshFn();
      } catch (e) {
        showToast(e.message, true);
      }
    });
  });
}

function renderAgentObservatory(host) {
  const agents = Array.isArray(state.data.supervisorStatus?.agents) ? state.data.supervisorStatus.agents : [];
  host.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h3 class="panel-title">17-Agent Supervisor Observatory (AG01–AG17)</h3><span class="panel-sub">${agents.length} registered agents</span></div>
      <div class="panel-body tight">
        ${
          agents.length
            ? `<div class="tbl-wrap"><table class="dt">
                <thead><tr><th>ID</th><th>Agent Name</th><th>Permission</th><th>Status</th><th>Last Observation / Detail</th></tr></thead>
                <tbody>
                  ${agents
                    .map(
                      (a) => `<tr>
                        <td class="mono"><strong>${esc(a.agent_id || a.id)}</strong></td>
                        <td><strong>${esc(a.name)}</strong><br/><span class="c-muted" style="font-size:10.5px;">${esc(a.role || a.scope || "")}</span></td>
                        <td class="mono" style="font-size:11px;">${esc(a.permission_level || "READ_ONLY")}</td>
                        <td>${stateTag(a.status)}</td>
                        <td style="font-size:11.5px;">${esc(a.summary || a.detail || "—")}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table></div>`
            : guardBox("Supervisor Agents Loading", "Fetching /supervisor/status telemetry.", "LOADING")
        }
      </div>
    </section>
  `;
}

function renderDiagnostics(host) {
  const deps = state.data.freshnessDeps || {};
  const policies = state.data.freshnessPolicies || {};
  const psyVal = state.data.psychologyValidators || {};
  const checks = Array.isArray(deps.dependencies) ? deps.dependencies : Array.isArray(deps.checks) ? deps.checks : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Cross-Feed Dependency Checks</h3></div>
          <div class="panel-body tight">
            ${
              checks.length
                ? `<table class="dt"><thead><tr><th>Dependency</th><th>Status</th><th>Note</th></tr></thead><tbody>
                    ${checks.map((c) => `<tr><td class="mono">${esc(c.name || c.dependency)}</td><td>${stateTag(c.status)}</td><td class="c-muted">${esc(c.detail || c.reason || "")}</td></tr>`).join("")}
                  </tbody></table>`
                : `<pre class="mono" style="margin:0;font-size:11px;max-height:240px;overflow:auto;">${esc(JSON.stringify(deps, null, 2))}</pre>`
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Psychology Governance Validators</h3></div>
          <div class="panel-body tight">
            ${
              Array.isArray(psyVal.validators)
                ? `<table class="dt"><thead><tr><th>Validator</th><th>Status</th><th>Note</th></tr></thead><tbody>
                    ${psyVal.validators.map((v) => `<tr><td class="mono">${esc(v.name || v.id)}</td><td>${stateTag(v.passed ? "PASS" : v.status || "WARN")}</td><td class="c-muted">${esc(v.detail || v.message || "")}</td></tr>`).join("")}
                  </tbody></table>`
                : `<pre class="mono" style="margin:0;font-size:11px;max-height:240px;overflow:auto;">${esc(JSON.stringify(psyVal, null, 2))}</pre>`
            }
          </div>
        </section>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Asset &amp; Timeframe Freshness Policies</h3></div>
        <div class="panel-body"><pre class="mono" style="margin:0;font-size:11px;max-height:240px;overflow:auto;">${esc(JSON.stringify(policies, null, 2))}</pre></div>
      </section>
    </div>
  `;
}

function renderIncidentCentre(host) {
  const sup = state.data.supervisorStatus || {};
  const incidents = Array.isArray(sup.incidents) ? sup.incidents : [];
  const findings = Array.isArray(sup.findings) ? sup.findings : [];
  const quar = Array.isArray(state.data.scenarios?.quarantine?.recent) ? state.data.scenarios.quarantine.recent : [];

  host.innerHTML = `
    <div class="stack-gap">
      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Active System Incidents &amp; Supervisor Alerts (${incidents.length + findings.length})</h3></div>
        <div class="panel-body tight">
          ${
            incidents.length || findings.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Time</th><th>Source</th><th>Severity</th><th>Incident Summary</th><th>Status</th></tr></thead>
                  <tbody>
                    ${[...incidents, ...findings].map((i) => `<tr><td class="mono">${esc(fmtTs(i.created_at || i.detected_at))}</td><td class="mono">${esc(i.agent_id || i.service || "SUPERVISOR")}</td><td>${stateTag(i.severity || "WARN")}</td><td>${esc(i.message || i.title || i.summary)}</td><td>${stateTag(i.status || "OPEN")}</td></tr>`).join("")}
                  </tbody>
                </table></div>`
              : `<div class="c-bull" style="padding:12px;">Zero open incidents in supervisor registry.</div>`
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Quarantined Malformed Records (${state.data.scenarios?.quarantine?.count ?? quar.length})</h3></div>
        <div class="panel-body tight">
          ${
            quar.length
              ? `<div class="tbl-wrap"><table class="dt"><thead><tr><th>Time</th><th>Instrument</th><th>Reason</th></tr></thead><tbody>
                  ${quar.map((q) => `<tr><td class="mono">${esc(fmtTs(q.timestamp || q.quarantined_at))}</td><td class="mono">${esc(q.instrument)}</td><td class="c-bear">${esc(q.reason)}</td></tr>`).join("")}
                </tbody></table></div>`
              : `<div class="c-muted" style="padding:10px;">Zero quarantined packets/records.</div>`
          }
        </div>
      </section>
    </div>
  `;
}

function renderProposalReview(host, refreshFn) {
  const props = Array.isArray(state.data.supervisorStatus?.proposals) ? state.data.supervisorStatus.proposals : [];
  host.innerHTML = `
    <div class="stack-gap">
      <div class="guard-box" style="text-align:left;padding:10px 13px;">
        <strong>LEVEL_3_PROPOSE_ONLY Governance</strong>
        <span class="c-muted" style="font-size:11.5px;">AI Supervisor proposals cannot mutate live research rules or thresholds automatically. Every proposal requires Sandbox Test + human operator approval.</span>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Human-Gated Proposal Queue (${props.length})</h3></div>
        <div class="panel-body tight">
          ${
            props.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>ID</th><th>Title</th><th>Status</th><th>Sandbox</th><th>Human Actions</th></tr></thead>
                  <tbody>
                    ${props
                      .map(
                        (p) => `<tr>
                          <td class="mono"><strong>${esc(p.proposal_id || p.id)}</strong></td>
                          <td><strong>${esc(p.title)}</strong><br/><span class="c-muted" style="font-size:11px;">${esc(p.description || p.rationale || "")}</span></td>
                          <td>${stateTag(p.status)}</td>
                          <td>${stateTag(p.sandbox_status || "NOT_TESTED")}</td>
                          <td style="display:flex;gap:5px;flex-wrap:wrap;">
                            <button class="btn sm" data-prop-act="sandbox-test" data-prop-id="${esc(p.proposal_id || p.id)}">Sandbox Test</button>
                            <button class="btn primary sm" data-prop-act="approve" data-prop-id="${esc(p.proposal_id || p.id)}">Approve</button>
                            <button class="btn danger sm" data-prop-act="reject" data-prop-id="${esc(p.proposal_id || p.id)}">Reject</button>
                          </td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Pending Supervisor Proposals", "Proposals appear only when supervisor diagnostics detect a bounded threshold improvement.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.querySelectorAll("[data-prop-act]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      try {
        await apiPost(`/supervisor/proposals/${encodeURIComponent(btn.dataset.propId)}/${btn.dataset.propAct}`, {});
        showToast(`Executed ${btn.dataset.propAct} on proposal ${btn.dataset.propId}.`);
        refreshFn();
      } catch (e) {
        showToast(e.message, true);
      }
    });
  });
}

function renderTelegramDelivery(host, refreshFn) {
  const ledger = state.data.alertsLedger || {};
  const records = Array.isArray(ledger.records) ? ledger.records : [];
  const paused = Boolean(ledger.paused);

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Telegram Alert Gate</div><div class="kpi-val">${stateTag(paused ? "WARN" : "ACTIVE", paused ? "PAUSED" : "ARMED")}</div><div class="kpi-note">Pre-send validator active</div></div>
        <div class="kpi-tile"><div class="kpi-label">Manual Controls</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
          <button class="btn sm" id="btn-tg-pause">${paused ? "Resume Alerts" : "Pause Alerts"}</button>
          <button class="btn primary sm" id="btn-tg-summary">Send Summary</button>
          <button class="btn sm" id="btn-tg-health">Send Health</button>
        </div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Telegram Dispatch &amp; Validator Ledger (${records.length})</h3></div>
        <div class="panel-body tight">
          ${
            records.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Sent At</th><th>Category</th><th>Status</th><th>Detail / Blocked Reasons</th></tr></thead>
                  <tbody>
                    ${records
                      .map(
                        (r) => `<tr>
                          <td class="mono">${esc(fmtTs(r.created_at || r.sent_at, true))}</td>
                          <td class="mono">${esc(r.alert_category || r.trigger_type || "ALERT")}</td>
                          <td>${stateTag(r.state || r.status)}</td>
                          <td style="font-size:11px;">${esc(r.error || r.message_preview || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Telegram Dispatches Logged", "Alerts log here with SENT, PAUSED, FAILED or BLOCKED_VALIDATOR statuses.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-tg-pause")?.addEventListener("click", async () => {
    try {
      await apiPost("/alerts/pause", { paused: !paused });
      showToast(!paused ? "Telegram alerts paused." : "Telegram alerts resumed.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-tg-summary")?.addEventListener("click", async () => {
    try {
      await apiPost("/alerts/send-summary", { underlying: state.underlying });
      showToast("Dispatched status summary to Telegram.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-tg-health")?.addEventListener("click", async () => {
    try {
      await apiPost("/alerts/send-health", {});
      showToast("Dispatched system health digest to Telegram.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderAuditTrail(host) {
  const scen = state.data.scenarios || {};
  const audits = Array.isArray(scen.audit_logs) ? scen.audit_logs : [];
  const ledgers = state.data.dbLedgers || {};
  const supAudit = Array.isArray(state.data.supervisorStatus?.audit_history) ? state.data.supervisorStatus.audit_history : [];

  host.innerHTML = `
    <div class="stack-gap">
      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Immutable Engine &amp; Config Audit Trail (${audits.length})</h3></div>
        <div class="panel-body tight">
          ${
            audits.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Time</th><th>Engine / Actor</th><th>Action</th><th>Config Version</th><th>Detail</th></tr></thead>
                  <tbody>
                    ${audits
                      .map(
                        (a) => `<tr>
                          <td class="mono">${esc(fmtTs(a.created_at, true))}</td>
                          <td class="mono"><strong>${esc(a.engine_id)}</strong></td>
                          <td>${stateTag("INFO", a.action)}</td>
                          <td class="mono">${esc(a.config_version || "—")}</td>
                          <td style="font-size:11px;">${esc(a.detail || "")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Persisted Audit Entries Yet", "Audit records write on replay, compaction, config change & supervisor action.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Supervisor Decision &amp; SQLite Ledgers Summary</h3></div>
        <div class="panel-body"><pre class="mono" style="margin:0;font-size:11px;max-height:260px;overflow:auto;">${esc(JSON.stringify({ supervisor_audit: supAudit.slice(-8), persisted_ledger_counts: Object.fromEntries(Object.entries(ledgers).map(([k, v]) => [k, Array.isArray(v) ? v.length : typeof v])) }, null, 2))}</pre></div>
      </section>
    </div>
  `;
}

// ======================= WORKSPACE 07: PLATFORM CONTROL =======================

function renderDataSourceManager(host, refreshFn) {
  const conn = state.data.connection || {};
  const stream = state.data.stream || {};
  const caps = state.data.capabilities || {};
  const sc = Array.isArray(caps.source_capabilities) ? caps.source_capabilities : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">WebSocket Lifecycle</div><div class="kpi-val">${stateTag(conn.ws_lifecycle_state || stream.ws_lifecycle_state || "UNKNOWN")}</div><div class="kpi-note">${esc(conn.message || stream.state || "Idle")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Worker State</div><div class="kpi-val">${conn.worker_running ? stateTag("LIVE", "RUNNING") : stateTag("UNKNOWN", "IDLE")}</div><div class="kpi-note">Client Hint: ${esc(conn.client_code_hint || "Not configured")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Live Feed Controls</div><div style="display:flex;gap:6px;margin-top:4px;">
          <button class="btn primary sm" id="btn-svc-start">Start Services (POST)</button>
          <button class="btn danger sm" id="btn-svc-stop">Stop Services (POST)</button>
        </div></div>
        <div class="kpi-tile"><div class="kpi-label">Historical Sync Scope</div><div style="display:flex;gap:6px;margin-top:4px;">
          <select class="sel" id="hist-sync-scope">${["ALL", "SPOT", "FUTURES", "OPTIONS", "STOCKS", "MCX"].map((s) => `<option value="${s}">${s}</option>`).join("")}</select>
          <button class="btn sm" id="btn-hist-sync">Sync (POST)</button>
        </div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Source Capability &amp; Entitlement Register</h3></div>
        <div class="panel-body tight">
          ${
            sc.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Source / Data Feed</th><th>Status</th><th>Entitlement / Scope Note</th></tr></thead>
                  <tbody>${sc.map((c) => `<tr><td class="mono"><strong>${esc(c.source || c.capability)}</strong></td><td>${stateTag(c.status)}</td><td class="c-muted">${esc(c.detail || c.note || "")}</td></tr>`).join("")}</tbody>
                </table></div>`
              : `<div class="c-muted" style="padding:8px;">Loading capability matrix…</div>`
          }
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-svc-start")?.addEventListener("click", async () => {
    try {
      await apiPost("/services/start", {});
      showToast("Started Angel One live services worker.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-svc-stop")?.addEventListener("click", async () => {
    try {
      await apiPost("/services/stop", {});
      showToast("Stopped live services cleanly.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-hist-sync")?.addEventListener("click", async () => {
    const scope = document.getElementById("hist-sync-scope")?.value || "ALL";
    try {
      await apiPost("/history/sync", { scope });
      showToast(`Started historical sync (${scope}).`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderDataQualityCentre(host) {
  const q = state.data.quality || {};
  const tel = state.data.ticksTelemetry || {};
  const c = tel.counters || {};
  const rej = Array.isArray(state.data.ticksRejections?.rejections) ? state.data.ticksRejections.rejections : [];
  const gaps = Array.isArray(tel.recent_gaps) ? tel.recent_gaps : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Quality Gate State</div><div class="kpi-val">${stateTag(q.quality_gate?.overall_state || "UNKNOWN")}</div><div class="kpi-note">Issues: ${fmtInt((q.issues || []).length, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Received / Accepted Ticks</div><div class="kpi-val">${fmtInt(c.received_packets, "0")} / ${fmtInt(c.accepted_ticks, "0")}</div><div class="kpi-note">Valid LTP: ${fmtInt(c.valid_price_ticks, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Rejected / Gaps</div><div class="kpi-val">${fmtInt(c.rejected_ticks, "0")} / ${fmtInt(tel.gaps_count, "0")}</div><div class="kpi-note">Persisted raw: ${fmtInt(c.persisted_raw_ticks, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Raw Packet Captures</div><div class="kpi-val">${fmtInt((tel.recent_raw_packets || []).length, "0")}</div><div class="kpi-note">WS: ${esc(tel.ws_lifecycle?.state || "—")}</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Rejected Ticks Ledger (${rej.length})</h3></div>
          <div class="panel-body tight">
            ${
              rej.length
                ? `<div class="tbl-wrap"><table class="dt"><thead><tr><th>Time</th><th>Instrument</th><th>Reason</th></tr></thead><tbody>
                    ${rej.slice(0, 15).map((r) => `<tr><td class="mono">${esc(fmtTs(r.timestamp, true))}</td><td class="mono">${esc(r.instrument || "—")}</td><td class="c-bear">${esc(r.reason)}</td></tr>`).join("")}
                  </tbody></table></div>`
                : `<div class="c-muted" style="padding:10px;">Zero rejected ticks in ring buffer.</div>`
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Ingestion Gaps &amp; Validation Issues (${gaps.length})</h3></div>
          <div class="panel-body tight">
            ${
              gaps.length
                ? `<div class="tbl-wrap"><table class="dt"><thead><tr><th>Instrument</th><th>Severity</th><th>Gap Detail</th></tr></thead><tbody>
                    ${gaps.slice(0, 15).map((g) => `<tr><td class="mono">${esc(g.instrument)}</td><td>${stateTag(g.severity || "WARN")}</td><td>${esc(g.detail || `${g.gap_seconds || "?"}s`)}</td></tr>`).join("")}
                  </tbody></table></div>`
                : `<div class="c-bull" style="padding:10px;">Zero ingestion gaps recorded.</div>`
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderServiceMonitor(host) {
  const svcs = state.data.services || {};
  const res = state.data.resources || {};
  const mem = res.memory_mb || {};
  const cpu = res.cpu_metrics || {};
  const qb = res.queue_bounds || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Node Runtime</div><div class="kpi-val">${esc(res.node_version || "Node 22+")}</div><div class="kpi-note">Uptime: ${fmtInt(res.uptime_seconds, "0")}s · PID ${res.pid || "—"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">RSS / Heap Memory</div><div class="kpi-val">${fmtNum(mem.rss, 1)} MB</div><div class="kpi-note">Heap: ${fmtNum(mem.heap_used, 1)} / ${fmtNum(mem.heap_total, 1)} MB</div></div>
        <div class="kpi-tile"><div class="kpi-label">CPU Usage / Cores</div><div class="kpi-val">${fmtNum(cpu.process_cpu_pct, 1)}%</div><div class="kpi-note">${cpu.cpu_cores || "—"} cores · Load ${cpu.load_avg_1m ?? "—"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Backpressure State</div><div class="kpi-val">${stateTag(res.watermarks?.status || "OK")}</div><div class="kpi-note">${esc(res.watermarks?.backpressure_status || "NORMAL")}</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Bounded In-Memory Queues</h3></div>
          <div class="panel-body kv-list">
            ${Object.entries(qb)
              .map(
                ([k, v]) => `<div class="kv-item"><span class="kv-k">${esc(k)}</span><span class="kv-v">${fmtInt(v.count)} / ${fmtInt(v.limit)} (${v.pct}%)</span></div>`
              )
              .join("")}
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Runtime Service Checks</h3></div>
          <div class="panel-body tight">
            <table class="dt"><thead><tr><th>Service</th><th>Status</th><th>Detail</th></tr></thead><tbody>
              ${(svcs.services || []).map((s) => `<tr><td><strong>${esc(s.name || s.service)}</strong></td><td>${stateTag(s.status)}</td><td class="c-muted">${esc(s.detail || "")}</td></tr>`).join("")}
            </tbody></table>
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderDatabaseStorage(host, refreshFn) {
  const st = state.data.storageStats || {};
  const mig = state.data.dbMigrations || {};
  const counts = mig.counts || st.table_counts || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">SQLite Integrity</div><div class="kpi-val">${stateTag(mig.integrity?.ok ? "PASS" : "WARN")}</div><div class="kpi-note">WAL mode active</div></div>
        <div class="kpi-tile"><div class="kpi-label">DB File Size</div><div class="kpi-val">${st.db_size_mb != null ? `${fmtNum(st.db_size_mb, 2)} MB` : "—"}</div><div class="kpi-note">Applied migrations: ${fmtInt((mig.migrations || []).length, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Maintenance Controls</div><div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
          <button class="btn primary sm" id="btn-db-backup">Backup SQLite</button>
          <button class="btn sm" id="btn-db-compact">Compact WAL</button>
          <button class="btn sm" id="btn-db-retention">Apply Retention</button>
        </div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">SQLite Persisted Table Row Counts</h3></div>
        <div class="panel-body tight">
          <div class="tbl-wrap"><table class="dt">
            <thead><tr><th>Table Name</th><th class="num">Row Count</th></tr></thead>
            <tbody>
              ${Object.entries(counts).map(([tbl, cnt]) => `<tr><td class="mono">${esc(tbl)}</td><td class="num">${fmtInt(cnt, "0")}</td></tr>`).join("")}
            </tbody>
          </table></div>
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-db-backup")?.addEventListener("click", async () => {
    try {
      const r = await apiPost("/system/backup");
      showToast(`Created SQLite backup (${Math.round((r.size_bytes || 0) / 1024)} KB).`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-db-compact")?.addEventListener("click", async () => {
    try {
      await apiPost("/system/compact");
      showToast("Compacted SQLite WAL & ran VACUUM.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-db-retention")?.addEventListener("click", async () => {
    try {
      await apiPost("/storage/retention", { raw_events_max_age_days: 14, audit_logs_max_rows: 5000 });
      showToast("Applied SQLite retention policy.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderConfigurationCentre(host, refreshFn) {
  const cfg = state.data.config || {};
  const risk = state.data.riskSettings || {};
  const setup = state.data.setupStatus || {};
  const providers = Array.isArray(setup.llm_providers) ? setup.llm_providers : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="grid-2">
        <!-- Angel One Setup -->
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Angel One SmartAPI Read-Only Setup</h3>${stateTag(setup.angel_one?.configured ? "ACTIVE" : "NOT_CONFIGURED")}</div>
          <div class="panel-body stack-gap">
            <div class="form-grid">
              <div class="field"><label>API Key</label><input class="inp" id="ao-api-key" type="password" placeholder="Leave blank to keep existing"/></div>
              <div class="field"><label>Client Code</label><input class="inp" id="ao-client" value="" placeholder="${esc(state.data.connection?.client_code_hint || "e.g. H7***97")}"/></div>
              <div class="field"><label>MPIN</label><input class="inp" id="ao-pin" type="password" placeholder="4-digit PIN"/></div>
              <div class="field"><label>TOTP Secret</label><input class="inp" id="ao-totp" type="password" placeholder="Base32 TOTP secret"/></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn primary sm" id="btn-save-ao">Save Encrypted Locally</button>
              <button class="btn sm" id="btn-test-ao">Test Credentials</button>
            </div>
          </div>
        </section>

        <!-- Telegram & Optional LLM Setup -->
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Telegram Alerts &amp; Optional LLM Supervisor</h3>${stateTag(setup.telegram?.configured ? "ACTIVE" : "OPTIONAL")}</div>
          <div class="panel-body stack-gap">
            <div class="form-grid">
              <div class="field"><label>Telegram Bot Token</label><input class="inp" id="tg-token" type="password" placeholder="BotFather token"/></div>
              <div class="field"><label>Telegram Chat ID</label><input class="inp" id="tg-chat" placeholder="Channel / Chat ID"/></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn primary sm" id="btn-save-tg">Save Telegram Config</button>
              <button class="btn sm" id="btn-test-tg">Test Bot</button>
            </div>
            <hr style="border:none;border-top:1px solid var(--border);margin:4px 0;"/>
            <div class="form-grid">
              <div class="field"><label>LLM Provider (Optional)</label><select class="sel" id="llm-provider">
                <option value="NONE">NONE</option>
                ${providers.map((p) => `<option value="${esc(p.id)}" ${setup.llm?.provider === p.id ? "selected" : ""}>${esc(p.label || p.id)}</option>`).join("")}
              </select></div>
              <div class="field"><label>LLM Model</label><input class="inp" id="llm-model" value="${esc(setup.llm?.model || "")}" placeholder="Model ID"/></div>
              <div class="field"><label>API Key / Endpoint</label><input class="inp" id="llm-key" type="password" placeholder="Optional API key"/></div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="btn sm" id="btn-discover-llm">Discover Models</button>
              <button class="btn primary sm" id="btn-save-llm">Save LLM Config</button>
            </div>
            ${discoveredModels.length ? `<div class="c-muted" style="font-size:11px;">Models: ${esc(discoveredModels.slice(0, 8).join(", "))}</div>` : ""}
          </div>
        </section>
      </div>

      <!-- Research & Risk Config -->
      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Versioned Research &amp; Risk Parameters (${esc(cfg.version || "v1")})</h3><button class="btn primary sm" id="btn-save-research-cfg">Save Research Config</button></div>
        <div class="panel-body">
          <div class="form-grid">
            <div class="field"><label>Swing Lookback</label><input class="inp" id="cfg-swing" type="number" value="${cfg.swing_lookback ?? 3}"/></div>
            <div class="field"><label>Equal Level Tol</label><input class="inp" id="cfg-eqtol" type="number" step="0.0001" value="${cfg.equal_level_tolerance ?? 0.0005}"/></div>
            <div class="field"><label>Displacement ATR Mult</label><input class="inp" id="cfg-disp" type="number" step="0.1" value="${cfg.displacement_range_multiple ?? 1.5}"/></div>
            <div class="field"><label>FVG Min Gap</label><input class="inp" id="cfg-fvg" type="number" step="0.5" value="${cfg.fvg_min_gap ?? 0}"/></div>
            <div class="field"><label>OB Min Body</label><input class="inp" id="cfg-ob" type="number" step="0.5" value="${cfg.ob_minimum_body ?? 0}"/></div>
            <div class="field"><label>Sweep Follow-Up Bars</label><input class="inp" id="cfg-sweep" type="number" value="${cfg.sweep_followup_bars ?? 6}"/></div>
            <div class="field"><label>Max Timestamp Skew (s)</label><input class="inp" id="cfg-skew" type="number" value="${cfg.max_timestamp_skew_seconds ?? 60}"/></div>
            <div class="field"><label>Threshold Profile</label><input class="inp" id="cfg-profile" value="${esc(cfg.threshold_profile || "STARTER")}"/></div>
          </div>
          <div class="c-muted" style="font-size:11px;margin-top:8px;">Paper Risk Baseline: Capital ₹${fmtInt(risk.capital, "500000")} · Risk ${risk.risk_percent ?? 0.5}% · Slippage ${risk.slippage_per_unit ?? 2} pts · Cost/lot ₹${risk.estimated_cost_per_lot ?? 40}</div>
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-save-ao")?.addEventListener("click", async () => {
    try {
      await apiPost("/setup/angel-one", {
        api_key: document.getElementById("ao-api-key")?.value || undefined,
        client_code: document.getElementById("ao-client")?.value || undefined,
        pin: document.getElementById("ao-pin")?.value || undefined,
        totp_secret: document.getElementById("ao-totp")?.value || undefined,
      });
      showToast("Saved encrypted Angel One configuration locally.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-test-ao")?.addEventListener("click", async () => {
    try {
      const r = await apiPost("/setup/test/angel_one", { live_login: true });
      showToast(r.message || "Angel One connection verified.");
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-save-tg")?.addEventListener("click", async () => {
    try {
      await apiPost("/setup/telegram", {
        bot_token: document.getElementById("tg-token")?.value || "",
        chat_id: document.getElementById("tg-chat")?.value || "",
      });
      showToast("Updated Telegram alert credentials.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-test-tg")?.addEventListener("click", async () => {
    try {
      const r = await apiPost("/setup/test/telegram", {});
      showToast(r.message || "Telegram bot verified.");
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-discover-llm")?.addEventListener("click", async () => {
    try {
      const d = await apiPost("/llm/discover", {
        provider: document.getElementById("llm-provider")?.value,
        api_key: document.getElementById("llm-key")?.value || undefined,
      });
      discoveredModels = (d.models || []).map((m) => m.id || m);
      showToast(`Discovered ${discoveredModels.length} LLM models.`);
      renderConfigurationCentre(host, refreshFn);
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-save-llm")?.addEventListener("click", async () => {
    try {
      await apiPost("/setup/llm", {
        provider: document.getElementById("llm-provider")?.value || "NONE",
        model: document.getElementById("llm-model")?.value || "",
        api_key: document.getElementById("llm-key")?.value || undefined,
      });
      showToast("Saved optional LLM supervisor settings.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
  document.getElementById("btn-save-research-cfg")?.addEventListener("click", async () => {
    try {
      const r = await apiPost("/config", {
        swing_lookback: Number(document.getElementById("cfg-swing")?.value),
        equal_level_tolerance: Number(document.getElementById("cfg-eqtol")?.value),
        displacement_range_multiple: Number(document.getElementById("cfg-disp")?.value),
        fvg_min_gap: Number(document.getElementById("cfg-fvg")?.value),
        ob_minimum_body: Number(document.getElementById("cfg-ob")?.value),
        sweep_followup_bars: Number(document.getElementById("cfg-sweep")?.value),
        max_timestamp_skew_seconds: Number(document.getElementById("cfg-skew")?.value),
        threshold_profile: document.getElementById("cfg-profile")?.value,
      });
      showToast(`Saved config version ${r.version}`);
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderSecurityAccess(host) {
  const conn = state.data.connection || {};
  const health = state.data.health || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Execution Capability</div><div class="kpi-val">${stateTag("HEALTHY", "READ-ONLY / ZERO EXECUTION")}</div><div class="kpi-note">Order endpoints physically absent</div></div>
        <div class="kpi-tile"><div class="kpi-label">Credential Storage</div><div class="kpi-val">${stateTag(conn.credentials_configured ? "ACTIVE" : "NOT_CONFIGURED")}</div><div class="kpi-note">Encrypted AES-256-GCM at rest · Mask: ${esc(conn.client_code_hint || "—")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Mutation Guard</div><div class="kpi-val">${stateTag("PASS", "ORIGIN + SEC-FETCH-SITE")}</div><div class="kpi-note">Rate-limited dashboard mutations</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Optional Operator Bearer Token &amp; Session Posture</h3></div>
        <div class="panel-body stack-gap">
          <div class="field" style="max-width:420px;">
            <label>BNF_API_TOKEN (Optional — only if configured in environment)</label>
            <input class="inp" id="sec-bearer-inp" type="password" value="${esc(state.bearerToken)}" placeholder="Bearer token for protected POST routes"/>
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn primary sm" id="btn-save-bearer">Store in Local Session Prefs</button>
            <button class="btn sm" id="btn-clear-bearer">Clear Token</button>
          </div>
          <div class="c-muted" style="font-size:11.5px;">Health status: ${esc(JSON.stringify(health))}</div>
        </div>
      </section>
    </div>
  `;

  document.getElementById("btn-save-bearer")?.addEventListener("click", () => {
    state.bearerToken = document.getElementById("sec-bearer-inp")?.value.trim() || "";
    savePrefs();
    showToast("Saved operator bearer token to browser preferences.");
  });
  document.getElementById("btn-clear-bearer")?.addEventListener("click", () => {
    state.bearerToken = "";
    savePrefs();
    renderSecurityAccess(host);
    showToast("Cleared local bearer token.");
  });
}

function renderSystemLogs(host) {
  const logs = Array.isArray(state.data.logs?.logs) ? [...state.data.logs.logs].reverse() : [];
  const filtered = logs.filter((l) => logLevelFilter === "ALL" || String(l.level || "INFO").toUpperCase() === logLevelFilter);

  host.innerHTML = `
    <section class="panel">
      <div class="panel-head">
        <div><h3 class="panel-title">System Event &amp; Telemetry Logs (${filtered.length})</h3><span class="panel-sub">Last 100 structured ring-buffer events</span></div>
        <div class="segmented">
          ${["ALL", "INFO", "WARN", "ERROR", "AUDIT"]
            .map((lvl) => `<button class="seg-btn ${logLevelFilter === lvl ? "active" : ""}" data-log-lvl="${lvl}">${lvl}</button>`)
            .join("")}
        </div>
      </div>
      <div class="panel-body tight">
        ${
          filtered.length
            ? `<div class="tbl-wrap"><table class="dt">
                <thead><tr><th>Timestamp</th><th>Severity</th><th>Service</th><th>Message</th><th>Metadata</th></tr></thead>
                <tbody>
                  ${filtered
                    .map(
                      (l) => `<tr>
                        <td class="mono">${esc(fmtTs(l.timestamp, true))}</td>
                        <td>${stateTag(l.level || "INFO")}</td>
                        <td class="mono">${esc(l.service || l.category || "SYSTEM")}</td>
                        <td>${esc(l.message || l.event || "")}</td>
                        <td class="mono c-muted" style="font-size:10.5px;">${esc(l.details ? JSON.stringify(l.details).slice(0, 140) : "—")}</td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table></div>`
            : guardBox("No Logs Match Severity Filter", "Adjust filter above.", "NO SAMPLE")
        }
      </div>
    </section>
  `;

  document.querySelectorAll("[data-log-lvl]").forEach((btn) => {
    btn.addEventListener("click", () => {
      logLevelFilter = btn.dataset.logLvl;
      renderSystemLogs(host);
    });
  });
}
