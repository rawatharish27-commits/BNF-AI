import {
  state,
  esc,
  safeStatus,
  fmtNum,
  fmtPrice,
  fmtSigned,
  fmtInt,
  fmtTs,
  stateTag,
  provenanceTag,
  guardBox,
  svgRing,
} from "./core.js";
import { TIMEFRAMES } from "./nav_registry.js";
import { renderMainChart } from "./chart.js";

function findLiveQuote(prefix) {
  const arr = Array.isArray(state.data.marketData?.latest) ? state.data.marketData.latest : [];
  return arr.find((q) => String(q.instrument || "").toUpperCase().startsWith(prefix.toUpperCase())) || null;
}

function buildPulseCard({ code, title, price, subtitle, deltaPct, status, time, onClickPage, source }) {
  const cls = deltaPct == null ? "c-muted" : deltaPct > 0 ? "c-bull" : deltaPct < 0 ? "c-bear" : "c-muted";
  return `<div class="pulse-card" data-jump-page="${esc(onClickPage)}">
    <div class="pulse-top">
      <span class="pulse-name">${esc(title)}</span>
      ${stateTag(status)}
    </div>
    <div class="pulse-price">${price != null ? esc(fmtNum(price, 2)) : '<span class="c-muted">UNKNOWN</span>'}</div>
    <div class="pulse-delta ${cls}">
      ${deltaPct != null ? esc(fmtSigned(deltaPct, 2, "%")) : esc(subtitle || "Awaiting feed")}
    </div>
    <div class="pulse-meta">
      <span>${esc(source || code)}</span>
      <span>${esc(time ? fmtTs(time) : "UNKNOWN")}</span>
    </div>
  </div>`;
}

export function renderCommandWorkspace(pageId, host, navigate) {
  if (pageId === "executive-overview") {
    renderExecutiveOverview(host, navigate);
  } else if (pageId === "market-pulse") {
    renderMarketPulse(host, navigate);
  } else if (pageId === "global-context") {
    renderGlobalContext(host, navigate);
  } else if (pageId === "research-readiness") {
    renderResearchReadiness(host, navigate);
  } else if (pageId === "system-readiness") {
    renderSystemReadiness(host, navigate);
  }
}

