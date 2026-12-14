import hashlib,json
from bnf_agent.ingestion.csv_reader import read_csv
from bnf_agent.ingestion.depth_jsonl import read_depth_jsonl
from bnf_agent.quality.validator import validate,coverage
from bnf_agent.bars.builder import build_bars
from bnf_agent.liquidity.references import calculate
from bnf_agent.liquidity_depth.engine import analyze as depth_analyze, changes as depth_changes
from bnf_agent.sweep_research.engine import observe,resolve
from bnf_agent.structure.engine import swings,classify_transitions,structure_breaks
from bnf_agent.zones.engine import detect_fvg,detect_order_blocks,update_lifecycle
from bnf_agent.displacement.engine import measure
from bnf_agent.auction.engine import profile
from bnf_agent.execution.engine import execution_records
from bnf_agent.microstructure.engine import quotes
from bnf_agent.market_impact.engine import price_response
from bnf_agent.volatility.engine import regimes
from bnf_agent.positioning.engine import positioning
from bnf_agent.options_context.engine import summarize,aggregate_by_expiry
from bnf_agent.cross_market.engine import basis
from bnf_agent.participant_research.engine import hypotheses
from bnf_agent.evidence.governance import bundle
from bnf_agent.app.config import load
from bnf_agent.app.session import SessionConfig,opening_range
from bnf_agent.app.event_calendar import EventCalendar
from bnf_agent.classification.engine import archive_case
from bnf_agent.classification.automatic import classify_historical_bars
from bnf_agent.instruments.underlying_map import apply_underlying_map
from bnf_agent.analytics.coverage import report as coverage_report
from bnf_agent.analytics.attribution import attribute
from bnf_agent.lifecycle.state import Lifecycle

def _load_json_list(path):
    if not path: return []
    from pathlib import Path
    p=Path(path)
    if not p.exists(): return []
    value=json.loads(p.read_text(encoding="utf-8"))
    if not isinstance(value,list): raise ValueError(f"{p} must contain a JSON array")
    return value

def _calendar_context(rows,path):
    if not path:
        return {"status":"NOT_CONFIGURED","events_by_row":[]}
    from pathlib import Path
    p=Path(path)
    if not p.exists():
        return {"status":"NOT_CONFIGURED","reason":f"Calendar file not found: {p}","events_by_row":[]}
    cal=EventCalendar.load(p)
    items=[]
    for r in rows:
        items.append({"instrument":r["instrument"],"timestamp":r["timestamp"],
                      "nearby_events":cal.around(r["timestamp"],60)})
    return {"status":"OK","events_by_row":items}

def _manual_classifications(rows,path,events):
    cases=_load_json_list(path)
    by_id={e["event_id"]:e for e in events}
    out=[]
    for case in cases:
        missing=[x for x in case.get("source_event_ids",[]) if x not in by_id]
        if missing: raise ValueError("manual classification references unknown event IDs: "+", ".join(missing[:5]))
        out.append(archive_case(case["family"],case["source_event_ids"],
                                case.get("evidence_bundle",{}),case["observed_at"]))
    return out

