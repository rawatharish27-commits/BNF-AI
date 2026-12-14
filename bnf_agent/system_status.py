"""Evidence-based readiness for the 27 BNF research engines."""
from __future__ import annotations
import importlib.util, json
from datetime import datetime, timezone
from pathlib import Path

ENGINE_SPECS = [
("E00","Instrument registry","bnf_agent.instruments.registry",None),
("E01","Ingestion and normalization","bnf_agent.ingestion.csv_reader","source_coverage"),
("E02","Quality and synchronization","bnf_agent.quality.validator","quality_issues"),
("E03","Multi-timeframe bars","bnf_agent.bars.builder","bars"),
("E04","Liquidity references","bnf_agent.liquidity.references","liquidity"),
("E05","Liquidity depth and resiliency","bnf_agent.liquidity_depth.engine","depth_snapshots"),
("E06","Sweep research","bnf_agent.sweep_research.engine","sweep_observations"),
("E07","Market structure","bnf_agent.structure.engine","structure"),
("E08","FVG and order-block zones","bnf_agent.zones.engine","zones"),
("E09","Displacement","bnf_agent.displacement.engine","displacement"),
("E10","Auction context","bnf_agent.auction.engine","auction"),
("E11","Futures execution/orderflow","bnf_agent.execution.engine","execution_observations"),
("E12","Microstructure","bnf_agent.microstructure.engine","microstructure"),
("E13","Market impact","bnf_agent.market_impact.engine","market_impact"),
("E14","Volatility regime","bnf_agent.volatility.engine","volatility"),
("E15","Futures positioning","bnf_agent.positioning.engine","positioning"),
("E16","Options context","bnf_agent.options_context.engine","options"),
("E17","Cross-market basis","bnf_agent.cross_market.engine","basis"),
("E18","Session/event context","bnf_agent.app.session","session_states"),
("E19","Participant behaviour research","bnf_agent.participant_research.engine","participant_hypotheses"),
("E20","Evidence governance","bnf_agent.evidence.governance","evidence_summary"),
("E21","Research classification","bnf_agent.classification.engine","classification"),
("E22","Lifecycle and alert ledger","bnf_agent.lifecycle.state","lifecycle"),
("E23","Candle/event attribution","bnf_agent.analytics.attribution","attribution"),
("E24","Dashboard/API","bnf_agent.api",None),
("E25","Replay and analytics","bnf_agent.analytics.replay","events"),
("E26","Storage/audit/configuration","bnf_agent.storage.sqlite_store","config"),
]

