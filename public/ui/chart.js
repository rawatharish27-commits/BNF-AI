import { state, esc, fmtNum, fmtTs } from "./core.js";

const chartInstances = new Map();

export function renderMainChart(canvasId, emptyId, tooltipId, hudId, options = {}) {
  const canvas = document.getElementById(canvasId);
  const emptyBox = document.getElementById(emptyId);
  const tooltip = document.getElementById(tooltipId);
  const hud = document.getElementById(hudId);
  if (!canvas) return;

  const an = state.data.analytics;
  const candlesResp = state.data.candles;
  const rawBars = Array.isArray(an?.candles) && an.candles.length
    ? an.candles
    : Array.isArray(candlesResp?.candles)
    ? candlesResp.candles
    : [];

  if (!rawBars.length) {
    if (emptyBox) {
      emptyBox.style.display = "flex";
      const title = emptyBox.querySelector("[data-empty-title]");
      const detail = emptyBox.querySelector("[data-empty-detail]");
      if (title) title.textContent = `Awaiting ${state.underlying} ${state.tf} verified bars`;
      if (detail) {
        detail.textContent =
          an?.analytics_missing_reason ||
          "No historical or live candles cached for this asset/timeframe. Sync History or switch instrument.";
      }
    }
    if (hud) hud.textContent = `${state.underlying} · ${state.tf} · NO BARS`;
    return;
  }

  if (emptyBox) emptyBox.style.display = "none";

  const maxBars = rawBars.length;
  const endIdx =
    state.replayMode && state.replayIndex >= 20 && state.replayIndex < maxBars
      ? state.replayIndex
      : maxBars;
  const visibleBars = rawBars.slice(Math.max(0, endIdx - 110), endIdx);

  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(320, Math.floor(rect.width));
  const h = Math.max(240, Math.floor(rect.height));
  canvas.width = w * dpr;
  canvas.height = h * dpr;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Canvas background
  ctx.fillStyle = "#090E15";
  ctx.fillRect(0, 0, w, h);

  const padL = 12;
  const padR = 64;
  const padT = 26;
  const padB = 26;
  const volH = Math.floor((h - padT - padB) * 0.18);
  const priceH = h - padT - padB - volH - 8;
  const plotW = w - padL - padR;

  let minP = Infinity;
  let maxP = -Infinity;
  let maxVol = 0;
  for (const b of visibleBars) {
    if (b.low < minP) minP = b.low;
    if (b.high > maxP) maxP = b.high;
    if ((b.volume || 0) > maxVol) maxVol = b.volume || 0;
  }
  const span = Math.max(1, maxP - minP);
  minP -= span * 0.06;
  maxP += span * 0.06;
  const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
  const stepX = plotW / Math.max(1, visibleBars.length);
  const candleW = Math.max(2, Math.min(11, stepX * 0.65));
  const xOf = (idx) => padL + idx * stepX + stepX / 2;

  // Gridlines & Price Axis
  ctx.strokeStyle = "rgba(35, 48, 68, 0.55)";
  ctx.lineWidth = 1;
  ctx.font = "10.5px 'JetBrains Mono', monospace";
  ctx.fillStyle = "#71829B";
  for (let i = 0; i <= 5; i++) {
    const y = padT + (priceH * i) / 5;
    const priceVal = maxP - ((maxP - minP) * i) / 5;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.fillText(priceVal.toFixed(1), w - padR + 6, y + 3);
  }

  // Time Axis ticks
  const timeEvery = Math.max(1, Math.floor(visibleBars.length / 6));
  for (let i = 0; i < visibleBars.length; i += timeEvery) {
    const ts = String(visibleBars[i].timestamp || "");
    const label = ts.includes("T") ? ts.slice(11, 16) : ts.slice(5, 16);
    ctx.fillText(label, Math.max(padL, xOf(i) - 14), h - 8);
  }

  const tsIndex = new Map();
  visibleBars.forEach((b, idx) => tsIndex.set(b.timestamp, idx));
  const markers = [];

  const struct = an?.structure || {};

  // PDH / PDL / Equilibrium overlays
  if (state.overlays.pdh_pdl) {
    const pdh = struct.opening_range?.day_high ?? null;
    const pdl = struct.opening_range?.day_low ?? null;
    const eq = struct.equilibrium ?? null;
    const lines = [
      { label: "DAY HIGH", price: pdh, color: "rgba(66,165,245,0.65)", dash: [4, 4] },
      { label: "EQ 50%", price: eq, color: "rgba(232,184,74,0.55)", dash: [2, 3] },
      { label: "DAY LOW", price: pdl, color: "rgba(66,165,245,0.65)", dash: [4, 4] },
    ];
    for (const ln of lines) {
      if (ln.price != null && ln.price >= minP && ln.price <= maxP) {
        const y = yOf(ln.price);
        ctx.save();
        ctx.setLineDash(ln.dash);
        ctx.strokeStyle = ln.color;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = ln.color;
        ctx.fillText(`${ln.label} ${ln.price.toFixed(1)}`, padL + 4, y - 3);
      }
    }
  }

  const cursorMs = visibleBars.length ? Date.parse(visibleBars[visibleBars.length - 1].timestamp) : Infinity;

  // Separated FVG zones
  if (state.overlays.fvg && Array.isArray(struct.fvg_zones)) {
    for (const z of struct.fvg_zones) {
      if (z.status === "INVALIDATED") continue;
      const zMs = Date.parse(z.created_at || "");
      if (state.replayMode && Number.isFinite(zMs) && zMs > cursorMs) continue;
      const idx = tsIndex.get(z.created_at);
      if (idx === undefined) continue;
      const x1 = padL + idx * stepX;
      const yTop = yOf(Math.min(maxP, z.high));
      const yBot = yOf(Math.max(minP, z.low));
      const isBull = String(z.direction || "").includes("BULL");
      ctx.fillStyle = isBull ? "rgba(24, 197, 139, 0.14)" : "rgba(240, 82, 97, 0.14)";
      ctx.strokeStyle = isBull ? "rgba(24, 197, 139, 0.48)" : "rgba(240, 82, 97, 0.48)";
      ctx.fillRect(x1, yTop, Math.max(24, w - padR - x1), Math.max(3, yBot - yTop));
      ctx.strokeRect(x1, yTop, Math.max(24, w - padR - x1), Math.max(3, yBot - yTop));
      ctx.fillStyle = isBull ? "#18C58B" : "#F05261";
      ctx.fillText(`FVG`, x1 + 4, yTop + 10);
      markers.push({
        x: x1 + 12,
        y: (yTop + yBot) / 2,
        label: `${z.zone_type || "FVG"} (${z.direction})`,
        timestamp: z.created_at,
        source: "DERIVED · E13",
        detail: `${fmtNum(z.low)}–${fmtNum(z.high)} · ${z.status}`,
      });
    }
  }

  // Separated Order Block zones
  if (state.overlays.ob && Array.isArray(struct.ob_zones)) {
    for (const z of struct.ob_zones) {
      if (z.status === "INVALIDATED") continue;
      const zMs = Date.parse(z.created_at || "");
      if (state.replayMode && Number.isFinite(zMs) && zMs > cursorMs) continue;
      const idx = tsIndex.get(z.created_at);
      if (idx === undefined) continue;
      const x1 = padL + idx * stepX;
      const yTop = yOf(Math.min(maxP, z.high));
      const yBot = yOf(Math.max(minP, z.low));
      const isBull = String(z.direction || "").includes("BULL");
      ctx.fillStyle = isBull ? "rgba(66, 165, 245, 0.13)" : "rgba(232, 184, 74, 0.13)";
      ctx.strokeStyle = isBull ? "rgba(66, 165, 245, 0.55)" : "rgba(232, 184, 74, 0.55)";
      ctx.fillRect(x1, yTop, Math.max(24, w - padR - x1), Math.max(3, yBot - yTop));
      ctx.strokeRect(x1, yTop, Math.max(24, w - padR - x1), Math.max(3, yBot - yTop));
      ctx.fillStyle = isBull ? "#42A5F5" : "#E8B84A";
      ctx.fillText(`OB`, x1 + 4, yBot - 3);
      markers.push({
        x: x1 + 12,
        y: (yTop + yBot) / 2,
        label: `${z.zone_type || "OB"} (${z.direction})`,
        timestamp: z.created_at,
        source: "DERIVED · E13",
        detail: `${fmtNum(z.low)}–${fmtNum(z.high)} · ${z.status}`,
      });
    }
  }

  // Liquidity Levels (EQH / EQL) & Sweeps
  if (state.overlays.liquidity) {
    if (Array.isArray(struct.liquidity_levels)) {
      for (const lvl of struct.liquidity_levels.slice(-10)) {
        if (lvl.price < minP || lvl.price > maxP) continue;
        const y = yOf(lvl.price);
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = lvl.liquidity_type === "EQH" ? "rgba(240,82,97,0.45)" : "rgba(24,197,139,0.45)";
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(w - padR, y);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (Array.isArray(struct.sweeps)) {
      for (const sw of struct.sweeps) {
        const idx = tsIndex.get(sw.time || sw.bar_start);
        if (idx === undefined) continue;
        const x = xOf(idx);
        const y = yOf(sw.level ?? visibleBars[idx].close);
        const isBull = sw.direction === "BULLISH";
        ctx.fillStyle = isBull ? "#18C58B" : "#F05261";
        ctx.fillRect(x - 12, isBull ? y + 6 : y - 16, 28, 12);
        ctx.fillStyle = "#081018";
        ctx.font = "bold 9px 'JetBrains Mono', monospace";
        ctx.fillText(isBull ? "SSL" : "BSL", x - 9, isBull ? y + 15 : y - 7);
        ctx.font = "10.5px 'JetBrains Mono', monospace";
        markers.push({
          x,
          y,
          label: `${sw.event || "SWEEP"}`,
          timestamp: sw.time || sw.bar_start,
          source: "DERIVED · E11",
          detail: `Level ${fmtNum(sw.level)} · ${sw.direction}`,
        });
      }
    }
  }

  // Candlesticks + Volume
  const volTop = padT + priceH + 8;
  visibleBars.forEach((b, i) => {
    const x = xOf(i);
    const bull = b.close >= b.open;
    const color = bull ? "#18C58B" : "#F05261";
    const yH = yOf(b.high);
    const yL = yOf(b.low);
    const yO = yOf(b.open);
    const yC = yOf(b.close);

    // Wick
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, yH);
    ctx.lineTo(x, yL);
    ctx.stroke();

    // Body
    const bodyTop = Math.min(yO, yC);
    const bodyH = Math.max(1.5, Math.abs(yC - yO));
    ctx.fillStyle = color;
    ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);

    // Volume histogram
    if (maxVol > 0 && (b.volume || 0) > 0) {
      const vh = ((b.volume || 0) / maxVol) * volH;
      ctx.fillStyle = bull ? "rgba(24, 197, 139, 0.36)" : "rgba(240, 82, 97, 0.36)";
      ctx.fillRect(x - candleW / 2, volTop + (volH - vh), candleW, vh);
    }
  });

  // BOS & CHoCH Structural Markers
  if (Array.isArray(struct.breaks)) {
    for (const br of struct.breaks) {
      const ev = String(br.event || "");
      const isChoch = ev.includes("CHOCH");
      const isBos = ev.includes("BOS");
      if ((isChoch && !state.overlays.choch) || (isBos && !state.overlays.bos)) continue;
      const idx = tsIndex.get(br.time);
      if (idx === undefined) continue;
      const x = xOf(idx);
      const y = yOf(br.price);
      const isBull = ev.includes("BULL");
      const bg = isBull ? "#18C58B" : "#F05261";
      ctx.strokeStyle = bg;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(Math.max(padL, x - stepX * 5), y);
      ctx.lineTo(x, y);
      ctx.stroke();
      ctx.fillStyle = bg;
      const tagText = isChoch ? "CHoCH" : "BOS";
      ctx.fillRect(x - 18, isBull ? y - 18 : y + 4, 38, 13);
      ctx.fillStyle = "#081018";
      ctx.font = "bold 9px 'JetBrains Mono', monospace";
      ctx.fillText(tagText, x - 14, isBull ? y - 9 : y + 13);
      ctx.font = "10.5px 'JetBrains Mono', monospace";
      markers.push({
        x,
        y,
        label: ev.replace(/_/g, " "),
        timestamp: br.time,
        source: "DERIVED · E12",
        detail: `Break @ ${fmtNum(br.price)}`,
      });
    }
  }

  // Last price marker
  const lastBar = visibleBars[visibleBars.length - 1];
  if (lastBar) {
    const yLast = yOf(lastBar.close);
    ctx.fillStyle = lastBar.close >= lastBar.open ? "#18C58B" : "#F05261";
    ctx.fillRect(w - padR + 2, yLast - 8, padR - 4, 16);
    ctx.fillStyle = "#081018";
    ctx.font = "bold 10px 'JetBrains Mono', monospace";
    ctx.fillText(lastBar.close.toFixed(1), w - padR + 6, yLast + 3);
  }

  if (hud && lastBar) {
    const srcLabel = an?.primary_asset || candlesResp?.asset_class || "SPOT";
    const modeLabel = state.replayMode ? `REPLAY ${visibleBars.length}/${maxBars}` : "LATEST";
    hud.textContent = `${an?.instrument || state.underlying} · ${state.tf} · ${srcLabel} · ${modeLabel} · O ${fmtNum(lastBar.open)} H ${fmtNum(lastBar.high)} L ${fmtNum(lastBar.low)} C ${fmtNum(lastBar.close)}`;
  }

  chartInstances.set(canvasId, { visibleBars, markers, padL, padR, padT, priceH, stepX, minP, maxP, w, h, tooltip, canvas });

  if (!canvas.dataset.wired) {
    canvas.dataset.wired = "1";
    canvas.addEventListener("mousemove", (evt) => {
      const info = chartInstances.get(canvasId);
      if (!info || !info.tooltip) return;
      const r = canvas.getBoundingClientRect();
      const mx = evt.clientX - r.left;
      const my = evt.clientY - r.top;
      const idx = Math.floor((mx - info.padL) / info.stepX);
      if (idx < 0 || idx >= info.visibleBars.length || mx > info.w - info.padR) {
        info.tooltip.style.display = "none";
        return;
      }
      const b = info.visibleBars[idx];
      let nearMarker = null;
      let bestDist = 22;
      for (const m of info.markers) {
        const d = Math.hypot(m.x - mx, m.y - my);
        if (d < bestDist) {
          bestDist = d;
          nearMarker = m;
        }
      }
      let html = `<div style="color:var(--accent);font-weight:700;margin-bottom:3px;">${esc(fmtTs(b.timestamp, true))}</div>`;
      html += `<div>O: ${fmtNum(b.open)} &nbsp; H: ${fmtNum(b.high)}</div>`;
      html += `<div>L: ${fmtNum(b.low)} &nbsp; C: ${fmtNum(b.close)}</div>`;
      html += `<div class="c-muted">Vol: ${b.volume ? Math.round(b.volume).toLocaleString("en-IN") : "NOT_SUPPORTED/0"} · ${esc(an?.primary_asset || "SPOT")}</div>`;
      if (nearMarker) {
        html += `<div style="margin-top:5px;padding-top:4px;border-top:1px solid var(--border);color:var(--warn);">
          <strong>${esc(nearMarker.label)}</strong><br/>
          <span>${esc(nearMarker.detail)}</span><br/>
          <span class="c-muted">Source: ${esc(nearMarker.source)}</span>
        </div>`;
      }
      info.tooltip.innerHTML = html;
      info.tooltip.style.display = "block";
      const tx = Math.min(info.w - 220, Math.max(8, mx + 12));
      const ty = Math.min(info.h - 115, Math.max(8, my - 20));
      info.tooltip.style.left = `${tx}px`;
      info.tooltip.style.top = `${ty}px`;
    });
    canvas.addEventListener("mouseleave", () => {
      const info = chartInstances.get(canvasId);
      if (info?.tooltip) info.tooltip.style.display = "none";
    });
  }
}

export function renderEquityBarMini(canvasId, series, opts = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas || !Array.isArray(series) || !series.length) return;
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(240, Math.floor(rect.width || 480));
  const h = Math.max(120, Math.floor(rect.height || 160));
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#090E15";
  ctx.fillRect(0, 0, w, h);

  const vals = series.map((d) => Number(typeof d === "number" ? d : d[opts.field || "value"] ?? 0));
  let minV = Math.min(0, ...vals);
  let maxV = Math.max(1, ...vals);
  if (minV === maxV) maxV = minV + 1;

  const pad = 16;
  const pw = w - pad * 2;
  const ph = h - pad * 2;
  const yOf = (v) => pad + ((maxV - v) / (maxV - minV)) * ph;

  ctx.strokeStyle = "rgba(35,48,68,0.6)";
  ctx.beginPath();
  ctx.moveTo(pad, yOf(0));
  ctx.lineTo(w - pad, yOf(0));
  ctx.stroke();

  ctx.strokeStyle = opts.color || "#42A5F5";
  ctx.lineWidth = 2;
  ctx.beginPath();
  vals.forEach((v, i) => {
    const x = pad + (i / Math.max(1, vals.length - 1)) * pw;
    const y = yOf(v);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}
