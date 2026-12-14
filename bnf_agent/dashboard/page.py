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
.connect-button{border-color:#2a6654;background:#153329;color:#a8e7d0}.connect-button:hover{background:#1b4537}
.service-desk{margin:0 0 16px;padding:15px;border:1px solid #2b3b4e;border-radius:14px;background:linear-gradient(115deg,#121f2b,#101720 70%);box-shadow:0 10px 28px #00000020}
.service-head{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;margin-bottom:12px}
.service-head h2{margin:3px 0;font-size:14px;font-weight:720;letter-spacing:-.02em}
.service-head p{margin:0;color:var(--muted);font-size:10px}
.service-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.service-item{min-width:0;padding:10px;border:1px solid #263648;border-radius:9px;background:#0d151e}
.service-item small{display:block;color:var(--subtle);font-size:8px;font-weight:750;letter-spacing:.1em;text-transform:uppercase}
.service-item strong{display:block;margin-top:4px;color:#dce7f1;font-size:11px;font-weight:700;overflow-wrap:anywhere}
.service-message{margin-top:10px;color:var(--muted);font-size:10px}
.service-actions{display:flex;align-items:center;gap:7px;flex-shrink:0}
.service-actions #start-services{font-size:10px;padding:8px 12px}
.service-desk .feed-banner{margin:12px 0 0;padding:9px 11px;font-size:10px}
.service-desk .feed-banner p{font-size:9px}
@media(max-width:1050px){.service-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:700px){.service-desk{padding:11px}.service-head{display:block}.service-actions{margin-top:10px}.service-grid{gap:6px}.service-item{padding:8px}.service-item strong{font-size:10px}.service-message{font-size:9px}}
@media(max-width:700px){.topbar .crumb{display:none}.top-actions{width:100%;justify-content:space-between}.top-actions #start-services{white-space:nowrap}}
dialog.connection-dialog{width:min(620px,calc(100vw - 24px));max-height:calc(100vh - 24px);overflow:auto;border:1px solid #33465b;border-radius:16px;background:#101923;color:var(--text);padding:0;box-shadow:0 24px 80px #000b}
dialog.connection-dialog::backdrop{background:#05080dcc;backdrop-filter:blur(4px)}.dialog-inner{padding:20px}.dialog-head{display:flex;justify-content:space-between;align-items:flex-start;gap:14px}.dialog-head h2{margin:0;font-size:18px}.dialog-head p{margin:5px 0 0;color:var(--muted);font-size:11px}.close-button{border:0;background:transparent;color:var(--muted);font-size:22px;cursor:pointer}.connection-fields{grid-template-columns:repeat(2,minmax(0,1fr));margin:16px 0 12px}.field{display:grid;gap:5px;color:#c5d0dc;font-size:10px;font-weight:650}.field input{width:100%;min-width:0;border:1px solid #304156;border-radius:8px;background:#0b121a;color:var(--text);padding:9px 10px;font:inherit;font-weight:450;outline:none}.field input:focus{border-color:#58b79b;box-shadow:0 0 0 2px #58b79b22}.field small{color:var(--subtle);font-size:9px;font-weight:450}.advanced{margin:10px 0;color:var(--muted);font-size:10px}.advanced summary{cursor:pointer;color:#afbdd0;font-weight:650}.advanced .connection-fields{margin:10px 0}.consent{display:flex;align-items:flex-start;gap:8px;margin:14px 0 10px;color:#becbd8;font-size:10px}.consent input{margin-top:2px;accent-color:#58b79b}.dialog-warning{padding:9px 11px;border:1px solid #51432d;border-radius:9px;background:#211d16;color:#d5c293;font-size:10px}.form-state{min-height:20px;margin:9px 0;color:var(--muted);font-size:10px}.form-actions{display:flex;justify-content:flex-end;gap:8px}
main{max-width:1520px;margin:0 auto;padding:27px 30px 38px}.hero{display:flex;justify-content:space-between;align-items:flex-end;gap:22px;margin-bottom:20px}.eyebrow{color:var(--mint);font-size:10px;font-weight:750;letter-spacing:.15em;text-transform:uppercase}.hero h1{margin:6px 0;font-size:clamp(26px,3vw,34px);line-height:1.13;letter-spacing:-.045em}.hero p{max-width:690px;margin:0;color:var(--muted);font-size:12px}.hero-meta{text-align:right;color:var(--muted);font-size:11px;white-space:nowrap}
.feed-banner{display:flex;align-items:flex-start;gap:12px;margin:0 0 19px;padding:12px 14px;border:1px solid #50452f;border-radius:11px;background:linear-gradient(100deg,#262218,#191c21);color:#c6b992;font-size:11px}.feed-banner.connected{border-color:#285343;background:linear-gradient(100deg,#14291f,#111c1b);color:#a7dbc8}.feed-banner.error{border-color:#62373a;background:linear-gradient(100deg,#2d1b20,#20171c);color:#e2a8a8}.feed-banner strong{color:var(--text)}.feed-banner .banner-copy{min-width:0}.feed-banner p{margin:2px 0 0}.banner-led{flex:0 0 8px;width:8px;height:8px;margin:5px 0 0;border-radius:50%;background:var(--gold)}.feed-banner.connected .banner-led{background:var(--mint)}.feed-banner.error .banner-led{background:var(--red)}
.market-tape{display:flex;align-items:center;justify-content:space-between;gap:18px;margin:0 0 15px;padding:14px 17px;border:1px solid #273547;border-radius:12px;background:linear-gradient(100deg,#121d2a,#101720 70%);box-shadow:0 8px 26px #0000001c}.tape-main{display:flex;align-items:center;gap:12px;min-width:210px}.tape-mark{width:37px;height:37px;display:grid;place-items:center;border:1px solid #326150;border-radius:10px;background:#14291f;color:var(--mint);font-size:11px;font-weight:800}.tape-label{color:var(--muted);font-size:9px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}.tape-price{display:block;margin-top:1px;font-size:20px;font-weight:750;font-variant-numeric:tabular-nums;letter-spacing:-.03em}.tape-change{margin-left:8px;color:var(--muted);font-size:10px}.tape-stats{display:flex;gap:25px;margin-left:auto}.tape-stat small{display:block;color:var(--subtle);font-size:8px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}.tape-stat strong{display:block;margin-top:3px;color:#d5dfeb;font-size:10px;font-weight:650;font-variant-numeric:tabular-nums}.market-state{border:1px solid #4d422e;border-radius:999px;background:#241f16;padding:6px 10px;color:var(--gold);font-size:9px;font-weight:750;letter-spacing:.06em;white-space:nowrap}.market-state.open{border-color:#285343;background:#14291f;color:var(--mint)}
.terminal-grid{display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:12px;margin:0 0 21px}.chart-card{padding:0;overflow:hidden}.chart-top{display:flex;justify-content:space-between;align-items:flex-start;gap:15px;padding:17px 18px 12px}.chart-title{margin:3px 0 0;font-size:15px;font-weight:720;letter-spacing:-.02em}.chart-kicker{color:var(--subtle);font-size:9px;font-weight:700;letter-spacing:.11em;text-transform:uppercase}.chart-price{margin-top:7px;font-size:27px;font-weight:750;letter-spacing:-.04em;font-variant-numeric:tabular-nums}.chart-meta{margin-top:2px;color:var(--muted);font-size:9px}.chart-button{white-space:nowrap}.chart-toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 18px;border-top:1px solid #202c3a;border-bottom:1px solid #202c3a}.range-tabs{display:flex;gap:4px}.range-button{border:1px solid transparent;border-radius:6px;background:transparent;padding:5px 8px;color:var(--muted);font-size:9px;font-weight:700;cursor:pointer}.range-button:hover,.range-button.active{border-color:#304257;background:#192635;color:var(--text)}.history-state{color:var(--muted);font-size:9px;text-align:right}.ohlc-strip{display:flex;flex-wrap:wrap;gap:17px;padding:10px 18px 3px}.ohlc-item{color:var(--subtle);font-size:8px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}.ohlc-item strong{margin-left:4px;color:#cbd6e2;font-size:9px;font-weight:650;letter-spacing:0;font-variant-numeric:tabular-nums}.chart-shell{position:relative;padding:3px 7px 8px}.chart-shell canvas{display:block;width:100%;height:315px}.chart-empty{position:absolute;inset:0;display:grid;place-items:center;padding:25px;color:var(--muted);font-size:11px;text-align:center;pointer-events:none}.chart-footer{display:flex;justify-content:space-between;gap:12px;padding:0 18px 13px;color:var(--subtle);font-size:9px}.snapshot-card{display:flex;flex-direction:column}.snapshot-title{margin:1px 0 13px;font-size:12px;font-weight:700}.snapshot-state{padding:9px 10px;border:1px solid #29394b;border-radius:9px;background:#101a25;color:#cad5e0;font-size:10px}.snapshot-state.good{border-color:#285343;background:#14291f;color:var(--mint)}.snapshot-state.warn{border-color:#554630;background:#282116;color:var(--gold)}.snapshot-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px 8px;margin:15px 0}.snapshot-value small{display:block;color:var(--subtle);font-size:8px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}.snapshot-value strong{display:block;margin-top:4px;font-size:12px;font-weight:700;font-variant-numeric:tabular-nums}.snapshot-note{margin-top:auto;border-top:1px solid #202c3a;padding-top:12px;color:var(--muted);font-size:9px;line-height:1.55}
.section{margin:26px 0}.section-head{display:flex;justify-content:space-between;align-items:baseline;gap:14px;margin-bottom:11px}.section-title{margin:0;font-size:14px;font-weight:700;letter-spacing:-.015em}.section-subtitle{color:var(--muted);font-size:10px}
.grid{display:grid;gap:11px}.metrics{grid-template-columns:repeat(4,minmax(0,1fr))}.two{grid-template-columns:repeat(2,minmax(0,1fr))}.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.card{min-width:0;border:1px solid var(--line);border-radius:var(--radius);background:linear-gradient(145deg,#131d29,#101720);padding:15px;box-shadow:0 7px 22px #00000014}.metric{position:relative;overflow:hidden}.metric:after{content:"";position:absolute;right:-20px;top:-35px;width:90px;height:90px;border-radius:50%;background:#76d8bb08}.metric-label{color:var(--muted);font-size:10px;font-weight:600;letter-spacing:.03em}.metric-value{margin-top:7px;font-size:24px;line-height:1.1;font-weight:730;letter-spacing:-.045em;font-variant-numeric:tabular-nums}.metric-note{margin-top:5px;color:var(--subtle);font-size:10px;overflow-wrap:anywhere}
.panel-head{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px}.panel-title{margin:0;font-size:12px;font-weight:700}.panel-kicker{color:var(--subtle);font-size:9px;font-weight:650;letter-spacing:.1em;text-transform:uppercase}
.rows{display:grid}.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;align-items:center;padding:9px 0;border-top:1px solid #202c3a;font-size:11px}.row:first-child{padding-top:0;border-top:0}.row-main{min-width:0}.row-title{font-weight:620;overflow-wrap:anywhere}.row-sub{margin-top:2px;color:var(--muted);font-size:10px;overflow-wrap:anywhere}.row-value{text-align:right;color:#cbd6e2;font-size:10px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.empty{padding:13px 0;color:var(--muted);font-size:11px}.tag{display:inline-flex;align-items:center;border:1px solid #31445a;border-radius:999px;background:#182636;padding:2px 7px;color:var(--blue);font-size:9px;font-weight:700;white-space:nowrap}.tag.good{border-color:#285343;background:#14291f;color:var(--mint)}.tag.warn{border-color:#554630;background:#282116;color:var(--gold)}.tag.bad{border-color:#62373a;background:#2d1b20;color:var(--red)}
.auction-meta{display:flex;justify-content:space-between;gap:10px;margin:0 0 12px;color:var(--muted);font-size:10px}.profile{height:102px;display:flex;align-items:flex-end;gap:3px;padding:0 2px 2px;border-bottom:1px solid #304052}.profile-bar{flex:1;min-width:3px;border-radius:3px 3px 0 0;background:linear-gradient(180deg,#74cdb0,#376f65);opacity:.78}.profile-bar.poc{background:linear-gradient(180deg,#f0c66f,#a67534);opacity:1}.profile-foot{display:flex;justify-content:space-between;margin-top:6px;color:var(--subtle);font-size:9px}.note{margin-top:11px;color:var(--muted);font-size:10px}
.scroll{overflow:auto;border:1px solid var(--line);border-radius:11px}table{width:100%;border-collapse:collapse;font-size:10px}th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #202c3a;vertical-align:top}th{position:sticky;top:0;background:#141e2a;color:var(--muted);font-size:9px;font-weight:700;letter-spacing:.03em;white-space:nowrap}tr:last-child td{border-bottom:0}.engine-name{min-width:150px}.engine-detail{min-width:210px;color:#bbc8d6}.status-text{font-size:9px;font-weight:750;letter-spacing:.035em;white-space:nowrap}.pass{color:var(--mint)}.partial{color:var(--gold)}.bad{color:var(--red)}.neutral{color:var(--blue)}
.engine-tools{display:flex;align-items:center;gap:9px}.select{border:1px solid #33445a;border-radius:8px;background:#121b26;padding:6px 9px;color:var(--muted);font-size:10px}
.coverage{display:flex;flex-wrap:wrap;gap:6px}.coverage .tag{font-weight:600}.footnote{border-top:1px solid var(--line);padding-top:12px;color:var(--muted);font-size:10px}
@media(max-width:1050px){.app{grid-template-columns:190px minmax(0,1fr)}.sidebar{padding-left:10px;padding-right:10px}.topbar{padding:0 22px}main{padding:23px 22px 34px}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.three{grid-template-columns:repeat(2,minmax(0,1fr))}.terminal-grid{grid-template-columns:minmax(0,1fr) 225px}.tape-stats{gap:15px}}
@media(max-width:800px){.terminal-grid{grid-template-columns:1fr}.snapshot-card{min-height:0}.snapshot-note{margin-top:4px}}
@media(max-width:700px){html{scroll-padding-top:112px}.app{display:block}.sidebar{position:sticky;top:0;width:100%;height:auto;padding:8px 12px;border-right:0;border-bottom:1px solid var(--line);background:#0d141ef5}.brand{padding:0 3px 8px}.brand-mark{width:30px;height:30px;border-radius:9px}.brand-copy small{display:none}.nav-label,.sidebar-bottom{display:none}.nav{display:flex;gap:5px;overflow-x:auto;padding-bottom:1px;scrollbar-width:none}.nav::-webkit-scrollbar{display:none}.nav a{flex:0 0 auto;padding:6px 9px;font-size:10px}.nav-icon{width:auto}.workspace{min-width:0}.topbar{height:50px;padding:0 10px}.crumb{font-size:10px}.top-actions{gap:5px}.live-chip{font-size:9px;padding:5px 7px}.button{padding:6px 8px;font-size:9px}main{padding:15px 11px 26px}.hero{display:block;margin-bottom:13px}.hero h1{font-size:25px}.hero p{font-size:10px}.hero-meta{margin-top:8px;text-align:left}.market-tape{align-items:flex-start;flex-wrap:wrap;gap:11px;padding:11px}.tape-main{min-width:0}.tape-price{font-size:18px}.tape-stats{order:3;justify-content:space-between;width:100%;gap:8px;margin:0;padding-top:8px;border-top:1px solid #202c3a}.market-state{margin-left:auto}.terminal-grid{gap:9px;margin-bottom:16px}.section{margin:18px 0}.section-head{align-items:flex-start;flex-direction:column;gap:3px}.metrics{gap:8px}.two,.three,.connection-fields{grid-template-columns:1fr}.card{padding:12px;border-radius:12px}.chart-card{padding:0}.chart-top{padding:13px 12px 10px}.chart-price{font-size:23px}.chart-toolbar{padding:8px 11px}.history-state{max-width:45%;font-size:8px}.ohlc-strip{gap:8px 11px;padding:9px 12px 2px}.chart-shell{padding:2px 3px 7px}.chart-shell canvas{height:245px}.chart-footer{padding:0 12px 11px;font-size:8px}.snapshot-grid{gap:10px;margin:12px 0}.metric-value{font-size:21px}.profile{height:86px}table{min-width:570px}.dialog-inner{padding:16px}}
@media(max-width:700px){.topbar #history-sync,.topbar #refresh{display:none}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}*{transition:none!important}}
</style></head><body>
<div class="app">
<aside class="sidebar">
 <a class="brand" href="#overview"><span class="brand-mark">BNF</span><span class="brand-copy">Market Terminal<small>Bank Nifty · Angel One</small></span></a>
 <div class="nav-label">Markets</div>
 <nav class="nav" aria-label="Dashboard sections">
  <a class="active" href="#overview"><span class="nav-icon">⌂</span>Market overview</a>
  <a href="#services"><span class="nav-icon">●</span>Live services</a>
  <a href="#signals"><span class="nav-icon">↗</span>Signal blotter</a>
  <a href="#chart"><span class="nav-icon">▥</span>Price chart</a>
  <a href="#strategy"><span class="nav-icon">◈</span>Strategy research</a>
  <a href="#context"><span class="nav-icon">▦</span>Market context</a>
  <a href="#engines"><span class="nav-icon">⌘</span>System health</a>
  <a href="#risk-settings"><span class="nav-icon">٪</span>Risk settings</a>
  <a href="#activity"><span class="nav-icon">≋</span>Research log</a>
 </nav>
 <div class="sidebar-bottom"><strong>Market-data terminal</strong>Local · read-only · no orders</div>
</aside>
<div class="workspace">
<header class="topbar"><div class="crumb">BNF / <strong>Market terminal</strong></div><div class="top-actions"><span class="live-chip" id="live-chip"><span class="led"></span><span id="live-label">Checking Angel One</span></span><button class="button" id="history-sync" type="button">Sync history</button><button class="button connect-button" id="start-services" type="button">Connect &amp; start all</button><button class="button" id="open-connection" type="button">Settings</button><button class="button" id="refresh" type="button">Refresh</button></div></header>
<main>
<section class="hero" id="overview">
 <div><div class="eyebrow">NSE · Equity index · Read-only market data</div><h1>Bank Nifty terminal</h1><p>Broker-style price view backed by Angel One candles, with the project's core liquidity, sweep, structure and volatility research below.</p></div>
 <div class="hero-meta" id="updated">Waiting for first refresh</div>
</section>
<section class="market-tape" aria-label="BANKNIFTY market summary">
 <div class="tape-main"><span class="tape-mark">BN</span><div><div class="tape-label">NSE · BANKNIFTY</div><strong class="tape-price" id="tape-price">—</strong><span class="tape-change" id="tape-change">Historical close</span></div></div>
 <div class="tape-stats"><div class="tape-stat"><small>Last candle</small><strong id="tape-last-time">—</strong></div><div class="tape-stat"><small>History</small><strong id="tape-candle-count">Not loaded</strong></div><div class="tape-stat"><small>Source</small><strong>Angel One · 5m</strong></div></div>
 <span class="market-state" id="tape-market-state">CHECKING</span>
</section>
<section class="service-desk" id="services" aria-label="Live service control center">
 <div class="service-head"><div><div class="eyebrow">Operational control</div><h2>Live service desk</h2><p>Start Angel One validation, market-data streaming, research engines, and Telegram delivery when configured.</p></div><div class="service-actions"><span class="tag" id="service-overall">CHECKING</span></div></div>
 <div class="service-grid">
  <div class="service-item"><small>Angel One setup</small><strong id="service-angel">Checking</strong></div>
  <div class="service-item"><small>Market / stream</small><strong id="service-stream">Checking</strong></div>
  <div class="service-item"><small>SMC signal engine</small><strong id="service-strategy">Checking</strong></div>
  <div class="service-item"><small>Telegram delivery</small><strong id="service-telegram">Checking</strong></div>
 </div>
 <div class="service-message" id="service-message" role="status" aria-live="polite">The start control uses locally saved settings. It never submits broker orders.</div>
 <div class="feed-banner" id="feed-banner" role="status"><span class="banner-led"></span><div class="banner-copy"><strong id="feed-title">Checking market-data connection</strong><p id="feed-detail">Angel One stream and analysis status will appear here.</p></div></div>
</section>
<section class="section" id="signals">
 <div class="section-head"><div><h2 class="section-title">Signal blotter</h2><span class="section-subtitle">Active Telegram-delivered futures alerts · advisory only · no broker positions</span></div><span class="tag" id="signal-count">0 active</span></div>
 <div class="scroll"><table><thead><tr><th>Direction</th><th>Instrument / expiry</th><th>Signal time</th><th>Entry</th><th>Structural stop</th><th>Targets</th><th>Setup</th><th>State</th></tr></thead><tbody id="signal-rows"><tr><td colspan="8">No active Telegram-delivered signals.</td></tr></tbody></table></div>
</section>
<section class="terminal-grid" id="chart" aria-label="BANKNIFTY price chart">
 <article class="card chart-card">
  <div class="chart-top"><div><div class="chart-kicker">BANKNIFTY · SPOT · NSE</div><h2 class="chart-title">Price &amp; volume</h2><div class="chart-price" id="history-last-price">—</div><div class="chart-meta" id="history-price-meta">Waiting for historical candles</div></div><button class="button chart-button" id="chart-sync" type="button">Load 30D history</button></div>
  <div class="chart-toolbar"><div class="range-tabs" role="group" aria-label="Chart range"><button class="range-button" data-range="1" type="button">1D</button><button class="range-button active" data-range="5" type="button">5D</button><button class="range-button" data-range="30" type="button">1M</button></div><span class="history-state" id="history-state">Historical feed not loaded</span></div>
  <div class="ohlc-strip"><span class="ohlc-item">O<strong id="history-open">—</strong></span><span class="ohlc-item">H<strong id="history-high">—</strong></span><span class="ohlc-item">L<strong id="history-low">—</strong></span><span class="ohlc-item">C<strong id="history-close">—</strong></span><span class="ohlc-item">Vol<strong id="history-volume">—</strong></span></div>
  <div class="chart-shell"><canvas id="history-chart" role="img" aria-label="BANKNIFTY five-minute historical candlestick chart"></canvas><div class="chart-empty" id="history-empty">Connect Angel One, then load official historical candles. No prices are simulated.</div></div>
  <div class="chart-footer"><span id="history-source">Broker historical OHLC · 5-minute bars</span><span id="history-fetch-time">—</span></div>
 </article>
 <aside class="card snapshot-card">
  <h2 class="snapshot-title">Instrument snapshot</h2>
  <div class="snapshot-state" id="history-status-panel">Historical data is not loaded.</div>
  <div class="snapshot-grid"><div class="snapshot-value"><small>Session high</small><strong id="history-session-high">—</strong></div><div class="snapshot-value"><small>Session low</small><strong id="history-session-low">—</strong></div><div class="snapshot-value"><small>Session open</small><strong id="history-session-open">—</strong></div><div class="snapshot-value"><small>Candles</small><strong id="history-total">—</strong></div></div>
  <div class="coverage" id="history-coverage"></div>
  <div class="snapshot-note" id="history-note">Historical data is fetched from Angel One only after you request it. Live stream status is shown separately; closed markets do not stop historical downloads.</div>
 </aside>
</section>
<section class="grid metrics" aria-label="Workspace overview">
 <article class="card metric"><div class="metric-label">Angel One feed</div><div class="metric-value" id="metric-feed">—</div><div class="metric-note" id="metric-feed-note">Read-only market data</div></article>
 <article class="card metric"><div class="metric-label">Source records</div><div class="metric-value" id="metric-records">—</div><div class="metric-note" id="metric-records-note">Stored by the research pipeline</div></article>
 <article class="card metric"><div class="metric-label">Research events</div><div class="metric-value" id="metric-events">—</div><div class="metric-note">Append-only event ledger</div></article>
 <article class="card metric"><div class="metric-label">Engines assessed</div><div class="metric-value" id="metric-engines">—</div><div class="metric-note" id="metric-engine-note">27 registered engine slots</div></article>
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
<section class="section" id="risk-settings">
 <div class="section-head"><h2 class="section-title">Local risk settings</h2><span class="section-subtitle">Stored on this device only · never included in Telegram</span></div>
 <article class="card">
  <form id="risk-form">
   <div class="grid three">
    <label class="field">Trading capital (₹)<input id="risk-capital" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="Not configured"></label>
    <label class="field">Estimated total costs per lot (₹)<input id="risk-costs" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Required for sizing"></label>
    <label class="field">Slippage allowance per unit (points)<input id="risk-slippage" type="number" min="0" step="0.01" inputmode="decimal" placeholder="Required for sizing"></label>
   </div>
   <div class="form-actions"><span class="form-state" id="risk-state" role="status" aria-live="polite">Risk cap: 0.5% · Quantity sizing disabled until all values are configured.</span><button class="button connect-button" id="save-risk" type="submit">Save locally</button></div>
  </form>
 </article>
</section>
<section class="section"><div class="section-head"><h2 class="section-title">Input coverage</h2><span class="section-subtitle">Coverage reflects supplied records, not inferred fields.</span></div><div class="coverage" id="coverage"><span class="empty">Loading…</span></div></section>
<div class="footnote">SMC alerts require the defined live-data conditions and are not profitability claims. Missing inputs remain unknown; options alerts are blocked without trusted IV. The dashboard never places broker orders.</div>
</main></div></div>
<dialog class="connection-dialog" id="connection-dialog" aria-labelledby="connection-title">
 <form class="dialog-inner" id="connection-form">
  <div class="dialog-head"><div><h2 id="connection-title">Connect &amp; start all services</h2><p>Angel One market data → SMC research → optional Telegram alerts. No order APIs.</p></div><button class="close-button" id="close-connection" type="button" aria-label="Close setup">&times;</button></div>
  <div class="grid connection-fields">
   <label class="field">SmartAPI key<input id="angel-api-key" name="api_key" type="password" autocomplete="off" required maxlength="256"></label>
   <label class="field">Client code<input id="angel-client-code" name="client_code" type="password" autocomplete="off" required maxlength="64"></label>
  </div>
  <div class="panel-head"><h3 class="panel-title">Angel One login</h3><span class="panel-kicker">Choose one method</span></div>
  <div class="grid connection-fields">
   <label class="field">PIN<input id="angel-pin" name="pin" type="password" autocomplete="new-password" maxlength="64"></label>
   <label class="field">TOTP seed<input id="angel-totp" name="totp_secret" type="password" autocomplete="new-password" maxlength="128"></label>
  </div>
  <div class="grid connection-fields">
   <label class="field">Existing JWT token<input id="angel-jwt" name="jwt_token" type="password" autocomplete="off" maxlength="4096"></label>
   <label class="field">Existing feed token<input id="angel-feed-token" name="feed_token" type="password" autocomplete="off" maxlength="4096"></label>
  </div>
  <div class="grid connection-fields">
   <label class="field">ATM level <small>Leave blank to read the index LTP from Angel One</small><input id="connection-atm" name="atm" type="number" min="1" step="0.05" inputmode="decimal"></label>
   <label class="field">Option strikes each side <small>Default 10; range 1–25</small><input id="connection-strikes" name="strikes_each_side" type="number" min="1" max="25" value="10" required></label>
  </div>
  <div class="panel-head"><h3 class="panel-title">Telegram signal delivery</h3><span class="panel-kicker">Optional · local only</span></div>
  <div class="grid connection-fields">
   <label class="field">Bot token<input id="telegram-bot-token" name="telegram_bot_token" type="password" autocomplete="off" maxlength="256"></label>
   <label class="field">Chat ID<input id="telegram-chat-id" name="telegram_chat_id" type="password" autocomplete="off" maxlength="128"></label>
  </div>
  <details class="advanced"><summary>Optional network metadata</summary><div class="grid connection-fields">
   <label class="field">Client local IP<input id="angel-local-ip" type="text" autocomplete="off"></label>
   <label class="field">Client public IP<input id="angel-public-ip" type="text" autocomplete="off"></label>
   <label class="field">MAC address<input id="angel-mac" type="text" autocomplete="off"></label>
  </div></details>
  <div class="dialog-warning">Use either both PIN/TOTP or both existing JWT/feed token. Settings are saved only in this device's <code>credentials.env</code>. Telegram requires both a bot token and chat ID. Signals are conditional; no broker orders are placed.</div>
  <label class="consent"><input id="save-consent" type="checkbox" required><span>I consent to save these settings locally, connect to Angel One, and send eligible alerts to the configured Telegram chat.</span></label>
  <div class="form-state" id="connection-form-state" role="status" aria-live="polite"></div>
  <div class="form-actions"><button class="button" id="cancel-connection" type="button">Cancel</button><button class="button connect-button" id="submit-connection" type="submit">Save &amp; start services</button></div>
 </form>
</dialog>
<script>
const numberFormat=new Intl.NumberFormat();
let engineData=[];
let historicalCandles=[];
let activeHistoryRange=5;
let connectionStatus={};
let serviceStartPending=false;
function esc(value){return String(value??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function rowsFor(value,key){if(Array.isArray(value))return value;if(value&&Array.isArray(value[key]))return value[key];return []}
function latest(items,limit=6){return items.slice(-limit).reverse()}
function shortTime(value){if(!value)return "Time unavailable";const d=new Date(value);return Number.isNaN(d.getTime())?String(value):d.toLocaleString()}
function safeNumber(value,digits=2){const n=Number(value);return Number.isFinite(n)?n.toFixed(digits):"—"}
function indiaDay(value){const d=new Date(value);return Number.isNaN(d.getTime())?"":new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(d)}
function historyRangeCandles(){
 if(!historicalCandles.length)return [];
 const sessions=[...new Set(historicalCandles.map(c=>indiaDay(c.timestamp)).filter(Boolean))];
 const selected=activeHistoryRange===30?sessions:sessions.slice(-activeHistoryRange);
 const keep=new Set(selected);
 return historicalCandles.filter(c=>keep.has(indiaDay(c.timestamp)));
}
function drawHistoryChart(){
 const canvas=document.getElementById("history-chart"),emptyState=document.getElementById("history-empty");
 const width=canvas.clientWidth,height=canvas.clientHeight,ratio=window.devicePixelRatio||1;
 if(!width||!height)return;
 canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
 const ctx=canvas.getContext("2d");ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
 const candles=historyRangeCandles();
 if(!candles.length){emptyState.style.display="grid";return}
 emptyState.style.display="none";
 const left=64,right=10,top=15,bottom=28,volumeHeight=34,plotBottom=height-bottom-volumeHeight-8;
 const plotWidth=width-left-right,plotHeight=plotBottom-top;
 let low=Math.min(...candles.map(c=>Number(c.low))),high=Math.max(...candles.map(c=>Number(c.high)));
 if(!Number.isFinite(low)||!Number.isFinite(high))return;
 const padding=Math.max((high-low)*.06,Math.abs(high)*.0005,1);low-=padding;high+=padding;
 const y=value=>top+(high-Number(value))/(high-low)*plotHeight;
 ctx.font="9px ui-sans-serif,system-ui,sans-serif";ctx.lineWidth=1;
 for(let i=0;i<=4;i++){
  const yy=top+i*plotHeight/4,value=high-i*(high-low)/4;
  ctx.strokeStyle="#253243";ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(width-right,yy);ctx.stroke();
  ctx.fillStyle="#8292a5";ctx.textAlign="right";ctx.textBaseline="middle";ctx.fillText(numberFormat.format(Math.round(value)),left-7,yy);
 }
 const volumes=candles.map(c=>Number(c.volume)||0),maxVolume=Math.max(...volumes,0);
 const slot=plotWidth/candles.length,bodyWidth=Math.max(1.5,Math.min(10,slot*.66));
 candles.forEach((c,i)=>{
  const x=left+(i+.5)*slot,open=Number(c.open),close=Number(c.close),up=close>=open,color=up?"#4fd1a1":"#ef777d";
  ctx.strokeStyle=color;ctx.fillStyle=color;ctx.lineWidth=1;
  ctx.beginPath();ctx.moveTo(x,y(c.high));ctx.lineTo(x,y(c.low));ctx.stroke();
  const bodyTop=y(Math.max(open,close)),bodyBottom=y(Math.min(open,close));
  ctx.fillRect(x-bodyWidth/2,bodyTop,bodyWidth,Math.max(1,bodyBottom-bodyTop));
  const volume=volumes[i];
  if(maxVolume>0&&volume>0){
   const barHeight=Math.max(1,volume/maxVolume*volumeHeight);
   ctx.globalAlpha=.48;ctx.fillRect(x-bodyWidth/2,height-bottom-barHeight,bodyWidth,barHeight);ctx.globalAlpha=1;
  }
 });
 ctx.fillStyle="#8292a5";ctx.textBaseline="alphabetic";ctx.textAlign="center";
 for(let i=0;i<=4;i++){
  const index=Math.min(candles.length-1,Math.round(i*(candles.length-1)/4)),date=new Date(candles[index].timestamp);
  const label=activeHistoryRange===30?date.toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata",day:"2-digit",month:"short"}):date.toLocaleTimeString("en-IN",{timeZone:"Asia/Kolkata",hour:"2-digit",minute:"2-digit"});
  ctx.fillText(label,left+(i/4)*plotWidth,height-5);
 }
 ctx.fillStyle="#708196";ctx.textAlign="left";ctx.fillText("VOL",left,plotBottom+volumeHeight+2);
}
function renderHistory(history){
 historicalCandles=Array.isArray(history.candles)?history.candles:[];
 const state=history.state||"NO_HISTORY",available=historicalCandles.length>0;
 const fetching=["PREPARING","FETCHING","ANALYSING"].includes(state);
 const syncButton=document.getElementById("history-sync"),chartButton=document.getElementById("chart-sync");
 syncButton.disabled=fetching;chartButton.disabled=fetching;
 chartButton.textContent=available?"Refresh 30D history":"Load 30D history";
 const message=history.message||"Historical data is not loaded.";
 document.getElementById("history-state").textContent=fetching?"SYNCING · "+(history.stage||"preparing"):available?"HISTORICAL DATA · "+numberFormat.format(history.candle_count||historicalCandles.length)+" candles":history.credentials_configured?"NOT LOADED · click Sync History":"CONNECT ANGEL ONE TO LOAD HISTORY";
 const statusPanel=document.getElementById("history-status-panel");
 statusPanel.textContent=fetching?message:available?(state==="FAILED"?"Latest sync failed; previous candles remain available.":"Angel One historical feed · "+(history.interval||"5-minute")):message;
 statusPanel.className="snapshot-state "+(available?"good":fetching?"warn":state==="FAILED"?"warn":"");
 document.getElementById("history-note").textContent=available
  ?"Broker-sourced historical OHLC. Historical bars are kept separate from live tick status; closed markets still have prior-session data."
  :history.credentials_configured?"Select Sync History to download the last 30 calendar days and run the existing research engines.":"Connect Angel One and save local credentials before requesting historical data.";
 if(!available){
  document.getElementById("history-coverage").innerHTML="";
  document.getElementById("history-empty").textContent=message;
  document.getElementById("history-last-price").textContent="—";
  document.getElementById("history-price-meta").textContent="No broker candles loaded";
  document.getElementById("history-open").textContent="—";document.getElementById("history-high").textContent="—";document.getElementById("history-low").textContent="—";document.getElementById("history-close").textContent="—";document.getElementById("history-volume").textContent="—";
  document.getElementById("history-session-high").textContent="—";document.getElementById("history-session-low").textContent="—";document.getElementById("history-session-open").textContent="—";document.getElementById("history-total").textContent="—";
  document.getElementById("tape-price").textContent="—";document.getElementById("tape-change").textContent="Historical close";document.getElementById("tape-last-time").textContent="—";document.getElementById("tape-candle-count").textContent="Not loaded";document.getElementById("history-fetch-time").textContent="—";
  drawHistoryChart();return;
 }
 const last=historicalCandles[historicalCandles.length-1],day=indiaDay(last.timestamp);
 const reportedVolumes=historicalCandles.filter(c=>c.volume!==null&&c.volume!==undefined&&Number.isFinite(Number(c.volume)));
 const positiveVolumes=reportedVolumes.filter(c=>Number(c.volume)>0);
 document.getElementById("history-coverage").innerHTML=
  '<span class="tag good">'+numberFormat.format(historicalCandles.length)+' Spot OHLC bars</span>'+
  '<span class="tag '+(positiveVolumes.length?"good":"warn")+'">Positive volume '+numberFormat.format(positiveVolumes.length)+'/'+numberFormat.format(reportedVolumes.length)+'</span>'+
  '<span class="tag warn">Futures / options / depth not loaded</span>';
 document.getElementById("history-note").textContent=
  "Angel One BANKNIFTY Spot · "+(history.interval||"5-minute")+" · "+numberFormat.format(historicalCandles.length)+" candles. Volume reported for "+numberFormat.format(reportedVolumes.length)+", positive in "+numberFormat.format(positiveVolumes.length)+". No futures, options, open interest, quotes, or depth are present; volume-based auction context is unusable and dependent engines are marked PARTIAL.";
 const session=historicalCandles.filter(c=>indiaDay(c.timestamp)===day);
 const previous=[...historicalCandles].reverse().find(c=>indiaDay(c.timestamp)!==day);
 const fmt=value=>numberFormat.format(Number(value));
 const lastTime=new Date(last.timestamp).toLocaleString("en-IN",{timeZone:"Asia/Kolkata",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit"});
 document.getElementById("history-last-price").textContent=safeNumber(last.close);
 document.getElementById("history-price-meta").textContent="Historical candle · "+lastTime+" IST";
 document.getElementById("history-open").textContent=safeNumber(last.open);
 document.getElementById("history-high").textContent=safeNumber(last.high);
 document.getElementById("history-low").textContent=safeNumber(last.low);
 document.getElementById("history-close").textContent=safeNumber(last.close);
 document.getElementById("history-volume").textContent=last.volume===null||last.volume===undefined?"Not reported":fmt(last.volume);
 document.getElementById("history-session-high").textContent=fmt(Math.max(...session.map(c=>Number(c.high))));
 document.getElementById("history-session-low").textContent=fmt(Math.min(...session.map(c=>Number(c.low))));
 document.getElementById("history-session-open").textContent=safeNumber(session[0]?.open);
 document.getElementById("history-total").textContent=numberFormat.format(history.candle_count||historicalCandles.length);
 document.getElementById("tape-price").textContent=safeNumber(last.close);
 document.getElementById("tape-last-time").textContent=lastTime+" IST";
 document.getElementById("tape-candle-count").textContent=numberFormat.format(history.candle_count||historicalCandles.length)+" bars";
 document.getElementById("history-fetch-time").textContent=history.fetched_at?"Fetched "+shortTime(history.fetched_at):"Broker historical OHLC";
 document.getElementById("tape-change").textContent=previous&&Number(previous.close)?safeNumber((Number(last.close)-Number(previous.close))/Number(previous.close)*100)+"% vs prior close":"Historical close";
 drawHistoryChart();
}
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
 document.getElementById("research-state").textContent=result.available?"Persisted engine outputs · showing recent records"+(result.missing_sections?.length?" · "+result.missing_sections.length+" sections unavailable":""):"No pipeline outputs yet — connect Angel One and sync historical candles to populate this workspace.";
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
 const values=p.volume_by_close_bin.map(Number);
 if(!values.some(v=>Number.isFinite(v)&&v>0)){target.innerHTML='<div class="empty">Not usable: all supplied bar volume is zero. BANKNIFTY Spot candles alone do not provide a meaningful volume-at-price profile.</div>';return}
 const max=Math.max(...values,1);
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
 const total=data.engine_count??0;
 const notRun=counts.NOT_RUN||0,failed=counts.FAILED||0;
 const assessed=Math.max(0,total-notRun-failed);
 document.getElementById("engine-total").textContent=total+" registered · "+assessed+" assessed · "+notRun+" not run · PARTIAL means input/configuration gaps, not skipped engines";
 document.getElementById("metric-engines").textContent=numberFormat.format(assessed)+"/"+numberFormat.format(total);
 document.getElementById("metric-engine-note").textContent=(counts.PASS||0)+" PASS · "+(counts.PARTIAL||0)+" PARTIAL · "+(counts.NOT_CONFIGURED||0)+" NOT CONFIGURED · "+notRun+" NOT RUN";
 document.getElementById("engine-counts").innerHTML=Object.entries(counts).filter(([,n])=>n>0).map(([name,count])=>'<article class="card metric"><div class="metric-label">'+esc(name.replaceAll("_"," "))+'</div><div class="metric-value '+statusClass(name)+'">'+numberFormat.format(count)+'</div></article>').join("");
 renderEngineTable();
 const sources=data.source_coverage||{},assets=data.data_coverage||{};
 const pills=Object.entries(sources).map(([name,n])=>'<span class="tag">'+esc(name.replaceAll("_"," "))+' · '+numberFormat.format(n)+'</span>');
 for(const [name,value] of Object.entries(assets))pills.push('<span class="tag">'+esc(name)+' · '+numberFormat.format(value?.records??value)+'</span>');
 document.getElementById("coverage").innerHTML=pills.join("")||'<span class="empty">No engine coverage reported.</span>';
}
function renderRiskSettings(settings){
 document.getElementById("risk-capital").value=settings.capital??"";
 document.getElementById("risk-costs").value=settings.estimated_cost_per_lot??"";
 document.getElementById("risk-slippage").value=settings.slippage_per_unit??"";
 document.getElementById("risk-state").textContent=settings.quantity_sizing==="ENABLED"
  ?"Risk cap: 0.5% · Quantity sizing enabled · values remain local to this device."
  :"Risk cap: 0.5% · Quantity sizing disabled until capital, costs, and slippage are configured.";
}
async function saveRiskSettings(event){
 event.preventDefault();
 const button=document.getElementById("save-risk"),state=document.getElementById("risk-state");
 button.disabled=true;state.textContent="Saving local risk settings…";
 try{
  const response=await fetch("/risk-settings",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify({
   capital:document.getElementById("risk-capital").value||null,
   estimated_cost_per_lot:document.getElementById("risk-costs").value||null,
   slippage_per_unit:document.getElementById("risk-slippage").value||null
  })});
  const result=await response.json();
  if(!response.ok)throw Error(result.detail||"Unable to save risk settings.");
  renderRiskSettings(result);state.textContent+=" Telegram never receives the capital amount.";
 }catch(error){state.textContent=error.message}
 finally{button.disabled=false}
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
function renderSignals(book){
 const active=Array.isArray(book.active_signals)?book.active_signals:[];
 document.getElementById("signal-count").textContent=active.length+" active";
 document.getElementById("signal-rows").innerHTML=active.length?active.map(signal=>{
  const targets=Array.isArray(signal.targets)?signal.targets.map(value=>safeNumber(value)).join(" / "):"—";
  const bullish=signal.direction==="BULLISH";
  return '<tr><td class="status-text '+(bullish?"pass":"partial")+'">'+(bullish?"BUY FUTURES":"SELL FUTURES")+'</td>'+
   '<td>'+esc(signal.instrument||"—")+(signal.expiry?"<br>"+esc(signal.expiry):"")+'</td>'+
   '<td>'+esc(shortTime(signal.signal_time))+'</td>'+
   '<td>'+esc(safeNumber(signal.entry))+'</td>'+
   '<td>'+esc(safeNumber(signal.stop_loss))+'</td>'+
   '<td>'+esc(targets)+'</td>'+
   '<td>'+esc(signal.zone||"—")+'</td>'+
   '<td>'+esc(signal.state||"ACTIVE")+'</td></tr>';
 }).join(""):'<tr><td colspan="8">No active Telegram-delivered signals. New rows appear only after a validated alert is delivered.</td></tr>';
}
function renderConnection(stream,live,setup,market){
 connectionStatus=setup;
 const streamState=stream.state||"UNKNOWN",liveState=live.state||"NOT_STARTED";
 const connected=streamState==="CONNECTED"||["LIVE_ANALYSING","CONNECTED_LIVE"].includes(liveState);
 const setupState=setup.state||"NOT_STARTED";
 const configuring=["PREPARING","AUTHENTICATING","SYNCING_INSTRUMENTS","VERIFYING","STARTING_LIVE"].includes(setupState);
 const failed=["ERROR","STATUS_READ_ERROR","PACKET_ERROR"].includes(streamState)||liveState==="FAILED"||setupState==="CONNECTION_FAILED";
 const credentialsConfigured=setup.credentials_configured===true;
 const telegramConfigured=setup.telegram_configured===true;
 const workerRunning=setup.worker_running===true;
 const marketState=market.state||live.market||"UNKNOWN";
 const chip=document.getElementById("live-chip"),banner=document.getElementById("feed-banner");
 chip.className="live-chip"+(connected?" connected":failed?" error":"");
 banner.className="feed-banner"+(connected?" connected":failed?" error":"");
 const ticks=live.ticks||{},receivedCount=typeof stream.received==="number"?stream.received:stream.received?.count;
 const lastTick=ticks.last_tick_at||stream.last_tick;
 const count=ticks.ticks??receivedCount;
 const tickTime=lastTick?Date.parse(lastTick):NaN;
 const recentTick=Number.isFinite(tickTime)&&Date.now()-tickTime>=0&&Date.now()-tickTime<120000;
 const receiving=connected&&(recentTick||liveState==="LIVE_ANALYSING");
 const label=receiving?"LIVE · RECEIVING":connected?"CONNECTED · WAITING FOR TICKS":configuring?"SETUP IN PROGRESS":failed?"FEED ERROR":streamState==="CONNECTING"?"CONNECTING":"NOT CONNECTED";
 document.getElementById("live-label").textContent="Angel One · "+label;
 const title=receiving?"Angel One ticks are arriving":connected?"Angel One connected; awaiting a recent tick":configuring?(setup.message||"Angel One setup is in progress"):failed?(setup.message||"Angel One stream reports an error"):streamState==="NOT_CONFIGURED"?"Angel One is not configured":"Waiting for Angel One stream";
 const detail=[
  "WebSocket: "+streamState,
  "Research loop: "+liveState,
  count===undefined?null:"ticks received: "+numberFormat.format(count),
  lastTick?"last tick: "+shortTime(lastTick):null,
  live.market?"market: "+live.market:null,
  live.trade_alert_status?"trade alerts: "+live.trade_alert_status:null,
  live.trade_alert_candidates===undefined?null:"candidate setups: "+numberFormat.format(live.trade_alert_candidates),
  live.options_alert_status?"options alerts: "+live.options_alert_status:null,
  live.hint||null,
  !connected&&!configuring&&!failed&&setupState!=="NOT_STARTED"?setup.message:null
 ].filter(Boolean).join(" · ");
 document.getElementById("feed-title").textContent=title;
 document.getElementById("feed-detail").textContent=detail;
 document.getElementById("metric-feed").textContent=receiving?"Receiving":connected?"Connected":configuring?"Setting up":failed?"Error":"Not configured";
 document.getElementById("metric-feed-note").textContent=lastTick?"Last tick "+shortTime(lastTick):"No live tick has been confirmed";
 document.getElementById("service-angel").textContent=workerRunning?"Worker running":credentialsConfigured?"Credentials saved locally":"Setup required";
 document.getElementById("service-stream").textContent=marketState.replaceAll("_"," ")+" · "+streamState.replaceAll("_"," ");
 document.getElementById("service-strategy").textContent=live.trade_alert_status||"WAITING_FOR_DATA";
 document.getElementById("service-telegram").textContent=!telegramConfigured?"Not configured":live.trade_alert_status==="SENT"?"Last alert sent":marketState==="OPEN"?"Configured · waiting for setup":"Configured · market closed";
 const overall=document.getElementById("service-overall");
 overall.textContent=failed?"CHECK CONNECTION":workerRunning?"SERVICES RUNNING":configuring||serviceStartPending?"STARTING":credentialsConfigured?"READY TO START":"SETUP REQUIRED";
 overall.className="tag "+(failed?"bad":workerRunning?"good":"warn");
 const message=document.getElementById("service-message");
 message.textContent=workerRunning
  ?marketState==="OPEN"?"Live worker is running. Telegram sends only when the full SMC setup is confirmed.":"Worker is running; the exchange is closed, so live signals are paused."
  :credentialsConfigured?"Saved settings are ready. Start all services to verify Angel One, refresh instruments, and launch the live research worker."
  :"Connect Angel One once to securely save local settings. The same start button runs the full service workflow afterward.";
 if(!telegramConfigured)message.textContent+=" Telegram alerts will remain disabled until both bot token and chat ID are configured.";
 const startButton=document.getElementById("start-services");
 startButton.disabled=workerRunning||configuring||serviceStartPending;
 startButton.textContent=workerRunning?"Services running":configuring||serviceStartPending?"Starting services…":credentialsConfigured?"Start all services":"Connect & start all";
}
async function get(path){const response=await fetch(path,{headers:{Accept:"application/json"}});if(!response.ok)throw Error(path+" returned "+response.status);return response.json()}
async function startAllServices(){
 if(!connectionStatus.credentials_configured){connectionDialog.showModal();return}
 serviceStartPending=true;
 const button=document.getElementById("start-services"),message=document.getElementById("service-message");
 button.disabled=true;button.textContent="Starting services…";
 message.textContent="Validating saved local credentials and preparing the Angel One feed…";
 try{
  const response=await fetch("/services/start",{method:"POST",headers:{Accept:"application/json"}});
  const result=await response.json();
  if(!response.ok)throw Error(result.detail||"Unable to start services.");
  message.textContent=result.message||"Service startup requested; following live checks.";
 }catch(error){message.textContent=error.message}
 finally{serviceStartPending=false;await refresh()}
}
async function syncHistory(){
 const buttons=[document.getElementById("history-sync"),document.getElementById("chart-sync")];
 buttons.forEach(button=>button.disabled=true);
 document.getElementById("history-state").textContent="REQUESTING · historical sync";
 try{
  const response=await fetch("/history/sync",{method:"POST",headers:{Accept:"application/json"}});
  const result=await response.json();
  if(!response.ok)throw Error(result.detail||"Historical sync failed.");
  document.getElementById("history-status-panel").textContent=result.message||"Historical sync started.";
  await refresh();
 }catch(error){
  document.getElementById("history-state").textContent="SYNC FAILED · "+error.message;
  document.getElementById("history-status-panel").textContent=error.message;
  document.getElementById("history-status-panel").className="snapshot-state warn";
 }finally{buttons.forEach(button=>button.disabled=false)}
}
async function refresh(){
 const button=document.getElementById("refresh");button.disabled=true;
 try{
  const [health,summary,quality,instruments,events,stream,live,connection,history,market,riskSettings,signals]=await Promise.all([
   get("/health"),get("/summary"),get("/quality"),get("/instruments"),get("/events"),get("/stream"),get("/live"),get("/connection"),get("/history"),get("/market"),get("/risk-settings"),get("/signals")
  ]);
  const tickAt=Date.parse(live.ticks?.last_tick_at||stream.last_tick||"");
  const hasFreshLiveData=stream.state==="CONNECTED"&&Number.isFinite(tickAt)&&Date.now()-tickAt>=0&&Date.now()-tickAt<120000;
  const historicalMode=history.available&&!(market.state==="OPEN"&&hasFreshLiveData);
  const [research,engines]=await Promise.all([
   get(historicalMode?"/history/research":"/research"),
   get(historicalMode?"/history/engines":"/engines")
  ]);
  renderConnection(stream,live,connection,market);renderHistory(history);renderStrategy(research);renderEngines(engines);renderEvents(events);renderSignals(signals);renderQuality(quality);renderRiskSettings(riskSettings);
  if(historicalMode)document.getElementById("research-state").textContent="Angel One historical candles · BANKNIFTY Spot · 5-minute";
  const marketState=document.getElementById("tape-market-state");
  marketState.textContent=market.state==="OPEN"?"MARKET OPEN":market.state.replaceAll("_"," ");
  marketState.className="market-state"+(market.state==="OPEN"?" open":"");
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
document.getElementById("start-services").addEventListener("click",startAllServices);
document.getElementById("risk-form").addEventListener("submit",saveRiskSettings);
document.getElementById("history-sync").addEventListener("click",syncHistory);
document.getElementById("chart-sync").addEventListener("click",syncHistory);
document.querySelectorAll(".range-button").forEach(button=>button.addEventListener("click",()=>{
 activeHistoryRange=Number(button.dataset.range);
 document.querySelectorAll(".range-button").forEach(item=>item.classList.toggle("active",item===button));
 drawHistoryChart();
}));
window.addEventListener("resize",drawHistoryChart);
document.getElementById("engine-filter").addEventListener("change",renderEngineTable);
const connectionDialog=document.getElementById("connection-dialog");
document.getElementById("open-connection").addEventListener("click",()=>connectionDialog.showModal());
document.getElementById("close-connection").addEventListener("click",()=>connectionDialog.close());
document.getElementById("cancel-connection").addEventListener("click",()=>connectionDialog.close());
document.getElementById("connection-form").addEventListener("submit",async event=>{
 event.preventDefault();
 const submit=document.getElementById("submit-connection"),state=document.getElementById("connection-form-state");
 const atmValue=document.getElementById("connection-atm").value;
 const payload={
  api_key:document.getElementById("angel-api-key").value,
  client_code:document.getElementById("angel-client-code").value,
  pin:document.getElementById("angel-pin").value,
  totp_secret:document.getElementById("angel-totp").value,
  jwt_token:document.getElementById("angel-jwt").value,
  feed_token:document.getElementById("angel-feed-token").value,
  telegram_bot_token:document.getElementById("telegram-bot-token").value,
  telegram_chat_id:document.getElementById("telegram-chat-id").value,
  atm:atmValue?Number(atmValue):null,
  strikes_each_side:Number(document.getElementById("connection-strikes").value),
  client_local_ip:document.getElementById("angel-local-ip").value,
  client_public_ip:document.getElementById("angel-public-ip").value,
  mac_address:document.getElementById("angel-mac").value,
  save_locally:document.getElementById("save-consent").checked
 };
 submit.disabled=true;state.textContent="Sending credentials only to this dashboard's local API…";
 try{
  const response=await fetch("/connection/start",{method:"POST",headers:{"Content-Type":"application/json","Accept":"application/json"},body:JSON.stringify(payload)});
  const result=await response.json();
  if(!response.ok)throw Error(result.detail||"Connection setup failed.");
  state.textContent=result.message||"Service startup requested; follow the live service desk.";
  document.getElementById("connection-form").reset();
  document.getElementById("connection-strikes").value="10";
  for(const key of ["api_key","client_code","pin","totp_secret","jwt_token","feed_token","telegram_bot_token","telegram_chat_id"])payload[key]="";
  await refresh();
 }catch(error){state.textContent=error.message}
 finally{submit.disabled=false}
});
refresh();window.setInterval(refresh,30000);
</script></body></html>"""


def dashboard_html():
    return HTMLResponse(HTML)