def _status(code,d):
    fut=[v for k,v in d.get("coverage",{}).items() if k.startswith("FUTURES:")]
    src=d.get("source_coverage",{})
    if code=="E21":
        if d.get("config",{}).get("classification_mode")=="MANUAL_LABEL_ARCHIVE":
            return "PARTIAL","Manual label archiving is configured; automatic family inference is intentionally not enabled."
        return "NOT_CONFIGURED","Classification mode is not configured."
    if code=="E05" and not d.get("depth_input_records"): return "PARTIAL","No displayed-depth snapshots supplied."
    if code=="E11" and not d.get("execution_observations"): return "PARTIAL","No futures trade_price + trade_size records."
    if code=="E12" and not any(x.get("spread") is not None for x in d.get("microstructure",[])): return "PARTIAL","No usable bid/ask quotes; spread coverage is zero."
    if code=="E15" and sum(x.get("oi_count",0) for x in fut)==0: return "PARTIAL","Futures open-interest coverage is zero."
    if code=="E16" and not src.get("options_records"): return "PARTIAL","No options contract records supplied."
    if code=="E17":
        b=d.get("basis",{})
        if not src.get("spot_records") or b.get("status")!="OK" or not b.get("observations"): return "PARTIAL","Mapped, time-aligned Spot/Futures observations unavailable."
    if code=="E18" and d.get("config",{}).get("session_calendar")=="NOT_CONFIGURED": return "PARTIAL","Session clock ran; holiday/event calendar is not configured."
    if code=="E04" and d.get("liquidity",{}).get("status")!="OK": return "NOT_CONFIGURED","Liquidity reference thresholds are not configured."
    if code=="E07" and d.get("structure",{}).get("status")!="OK": return "NOT_CONFIGURED","Structure lookback is not configured."
    if code=="E08" and (d.get("fvg",{}).get("status")!="OK" or d.get("order_blocks",{}).get("status")!="OK"): return "PARTIAL","FVG/order-block configuration is incomplete."
    if code=="E10":
        return auction_readiness(d.get("auction",{}))
    if code=="E14" and not d.get("volatility"): return "PARTIAL","Insufficient completed bars for volatility window."
    if code=="E13" and not d.get("market_impact"): return "PARTIAL","No descriptive price-response observations were produced."
    if code=="E19":
        hypotheses=d.get("participant_hypotheses",[])
        if not hypotheses or not any(any(v is not None for v in x.get("observable_facts",{}).values()) for x in hypotheses):
            return "PARTIAL","No usable quote/depth activity fields; participant attribution remains unsupported."
    if code=="E00": return "PASS","Instrument registry module is importable."
    if code=="E24":
        return ("PASS","API module importable; server health reported separately.") if importlib.util.find_spec("fastapi") else ("PARTIAL","FastAPI dependency is missing.")
    if code=="E01":
        if not src.get("primary_records"): return "NOT_RUN","No primary source records."
        if d.get("parse_errors"): return "PARTIAL",f"{len(d['parse_errors'])} primary CSV parse errors."
    if code=="E02" and any(x.get("severity")=="ERROR" for x in d.get("quality_issues",[])): return "PARTIAL","Validation errors found."
    if code=="E03" and not d.get("bars"): return "PARTIAL","No bars produced."
    if code=="E06" and not d.get("sweep_observations"): return "PARTIAL","No sweep observations produced."
    if code=="E09" and not d.get("displacement"): return "PARTIAL","No displacement observations produced."
    if code=="E13" and not d.get("market_impact"): return "PARTIAL","No market-impact observations produced."
    if code=="E19" and not d.get("participant_hypotheses"): return "PARTIAL","No observable participant hypotheses produced."
    if code=="E22" and not d.get("lifecycle"): return "PARTIAL","No lifecycle transitions generated."
    if code=="E23" and not d.get("attribution"): return "PARTIAL","No event attribution generated."
    if code=="E25" and not d.get("events"): return "PARTIAL","No research events available for replay."
    return "PASS","Pipeline output present; inspect source coverage and engine limitations."


def auction_readiness(auction):
    if auction.get("status")!="OK":
        return "NOT_CONFIGURED","Auction profile bin configuration is missing."
    profiles=auction.get("profiles",[])
    if not profiles:
        return "PARTIAL","No usable volume profiles were produced."
    if not any(isinstance(x.get("total_volume"),(int,float)) and x["total_volume"]>0 for x in profiles):
        return "PARTIAL","All supplied auction-profile volume is zero; volume-based auction context is unusable."
    return "PASS","Positive supplied volume supports a bar-close allocation proxy; not tick-level volume-at-price."


def build_engine_report(data=None,project_root="."):
    d=data or {}; out=[]
    for code,name,module,key in ENGINE_SPECS:
        try: available=importlib.util.find_spec(module) is not None
        except (ImportError,ModuleNotFoundError,ValueError): available=False
        if not available: status,detail="FAILED","Required module cannot be found."
        elif key is not None and key not in d: status,detail="NOT_RUN","No successful pipeline result recorded."
        else: status,detail=_status(code,d)
        out.append({"id":code,"engine":name,"status":status,"module":module,"detail":detail})
    counts={s:sum(x["status"]==s for x in out) for s in ("PASS","PARTIAL","NOT_CONFIGURED","NOT_RUN","FAILED")}
    return {"generated_at":datetime.now(timezone.utc).isoformat(),"engine_count":len(out),"counts":counts,
            "engines":out,"data_coverage":d.get("coverage",{}),"source_coverage":d.get("source_coverage",{})}

def save_engine_report(data,path="data/engine_status.json"):
    r=build_engine_report(data); p=Path(path); p.parent.mkdir(parents=True,exist_ok=True)
    p.write_text(json.dumps(r,indent=2),encoding="utf-8"); return r
