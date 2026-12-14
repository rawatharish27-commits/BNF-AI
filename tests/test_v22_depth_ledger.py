import json
from pathlib import Path
from bnf_agent.ingestion.depth_jsonl import read_depth_jsonl
from bnf_agent.liquidity_depth.engine import analyze
from bnf_agent.storage.sqlite_store import Store

def test_depth_jsonl_validation(tmp_path):
    f=tmp_path/"depth.jsonl"
    f.write_text(json.dumps({"timestamp":"2026-12-14T09:15:00+05:30","instrument":"FUT","bids":[{"price":100,"quantity":5}],"asks":[{"price":101,"quantity":4}]})+"\n"+'{"timestamp":"bad"}')
    rows,errors=read_depth_jsonl(f)
    assert len(rows)==1 and len(errors)==1

def test_depth_level_deltas_are_descriptive():
    rows=[
      {"timestamp":"t1","instrument":"F","bids":[{"price":100,"quantity":5}],"asks":[{"price":101,"quantity":4}]},
      {"timestamp":"t2","instrument":"F","bids":[{"price":100,"quantity":3},{"price":99,"quantity":2}],"asks":[{"price":101,"quantity":4}]}
    ]
    out=analyze(rows)
    assert out[1]["level_changes"]["bid_added"]==[99.0]
    assert out[1]["level_changes"]["bid_qty_delta"]["100.0"]==-2.0

def test_store_integrity_and_config(tmp_path):
    st=Store(tmp_path/"ledger.sqlite")
    st.append_raw([{"x":1}]); st.append_events([{"event_id":"e1","event_type":"TEST"}])
    st.append_config({"version":"v","config_hash":"hash"})
    st.append_depth([{"timestamp":"t","instrument":"F"}])
    assert st.verify()["ok"]
    assert len(st.get("research_events"))==1 and len(st.get("depth_events"))==1
    st.close()

def test_store_raw_and_lifecycle_are_idempotent(tmp_path):
    st = Store(tmp_path / "idempotent.sqlite")
    row = {"asset_class": "FUTURES", "instrument": "BANKNIFTY_FUT", "timestamp": "2026-12-14T09:15:00+05:30"}
    life = {"event_id": "e1", "state": "WATCH", "time": "2026-12-14T09:15:00+05:30"}
    st.append_raw([row]); st.append_raw([row])
    st.append_lifecycle([life]); st.append_lifecycle([life])
    assert len(st.get("raw_events")) == 1
    assert len(st.get("lifecycle")) == 1
    assert st.verify()["ok"]
    st.close()