def run(path,config_path=None,depth_path=None,spot_path=None,options_path=None):
    cfg=load(config_path)
    # Optional source-backed holiday list; no exchange dates are fabricated.
    if cfg.get("session_holidays_file"):
        holiday_path=cfg["session_holidays_file"]
        holidays=_load_json_list(holiday_path)
        if any(not isinstance(x,str) for x in holidays):
            raise ValueError("session_holidays_file must contain ISO date strings")
        cfg["session_holidays"]=holidays
        cfg["session_calendar"]="USER_SUPPLIED"
    rows,parse_errors=read_csv(path)
    if cfg.get("underlying_map_file"):
        mapping=json.loads(open(cfg["underlying_map_file"],encoding="utf-8").read())
        rows=apply_underlying_map(rows,mapping)
    spot_rows,spot_parse_errors=read_csv(spot_path) if spot_path else ([],[])
    options_rows,options_parse_errors=read_csv(options_path) if options_path else ([],[])
    depth,depth_errors=read_depth_jsonl(depth_path) if depth_path else ([],[])
    issues=validate(rows,cfg["max_timestamp_skew_seconds"])
    bad={x["row"] for x in issues if x["code"]=="INVALID_OHLC"}
    clean=[r for r in rows if r.get("row_number") not in bad]
    spot_clean=[r for r in spot_rows if r.get("asset_class")=="SPOT"]
    options_clean=[r for r in options_rows if r.get("asset_class")=="OPTIONS"]
    futures_clean=[r for r in clean if r.get("asset_class")=="FUTURES"]
    # A mixed primary file remains supported, but each cross-asset stream is isolated.
    if not spot_path:
        spot_clean=[r for r in clean if r.get("asset_class")=="SPOT"]
    if not options_path:
        options_clean=[r for r in clean if r.get("asset_class")=="OPTIONS"]
    if not futures_clean:
        futures_clean=[r for r in clean if r.get("asset_class")=="FUTURES"]
    bars=build_bars(clean)
    refs=calculate(bars,cfg["equal_level_tolerance"],cfg["equal_level_min_touches"])
    sw=swings(bars,cfg["swing_lookback"])
    fvg=detect_fvg(bars,cfg["fvg_min_gap"])
    ob=detect_order_blocks(bars,cfg["ob_lookback"],cfg["ob_minimum_body"])
    all_zones=fvg["zones"]+ob["zones"]
    z_events=update_lifecycle(all_zones,bars) if all_zones else []
    sweep=observe(bars,refs) if refs["status"]=="OK" else []
    execs=execution_records(futures_clean); quote=quotes(futures_clean)
    option_records=summarize(options_clean)
    session=SessionConfig(cfg["session_timezone"],cfg["session_open"],cfg["session_close"],tuple(cfg["session_holidays"]))
    session_states=[{"instrument":r["instrument"],"time":r["timestamp"],**session.status(r["timestamp"])} for r in clean]
    outputs={
      "parse_errors":parse_errors,"spot_parse_errors":spot_parse_errors,"options_parse_errors":options_parse_errors,
      "depth_parse_errors":depth_errors,"quality_issues":issues,"coverage":coverage(clean),
      "source_coverage":{"primary_records":len(clean),"spot_records":len(spot_clean),"futures_records":len(futures_clean),"options_records":len(options_clean)},
      "coverage_report":coverage_report(rows,issues),"bars":bars,"liquidity":refs,
      "opening_range":opening_range(bars,cfg["opening_range_start"],cfg["opening_range_minutes"]),
      "session_states":session_states,
      "event_calendar":_calendar_context(clean,cfg.get("event_calendar_file")),
      "sweep_observations":sweep,"sweep_resolutions":resolve(sweep,bars,cfg["sweep_followup_bars"]),
      "structure":sw,"structure_labels":classify_transitions(sw["events"]) if sw["status"]=="OK" else [],
      "structure_breaks":structure_breaks(bars,sw["events"]) if sw["status"]=="OK" else [],
      "fvg":fvg,"order_blocks":ob,"zones":all_zones,"zone_lifecycle":z_events,
      "displacement":measure(bars,cfg["displacement_range_multiple"]),
      "auction":profile(bars,bins=cfg["auction_bins"]),
      "execution_observations":execs,"microstructure":quote,
      "market_impact":price_response(bars,execs),
      "volatility":regimes(bars),"positioning":positioning(clean),
      "options":option_records,"options_expiry_summary":aggregate_by_expiry(option_records),
      "basis":basis(futures_clean,spot_clean,cfg["max_timestamp_skew_seconds"]),
       "classification":{"status":"AUTO_RULES_RETROSPECTIVE" if cfg.get("classification_mode")=="AUTO_RULES_RETROSPECTIVE" else "MANUAL_LABEL_ARCHIVE" if cfg.get("classification_mode")=="MANUAL_LABEL_ARCHIVE" else "NOT_CONFIGURED",
                         "mode":cfg.get("classification_mode"),
                         "cases":[],"reason":"Rule-based historical candle labels only; not forward predictions."},
      "depth_snapshots":depth_analyze(depth),"depth_changes":depth_changes(depth_analyze(depth)),
      "participant_hypotheses":hypotheses(quote),
      "evidence_summary":bundle([{"evidence":"UNKNOWN","reason":"Participant identity and intent are not observable from supplied fields"}]),
      "config":cfg}
    events=[]
    sections=("sweep_observations","structure_labels","structure_breaks","zone_lifecycle","displacement","microstructure","market_impact","depth_snapshots","depth_changes")
    for section in sections:
        collection=outputs[section]
        if isinstance(collection,dict):
            collection=collection.get("events",collection.get("observations",[]))
        for item in collection:
            if not isinstance(item,dict): continue
            payload={"section":section,"data":item,"config_hash":cfg["config_hash"]}
            h=hashlib.sha256(json.dumps(payload,sort_keys=True,default=str).encode()).hexdigest()
            events.append({"event_id":h,"event_type":section,"payload":payload})
    # Deterministic de-duplication is required before lifecycle transitions:
    # the same event can be emitted by multiple source rows/engine passes.
    unique_events=[]; seen_event_ids=set()
    for event in events:
        event_id=event.get("event_id")
        if event_id is None or event_id not in seen_event_ids:
            unique_events.append(event)
            if event_id is not None: seen_event_ids.add(event_id)
    events=unique_events
    outputs["events"]=events
    if cfg.get("classification_mode")=="MANUAL_LABEL_ARCHIVE":
        outputs["classification"]["cases"]=_manual_classifications(rows,cfg.get("classification_labels_file"),events)
        outputs["classification"]["archived_count"]=len(outputs["classification"]["cases"])
    elif cfg.get("classification_mode")=="AUTO_RULES_RETROSPECTIVE":
        outputs["classification"]["cases"]=classify_historical_bars(bars)
        outputs["classification"]["archived_count"]=len(outputs["classification"]["cases"])
    ledger=Lifecycle(); lifecycle=[]
    for e in events:
        at=e["payload"]["data"].get("time") or e["payload"]["data"].get("bar_start") or "UNKNOWN_TIME"
        lifecycle.append(ledger.transition(e["event_id"],"WATCH","research event first recorded",at,[e["event_id"]]))
        lifecycle.append(ledger.transition(e["event_id"],"OBSERVED","source-backed event annotation stored",at,[e["event_id"]]))
    outputs["lifecycle"]=lifecycle
    outputs["attribution"]=[attribute(e,rows,bars) for e in events]
    outputs["depth_input_records"]=len(depth)
    return outputs,rows+spot_rows+options_rows
