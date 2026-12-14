from fastapi.responses import HTMLResponse

HTML = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0b1018"><meta name="description" content="BNF market structure and evidence research dashboard">
<title>BNF | Research Terminal</title>
<style>
:root{color-scheme:dark;--bg:#0b1018;--panel:#111a25;--panel-hi:#151f2c;--line:#253243;--text:#eaf0f6;--muted:#91a0b2;--subtle:#66788c;--mint:#63d8b2;--blue:#8ebdff;--gold:#e8bc69;--red:#ed8585;--radius:14px}
*{box-sizing:border-box}html{scroll-behavior:smooth;scroll-padding-top:82px}body{margin:0;background:radial-gradient(ellipse at 80% -20%,#193148 0,transparent 36%),var(--bg);color:var(--text);font:14px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:inherit;text-decoration:none}button,select{font:inherit;color:inherit}.app{min-height:100vh;display:grid;grid-template-columns:224px minmax(0,1fr)}
.sidebar{position:sticky;top:0;height:100vh;padding:23px 15px 18px;border-right:1px solid var(--line);background:#0d141e;display:flex;flex-direction:column;z-index:6}
.brand{display:flex;align-items:center;gap:11px;padding:0 10px 24px;font-weight:720;letter-spacing:.01em}.brand-mark{width:35px;height:35px;border-radius:11px;display:grid;place-items:center;background:linear-gradient(145deg,#244c43,#18372f);color:var(--mint);font-size:12px;letter-spacing:.04em}.brand-copy small{display:block;color:var(--muted);font-size:10px;font-weight:500;letter-spacing:.08em;text-transform:uppercase}
.nav-label{padding:10px 11px 6px;color:var(--subtle);font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}.nav{display:grid;gap:4px}.nav a{display:flex;align-items:center;gap:10px;padding:9px 11px;border:1px solid transparent;border-radius:9px;color:#a8b5c4;font-size:12px;transition:background .15s,color .15s}.nav a:hover,.nav a:focus-visible,.nav a.active{background:#172331;border-color:#26394c;color:var(--text)}.nav-icon{width:18px;text-align:center;color:var(--blue);font-size:14px}
.sidebar-bottom{margin-top:auto;padding:13px 10px 0;border-top:1px solid var(--line);color:var(--muted);font-size:11px}.sidebar-bottom strong{display:block;color:var(--text);font-size:11px;margin-bottom:3px}
.workspace{min-width:0}.topbar{height:62px;position:sticky;top:0;z-index:5;display:flex;justify-content:space-between;align-items:center;gap:15px;padding:0 30px;border-bottom:1px solid var(--line);background:#0b1018eF;backdrop-filter:blur(16px)}.crumb{color:var(--muted);font-size:12px}.top-actions{display:flex;align-items:center;gap:10px}
.live-chip{display:inline-flex;align-items:center;gap:8px;border:1px solid #554630;border-radius:999px;background:#282116;padding:6px 10px;color:var(--gold);font-size:11px;font-weight:700;letter-spacing:.03em;white-space:nowrap}.live-chip.connected{border-color:#285343;background:#14291f;color:var(--mint)}.live-chip.error{border-color:#62373a;background:#2d1b20;color:var(--red)}.led{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 10px currentColor}
.button{border:1px solid #34455a;background:#172331;border-radius:9px;padding:7px 12px;font-size:11px;font-weight:650;cursor:pointer}.button:hover{background:#203148}.button:disabled{opacity:.55;cursor:wait}
main{max-width:1520px;margin:0 auto;padding:27px 30px 38px}.hero{display:flex;justify-content:space-between;align-items:flex-end;gap:22px;margin-bottom:20px}.eyebrow{color:var(--mint);font-size:10px;font-weight:750;letter-spacing:.15em;text-transform:uppercase}.hero h1{margin:6px 0;font-size:clamp(26px,3vw,34px);line-height:1.13;letter-spacing:-.045em}.hero p{max-width:690px;margin:0;color:var(--muted);font-size:12px}.hero-meta{text-align:right;color:var(--muted);font-size:11px;white-space:nowrap}
.feed-banner{display:flex;align-items:flex-start;gap:12px;margin:0 0 19px;padding:12px 14px;border:1px solid #50452f;border-radius:11px;background:linear-gradient(100deg,#262218,#191c21);color:#c6b992;font-size:11px}.feed-banner.connected{border-color:#285343;background:linear-gradient(100deg,#14291f,#111c1b);color:#a7dbc8}.feed-banner.error{border-color:#62373a;background:linear-gradient(100deg,#2d1b20,#20171c);color:#e2a8a8}.feed-banner strong{color:var(--text)}.feed-banner .banner-copy{min-width:0}.feed-banner p{margin:2px 0 0}.banner-led{flex:0 0 8px;width:8px;height:8px;margin:5px 0 0;border-radius:50%;background:var(--gold)}.feed-banner.connected .banner-led{background:var(--mint)}.feed-banner.error .banner-led{background:var(--red)}
.section{margin:26px 0}.section-head{display:flex;justify-content:space-between;align-items:baseline;gap:14px;margin-bottom:11px}.section-title{margin:0;font-size:14px;font-weight:700;letter-spacing:-.015em}.section-subtitle{color:var(--muted);font-size:10px}
.grid{display:grid;gap:11px}.metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.two{grid-template-columns:repeat(2,minmax(0,1fr))}.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.card{min-width:0;border:1px solid var(--line);border-radius:var(--radius);background:linear-gradient(145deg,#131d29,#101720);padding:15px;box-shadow:0 7px 22px #00000014}.metric{position:relative;overflow:hidden}.metric:after{content:"";position:absolute;right:-20px;top:-35px;width:90px;height:90px;border-radius:50%;background:#76d8bb08}.metric-label{color:var(--muted);font-size:10px;font-weight:600;letter-spacing:.03em}.metric-value{margin-top:7px;font-size:24px;line-height:1.1;font-weight:730;letter-spacing:-.045em;font-variant-numeric:tabular-nums}.metric-note{margin-top:5px;color:var(--subtle);font-size:10px;overflow-wrap:anywhere}
.panel-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px}.panel-title{margin:0;font-size:12px;font-weight:700}.panel-kicker{color:var(--subtle);font-size:9px;font-weight:650;letter-spacing:.1em;text-transform:uppercase}
.rows{display:grid}.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;padding:9px 0;border-top:1px solid #202c3a;font-size:11px}.row:first-child{padding-top:0;border-top:0}.row-main{min-width:0}.row-title{font-weight:620;overflow-wrap:anywhere}.row-sub{margin-top:2px;color:var(--muted);font-size:10px;overflow-wrap:anywhere}.row-value{text-align:right;color:#cbd6e2;font-size:10px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.empty{padding:13px 0;color:var(--muted);font-size:11px}.tag{display:inline-flex;align-items:center;border:1px solid #31445a;border-radius:999px;background:#182636;padding:2px 7px;color:var(--blue);font-size:9px;font-weight:700;white-space:nowrap}.tag.good{border-color:#285343;background:#14291f;color:var(--mint)}.tag.warn{border-color:#554630;background:#282116;color:var(--gold)}.tag.bad{border-color:#62373a;background:#2d1b20;color:var(--red)}
.auction-meta{display:flex;justify-content:space-between;gap:10px;margin:0 0 12px;color:var(--muted);font-size:10px}.profile{height:102px;display:flex;align-items:flex-end;gap:3px;padding:0 2px 2px;border-bottom:1px solid #304052}.profile-bar{flex:1;min-width:3px;border-radius:3px 3px 0 0;background:linear-gradient(180deg,#74cdb0,#376f65);opacity:.78}.profile-bar.poc{background:linear-gradient(180deg,#f0c66f,#a67534);opacity:1}.profile-foot{display:flex;justify-content:space-between;margin-top:6px;color:var(--subtle);font-size:9px}.note{margin-top:11px;color:var(--muted);font-size:10px}
.scroll{overflow:auto;border:1px solid var(--line);border-radius:11px}table{width:100%;border-collapse:collapse;font-size:10px}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #202c3a;vertical-align:top}th{position:sticky;top:0;background:#141e2a;color:var(--muted);font-size:9px;font-weight:700;letter-spacing:.03em;white-space:nowrap}tr:last-child td{border-bottom:0}.engine-name{min-width:150px}.engine-detail{min-width:210px;color:#bbc8d6}.status-text{font-size:9px;font-weight:750;letter-spacing:.035em;white-space:nowrap}.pass{color:var(--mint)}.partial{color:var(--gold)}.bad{color:var(--red)}.neutral{color:var(--blue)}
.engine-tools{display:flex;align-items:center;gap:9px}.select{border:1px solid #33445a;border-radius:8px;background:#121b26;padding:6px 9px;color:var(--muted);font-size:10px}
.coverage{display:flex;flex-wrap:wrap;gap:6px}.coverage .tag{font-weight:600}.footnote{border-top:1px solid var(--line);padding-top:12px;color:var(--muted);font-size:10px}
@media(max-width:1050px){.app{grid-template-columns:190px minmax(0,1fr)}.sidebar{padding-left:10px;padding-right:10px}.topbar{padding:0 22px}main{padding:23px 22px 34px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.three{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){html{scroll-padding-top:112px}.app{display:block}.sidebar{position:sticky;top:0;width:100%;height:auto;padding:8px 12px;border-right:0;border-bottom:1px solid var(--line);background:#0d141ef5}.brand{padding:0 3px 8px}.brand-mark{width:30px;height:30px;border-radius:9px}.brand-copy small{display:none}.nav-label,.sidebar-bottom{display:none}.nav{display:flex;gap:5px;overflow-x:auto;padding-bottom:1px;scrollbar-width:none}.nav::-webkit-scrollbar{display:none}.nav a{flex:0 0 auto;padding:6px 9px;font-size:10px}.nav-icon{width:auto}.workspace{min-width:0}.topbar{height:50px;padding:0 14px}.crumb{font-size:10px}.live-chip{font-size:9px;padding:5px 7px}.button{padding:6px 9px;font-size:10px}main{padding:20px 13px 30px}.hero{display:block;margin-bottom:15px}.hero h1{font-size:27px}.hero p{font-size:11px}.hero-meta{margin-top:9px;text-align:left}.section{margin:21px 0}.section-head{align-items:flex-start;flex-direction:column;gap:3px}.metrics{gap:8px}.two,.three{grid-template-columns:1fr}.card{padding:13px;border-radius:12px}.metric-value{font-size:22px}.profile{height:86px}table{min-width:570px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}
</style></head><body>
<div class="app">
<aside class="sidebar">
 <a class="brand" href="#overview"><span class="brand-mark">BNF</span><span class="brand-copy">Research Terminal<small>Evidence-led market context</small></span></a>
 <div class="nav-label">Workspace</div>
 <nav class="nav" aria-label="Dashboard sections">
  <a class="active" href="#overview"><span class="nav-icon">⌂</span>Overview</a>
  <a href="#strategy"><span class="nav-icon">◈</span>Core strategy</a>
  <a href="#context"><span class="nav-icon">▦</span>Market context</a>
  <a href="#engines"><span class="nav-icon">⌘</span>Engine health</a>
  <a href="#activity"><span class="nav-icon">≋</span>Event ledger</a>
 </nav>
 <div class="sidebar-bottom"><strong>Research mode</strong>Local · read-only · no order execution</div>
</aside>
<div class="workspace">
<header class="topbar"><div class="crumb">BNF / <strong>Market research</strong></div><div class="top-actions"><span class="live-chip" id="live-chip"><span class="led"></span><span id="live-label">Checking Angel One</span></span><button class="button" id="refresh" type="button">Refresh data</button></div></header>
<main>
<section class="hero" id="overview">
 <div><div class="eyebrow">Bank Nifty · Research workspace</div><h1>Market structure, with evidence.</h1><p>Liquidity references, sweep observations, confirmed structure, price zones, auction context and source coverage from the project's existing research engines.</p></div>
 <div class="hero-meta" id="updated">Waiting for first refresh</div>
</section>
<div class="feed-banner" id="feed-banner" role="status"><span class="banner-led"></span><div class="banner-copy"><strong id="feed-title">Checking market-data connection</strong><p id="feed-detail">Angel One stream and analysis status will appear here.</p></div></div>
<section class="grid metrics" aria-label="Workspace overview">
 <article class="card metric"><div class="metric-label">Angel One feed</div><div class="metric-value" id="metric-feed">—</div><div class="metric-note" id="metric-feed-note">Read-only market data</div></article>
 <article class="card metric"><div class="metric-label">Source records</div><div class="metric-value" id="metric-records">—</div><div class="metric-note" id="metric-records-note">Stored by the research pipeline</div></article>
 <article class="card metric"><div class="metric-label">Research events</div><div class="metric-value" id="metric-events">—</div><div class="metric-note">Append-only event ledger</div></article>
 <article class="card metric"><div class="metric-label">Engines passing</div><div class="metric-value" id="metric-engines">—</div><div class="metric-note" id="metric-engine-note">27 registered engine slots</div></article>
</section>
<section class="section" id="strategy">
 <div class="section-head"><h2 class="section-title">Core strategy flow</h2><span class="section-subtitle" id="research-state">Loading persisted pipeline outputs…</span></div>
 <div class="grid two">
  <article class="card"><div class="panel-head"><h3 class="panel-title">01 / Liquidity references</h3><span class="panel-kicker">EQH · EQL · PDH · PDL</span></div><div class="rows" id="liquidity-rows"><div class="empty">Loading…</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">02 / Sweep interactions</h3><span class="panel-kicker">OHLC observations</span></div><div class="rows" id="sweep-rows"><div class="empty">Loading…</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">03 / Market structure</h3><span class="panel-kicker">Confirmed pivots · retrospective labels</span></div><div class="rows" id="structure-rows"><div class="empty">Loading…</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">04 / Fair-value gaps & order blocks</h3><span class="panel-kicker">Zone lifecycle</span></div><div class="rows" id="zone-rows"><div class="empty">Loading…</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">05 / Displacement & volatility</h3><span class="panel-kicker">Range expansion · rolling range</span></div><div class="rows" id="volatility-rows"><div class="empty">Loading…</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">06 / Auction profile</h3><span class="panel-kicker">Bar-close volume proxy</span></div><div id="auction-panel"><div class="empty">Loading…</div></div></article>
 </div>
</section>
<section class="section" id="context">
 <div class="section-head"><h2 class="section-title">Cross-market & session context</h2><span class="section-subtitle">Optional streams remain unavailable until their source data is supplied.</span></div>
 <div class="grid three">
  <article class="card"><div class="panel-head"><h3 class="panel-title">Opening range</h3><span class="tag" id="opening-status">—</span></div><div class="rows" id="opening-rows"><div class="empty">No opening-range export.</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">Futures microstructure</h3><span class="panel-kicker">Spread · displayed size</span></div><div class="rows" id="microstructure-rows"><div class="empty">No quote observations.</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">Futures positioning</h3><span class="panel-kicker">Supplied OI · volume</span></div><div class="rows" id="positioning-rows"><div class="empty">No positioning records.</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">Options context</h3><span class="panel-kicker">Supplied contracts only</span></div><div class="rows" id="options-rows"><div class="empty">No options records.</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">Spot / futures basis</h3><span class="panel-kicker">Explicit mapping required</span></div><div class="rows" id="basis-rows"><div class="empty">No aligned basis observations.</div></div></article>
  <article class="card"><div class="panel-head"><h3 class="panel-title">Evidence & data quality</h3><span class="tag" id="quality-badge">—</span></div><div class="rows" id="quality-rows"><div class="empty">Loading quality report…</div></div></article>
 </div>
</section>
<section class="section" id="engines">
 <div class="section-head"><div><h2 class="section-title">Engine readiness</h2><span class="section-subtitle" id="engine-total">Loading registered engines…</span></div><div class="engine-tools"><label class="section-subtitle" for="engine-filter">Filter</label><select class="select" id="engine-filter"><option value="ALL">All statuses</option><option>PASS</option><option>PARTIAL</option><option>NOT_CONFIGURED</option><option>NOT_RUN</option><option>FAILED</option></select></div></div>
 <div class="grid metrics" id="engine-counts"></div><div class="scroll"><table><thead><tr><th>ID</th><th>Engine</th><th>Status</th><th>Reason / limitation</th></tr></thead><tbody id="engine-rows"><tr><td colspan="4">Loading…</td></tr></tbody></table></div>
</section>
<section class="section" id="activity">
 <div class="section-head"><h2 class="section-title">Latest research events</h2><span class="section-subtitle">Source-linked, descriptive observations</span></div>
 <article class="card"><div class="rows" id="event-rows"><div class="empty">Loading event ledger…</div></div></article>
</section>
<section class="section"><div class="section-head"><h2 class="section-title">Input coverage</h2><span class="section-subtitle">Coverage reflects supplied records, not inferred fields.</span></div><div class="coverage" id="coverage"><span class="empty">Loading…</span></div></section>
<div class="footnote">Descriptive and historical research only. No buy/sell signals, profitability claims, participant identity inference, or broker order execution. Missing inputs remain unknown.</div>
</main></div></div>
<script>
const numberFormat=new Intl.NumberFormat();
let engineData=[];
function esc(value){return String(value??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function rowsFor(value,key){if(Array.isArray(value))return value;if(value&&Array.isArray(value[key]))return value[key];return []}
function latest(items,limit=6){return items.slice(-limit).reverse()}
function shortTime(value){if(!value)return "Time unavailable";const d=new Date(value);return Number.isNaN(d.getTime())?String(value):d.toLocaleString()}
function safeNumber(value,digits=2){const n=Number(value);return Number.isFinite(n)?n.toFixed(digits):"—"}
function row(title,subtitle,value,tag=""){
 return '<div class="row"><div class="row-main"><div class="row-title">'+esc(title)+(tag?' <span class="tag">'+esc(tag)+'</span>':'')+'</div><div class="row-sub">'+esc(subtitle)+'</div></div><div class="row-value">'+esc(value)+'</div></div>';
}
function empty(id,message){document.getElementById(id).innerHTML='<div class="empty">'+esc(message)+'</div>'}
function renderRows(id,items,makeRow,message){
 if(!items.length){empty(id,message);return}
 document.getElementById(id).innerHTML=items.map(makeRow).join("");
}
function statusClass(status){return status==="PASS"?"pass":status==="PARTIAL"?"partial":status==="FAILED"?"bad":"neutral"}
function renderStrategy(result){
 const s=result.sections||{},liquidity=s.liquidity||{};
 const refs=latest(rowsFor(liquidity,"references"),6);
 renderRows("liquidity-rows",refs,x=>row(x.kind||"Reference",x.instrument||x.asset_class,[x.level===undefined?"":safeNumber(x.level),x.touches?numberFormat.format(x.touches)+" touches":""].filter(Boolean).join(" · ")||"—",x.evidence),"No configured liquidity references.");
 const resolutionRows=rowsFor(s.sweep_resolutions,"resolutions");
 const sweeps=resolutionRows.length?latest(resolutionRows,6).map(x=>({...x.observation,resolution:x.status,followup:x.observed_followup_bars})):latest(rowsFor(s.sweep_observations,""),6);
 renderRows("sweep-rows",sweeps,x=>row(x.event||"Sweep observation",[x.reference?.instrument,x.reference?.kind].filter(Boolean).join(" · ")||"Liquidity interaction",[shortTime(x.bar_start),x.reference?.level===undefined?"":safeNumber(x.reference.level)].filter(Boolean).join(" · "),x.resolution||x.evidence),"No breach/close-back observations.");
 const labels=latest(rowsFor(s.structure_labels,""),5);
 const breaks=latest(rowsFor(s.structure_breaks,""),5);
 const swings=latest(rowsFor(s.structure,"events"),5);
 const structureRows=[...breaks.map(x=>({...x,display:x.event})),...labels.map(x=>({...x,display:x.label+" · "+x.event})),...swings.map(x=>({...x,display:x.event}))].slice(0,6);
 renderRows("structure-rows",structureRows,x=>row(x.display||x.event||"Structure",x.instrument||x.asset_class,[shortTime(x.time),x.price===undefined?"":safeNumber(x.price),x.reference===undefined?"":safeNumber(x.reference)].filter(Boolean).join(" · "),x.evidence),"No confirmed swings or close-through-pivot observations.");
 const zones=latest(rowsFor(s.zones,""),6);
 renderRows("zone-rows",zones,x=>row(x.zone_type||"Price zone",[x.instrument,x.timeframe].filter(Boolean).join(" · ")||x.asset_class,[x.lower===undefined?"":safeNumber(x.lower),x.upper===undefined?"":safeNumber(x.upper)].filter(Boolean).join(" – "),x.state||x.evidence),"No FVG/OB zones in the latest export.");
 const vol=latest(rowsFor(s.volatility,""),5);
 const displacement=rowsFor(s.displacement,"events").length?rowsFor(s.displacement,"events"):rowsFor(s.displacement,"observations");
 const volItems=vol.map(x=>row(x.instrument||"Volatility",x.timeframe||shortTime(x.time),"Mean range "+safeNumber(x.mean_range)));
 for(const x of latest(displacement,2))volItems.push(row(x.event||"Displacement",x.instrument||shortTime(x.time),"Range "+safeNumber(x.range)+" · baseline "+safeNumber(x.baseline_range),x.evidence));
 if(!volItems.length&&s.displacement?.status)volItems.push(row("Displacement engine", "Current export status", s.displacement.status));
 if(volItems.length)document.getElementById("volatility-rows").innerHTML=volItems.join("");else empty("volatility-rows","No volatility/displacement observations.");
 renderAuction(s.auction||{});
 document.getElementById("research-state").textContent=result.available?"Persisted engine outputs · showing recent records"+(result.missing_sections?.length?" · "+result.missing_sections.length+" sections unavailable":""):"No pipeline exports yet — ingest your own CSV to populate this workspace.";
 const opening=s.opening_range||{},openingRanges=latest(rowsFor(opening,"ranges"),4);
 const openingBadge=document.getElementById("opening-status");
 openingBadge.textContent=opening.status||"UNKNOWN";openingBadge.className="tag "+(opening.status==="OK"?"good":"warn");
 const openingEmpty=opening.status==="OK"?"No bars fell inside the configured opening-range window.":"Opening range is "+(opening.status||"unavailable")+"; configure a session start and duration.";
 renderRows("opening-rows",openingRanges,x=>row(x.instrument||x.asset_class,x.date||shortTime(x.start),safeNumber(x.high)+" / "+safeNumber(x.low),x.evidence),openingEmpty);
 renderContextRows("microstructure-rows",s.microstructure,[["spread","Spread"],["mid","Midpoint"],["depth_imbalance","Displayed depth imbalance"],["time","Time"]],"No quote observations; futures bid/ask is required.");
 renderContextRows("positioning-rows",s.positioning,[["oi","Open interest"],["oi_change","OI change"],["volume","Volume"],["time","Time"]],"No supplied futures OI/volume observations.");
 renderContextRows("options-rows",s.options,[["instrument","Instrument"],["expiry","Expiry"],["option_type","Type"],["premium","Premium"],["volume","Volume"],["oi","Open interest"],["iv","IV"]],"No supplied options contracts.");
 renderBasis(s.basis);
}
function renderContextRows(id,value,fields,message){
 const items=latest(rowsFor(value,""),4);
 if(!items.length){
  if(value&&typeof value==="object"&&!Array.isArray(value)&&value.status){renderRows(id,[[value.status,value.reason].filter(Boolean)],x=>row(x[0],"Context status",x[1]||"No observations"),message);return}
  empty(id,message);return;
 }
 renderRows(id,items,x=>{
  const detail=fields.filter(([k])=>x[k]!==undefined&&x[k]!==null).map(([k,label])=>label+": "+(typeof x[k]==="number"?safeNumber(x[k]):x[k])).join(" · ");
  return row(x.instrument||x.event||"Observation",x.time||x.expiry||x.asset_class||"Supplied fields",detail||"Observation recorded",x.evidence);
 },message);
}
function renderBasis(value){
 const observations=rowsFor(value,"observations");
 const status=value?.status||"NOT_CONFIGURED";
 document.getElementById("basis-rows").innerHTML=observations.length?latest(observations,4).map(x=>row((x.future||"Future")+" / "+(x.spot||"Spot"),x.future_time||x.spot_time||"Explicitly mapped streams",x.basis===undefined?"Observation recorded":safeNumber(x.basis),x.evidence)).join(""):'<div class="row"><div class="row-main"><div class="row-title">'+esc(status)+'</div><div class="row-sub">Requires mapped, time-aligned Spot and Futures rows.</div></div></div>';
}
function renderAuction(auction){
 const profiles=rowsFor(auction,"profiles");
 const p=profiles.length?profiles[profiles.length-1]:null;
 const target=document.getElementById("auction-panel");
 if(!p||!Array.isArray(p.volume_by_close_bin)){target.innerHTML='<div class="empty">No volume profile. Supplied bar volume is required.</div>';return}
 const values=p.volume_by_close_bin.map(Number),max=Math.max(...values,1);
 const bars=values.map((v,i)=>'<span class="profile-bar'+(i===p.poc_bin?' poc':'')+'" style="height:'+Math.max(3,Math.round(v/max*100))+'%" title="Bin '+(i+1)+': '+esc(numberFormat.format(v))+'" aria-label="Auction volume bin '+(i+1)+'"></span>').join("");
 target.innerHTML='<div class="auction-meta"><span>'+esc(p.instrument||p.asset_class)+' · '+esc(p.date||"")+'</span><span>POC bin '+esc(p.poc_bin??"—")+'</span></div><div class="profile" role="img" aria-label="Bar-close volume allocation profile">'+bars+'</div><div class="profile-foot"><span>Low '+esc(safeNumber(p.low))+'</span><span>High '+esc(safeNumber(p.high))+'</span></div><div class="note">'+esc(p.evidence||"PROXY")+' · '+esc(p.limitation||p.method||"Bar-close allocation; not tick-level volume-at-price.")+'</div>';
}
function renderQuality(quality){
 const issues=quality.issues||[],errors=issues.filter(x=>x.severity==="ERROR").length;
 document.getElementById("quality-badge").className="tag "+(errors?"bad":issues.length?"warn":"good");
 document.getElementById("quality-badge").textContent=errors?errors+" errors":issues.length?issues.length+" warnings":"No issues";
 const coverage=quality.coverage||{};
 const entries=Object.entries(coverage);
 const rows=entries.slice(0,4).map(([name,value])=>row(name,numberFormat.format(value.records||0)+" records",["volume","bid","ask","oi"].map(k=>k+" "+numberFormat.format(value[k+"_count"]||0)).join(" · ")));
 if(issues.length)rows.push(row("Validation findings","Errors "+errors+" · Warnings "+(issues.length-errors),issues.slice(0,3).map(x=>x.code).join(" · ")));
 if(!rows.length)rows.push(row("Source coverage","No records stored","Unknown fields are not synthesized"));
 document.getElementById("quality-rows").innerHTML=rows.join("");
}
function renderEngines(data){
 engineData=data.engines||[];
 const counts=data.counts||{};
 document.getElementById("engine-total").textContent=(data.engine_count??0)+" registered · status is evidence-based, not a performance claim";
 document.getElementById("metric-engines").textContent=numberFormat.format(counts.PASS||0);
 document.getElementById("metric-engine-note").textContent=(counts.PARTIAL||0)+" partial · "+((counts.NOT_CONFIGURED||0)+(counts.NOT_RUN||0))+" not configured/not run";
 document.getElementById("engine-counts").innerHTML=Object.entries(counts).filter(([,n])=>n>0).map(([name,count])=>'<article class="card metric"><div class="metric-label">'+esc(name.replaceAll("_"," "))+'</div><div class="metric-value '+statusClass(name)+'">'+numberFormat.format(count)+'</div></article>').join("");
 renderEngineTable();
 const sources=data.source_coverage||{},assets=data.data_coverage||{};
 const pills=Object.entries(sources).map(([name,n])=>'<span class="tag">'+esc(name.replaceAll("_"," "))+' · '+numberFormat.format(n)+'</span>');
 for(const [name,value] of Object.entries(assets))pills.push('<span class="tag">'+esc(name)+' · '+numberFormat.format(value?.records??value)+'</span>');
 document.getElementById("coverage").innerHTML=pills.join("")||'<span class="empty">No engine coverage reported.</span>';
}
function renderEngineTable(){
 const filter=document.getElementById("engine-filter").value;
 const rows=engineData.filter(x=>filter==="ALL"||x.status===filter);
 document.getElementById("engine-rows").innerHTML=rows.length?rows.map(x=>'<tr><td>'+esc(x.id)+'</td><td class="engine-name">'+esc(x.engine)+'</td><td class="status-text '+statusClass(x.status)+'">'+esc(x.status)+'</td><td class="engine-detail">'+esc(x.detail)+'</td></tr>').join(""):'<tr><td colspan="4">No engines match this status.</td></tr>';
}
function renderEvents(events){
 const ordered=events.slice().sort((a,b)=>{
  const at=a.payload?.data?.time||a.payload?.data?.bar_start||"";
  const bt=b.payload?.data?.time||b.payload?.data?.bar_start||"";
  return String(bt).localeCompare(String(at));
 }).slice(0,8);
 renderRows("event-rows",ordered,e=>{
  const d=e.payload?.data||{};
  return row(e.event_type||"Research event",[d.instrument,d.evidence].filter(Boolean).join(" · "),shortTime(d.time||d.bar_start),e.payload?.section||"");
 },"No research events are stored yet.");
}
function renderConnection(stream,live){
 const streamState=stream.state||"UNKNOWN",liveState=live.state||"NOT_STARTED";
 const connected=streamState==="CONNECTED"||["LIVE_ANALYSING","CONNECTED_LIVE"].includes(liveState);
 const failed=["ERROR","STATUS_READ_ERROR","PACKET_ERROR"].includes(streamState)||liveState==="FAILED";
 const chip=document.getElementById("live-chip"),banner=document.getElementById("feed-banner");
 chip.className="live-chip"+(connected?" connected":failed?" error":"");
 banner.className="feed-banner"+(connected?" connected":failed?" error":"");
 const ticks=live.ticks||{},receivedCount=typeof stream.received==="number"?stream.received:stream.received?.count;
 const lastTick=ticks.last_tick_at||stream.last_tick;
 const count=ticks.ticks??receivedCount;
 const tickTime=lastTick?Date.parse(lastTick):NaN;
 const recentTick=Number.isFinite(tickTime)&&Date.now()-tickTime>=0&&Date.now()-tickTime<120000;
 const receiving=connected&&(recentTick||liveState==="LIVE_ANALYSING");
 const label=receiving?"LIVE · RECEIVING":connected?"CONNECTED · WAITING FOR TICKS":failed?"FEED ERROR":streamState==="CONNECTING"?"CONNECTING":"NOT CONNECTED";
 document.getElementById("live-label").textContent="Angel One · "+label;
 const title=receiving?"Angel One ticks are arriving":connected?"Angel One connected; awaiting a recent tick":failed?"Angel One stream reports an error":streamState==="NOT_CONFIGURED"?"Angel One is not configured":"Waiting for Angel One stream";
 const detail=[
  "WebSocket: "+streamState,
  "Research loop: "+liveState,
  count===undefined?null:"ticks received: "+numberFormat.format(count),
  lastTick?"last tick: "+shortTime(lastTick):null,
  live.market?"market: "+live.market:null,
  live.hint||null
 ].filter(Boolean).join(" · ");
 document.getElementById("feed-title").textContent=title;
 document.getElementById("feed-detail").textContent=detail;
 document.getElementById("metric-feed").textContent=receiving?"Receiving":connected?"Connected":failed?"Error":"Not configured";
 document.getElementById("metric-feed-note").textContent=lastTick?"Last tick "+shortTime(lastTick):"No live tick has been confirmed";
}
async function get(path){const response=await fetch(path,{headers:{Accept:"application/json"}});if(!response.ok)throw Error(path+" returned "+response.status);return response.json()}
async function refresh(){
 const button=document.getElementById("refresh");button.disabled=true;
 try{
  const [health,summary,quality,instruments,events,engines,research,stream,live]=await Promise.all([
   get("/health"),get("/summary"),get("/quality"),get("/instruments"),get("/events"),get("/engines"),get("/research"),get("/stream"),get("/live")
  ]);
  renderConnection(stream,live);renderStrategy(research);renderEngines(engines);renderEvents(events);renderQuality(quality);
  document.getElementById("metric-records").textContent=numberFormat.format(summary.raw_events||0);
  document.getElementById("metric-records-note").textContent=instruments.length?instruments.length+" instrument streams · latest source coverage below":"No source records stored";
  document.getElementById("metric-events").textContent=numberFormat.format(summary.research_events||0);
  const now=new Date();document.getElementById("updated").textContent="Updated "+now.toLocaleTimeString()+" · API "+(health.status||"unknown");
 }catch(error){
  document.getElementById("feed-title").textContent="Dashboard API unavailable";
  document.getElementById("feed-detail").textContent=error.message;
  document.getElementById("live-chip").className="live-chip error";
  document.getElementById("live-label").textContent="API ERROR";
  document.getElementById("updated").textContent="Refresh failed";
 }finally{button.disabled=false}
}
document.getElementById("refresh").addEventListener("click",refresh);
document.getElementById("engine-filter").addEventListener("change",renderEngineTable);
refresh();window.setInterval(refresh,30000);
</script></body></html>"""


def dashboard_html():
    return HTMLResponse(HTML)
