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
  apiPost,
  showToast,
} from "./core.js";
import { TIMEFRAMES } from "./nav_registry.js";
import { renderMainChart, renderEquityBarMini } from "./chart.js";

export function renderMarketWorkspace(pageId, host, refreshFn) {
  const an = state.data.analytics || {};
  switch (pageId) {
    case "market-monitor":
      return renderMarketMonitor(host, an, refreshFn);
    case "chart-studio":
      return renderChartStudio(host, an, refreshFn);
    case "structure-lab":
      return renderStructureLab(host, an);
    case "liquidity-intel":
      return renderLiquidityIntel(host, an);
    case "futures-positioning":
      return renderFuturesPositioning(host, an);
    case "options-intel":
      return renderOptionsIntel(host, an);
    case "greeks-volatility":
      return renderGreeksVolatility(host, an, refreshFn);
    case "orderflow-research":
      return renderOrderFlow(host, an);
    case "auction-profile":
      return renderAuctionProfile(host, an);
    case "mtf-analysis":
      return renderMtfAnalysis(host, an);
  }
}

function renderMarketMonitor(host, an) {
  const cat = state.data.historyCatalog || {};
  const series = Array.isArray(cat.series) ? cat.series : [];
  const instruments = Array.isArray(cat.instruments) ? cat.instruments : [];
  const md = state.data.marketData || {};
  const latest = Array.isArray(md.latest) ? md.latest : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Active Underlying</div><div class="kpi-val">${esc(state.underlying)}</div><div class="kpi-note">${esc(an.instrument || "—")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Selected Asset</div><div class="kpi-val">${stateTag(an.primary_asset || state.asset)}</div><div class="kpi-note">${esc(an.selection_reason || "")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Historical Series</div><div class="kpi-val">${fmtInt(series.length, "0")}</div><div class="kpi-note">Persisted SQLite bar series</div></div>
        <div class="kpi-tile"><div class="kpi-label">Registered Contracts</div><div class="kpi-val">${fmtInt(instruments.length, "0")}</div><div class="kpi-note">Spot / Fut / Opt / Eq / MCX</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Historical Bar Series Inventory</h3><span class="panel-sub">Click any series to open in Chart Studio</span></div>
        <div class="panel-body tight">
          ${
            series.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Instrument</th><th>Asset Class</th><th>TF</th><th class="num">Bars</th><th>From</th><th>To</th><th>Action</th></tr></thead>
                  <tbody>
                    ${series
                      .slice(0, 60)
                      .map(
                        (s) => `<tr>
                          <td class="mono"><strong>${esc(s.instrument)}</strong></td>
                          <td>${stateTag(s.asset_class)}</td>
                          <td class="mono">${esc(s.timeframe)}</td>
                          <td class="num">${fmtInt(s.bar_count || s.count)}</td>
                          <td class="mono">${esc(fmtTs(s.min_ts || s.from_ts))}</td>
                          <td class="mono">${esc(fmtTs(s.max_ts || s.to_ts))}</td>
                          <td><button class="btn sm" data-load-series="${esc(s.instrument)}" data-load-tf="${esc(s.timeframe)}">Chart ↗</button></td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Persisted Historical Series", "Sync Historical Data in Platform Control -> Data Source Manager.", "NO SAMPLE")
          }
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Live Stream Snapshot</h3></div>
        <div class="panel-body tight">
          ${
            latest.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>Instrument</th><th>Asset</th><th class="num">LTP</th><th class="num">OI</th><th>Status</th><th>Timestamp</th></tr></thead>
                  <tbody>
                    ${latest
                      .map(
                        (q) => `<tr>
                          <td class="mono">${esc(q.instrument)}</td>
                          <td>${stateTag(q.asset_class)}</td>
                          <td class="num">${fmtNum(q.last_price, 2)}</td>
                          <td class="num">${q.oi != null ? fmtInt(q.oi) : "—"}</td>
                          <td>${stateTag(md.is_stale ? "STALE" : "LIVE")}</td>
                          <td class="mono">${esc(fmtTs(q.timestamp, true))}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Active Live Ticks", "WebSocket quotes populate here once live feed connects.", "UNKNOWN")
          }
        </div>
      </section>
    </div>
  `;
}

function renderChartStudio(host, an, refreshFn) {
  const cat = state.data.historyCatalog || {};
  const series = Array.isArray(cat.series) ? cat.series : [];
  const uniqueInstruments = [...new Set([`${state.underlying}-SPOT`, an.futures_instrument, ...series.map((s) => s.instrument)].filter(Boolean))];
  const bars = Array.isArray(an.candles) ? an.candles : [];

  host.innerHTML = `
    <div class="stack-gap">
      <section class="panel">
        <div class="chart-toolbar">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <select class="sel" id="cs-inst-select" aria-label="Chart Instrument">
              <option value="">Auto (${esc(state.underlying)} ${esc(an.primary_asset || "SPOT")})</option>
              ${uniqueInstruments
                .slice(0, 60)
                .map((inst) => `<option value="${esc(inst)}" ${state.customInstrument === inst ? "selected" : ""}>${esc(inst)}</option>`)
                .join("")}
            </select>
            <div class="segmented">
              ${TIMEFRAMES.map((t) => `<button class="seg-btn ${state.tf === t ? "active" : ""}" data-chart-tf="${t}">${t}</button>`).join("")}
            </div>
            <button class="btn sm" id="cs-replay-toggle">${state.replayMode ? "REPLAY ON" : "LIVE / LATEST"}</button>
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
          </div>
        </div>

        <div class="chart-stage tall">
          <canvas id="cs-main-chart" class="chart-canvas"></canvas>
          <div class="chart-hud" id="cs-chart-hud">Loading…</div>
          <div class="chart-tooltip" id="cs-chart-tooltip"></div>
          <div class="chart-empty" id="cs-chart-empty">
            <strong data-empty-title>Awaiting Candles</strong>
            <p class="c-muted" data-empty-detail style="max-width:440px;font-size:12px;"></p>
          </div>
        </div>

        <div class="replay-bar" id="cs-replay-bar" style="${state.replayMode ? "" : "display:none;"}">
          <button class="btn sm" id="cs-replay-play">${state.replayPlaying ? "Pause" : "Play"}</button>
          <input type="range" id="cs-replay-slider" min="20" max="${Math.max(25, bars.length)}" value="${state.replayIndex > 0 ? state.replayIndex : bars.length}"/>
          <span class="mono c-muted" id="cs-replay-counter">Bar ${state.replayIndex > 0 ? state.replayIndex : bars.length}/${bars.length}</span>
        </div>
      </section>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Instrument</div><div class="kpi-val">${esc(an.instrument || "—")}</div><div class="kpi-note">Bars loaded: ${fmtInt(bars.length, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Dealing Range EQ</div><div class="kpi-val">${an.structure?.equilibrium != null ? fmtNum(an.structure.equilibrium, 2) : "—"}</div><div class="kpi-note">${esc(an.structure?.premium_discount || "UNKNOWN")} (${fmtNum(an.structure?.position_pct, 1)}%)</div></div>
        <div class="kpi-tile"><div class="kpi-label">Protected High / Low</div><div class="kpi-val">${fmtNum(an.structure?.latest_protected_high?.price)} / ${fmtNum(an.structure?.latest_protected_low?.price)}</div><div class="kpi-note">E12 structural invalidation anchors</div></div>
        <div class="kpi-tile"><div class="kpi-label">Data Mode</div><div class="kpi-val">${stateTag(an.freshness?.mode_tag || "UNKNOWN")}</div><div class="kpi-note">${esc(fmtTs(an.freshness?.history_as_of))}</div></div>
      </div>
    </div>
  `;

  renderMainChart("cs-main-chart", "cs-chart-empty", "cs-chart-tooltip", "cs-chart-hud");
  document.getElementById("cs-inst-select")?.addEventListener("change", (e) => {
    state.customInstrument = e.target.value;
    if (e.target.value.startsWith("NIFTY")) state.underlying = "NIFTY";
    else if (e.target.value.startsWith("BANKNIFTY")) state.underlying = "BANKNIFTY";
    refreshFn();
  });
}

function renderStructureLab(host, an) {
  const st = an.structure || {};
  const swings = Array.isArray(st.swings) ? [...st.swings].reverse() : [];
  const breaks = Array.isArray(st.breaks) ? [...st.breaks].reverse() : [];
  const fvgs = Array.isArray(st.fvg_zones) ? [...st.fvg_zones].reverse() : [];
  const obs = Array.isArray(st.ob_zones) ? [...st.ob_zones].reverse() : [];
  const overlaps = Array.isArray(st.overlapping_opposing_zones) ? st.overlapping_opposing_zones : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Dealing High / Low</div><div class="kpi-val">${fmtNum(st.deal_high)} / ${fmtNum(st.deal_low)}</div><div class="kpi-note">Range position ${fmtNum(st.position_pct, 1)}% (${esc(st.premium_discount || "—")})</div></div>
        <div class="kpi-tile"><div class="kpi-label">Protected High</div><div class="kpi-val">${st.latest_protected_high ? fmtNum(st.latest_protected_high.price) : "UNKNOWN"}</div><div class="kpi-note">${esc(fmtTs(st.latest_protected_high?.time))}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Protected Low</div><div class="kpi-val">${st.latest_protected_low ? fmtNum(st.latest_protected_low.price) : "UNKNOWN"}</div><div class="kpi-note">${esc(fmtTs(st.latest_protected_low?.time))}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Opposing Overlaps</div><div class="kpi-val">${fmtInt(overlaps.length, "0")}</div><div class="kpi-note">Contested FVG/OB zones</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">BOS &amp; CHoCH Structural Breaks</h3><span class="panel-sub">${breaks.length} events</span></div>
          <div class="panel-body tight">
            ${
              breaks.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Time</th><th>Event</th><th class="num">Break Price</th></tr></thead>
                    <tbody>
                      ${breaks
                        .slice(0, 14)
                        .map(
                          (b) => `<tr>
                            <td class="mono">${esc(fmtTs(b.time))}</td>
                            <td>${stateTag(b.event)}</td>
                            <td class="num">${fmtNum(b.price)}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Structural Breaks Detected", "Requires sufficient confirmed swing highs/lows.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Confirmed Swings (HH / HL / LH / LL)</h3><span class="panel-sub">${swings.length} pivots</span></div>
          <div class="panel-body tight">
            ${
              swings.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Time</th><th>Type</th><th class="num">Pivot Price</th></tr></thead>
                    <tbody>
                      ${swings
                        .slice(0, 14)
                        .map(
                          (s) => `<tr>
                            <td class="mono">${esc(fmtTs(s.time))}</td>
                            <td>${stateTag(s.type === "HH" || s.type === "HL" ? "BULLISH" : "BEARISH", s.type)}</td>
                            <td class="num">${fmtNum(s.price)}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Confirmed Swings", "Requires at least 2*swing_lookback+1 valid bars.", "NO SAMPLE")
            }
          </div>
        </section>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Fair Value Gaps (FVG) — Separated E13</h3></div>
          <div class="panel-body tight">
            ${
              fvgs.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Created</th><th>Direction</th><th class="num">Zone Range</th><th>Lifecycle</th></tr></thead>
                    <tbody>
                      ${fvgs
                        .map(
                          (z) => `<tr>
                            <td class="mono">${esc(fmtTs(z.created_at))}</td>
                            <td>${stateTag(z.direction)}</td>
                            <td class="num">${fmtNum(z.low)} – ${fmtNum(z.high)}</td>
                            <td>${stateTag(z.status)}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No FVG Zones", "No active or historical FVG imbalances in current window.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Order Blocks (OB) — Separated E13</h3></div>
          <div class="panel-body tight">
            ${
              obs.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Created</th><th>Direction</th><th class="num">Zone Range</th><th>Lifecycle</th></tr></thead>
                    <tbody>
                      ${obs
                        .map(
                          (z) => `<tr>
                            <td class="mono">${esc(fmtTs(z.created_at))}</td>
                            <td>${stateTag(z.direction)}</td>
                            <td class="num">${fmtNum(z.low)} – ${fmtNum(z.high)}</td>
                            <td>${stateTag(z.status)}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Order Blocks", "No active order blocks isolated in current bars.", "NO SAMPLE")
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderLiquidityIntel(host, an) {
  const st = an.structure || {};
  const levels = Array.isArray(st.liquidity_levels) ? [...st.liquidity_levels].reverse() : [];
  const sweeps = Array.isArray(st.sweeps) ? [...st.sweeps].reverse() : [];
  const scen = state.data.scenarios || {};
  const sweepLifecycles = Array.isArray(scen.sweep_lifecycles) ? [...scen.sweep_lifecycles].reverse() : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">EQH / EQL Clusters</div><div class="kpi-val">${fmtInt(levels.length, "0")}</div><div class="kpi-note">Tolerance calibrated pools</div></div>
        <div class="kpi-tile"><div class="kpi-label">Liquidity Sweeps</div><div class="kpi-val">${fmtInt(sweeps.length, "0")}</div><div class="kpi-note">BSL &amp; SSL interactions</div></div>
        <div class="kpi-tile"><div class="kpi-label">Sweep Lifecycles Tracked</div><div class="kpi-val">${fmtInt(sweepLifecycles.length, "0")}</div><div class="kpi-note">Reclaim vs Continuation resolution</div></div>
        <div class="kpi-tile"><div class="kpi-label">Day High / Day Low</div><div class="kpi-val">${fmtNum(st.opening_range?.day_high)} / ${fmtNum(st.opening_range?.day_low)}</div><div class="kpi-note">Intraday liquidity extremes</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Equal Highs (EQH) &amp; Equal Lows (EQL)</h3></div>
          <div class="panel-body tight">
            ${
              levels.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Type</th><th class="num">Price</th><th class="num">Touches</th><th>Status</th></tr></thead>
                    <tbody>
                      ${levels
                        .map(
                          (l) => `<tr>
                            <td>${stateTag(l.liquidity_type === "EQH" ? "BEARISH" : "BULLISH", l.liquidity_type)}</td>
                            <td class="num">${fmtNum(l.price)}</td>
                            <td class="num">${fmtInt(l.touches, "2")}</td>
                            <td>${stateTag(l.swept ? "SWEPT" : "INTACT")}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Equal High/Low Pools", "No EQH/EQL clusters detected within tolerance.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Sweep Events &amp; Follow-Through Lifecycles</h3></div>
          <div class="panel-body tight">
            ${
              sweepLifecycles.length || sweeps.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Time</th><th>Sweep / Direction</th><th class="num">Level</th><th>Outcome</th></tr></thead>
                    <tbody>
                      ${(sweepLifecycles.length ? sweepLifecycles : sweeps)
                        .map(
                          (sw) => `<tr>
                            <td class="mono">${esc(fmtTs(sw.swept_at || sw.time || sw.bar_start))}</td>
                            <td>${stateTag(sw.direction, sw.sweep_type || sw.event)}</td>
                            <td class="num">${fmtNum(sw.level_price ?? sw.level)}</td>
                            <td>${stateTag(sw.outcome_state || sw.status || "CANDIDATE")}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Sweep Events", "No BSL/SSL sweeps observed in current slice.", "NO SAMPLE")
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderFuturesPositioning(host, an) {
  const flow = an.futures_flow || {};
  const rec = state.data.reconciliation || an.reconciliation || {};
  const oiSeries = Array.isArray(flow.oi_series) ? flow.oi_series : [];
  const basisSeries = Array.isArray(flow.basis_series) ? flow.basis_series : [];
  const calSeries = Array.isArray(flow.calendar_spread_series) ? flow.calendar_spread_series : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Futures Contract</div><div class="kpi-val">${esc(an.futures_instrument || "UNKNOWN")}</div><div class="kpi-note">Status: ${stateTag(an.futures_contract_status || "UNKNOWN")} · Exp ${esc(an.futures_expiry || "—")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Spot vs Futures Basis</div><div class="kpi-val">${an.basis != null ? fmtSigned(an.basis, 2, " pts") : "UNKNOWN"}</div><div class="kpi-note">${esc(rec.reconciliation_reason || an.basis_status || "Reconciliation check")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Open Interest &amp; Regime</div><div class="kpi-val">${flow.oi != null ? fmtInt(flow.oi) : "UNKNOWN"}</div><div class="kpi-note">${stateTag(flow.oi_regime || "UNKNOWN")} (Δ ${flow.oi_delta != null ? fmtSigned(flow.oi_delta, 0) : "—"})</div></div>
        <div class="kpi-tile"><div class="kpi-label">Calendar Spread (Next - Near)</div><div class="kpi-val">${an.calendar_spread != null ? fmtSigned(an.calendar_spread, 2, " pts") : "UNKNOWN"}</div><div class="kpi-note">Next Fut LTP: ${an.next_futures_ltp != null ? fmtNum(an.next_futures_ltp) : "—"}</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Spot–Futures Basis History</h3><span class="panel-sub">${basisSeries.length} aligned bars</span></div>
          <div class="panel-body">
            ${
              basisSeries.length
                ? `<canvas id="fut-basis-chart" style="width:100%;height:170px;display:block;"></canvas>
                   <div class="tbl-wrap" style="margin-top:8px;"><table class="dt">
                    <thead><tr><th>Time</th><th class="num">Spot</th><th class="num">Future</th><th class="num">Basis</th></tr></thead>
                    <tbody>
                      ${basisSeries.slice(-8).reverse().map((b) => `<tr><td class="mono">${esc(fmtTs(b.time))}</td><td class="num">${fmtNum(b.spot)}</td><td class="num">${fmtNum(b.future)}</td><td class="num">${fmtSigned(b.basis, 2)}</td></tr>`).join("")}
                    </tbody>
                   </table></div>`
                : guardBox("No Time-Aligned Basis Series", "Requires synchronized Spot and Near Futures timestamps.", "NO SAMPLE")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Price Reconciliation &amp; Calendar Spread</h3></div>
          <div class="panel-body kv-list">
            <div class="kv-item"><span class="kv-k">Reconciliation Verdict</span><span class="kv-v">${stateTag(rec.reconciliation_status || rec.basis_status || "UNKNOWN")}</span></div>
            <div class="kv-item"><span class="kv-k">Spot LTP Ref</span><span class="kv-v">${fmtPrice(rec.spot_price ?? an.spot_ltp)}</span></div>
            <div class="kv-item"><span class="kv-k">Futures LTP Ref</span><span class="kv-v">${fmtPrice(rec.futures_price ?? an.futures_ltp)}</span></div>
            <div class="kv-item"><span class="kv-k">Timestamp Skew</span><span class="kv-v">${rec.skew_seconds != null ? `${rec.skew_seconds}s` : "—"}</span></div>
            <div class="kv-item"><span class="kv-k">Rollover Spread Samples</span><span class="kv-v">${fmtInt(calSeries.length, "0")}</span></div>
            <div class="kv-item"><span class="kv-k">OI Ticks Captured</span><span class="kv-v">${fmtInt(oiSeries.length, "0")}</span></div>
            <div style="margin-top:8px;font-size:11px;" class="c-muted">
              Note: OI buildup/unwinding describes contract changes only — institutional/retail identity is never fabricated from OI.
            </div>
          </div>
        </section>
      </div>
    </div>
  `;

  if (basisSeries.length) {
    renderEquityBarMini("fut-basis-chart", basisSeries, { field: "basis", color: "#42A5F5" });
  }
}

function renderOptionsIntel(host, an) {
  const opt = an.options || {};
  const risk = an.options_risk || {};
  const chain = Array.isArray(opt.chain) ? opt.chain : [];
  const valSum = risk.validation_summary || {};
  const mig = Array.isArray(opt.strike_migration) ? opt.strike_migration : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">ATM Strike (Spot Ref)</div><div class="kpi-val">${opt.atm_strike ? fmtInt(opt.atm_strike) : "UNKNOWN"}</div><div class="kpi-note">Spot LTP: ${fmtPrice(an.spot_ltp)}</div></div>
        <div class="kpi-tile"><div class="kpi-label">OI PCR / Vol PCR</div><div class="kpi-val">${opt.oi_pcr != null ? fmtNum(opt.oi_pcr, 2) : "UNKNOWN"} / ${opt.vol_pcr != null ? fmtNum(opt.vol_pcr, 2) : "—"}</div><div class="kpi-note">Max Pain: ${opt.max_pain_strike ? fmtInt(opt.max_pain_strike) : "UNKNOWN"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Max CE / Max PE Wall</div><div class="kpi-val">${opt.max_ce_oi_strike || "—"} / ${opt.max_pe_oi_strike || "—"}</div><div class="kpi-note">Expiry: ${esc(risk.expiry || "UNKNOWN")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Chain Health</div><div class="kpi-val">${stateTag(valSum.chain_quality || (chain.length ? "AVAILABLE" : "UNKNOWN"))}</div><div class="kpi-note">${esc(opt.spot_reference_note || "Spot-isolated strike lattice")}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">CE / PE Option Chain (${chain.length} Strikes)</h3><span class="panel-sub">Observed quotes, OI, IV &amp; Delta</span></div>
        <div class="panel-body tight">
          ${
            chain.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead>
                    <tr>
                      <th class="num">CE OI</th><th class="num">CE Vol</th><th class="num">CE IV</th><th class="num">CE Δ</th><th class="num">CE LTP</th>
                      <th style="text-align:center;">Strike</th>
                      <th class="num">PE LTP</th><th class="num">PE Δ</th><th class="num">PE IV</th><th class="num">PE Vol</th><th class="num">PE OI</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${chain
                      .map((r) => {
                        const isAtm = opt.atm_strike && r.strike === opt.atm_strike;
                        return `<tr style="${isAtm ? "background:rgba(66,165,245,0.12);" : ""}">
                          <td class="num">${r.ce_oi != null ? fmtInt(r.ce_oi) : "—"}</td>
                          <td class="num">${r.ce_vol != null ? fmtInt(r.ce_vol) : "—"}</td>
                          <td class="num">${r.ce_iv != null ? `${fmtNum(r.ce_iv, 1)}%` : "—"}</td>
                          <td class="num">${r.ce_delta != null ? fmtNum(r.ce_delta, 2) : "—"}</td>
                          <td class="num c-bull">${r.ce_ltp != null ? fmtNum(r.ce_ltp, 2) : "—"}</td>
                          <td class="mono" style="text-align:center;font-weight:700;">${fmtInt(r.strike)}${isAtm ? " · ATM" : ""}</td>
                          <td class="num c-bear">${r.pe_ltp != null ? fmtNum(r.pe_ltp, 2) : "—"}</td>
                          <td class="num">${r.pe_delta != null ? fmtNum(r.pe_delta, 2) : "—"}</td>
                          <td class="num">${r.pe_iv != null ? `${fmtNum(r.pe_iv, 1)}%` : "—"}</td>
                          <td class="num">${r.pe_vol != null ? fmtInt(r.pe_vol) : "—"}</td>
                          <td class="num">${r.pe_oi != null ? fmtInt(r.pe_oi) : "—"}</td>
                        </tr>`;
                      })
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("Awaiting Options Chain", "Start SmartAPI WebSocket or save credentials to populate live option strikes.", "NO SAMPLE")
          }
        </div>
      </section>

      ${
        mig.length
          ? `<section class="panel"><div class="panel-head"><h3 class="panel-title">Strike Migration Shifts</h3></div><div class="panel-body tight"><table class="dt">
              <thead><tr><th>Time</th><th>Side</th><th>Migration</th></tr></thead>
              <tbody>${mig.map((m) => `<tr><td class="mono">${esc(fmtTs(m.timestamp))}</td><td>${esc(m.side || "")}</td><td>${esc(m.detail || JSON.stringify(m))}</td></tr>`).join("")}</tbody>
            </table></div></section>`
          : ""
      }
    </div>
  `;
}

function renderGreeksVolatility(host, an, refreshFn) {
  const opt = an.options || {};
  const vol = an.volatility || {};
  const skew = Array.isArray(opt.volatility_skew_curve) ? opt.volatility_skew_curve : [];

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">ATM Implied Vol</div><div class="kpi-val">${vol.atm_iv != null ? `${fmtNum(vol.atm_iv, 2)}%` : "UNKNOWN"}</div><div class="kpi-note">IV Percentile: ${opt.iv_percentile != null ? `${fmtNum(opt.iv_percentile, 1)}%` : esc(opt.iv_percentile_status || "UNKNOWN")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Realized Vol (RV)</div><div class="kpi-val">${vol.realized_vol_pct != null ? `${fmtNum(vol.realized_vol_pct, 2)}%` : "UNKNOWN"}</div><div class="kpi-note">IV–RV Spread: ${vol.iv_rv_spread != null ? fmtSigned(vol.iv_rv_spread, 2, "%") : "UNKNOWN"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">ATR(20) / ATR Ratio</div><div class="kpi-val">${vol.atr != null ? fmtNum(vol.atr, 2) : "—"} / ${vol.atr_ratio != null ? `${fmtNum(vol.atr_ratio, 2)}x` : "—"}</div><div class="kpi-note">Regime: ${stateTag(vol.volatility_regime_state || "UNKNOWN")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Rho Exposure</div><div class="kpi-val">${stateTag("UNKNOWN")}</div><div class="kpi-note">${esc(opt.rho_status || "Not supplied by Angel One Greeks API")}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head">
          <div>
            <h3 class="panel-title">Observed Option Greeks &amp; Skew</h3>
            <span class="panel-sub">Observed Delta, Gamma, Theta, Vega &amp; IV · Rho explicitly UNKNOWN</span>
          </div>
          <button class="btn primary sm" id="btn-refresh-greeks">Refresh Greeks (Angel One POST)</button>
        </div>
        <div class="panel-body tight">
          ${
            skew.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th class="num">Strike</th><th class="num">CE IV%</th><th class="num">PE IV%</th><th class="num">Skew (PE - CE)</th><th class="num">CE Δ</th><th class="num">PE Δ</th><th class="num">CE θ</th><th class="num">PE θ</th></tr></thead>
                  <tbody>
                    ${skew
                      .map(
                        (s) => `<tr>
                          <td class="num"><strong>${fmtInt(s.strike)}</strong></td>
                          <td class="num">${s.ce_iv != null ? `${fmtNum(s.ce_iv, 2)}%` : "—"}</td>
                          <td class="num">${s.pe_iv != null ? `${fmtNum(s.pe_iv, 2)}%` : "—"}</td>
                          <td class="num">${s.ce_iv != null && s.pe_iv != null ? fmtSigned(s.pe_iv - s.ce_iv, 2, "%") : "—"}</td>
                          <td class="num">${s.ce_delta != null ? fmtNum(s.ce_delta, 3) : "—"}</td>
                          <td class="num">${s.pe_delta != null ? fmtNum(s.pe_delta, 3) : "—"}</td>
                          <td class="num">${s.ce_theta != null ? fmtNum(s.ce_theta, 2) : "—"}</td>
                          <td class="num">${s.pe_theta != null ? fmtNum(s.pe_theta, 2) : "—"}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("Greeks Not Populated Yet", "Click 'Refresh Greeks' when SmartAPI session is active to fetch observed Delta/Gamma/Theta/Vega/IV.", "UNKNOWN")
          }
        </div>
      </section>

      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Expected Daily Move</div><div class="kpi-val">${vol.expected_move_daily != null ? `±${fmtNum(vol.expected_move_daily, 1)} pts` : "UNKNOWN"}</div><div class="kpi-note">${vol.expected_move_pct != null ? `±${fmtNum(vol.expected_move_pct, 2)}%` : ""}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Expected Expiry Move</div><div class="kpi-val">${vol.expected_move_expiry != null ? `±${fmtNum(vol.expected_move_expiry, 1)} pts` : "UNKNOWN"}</div><div class="kpi-note">ATM Straddle / IV derived</div></div>
        <div class="kpi-tile"><div class="kpi-label">Gap Range Expansion</div><div class="kpi-val">${vol.gap_range_expansion != null ? fmtNum(vol.gap_range_expansion, 2) : "—"}</div><div class="kpi-note">Opening volatility ratio</div></div>
      </div>
    </div>
  `;

  document.getElementById("btn-refresh-greeks")?.addEventListener("click", async () => {
    try {
      await apiPost("/market-data/greeks/refresh?force=1");
      showToast("Angel One Option Greeks refreshed.");
      refreshFn();
    } catch (e) {
      showToast(e.message, true);
    }
  });
}

function renderOrderFlow(host, an) {
  const flow = an.futures_flow || {};
  const depth = flow.depth || null;
  const fp = Array.isArray(flow.footprint_proxy) ? flow.footprint_proxy : [];
  const res = flow.depth_resiliency || {};
  const imb = flow.depth_imbalance;

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Trade-Side Provenance</div><div class="kpi-val">${provenanceTag(flow.trade_side_method || "PROXY")}</div><div class="kpi-note">L3 true aggressor tick feed disclosed honestly</div></div>
        <div class="kpi-tile"><div class="kpi-label">CVD (${esc(flow.trade_side_method || "PROXY")})</div><div class="kpi-val">${flow.cvd != null ? fmtSigned(flow.cvd, 0) : "UNKNOWN"}</div><div class="kpi-note">Stacked Imbalance: ${stateTag(flow.stacked_imbalance?.status || "UNKNOWN")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Mode 3 Depth Imbalance</div><div class="kpi-val">${imb != null ? fmtSigned(imb * 100, 1, "%") : "UNKNOWN"}</div><div class="kpi-note">${depth ? "Observed 5-level DOM" : "Awaiting Mode 3 Snap Quote"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Depth Resiliency</div><div class="kpi-val">${stateTag(res.resiliency_state || "UNKNOWN")}</div><div class="kpi-note">Pull/Replenish ratio tracking</div></div>
      </div>

      <div class="grid-2">
        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">5-Level Order Book Depth (OBSERVED)</h3></div>
          <div class="panel-body tight">
            ${
              depth && (Array.isArray(depth.buy) || Array.isArray(depth.sell))
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th class="num">Bid Qty</th><th class="num">Bid Price</th><th class="num">Ask Price</th><th class="num">Ask Qty</th></tr></thead>
                    <tbody>
                      ${[0, 1, 2, 3, 4]
                        .map((i) => {
                          const b = (depth.buy || [])[i] || {};
                          const s = (depth.sell || [])[i] || {};
                          return `<tr>
                            <td class="num c-bull">${b.quantity != null ? fmtInt(b.quantity) : "—"}</td>
                            <td class="num c-bull">${b.price != null ? fmtNum(b.price) : "—"}</td>
                            <td class="num c-bear">${s.price != null ? fmtNum(s.price) : "—"}</td>
                            <td class="num c-bear">${s.quantity != null ? fmtInt(s.quantity) : "—"}</td>
                          </tr>`;
                        })
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("Mode 3 Depth Unavailable", "Spot indices do not emit Mode 3 depth; Futures Mode 3 snapshots populate here when streaming.", "UNKNOWN")
            }
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h3 class="panel-title">Footprint &amp; Delta Proxy Bars</h3>${provenanceTag(flow.trade_side_method || "PROXY")}</div>
          <div class="panel-body tight">
            ${
              fp.length
                ? `<div class="tbl-wrap"><table class="dt">
                    <thead><tr><th>Time</th><th class="num">Delta (Proxy)</th><th class="num">Volume</th><th class="num">CVD</th></tr></thead>
                    <tbody>
                      ${fp
                        .slice(-12)
                        .reverse()
                        .map(
                          (f) => `<tr>
                            <td class="mono">${esc(fmtTs(f.timestamp || f.time))}</td>
                            <td class="num ${(f.delta ?? 0) >= 0 ? "c-bull" : "c-bear"}">${fmtSigned(f.delta, 0)}</td>
                            <td class="num">${fmtInt(f.volume)}</td>
                            <td class="num">${fmtSigned(f.cvd, 0)}</td>
                          </tr>`
                        )
                        .join("")}
                    </tbody>
                  </table></div>`
                : guardBox("No Footprint Proxy Data", "Requires futures bars with non-zero volume.", "NO SAMPLE")
            }
          </div>
        </section>
      </div>
    </div>
  `;
}

function renderAuctionProfile(host, an) {
  const flow = an.futures_flow || {};
  const vp = flow.volume_profile || {};
  const bins = Array.isArray(vp.bins) ? vp.bins : [];
  const auc = an.structure?.auction_context || {};
  const orCtx = an.structure?.opening_range || {};
  const maxBinVol = bins.reduce((m, b) => Math.max(m, b.volume || 0), 1);

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">Point of Control (POC)</div><div class="kpi-val">${vp.poc != null ? fmtNum(vp.poc) : "UNKNOWN"}</div><div class="kpi-note">Developing POC: ${vp.developing_poc != null ? fmtNum(vp.developing_poc) : "—"}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Value Area (VAL – VAH)</div><div class="kpi-val">${vp.val != null ? fmtNum(vp.val) : "—"} – ${vp.vah != null ? fmtNum(vp.vah) : "—"}</div><div class="kpi-note">70% volume containment</div></div>
        <div class="kpi-tile"><div class="kpi-label">Auction State</div><div class="kpi-val">${stateTag(flow.auction_state || "UNKNOWN")}</div><div class="kpi-note">${esc(auc.failed_auction?.detail || "")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Initial Balance &amp; RVOL</div><div class="kpi-val">${fmtNum(auc.initial_balance?.ib_low)} – ${fmtNum(auc.initial_balance?.ib_high)}</div><div class="kpi-note">RVOL: ${vp.rvol != null ? `${fmtNum(vp.rvol, 2)}x` : "—"} | Gap: ${orCtx.gap_pct != null ? fmtSigned(orCtx.gap_pct, 2, "%") : "—"}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Volume Profile Distribution (HVN / LVN / Value Area)</h3>${provenanceTag("PROXY")}</div>
        <div class="panel-body tight">
          ${
            bins.length
              ? `<div class="kv-list">
                  ${bins
                    .slice()
                    .reverse()
                    .map((b) => {
                      const pct = Math.max(2, Math.round(((b.volume || 0) / maxBinVol) * 100));
                      const isPoc = vp.poc != null && b.price_low <= vp.poc && b.price_high >= vp.poc;
                      return `<div style="display:grid;grid-template-columns:130px 1fr 90px;align-items:center;gap:10px;padding:3px 0;">
                        <span class="mono" style="font-size:11px;color:${isPoc ? "var(--warn)" : "var(--text-secondary)"};">${fmtNum(b.price_low, 0)}–${fmtNum(b.price_high, 0)}${isPoc ? " POC" : ""}</span>
                        <div class="progress-track"><div class="${isPoc ? "progress-fill-warn" : "progress-fill-accent"}" style="width:${pct}%"></div></div>
                        <span class="mono" style="font-size:11px;text-align:right;">${fmtInt(b.volume)}</span>
                      </div>`;
                    })
                    .join("")}
                </div>`
              : guardBox("No Volume Profile Available", "Spot index bars carry zero volume; switch to Near Futures contract with volume.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;
}

function renderMtfAnalysis(host, an) {
  const mtf = Array.isArray(an.multi_timeframe) ? an.multi_timeframe : [];
  const dvi = an.daily_vs_intraday || {};

  host.innerHTML = `
    <div class="stack-gap">
      <div class="kpi-row">
        <div class="kpi-tile"><div class="kpi-label">MTF Matrix Timeframes</div><div class="kpi-val">${fmtInt(mtf.length, "0")}</div><div class="kpi-note">Independent per-TF evaluation</div></div>
        <div class="kpi-tile"><div class="kpi-label">Daily Context</div><div class="kpi-val">${stateTag(dvi.daily_trend || "UNKNOWN")}</div><div class="kpi-note">1D Bars: ${fmtInt(dvi.daily_bars_count, "0")}</div></div>
        <div class="kpi-tile"><div class="kpi-label">Intraday Context (${esc(state.tf)})</div><div class="kpi-val">${stateTag(dvi.intraday_trend || "UNKNOWN")}</div><div class="kpi-note">${esc(dvi.context_alignment || "")}</div></div>
      </div>

      <section class="panel">
        <div class="panel-head"><h3 class="panel-title">Multi-Timeframe Trend &amp; Structure Matrix</h3><span class="panel-sub">Includes HTF/LTF conflict disclosures</span></div>
        <div class="panel-body tight">
          ${
            mtf.length
              ? `<div class="tbl-wrap"><table class="dt">
                  <thead><tr><th>TF</th><th>Trend</th><th>Latest Swing</th><th>Latest Break</th><th class="num">Bars</th><th>Status / Provisional Note</th></tr></thead>
                  <tbody>
                    ${mtf
                      .map(
                        (r) => `<tr>
                          <td class="mono"><strong>${esc(r.timeframe)}</strong></td>
                          <td>${stateTag(r.trend || "UNKNOWN")}</td>
                          <td class="mono">${esc(r.latest_swing || "—")}</td>
                          <td>${r.latest_break ? stateTag(r.latest_break) : "—"}</td>
                          <td class="num">${fmtInt(r.bars_count, "0")}</td>
                          <td class="c-muted">${esc(r.provisional_note || r.status_reason || "Confirmed completed bars")}</td>
                        </tr>`
                      )
                      .join("")}
                  </tbody>
                </table></div>`
              : guardBox("No Multi-Timeframe Rows", "Evaluating 1M..1m requires synchronized historical bars.", "NO SAMPLE")
          }
        </div>
      </section>
    </div>
  `;
}