function renderExecutiveOverview(host, navigate) {
  const an = state.data.analytics || {};
  const md = state.data.marketData || {};
  const ext = state.data.externalFeeds || {};
  const eng = state.data.engines || {};
  const scen = state.data.scenarios || {};
  const ad = state.data.adaptiveDecision || {};
  const psy = state.data.psychology || {};
  const stocks = state.data.stocks || {};
  const svcs = state.data.services || {};
  const logsData = state.data.logs || {};
  const mkt = state.data.market || {};

  const ntyQ = findLiveQuote("NIFTY-SPOT");
  const bnfQ = findLiveQuote("BANKNIFTY-SPOT");
  const vixQ = findLiveQuote("INDIA-VIX");
  const futQ = findLiveQuote(`${state.underlying}-FUT`);

  const ntyLtp = ntyQ?.last_price ?? (state.underlying === "NIFTY" ? an.spot_ltp : null);
  const bnfLtp = bnfQ?.last_price ?? (state.underlying === "BANKNIFTY" ? an.spot_ltp : null);
  const vixVal = vixQ?.last_price ?? an.india_vix ?? null;
  const futLtp = futQ?.last_price ?? an.futures_ltp ?? null;
  const gift = ext.gift_nifty || {};

  const pulseRow = `
    <div class="grid-5">
      ${buildPulseCard({
        code: "NIFTY-SPOT",
        title: "NIFTY 50",
        price: ntyLtp,
        deltaPct: an.cross_market?.nifty_day_pct ?? null,
        subtitle: ntyLtp != null ? "NSE Spot" : "Awaiting quote",
        status: md.is_stale ? "STALE" : ntyQ ? "LIVE" : ntyLtp != null ? "HISTORICAL" : "UNKNOWN",
        time: ntyQ?.timestamp || an.freshness?.history_as_of,
        onClickPage: "market-pulse",
        source: "NSE · Spot",
      })}
      ${buildPulseCard({
        code: "BANKNIFTY-SPOT",
        title: "BANKNIFTY",
        price: bnfLtp,
        deltaPct: an.cross_market?.banknifty_day_pct ?? null,
        subtitle: bnfLtp != null ? "NSE Spot" : "Awaiting quote",
        status: md.is_stale ? "STALE" : bnfQ ? "LIVE" : bnfLtp != null ? "HISTORICAL" : "UNKNOWN",
        time: bnfQ?.timestamp || an.freshness?.history_as_of,
        onClickPage: "market-monitor",
        source: "NSE · Spot",
      })}
      ${buildPulseCard({
        code: "INDIA-VIX",
        title: "INDIA VIX",
        price: vixVal,
        deltaPct: null,
        subtitle: an.volatility?.volatility_regime_state ? `Regime: ${an.volatility.volatility_regime_state}` : "Volatility index",
        status: vixVal != null ? (md.is_stale ? "STALE" : "OBSERVED") : "UNKNOWN",
        time: vixQ?.timestamp,
        onClickPage: "greeks-volatility",
        source: "NSE · VIX",
      })}
      ${buildPulseCard({
        code: an.futures_instrument || `${state.underlying}-FUT`,
        title: `${state.underlying === "BANKNIFTY" ? "BNF" : "NFTY"} FUT (Near)`,
        price: futLtp,
        deltaPct: an.basis_pct ?? null,
        subtitle: an.basis != null ? `Basis: ${fmtSigned(an.basis, 2, " pts")}` : (an.futures_contract_status || "Awaiting FUT"),
        status: an.futures_contract_status === "EXPIRED" ? "EXPIRED" : futLtp != null ? (futQ ? "LIVE" : "HISTORICAL") : "UNKNOWN",
        time: futQ?.timestamp || an.freshness?.history_as_of,
        onClickPage: "futures-positioning",
        source: an.futures_expiry ? `Exp ${an.futures_expiry}` : "NFO · Futures",
      })}
      ${buildPulseCard({
        code: "GIFT-NIFTY",
        title: "GIFT NIFTY",
        price: gift.available ? gift.ltp : null,
        deltaPct: gift.available ? gift.change_pct : null,
        subtitle: gift.available ? (gift.source || "External Feed") : "Feed not configured",
        status: gift.available ? "OBSERVED" : "UNKNOWN",
        time: gift.updated_at || null,
        onClickPage: "intermarket-feeds",
        source: gift.available ? (gift.source || "SGX/IFSC") : "External · UNCONFIGURED",
      })}
    </div>
  `;

  // Row 2 Right: Research & System State panel
  const mtfRows = Array.isArray(an.multi_timeframe) ? an.multi_timeframe : [];
  const alignedMtf = mtfRows.filter((r) => r.trend && r.trend !== "NEUTRAL" && r.trend === mtfRows[0]?.trend).length;
  const evSum = scen.evidence_summary || {};
  const totalEv = (evSum.observed || 0) + (evSum.derived || 0) + (evSum.proxy || 0) + (evSum.hypothesis || 0) + (evSum.unknown || 0);
  const availEv = (evSum.observed || 0) + (evSum.derived || 0) + (evSum.proxy || 0);
  const evPct = totalEv > 0 ? Math.round((availEv / totalEv) * 100) : 0;

  const execCount = eng.executed_engines_count ?? eng.counts?.PASS ?? 0;
  const totalEng = eng.engine_count ?? 37;
  const passCount = eng.counts?.PASS ?? 0;
  const warnCount = eng.counts?.WARN ?? 0;
  const failCount = eng.counts?.FAIL ?? 0;
  const execPct = totalEng > 0 ? Math.round((execCount / totalEng) * 100) : 0;

  const families = Array.isArray(scen.four_families) ? scen.four_families : [];
  const rankedScens = Array.isArray(ad.ranked_scenarios) ? ad.ranked_scenarios : [];
  const activeScenList = Array.isArray(scen.active_candidates) ? scen.active_candidates : [];
  const topScen = rankedScens.slice(0, 4);

  const qGate = an.quality_gate || {};
  const overallSvc = svcs.overall_status || (state.data.health?.ok ? "HEALTHY" : "UNKNOWN");

  // Row 4 values
  const bnfBreadth = stocks.banknifty_breadth || {};
  const adv = stocks.advancing ?? bnfBreadth.advancing ?? null;
  const dec = stocks.declining ?? bnfBreadth.declining ?? null;
  const opt = an.options || {};
  const vol = an.volatility || {};
  const futFlow = an.futures_flow || {};

  // Bottom event stream rows
  const logs = Array.isArray(logsData.logs) ? logsData.logs.slice(-8).reverse() : [];
  const transitions = Array.isArray(scen.lifecycle_transitions) ? scen.lifecycle_transitions.slice(-5).reverse() : [];

  host.innerHTML = `
    <div class="stack-gap">
      ${pulseRow}

      <div class="grid-67-33">
        <!-- Main Market Chart (67%) -->
        <section class="panel">
          <div class="chart-toolbar">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <strong class="panel-title">${esc(an.instrument || `${state.underlying}-SPOT`)}</strong>
              <div class="segmented" id="ov-tf-group">
                ${TIMEFRAMES.map((t) => `<button class="seg-btn ${state.tf === t ? "active" : ""}" data-chart-tf="${t}">${t}</button>`).join("")}
              </div>
              <button class="btn sm" id="ov-replay-toggle">${state.replayMode ? "REPLAY ON" : "LIVE / LATEST"}</button>
            </div>
            <div class="overlay-toggles">
              ${[
                ["bos", "BOS"],
                ["choch", "CHoCH"],
                ["fvg", "FVG"],
                ["ob", "OB"],
                ["liquidity", "Liquidity"],
                ["pdh_pdl", "Day H/L"],
              ]
                .map(
                  ([k, lbl]) => `
                <label class="chk-chip ${state.overlays[k] ? "on" : ""}">
                  <input type="checkbox" data-overlay-key="${k}" ${state.overlays[k] ? "checked" : ""}/>
                  <span>${lbl}</span>
                </label>`
                )
                .join("")}
              <button class="btn sm" data-jump-page="chart-studio" title="Open Full Chart Studio">Studio ↗</button>
            </div>
          </div>

          <div class="chart-stage">
            <canvas id="ov-main-chart" class="chart-canvas"></canvas>
            <div class="chart-hud" id="ov-chart-hud">Loading candles…</div>
            <div class="chart-tooltip" id="ov-chart-tooltip"></div>
            <div class="chart-empty" id="ov-chart-empty">
              <strong data-empty-title>Awaiting Market Bars</strong>
              <p class="c-muted" data-empty-detail style="max-width:440px;font-size:12px;">Sync historical data or start Angel One stream from Platform Control.</p>
            </div>
          </div>

          <div class="replay-bar" id="ov-replay-bar" style="${state.replayMode ? "" : "display:none;"}">
            <button class="btn sm" id="ov-replay-play">${state.replayPlaying ? "Pause" : "Play"}</button>
            <input type="range" id="ov-replay-slider" min="20" max="${Math.max(25, (an.candles || []).length)}" value="${state.replayIndex > 0 ? state.replayIndex : (an.candles || []).length}"/>
            <span class="mono c-muted" id="ov-replay-counter">Bar ${state.replayIndex > 0 ? state.replayIndex : (an.candles || []).length}/${(an.candles || []).length}</span>
          </div>
        </section>

        <!-- Research & System State (33%) -->
        <aside class="panel elevated">
          <div class="panel-head">
            <h3 class="panel-title">Research &amp; System State</h3>
            ${stateTag(ad.overall_status || mkt.state || "UNKNOWN")}
          </div>
          <div class="panel-body kv-list">
            <div class="kv-item">
              <span class="kv-k">Market Session</span>
              <span class="kv-v">${stateTag(mkt.state || "UNKNOWN")}</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">Market Regime</span>
              <span class="kv-v">${esc(an.market_regime?.primary_regime || ad.market_regime?.primary_regime || "UNKNOWN")}</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">MTF Alignment</span>
              <span class="kv-v">${mtfRows.length ? `${alignedMtf}/${mtfRows.length} Aligned` : "UNKNOWN"}</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">Evidence Coverage</span>
              <span class="kv-v c-accent">${availEv}/${totalEv} (${evPct}%)</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">Active Scenarios</span>
              <span class="kv-v">${activeScenList.length ? esc(activeScenList.slice(0, 3).map((c) => c.scenario_id).join(", ")) : "NONE"}</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">Four Families</span>
              <span class="kv-v">
                ${families.length
                  ? families
                      .map((f) => `${esc(f.code || f.family_name?.slice(0, 3))}: ${stateTag(f.state, f.state === "CONFIRMED" || f.state === "ELIGIBLE" ? "ELIG" : f.state === "INVALIDATED" ? "INV" : f.state?.slice(0, 4))}`)
                      .join(" ")
                  : stateTag("UNKNOWN")}
              </span>
            </div>
            <div class="kv-item">
              <span class="kv-k">Engines (E00–E36)</span>
              <span class="kv-v">${passCount} Pass · ${warnCount} Warn · ${failCount} Fail</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">Data Quality Gate</span>
              <span class="kv-v">${stateTag(qGate.overall_state || "UNKNOWN")}</span>
            </div>
            <div class="kv-item">
              <span class="kv-k">System Health</span>
              <span class="kv-v">${stateTag(overallSvc)}</span>
            </div>
            <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn sm" data-jump-page="engine-observatory">37 Engines ↗</button>
              <button class="btn sm" data-jump-page="scenario-intel">Scenarios ↗</button>
              <button class="btn sm" data-jump-page="system-readiness">System Health ↗</button>
            </div>
          </div>
        </aside>
      </div>

      <!-- Row 3: Four Matrices (Families, Scenarios, Evidence Ring, Engines Ring) -->
      <div class="grid-4">
        <section class="panel clickable" data-jump-page="four-families">
          <div class="panel-head">
            <h3 class="panel-title">Four Research Families</h3>
            <span class="panel-sub">Click to explore ↗</span>
          </div>
          <div class="panel-body tight kv-list">
            ${
              families.length
                ? families
                    .map(
                      (f) => `<div class="kv-item">
                        <span class="kv-k">${esc(f.family_name || f.family)}</span>
                        <span>${stateTag(f.state)} <span class="mono" style="margin-left:4px;">${f.completeness_pct != null ? `${Math.round(f.completeness_pct)}%` : ""}</span></span>
                      </div>`
                    )
                    .join("")
                : guardBox("Awaiting Family Evaluation", "Four research families initialize when bar & structure data arrive.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel clickable" data-jump-page="scenario-intel">
          <div class="panel-head">
            <h3 class="panel-title">Scenario Competition (Top)</h3>
            <span class="panel-sub">${scen.scenario_catalogue_count || 102} total</span>
          </div>
          <div class="panel-body tight">
            ${
              topScen.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>ID</th><th>Scenario</th><th>Status</th><th class="num">Score</th></tr></thead>
                    <tbody>
                      ${topScen
                        .map(
                          (s) => `<tr>
                            <td class="mono"><strong>${esc(s.scenario_id)}</strong></td>
                            <td>${esc(String(s.scenario_name || "").slice(0, 26))}</td>
                            <td>${stateTag(s.status)}</td>
                            <td class="num">${fmtNum(s.evidence_score, 0)}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Active Competing Scenarios", "Evaluates against A01–J12 when market data meets quality gates.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel clickable" data-jump-page="evidence-explorer">
          <div class="panel-head">
            <h3 class="panel-title">Evidence Coverage</h3>
            <span class="panel-sub">Taxonomy Breakdown</span>
          </div>
          <div class="panel-body">
            <div class="ring-wrap">
              ${svgRing(evPct, "var(--bull)")}
              <div class="kv-list" style="flex:1;">
                <div class="kv-item"><span class="kv-k">Observed</span><span class="kv-v c-bull">${fmtInt(evSum.observed, "0")}</span></div>
                <div class="kv-item"><span class="kv-k">Derived</span><span class="kv-v c-accent">${fmtInt(evSum.derived, "0")}</span></div>
                <div class="kv-item"><span class="kv-k">Proxy</span><span class="kv-v c-warn">${fmtInt(evSum.proxy, "0")}</span></div>
                <div class="kv-item"><span class="kv-k">Unknown</span><span class="kv-v c-muted">${fmtInt(evSum.unknown, "0")}</span></div>
              </div>
            </div>
          </div>
        </section>

        <section class="panel clickable" data-jump-page="engine-observatory">
          <div class="panel-head">
            <h3 class="panel-title">Engine Execution (E00–E36)</h3>
            <span class="panel-sub">37 Contracts</span>
          </div>
          <div class="panel-body">
            <div class="ring-wrap">
              ${svgRing(execPct, failCount > 0 ? "var(--bear)" : "var(--accent)")}
              <div class="kv-list" style="flex:1;">
                <div class="kv-item"><span class="kv-k">Executed</span><span class="kv-v">${execCount}/${totalEng}</span></div>
                <div class="kv-item"><span class="kv-k">Pass</span><span class="kv-v c-bull">${passCount}</span></div>
                <div class="kv-item"><span class="kv-k">Warn</span><span class="kv-v c-warn">${warnCount}</span></div>
                <div class="kv-item"><span class="kv-k">Fail</span><span class="kv-v c-bear">${failCount}</span></div>
              </div>
            </div>
          </div>
        </section>
      </div>

      <!-- Row 4: Four Domain Summary Strips -->
      <div class="grid-4">
        <section class="panel clickable" data-jump-page="market-breadth">
          <div class="panel-head"><h3 class="panel-title">Market Breadth</h3><span class="panel-sub">${esc(stocks.universe || "Constituents")}</span></div>
          <div class="panel-body tight kv-list">
            <div class="kv-item"><span class="kv-k">Advancing</span><span class="kv-v c-bull">${adv != null ? fmtInt(adv) : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">Declining</span><span class="kv-v c-bear">${dec != null ? fmtInt(dec) : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">BNF Breadth %</span><span class="kv-v">${stocks.weighted_bnf_score_pct != null ? fmtSigned(stocks.weighted_bnf_score_pct, 1, "%") : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">Observed Stocks</span><span class="kv-v">${fmtInt(stocks.observed_count, "0")}</span></div>
          </div>
        </section>

        <section class="panel clickable" data-jump-page="options-intel">
          <div class="panel-head"><h3 class="panel-title">Options &amp; Volatility</h3><span class="panel-sub">${esc(opt.atm_strike ? `ATM ${opt.atm_strike}` : "No Chain")}</span></div>
          <div class="panel-body tight kv-list">
            <div class="kv-item"><span class="kv-k">OI PCR</span><span class="kv-v">${opt.oi_pcr != null ? fmtNum(opt.oi_pcr, 2) : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">Volume PCR</span><span class="kv-v">${opt.vol_pcr != null ? fmtNum(opt.vol_pcr, 2) : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">ATM IV</span><span class="kv-v">${vol.atm_iv != null ? `${fmtNum(vol.atm_iv, 2)}%` : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">Realized Vol</span><span class="kv-v">${vol.realized_vol_pct != null ? `${fmtNum(vol.realized_vol_pct, 2)}%` : "UNKNOWN"}</span></div>
          </div>
        </section>

        <section class="panel clickable" data-jump-page="futures-positioning">
          <div class="panel-head"><h3 class="panel-title">Futures &amp; Positioning</h3><span class="panel-sub">${esc(futFlow.oi_regime || "OI Context")}</span></div>
          <div class="panel-body tight kv-list">
            <div class="kv-item"><span class="kv-k">Futures OI</span><span class="kv-v">${futFlow.oi != null ? fmtInt(futFlow.oi) : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">Δ OI</span><span class="kv-v">${futFlow.oi_delta != null ? fmtSigned(futFlow.oi_delta, 0) : "—"}</span></div>
            <div class="kv-item"><span class="kv-k">Basis (pts)</span><span class="kv-v">${an.basis != null ? fmtSigned(an.basis, 2) : "UNKNOWN"}</span></div>
            <div class="kv-item"><span class="kv-k">Futures VWAP</span><span class="kv-v">${futFlow.vwap != null ? fmtNum(futFlow.vwap, 2) : "UNKNOWN"}</span></div>
          </div>
        </section>

        <section class="panel clickable" data-jump-page="psychology-intel">
          <div class="panel-head"><h3 class="panel-title">Psychology &amp; Traps</h3><span class="panel-sub">Descriptive Only</span></div>
          <div class="panel-body tight kv-list">
            <div class="kv-item"><span class="kv-k">Candle Psy</span><span class="kv-v">${stateTag(psy.candle_psychology?.classification || "UNKNOWN")}</span></div>
            <div class="kv-item"><span class="kv-k">Big Player</span><span class="kv-v">${stateTag(psy.big_player_behaviour?.state || "UNKNOWN")}</span></div>
            <div class="kv-item"><span class="kv-k">Chart Psy</span><span class="kv-v">${stateTag(psy.chart_psychology?.dominant_state || "UNKNOWN")}</span></div>
            <div class="kv-item"><span class="kv-k">Active Traps</span><span class="kv-v">${fmtInt(psy.trap_psychology?.active_traps?.length, "0")}</span></div>
          </div>
        </section>
      </div>

      <!-- Bottom Stream: Latest Research Lifecycle & System Events -->
      <section class="panel">
        <div class="panel-head">
          <h3 class="panel-title">Event Stream, Transitions &amp; Open Incidents</h3>
          <div style="display:flex;gap:6px;">
            <button class="btn sm" data-jump-page="system-logs">All Logs ↗</button>
            <button class="btn sm" data-jump-page="incident-centre">Incidents ↗</button>
          </div>
        </div>
        <div class="panel-body tight">
          <div class="tbl-wrap">
            <table class="dt">
              <thead><tr><th>Time (IST)</th><th>Service / Object</th><th>Event / State</th><th>Severity</th><th>Details</th></tr></thead>
              <tbody>
                ${transitions
                  .map(
                    (t) => `<tr>
                      <td class="mono">${esc(fmtTs(t.event_time, true))}</td>
                      <td class="mono">${esc(t.object_id || t.object_type)}</td>
                      <td>${stateTag(t.next_state)}</td>
                      <td>${stateTag("INFO", "LIFECYCLE")}</td>
                      <td>${esc(t.reason || "")}</td>
                    </tr>`
                  )
                  .join("")}
                ${logs
                  .map(
                    (l) => `<tr>
                      <td class="mono">${esc(fmtTs(l.timestamp, true))}</td>
                      <td class="mono">${esc(l.service || l.category || "SYSTEM")}</td>
                      <td>${esc(l.message || l.event || "")}</td>
                      <td>${stateTag(l.level || "INFO")}</td>
                      <td class="c-muted">${esc(l.details ? JSON.stringify(l.details).slice(0, 120) : "—")}</td>
                    </tr>`
                  )
                  .join("")}
                ${
                  !transitions.length && !logs.length
                    ? `<tr><td colspan="5" class="c-muted" style="text-align:center;">No recent log events recorded.</td></tr>`
                    : ""
                }
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  `;

  renderMainChart("ov-main-chart", "ov-chart-empty", "ov-chart-tooltip", "ov-chart-hud");
}

function renderMarketPulse(host, navigate) {
  const md = state.data.marketData || {};
  const an = state.data.analytics || {};
  const rows = Array.isArray(md.latest) ? md.latest : [];
  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Feed Freshness</div><div class="kpi-val">${md.is_stale ? stateTag("STALE") : stateTag(rows.length ? "LIVE" : "UNKNOWN")}</div><div class="kpi-note">As of ${esc(fmtTs(md.live_as_of || md.source_as_of))}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Tracked Contracts</div><div class="kpi-val">${fmtInt(rows.length, "0")}</div><div class="kpi-note">SPOT / FUT / OPT / EQ / MCX</div></div>
        <div class="kpi-tile"><div class="kpi-label">Selected Basis</div><div class="kpi-val">${an.basis != null ? fmtSigned(an.basis, 2, " pts") : "UNKNOWN"}</div><div class="kpi-note">${esc(an.basis_status || "")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Market State</div><div class="kpi-val">${stateTag(state.data.market?.state || "UNKNOWN")}</div><div class="kpi-note">Holiday check verified</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">All Live &amp; Latest Quotes</h3><button class="btn sm" data-jump-page="market-monitor">Open Market Monitor ↗</button></div>
        <div class="panel-body tight">
          ${
            rows.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Instrument</th><th>Asset Class</th><th class="num">LTP</th><th class="num">OI</th><th class="num">Volume</th><th>Timestamp</th><th>Source</th></tr></thead>
                  <tbody>
                    ${rows
                      .map(
                        (r) => `<tr>
                          <td class="mono"><strong>${esc(r.instrument)}</strong></td>
                          <td>${stateTag(r.asset_class || "UNKNOWN")}</td>
                          <td class="num">${fmtNum(r.last_price, 2)}</td>
                          <td class="num">${r.oi != null ? fmtInt(r.oi) : "—"}</td>
                          <td class="num">${r.volume != null ? fmtInt(r.volume) : "—"}</td>
                          <td class="mono">${esc(fmtTs(r.timestamp, true))}</td>
                          <td class="c-muted">${esc(r.source || "SmartAPI")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Live Quotes Received", "Start Angel One live services or inspect historical candles in Chart Studio.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;
}

function renderGlobalContext(host) {
  const ext = state.data.externalFeeds || {};
  const an = state.data.analytics || {};
  const cm = an.cross_market || {};
  const macro = ext.macro || {};
  const macroEntries = Object.entries(macro);

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">GIFT NIFTY</div><div class="kpi-val">${ext.gift_nifty?.available ? fmtNum(ext.gift_nifty.ltp, 2) : stateTag("UNKNOWN")}</div><div class="kpi-note">${esc(ext.gift_nifty?.source || "Not configured")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">BNF Day %</div><div class="kpi-val">${cm.banknifty_day_pct != null ? fmtSigned(cm.banknifty_day_pct, 2, "%") : "UNKNOWN"}</div><div class="kpi-note">Daily return</div></div>
        <div class="kpi-tile"><div class="kpi-label">NIFTY Day %</div><div class="kpi-val">${cm.nifty_day_pct != null ? fmtSigned(cm.nifty_day_pct, 2, "%") : "UNKNOWN"}</div><div class="kpi-note">Daily return</div></div>
        <div class="kpi-tile"><div class="kpi-label">Relative Strength (BNF - NIFTY)</div><div class="kpi-val">${cm.relative_strength_diff != null ? fmtSigned(cm.relative_strength_diff, 2, "%") : "UNKNOWN"}</div><div class="kpi-note">Index divergence</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Macro &amp; External Feed Matrix</h3><button class="btn sm" data-jump-page="intermarket-feeds">Manage Intermarket Feeds ↗</button></div>
        <div class="panel-body tight">
          <div class="tbl-wrap"><table class="dt">
            <thead><tr><th>Feed Key</th><th>Status</th><th class="num">Value</th><th>Delta</th><th>Source</th><th>Updated</th></tr></thead>
            <tbody>
              <tr>
                <td class="mono"><strong>GIFT_NIFTY</strong></td>
                <td>${stateTag(ext.gift_nifty?.available ? "OBSERVED" : "UNKNOWN")}</td>
                <td class="num">${ext.gift_nifty?.available ? fmtNum(ext.gift_nifty.ltp, 2) : "UNKNOWN"}</td>
                <td class="num">${ext.gift_nifty?.available ? fmtSigned(ext.gift_nifty.change_pct, 2, "%") : "—"}</td>
                <td>${esc(ext.gift_nifty?.source || "Not configured")}</td>
                <td class="mono">${esc(fmtTs(ext.gift_nifty?.updated_at))}</td>
              </tr>
              ${macroEntries
                .map(
                  ([k, v]) => `<tr>
                    <td class="mono"><strong>${esc(k)}</strong></td>
                    <td>${stateTag(v?.available ? "OBSERVED" : "UNKNOWN")}</td>
                    <td class="num">${v?.available && v.value != null ? fmtNum(v.value, 2) : "UNKNOWN"}</td>
                    <td class="num">${v?.change_pct != null ? fmtSigned(v.change_pct, 2, "%") : "—"}</td>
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
}

function renderResearchReadiness(host) {
  const scen = state.data.scenarios || {};
  const eng = state.data.engines || {};
  const priorities = Array.isArray(scen.implementation_priorities) ? scen.implementation_priorities : [];
  const capMatrix = Array.isArray(scen.capability_matrix) ? scen.capability_matrix : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Registered Engines</div><div class="kpi-val">${fmtInt(eng.registered_engines_count ?? eng.engine_count, "37")}</div><div class="kpi-note">Executed: ${fmtInt(eng.executed_engines_count, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Scenario Catalogue</div><div class="kpi-val">${fmtInt(scen.scenario_catalogue_count, "102")}</div><div class="kpi-note">A01–J12 + VIS_01–06</div></div>
        <div class="kpi-tile"><div class="kpi-label">Saved Cases</div><div class="kpi-val">${fmtInt(scen.saved_cases_count, "0")}</div><div class="kpi-note">Confirmed: ${fmtInt(scen.confirmed_cases_count, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">No-Lookahead Audit</div><div class="kpi-val">${stateTag(scen.no_lookahead_audit?.passed ? "PASS" : "UNKNOWN")}</div><div class="kpi-note">Prefix leakage gate</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Implementation Priorities (P1–P5)</h3></div>
          <div class="panel-body tight">
            <table class="dt">
              <thead><tr><th>Priority</th><th>Domain</th><th>Status</th><th>Detail</th></tr></thead>
              <tbody>
                ${priorities
                  .map(
                    (p) => `<tr>
                      <td class="mono"><strong>${esc(p.priority)}</strong></td>
                      <td>${esc(p.title)}</td>
                      <td>${stateTag(p.status)}</td>
                      <td class="c-muted">${esc(p.reason)}</td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Source Capability Matrix</h3></div>
          <div class="panel-body tight">
            ${
              capMatrix.length
                ? `<table class="dt">
                    <thead><tr><th>Capability</th><th>Status</th><th>Provenance / Note</th></tr></thead>
                    <tbody>
                      ${capMatrix
                        .map(
                          (c) => `<tr>
                            <td class="mono">${esc(c.capability || c.feature)}</td>
                            <td>${stateTag(c.status)}</td>
                            <td class="c-muted">${esc(c.reason || c.note || "")}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table>`
                : guardBox("Capability Matrix Pending", "Evaluating available spot/futures/options/depth inputs.", "LOADING")
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderSystemReadiness(host) {
  const svcs = state.data.services || {};
  const res = state.data.resources || {};
  const conn = state.data.connection || {};
  const setup = state.data.setupStatus || {};
  const svcList = Array.isArray(svcs.services) ? svcs.services : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Overall Status</div><div class="kpi-val">${stateTag(svcs.overall_status || "UNKNOWN")}</div><div class="kpi-note">${esc(conn.state || "Disconnected")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Angel One WS</div><div class="kpi-val">${stateTag(conn.ws_lifecycle_state || conn.state || "UNKNOWN")}</div><div class="kpi-note">Client: ${esc(conn.client_code_hint || "Not configured")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Process RSS / CPU</div><div class="kpi-val">${res.memory_mb?.rss != null ? `${fmtNum(res.memory_mb.rss, 1)} MB` : "—"}</div><div class="kpi-note">${res.cpu_metrics ? `CPU ${res.cpu_metrics.process_cpu_pct}% (${res.cpu_metrics.cpu_cores} cores)` : "Open Service Monitor for live load"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Telegram / LLM</div><div class="kpi-val">${stateTag(setup.telegram?.configured ? "CONFIGURED" : "OPTIONAL")}</div><div class="kpi-note">LLM: ${esc(setup.llm?.provider || "NONE")}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Core Services Matrix</h3><button class="btn sm" data-jump-page="service-monitor">Service Monitor ↗</button></div>
        <div class="panel-body tight">
          <div class="tbl-wrap"><table class="dt">
            <thead><tr><th>Service</th><th>Status</th><th>Detail / Reason</th></tr></thead>
            <tbody>
              ${
                svcList.length
                  ? svcList
                      .map(
                        (s) => `<tr>
                          <td><strong>${esc(s.name || s.service)}</strong></td>
                          <td>${stateTag(s.status)}</td>
                          <td class="c-muted">${esc(s.detail || s.message || "")}</td>
                        </tr>`
                      )
                      .join("")
                  : `<tr><td colspan="3" class="c-muted">Loading service telemetry…</td></tr>`
              }
            </tbody>
          </table></div>
        </div>
      </section>
    </div>
  `;
}
