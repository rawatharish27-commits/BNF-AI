import argparse,json
from bnf_agent.app.pipeline import run
from bnf_agent.storage.sqlite_store import Store
from bnf_agent.analytics.export import export
from bnf_agent.analytics.replay import fingerprint

def main():
    p=argparse.ArgumentParser("bnf-agent"); s=p.add_subparsers(dest="cmd",required=True)
    for cmd in ("validate","run","replay"):
        q=s.add_parser(cmd); q.add_argument("csv"); q.add_argument("--db",default="data/research.sqlite"); q.add_argument("--config"); q.add_argument("--depth-jsonl",help="optional displayed-depth JSONL input"); q.add_argument("--spot-csv",help="separate Spot OHLC CSV"); q.add_argument("--options-csv",help="separate Options contract CSV")
    q=s.add_parser("smartapi-snapshot", help="fetch read-only Angel One FULL quote snapshots")
    q.add_argument("--tokens-json",required=True,help="JSON file: {\"NFO\":[\"token\"]}")
    q.add_argument("--instrument-map",required=True,help="JSON metadata keyed by EXCHANGE:TOKEN")
    q.add_argument("--out-csv",default="data/smartapi_snapshot.csv")
    q.add_argument("--out-depth",default="data/smartapi_depth.jsonl")
    q=s.add_parser("smartapi-stream", help="run read-only Angel One WebSocket 2.0 market-data stream")
    q.add_argument("--tokens-json",required=True)
    q.add_argument("--out",default="data/live_ticks.jsonl")
    q.add_argument("--status",default="data/stream_status.json")
    q.add_argument("--mode",type=int,choices=(1,2,3),default=3)
    q=s.add_parser("smartapi-login", help="log in to Angel One (PIN+TOTP) and cache the session locally")
    q=s.add_parser("smartapi-connect", help="end-to-end live check: login, REST profile + quote, WebSocket")
    q.add_argument("--tokens-json",default="config/smartapi_tokens.json")
    q.add_argument("--ws-wait",type=int,default=8,help="seconds to wait for a first WebSocket packet")
    q=s.add_parser("smartapi-setup", help="auto-build BANKNIFTY token list + instrument map from the official master")
    q.add_argument("--master",default="data/OpenAPIScripMaster.json")
    q.add_argument("--atm",type=float,help="ATM level; default = live REST LTP of the BANKNIFTY index")
    q.add_argument("--strikes",type=int,default=10,help="option strikes each side of ATM")
    q=s.add_parser("live-run", help="LIVE mode: WebSocket -> bars -> all engines -> DB/dashboard (market data only)")
    q.add_argument("--tokens-json",default="config/smartapi_tokens.json")
    q.add_argument("--instrument-map",default="config/smartapi_instruments.json")
    q.add_argument("--interval",type=int,default=60,help="seconds between analysis passes")
    q.add_argument("--sample-seconds",type=int,default=10)
    q.add_argument("--mode",type=int,choices=(1,2,3),default=3)
    q=s.add_parser("sync-instrument-master",help="download official Angel One instrument master for local reference")
    q.add_argument("--out",default="data/OpenAPIScripMaster.json")
    s.add_parser("system-check")
    q=s.add_parser("report"); q.add_argument("--db",default="data/research.sqlite")
    q=s.add_parser("export"); q.add_argument("--db",default="data/research.sqlite"); q.add_argument("--out",default="exports")
    q=s.add_parser("verify"); q.add_argument("--db",default="data/research.sqlite")
    a=p.parse_args()
    if a.cmd=="smartapi-setup":
        from bnf_agent.smartapi.instruments_setup import setup
        print(json.dumps(setup(a.master,atm=a.atm,strikes_each_side=a.strikes),indent=2)); return
    if a.cmd=="live-run":
        from bnf_agent.smartapi.live_bridge import LiveEngine
        LiveEngine(a.tokens_json,a.instrument_map,mode=a.mode,interval=a.interval,sample_seconds=a.sample_seconds).run()
        return
    if a.cmd=="smartapi-login":
        from bnf_agent.smartapi.auth import ensure_session
        print(json.dumps({"status":"SESSION_READY",**ensure_session(force=True)},indent=2)); return
    if a.cmd=="smartapi-connect":
        from bnf_agent.smartapi.auth import connect_check
        rep=connect_check(a.tokens_json,ws_wait=a.ws_wait)
        print(json.dumps(rep,indent=2))
        raise SystemExit(0 if rep.get("ready") else 1)
    if a.cmd=="smartapi-stream":
        from bnf_agent.smartapi.stream import run_stream
        run_stream(a.tokens_json,a.out,a.status,a.mode)
        return
    if a.cmd=="sync-instrument-master":
        from pathlib import Path
        from urllib.request import Request, urlopen
        url="https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"
        target=Path(a.out); target.parent.mkdir(parents=True,exist_ok=True)
        req=Request(url,headers={"User-Agent":"BNF-Agent-Research/2.4"})
        with urlopen(req,timeout=45) as response:
            payload=response.read()
        parsed=json.loads(payload.decode("utf-8"))
        if not isinstance(parsed,list) or not parsed:
            raise SystemExit("Instrument master response was empty or invalid; existing file unchanged.")
        tmp=target.with_suffix(target.suffix+".tmp"); tmp.write_bytes(payload); tmp.replace(target)
        print(json.dumps({"status":"DOWNLOADED","records":len(parsed),"path":str(target)},indent=2))
        return
    if a.cmd=="smartapi-snapshot":
        from pathlib import Path
        import csv
        from bnf_agent.smartapi.market_data import fetch_full_quotes,enrich_instrument_metadata,depth_to_jsonl
        tokens=json.loads(Path(a.tokens_json).read_text(encoding="utf-8"))
        imap=json.loads(Path(a.instrument_map).read_text(encoding="utf-8"))
        from bnf_agent.smartapi.auth import ensure_session
        ensure_session()  # uses/refreshes the cached session; manual env tokens still work
        result=fetch_full_quotes(tokens)
        records=enrich_instrument_metadata(result["records"],imap)
        fields=["timestamp","receive_time","instrument","asset_class","open","high","low","close","volume","oi","bid","ask","bid_size","ask_size","strike","expiry","underlying","option_type","exchange","symbol_token","last_price","last_trade_qty","average_price","source"]
        Path(a.out_csv).parent.mkdir(parents=True,exist_ok=True)
        with open(a.out_csv,"w",newline="",encoding="utf-8") as f:
            w=csv.DictWriter(f,fieldnames=fields,extrasaction="ignore"); w.writeheader(); w.writerows(records)
        Path(a.out_depth).parent.mkdir(parents=True,exist_ok=True)
        Path(a.out_depth).write_text(depth_to_jsonl(records),encoding="utf-8")
        print(json.dumps({"requested":result["requested"],"received":len(records),"unfetched":result["unfetched"],"csv":a.out_csv,"depth_jsonl":a.out_depth},indent=2)); return
    if a.cmd in {"validate","run","replay"}:
        data,rows=run(a.csv,a.config,a.depth_jsonl,a.spot_csv,a.options_csv)
        replay_check=None
        if a.cmd=="replay":
            replay_data,_=run(a.csv,a.config,a.depth_jsonl,a.spot_csv,a.options_csv)
            replay_check={"mode":"DETERMINISTIC_RESEARCH_REPLAY",
                          "same_event_fingerprint":fingerprint(data["events"])==fingerprint(replay_data["events"]),
                          "event_fingerprint":fingerprint(data["events"]),
                          "event_count":len(data["events"])}
        summary={"records":len(rows),"quality_issues":len(data["quality_issues"]),
                 "depth_parse_errors":len(data["depth_parse_errors"]),"depth_input_records":data["depth_input_records"],
                 "bars":len(data["bars"]),"events":len(data["events"]),"coverage":data["coverage"],"source_coverage":data["source_coverage"]}
        if a.cmd=="validate": print(json.dumps(summary,indent=2)); return
        from bnf_agent.system_status import save_engine_report
        engine_report=save_engine_report(data)
        st=Store(a.db); st.append_raw(rows); st.append_events(data["events"]); st.append_lifecycle(data["lifecycle"])
        st.append_config(data["config"])
        if a.depth_jsonl:
            from bnf_agent.ingestion.depth_jsonl import read_depth_jsonl
            depth,_=read_depth_jsonl(a.depth_jsonl); st.append_depth(depth)
        st.close(); export(data,"exports/latest")
        result={"database":a.db,**summary,"engine_status":engine_report["counts"]}
        if a.cmd=="replay": result["replay"]=replay_check
        print(json.dumps(result,indent=2)); return
    if a.cmd=="system-check":
        from bnf_agent.system_status import build_engine_report
        print(json.dumps(build_engine_report(),indent=2)); return
    st=Store(a.db)
    if a.cmd=="report":
        print(json.dumps({t:len(st.get(t)) for t in ("raw_events","research_events","lifecycle","depth_events","config_versions")},indent=2))
    elif a.cmd=="verify": print(json.dumps(st.verify(),indent=2))
    else:
        d={"stored_events":st.get("research_events"),"stored_records":st.get("raw_events"),"stored_depth":st.get("depth_events")}
        print(export(d,a.out))
    st.close()
if __name__=="__main__": main()
