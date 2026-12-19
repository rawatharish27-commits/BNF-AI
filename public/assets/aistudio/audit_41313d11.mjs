// Run from a disposable built checkout. Uses a new data directory and synthetic inputs only.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const root=process.cwd();
if(!fs.existsSync('dist/src/store.js'))throw Error('Run npm run build first in the disposable checkout');
const tmp=fs.mkdtempSync(path.join(root,'data','probe-'));
process.env.BNF_DB_PATH=path.join(tmp,'probe.sqlite');
process.env.BNF_DISABLE_AUTOSTART='1';
const get=file=>import(pathToFileURL(path.join(root,file)));
const {runAdaptiveSignalsPaperSimulation}=await get('dist/src/paper_sim.js');
const {resampleBars,marketState,loadHolidays,store}=await get('dist/src/store.js');
const {ResearchDatabase}=await get('dist/src/db.js');
const {buildValidatedTradePlan}=await get('dist/src/trade_plan.js');
for(const riskPercent of [1,0]){
 const p=buildValidatedTradePlan({instrument:'TEST',assetClass:'FUTURES',scenario:{scenario_id:'S03',direction:'BULLISH',invalidation_level:990},entryReferencePrice:1000,atr20:8,lotSize:10,capital:10000,riskPercent,estimatedCostPerLot:40,spreadPoints:0,slippagePoints:0});
 console.log('risk',riskPercent,p?.status,p?.allowed_risk_amount,p?.max_loss_amount,p?.quantity,p?.estimated_charges);
}
function makeBaseSeries(count, startPrice = 8500) {
  const startMs = Date.parse("2026-12-01T03:45:00.000Z");
  const rows = [];
  let px = startPrice;
  for (let i = 0; i < count; i++) {
    const open = Math.round(px * 100) / 100;
    const close = Math.round((open + (i % 2 === 0 ? 14 : -10)) * 100) / 100;
    const high = Math.round((Math.max(open, close) + 18) * 100) / 100;
    const low = Math.round((Math.min(open, close) - 18) * 100) / 100;
    rows.push({
      instrument: "NIFTY-FUT-TEST",
      asset_class: "FUTURES",
      underlying: "NIFTY",
      timestamp: new Date(startMs + i * 300_000).toISOString(),
      open,
      high,
      low,
      close,
      volume: 3000 + i * 25,
      oi: 1_000_000 + i * 100,
    });
    px = close;
  }
  return rows;
}
  const barsA = makeBaseSeries(40, 52000);
  // Prior lookback max high = ~52035; place swing at 22..29 high up to 52280 so opposing liquidity >= 1.5R & != 2R
  barsA[25] = { ...barsA[25], open: 52050, high: 52320, low: 52030, close: 52040 };
  barsA[30] = { ...barsA[30], open: 52000, low: 51880, high: 52120, close: 52100 };

for(const mode of ["clean","foreign","bad"]) {if(mode!=="clean") barsA[32]={...barsA[32],instrument:mode==="foreign"?"OTHER":barsA[32].instrument,high:54000,low:mode==="bad"?55000:52000};
  const simStruct = runAdaptiveSignalsPaperSimulation({
    sortedBars: barsA,
    signalSnapshots: [
      {
        index: 30,
        timestamp: barsA[30].timestamp,
        instrument: "NIFTY-FUT-TEST",
        timeframe: "5m",
        atr20: 40,
        overall_status: "CONFIRMED_AS_RESEARCH",
        top_scenario_id: "S03",
        top_direction: "BULLISH",
        top_status: "CONFIRMED_AS_RESEARCH",
        invalidation_level: barsA[30].close - 80,
        reference_high: barsA[30].close + 160, // ~1.9R -> >= 1.5R structural target
        reference_low: barsA[30].close - 120,
      },
    ],
    opts: {
      underlying: "NIFTY",
      instrument: "NIFTY-FUT-TEST",
      timeframe: "5m",
      split_boundaries: { train_end: 36, val_end: 38, embargo_bars: 4 },
      horizon_bars: 4,
    },
  });
const t=simStruct.trades[0];console.log(mode,t?.exit_reason,t?.gross_points,t?.net_points,t?.fee_cost+t?.slippage_cost+t?.spread_cost,simStruct.quarantine_reasons)}
const b=barsA[0];for(const m of [30,60])console.log(m,b.timestamp,resampleBars([b],m)[0].timestamp)
const d=new ResearchDatabase(path.join(tmp,"roundtrip.sqlite"));d.saveHistoryCandles(b.instrument,"FIVE_MINUTE","fixture",b.timestamp,[{...b,bid:51998,ask:52001}]);console.log(d.loadHistoryCandles(b.instrument,"FIVE_MINUTE").candles[0])
console.log(marketState(new Date("2027-01-26T06:00Z"),loadHolidays().holidays))
store.setMtfHistory(b.instrument,"5m",barsA.slice(0,6));
console.log("3m fallback",store.getBarsForTimeframe("NIFTY","FUTURES","3m",b.instrument).map(x=>[x.timestamp,x.close]));
const {state,fetchCoreSnapshot}=await get('public/ui/core.js');
state.data.candles={instrument:'OLD'};
let attempts=0;
globalThis.fetch=async()=>{attempts++;throw Error('offline')};
await fetchCoreSnapshot(true);
console.log('offline',attempts,!!state.lastPollAt,state.coreError,state.data.candles);
process.exit(0);
