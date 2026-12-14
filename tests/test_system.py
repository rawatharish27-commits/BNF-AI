from datetime import datetime,timedelta,timezone
from bnf_agent.bars.builder import build_bars
from bnf_agent.quality.validator import validate
from bnf_agent.lifecycle.state import Lifecycle
from bnf_agent.instruments.registry import Instrument,Registry
from bnf_agent.evidence.governance import bundle
from bnf_agent.analytics.replay import compare

def row(ts,asset="SPOT",symbol="IDX",o=100,h=102,l=99,c=101,**kw):
    return {"timestamp":ts.isoformat(),"instrument":symbol,"asset_class":asset,"open":o,"high":h,"low":l,"close":c,"row_number":2,**kw}
def test_asset_streams_isolated():
    t=datetime(2026,1,1,9,15,tzinfo=timezone.utc)
    bars=build_bars([row(t),row(t,"FUTURES","FUT",volume=9)])
    assert {b["asset_class"] for b in bars}=={"SPOT","FUTURES"}
    assert next(b for b in bars if b["asset_class"]=="SPOT")["volume"] is None
    assert {b["timeframe"] for b in bars}=={"1m","3m","5m","15m"}
def test_invalid_ohlc_flagged():
    t=datetime.now(timezone.utc)
    assert any(x["code"]=="INVALID_OHLC" for x in validate([row(t,o=100,h=99)]))
def test_lifecycle_append_only_and_guarded():
    x=Lifecycle(); x.transition("a","WATCH","created","t1")
    x.transition("a","OBSERVED","observed","t2")
    assert len(x.history)==2
    try: x.transition("a","WATCH","backwards","t3")
    except ValueError: pass
    else: assert False
def test_registry_expiry_required():
    r=Registry()
    try: r.add(Instrument("f","FUTURES","BANKNIFTY"))
    except ValueError: pass
    else: assert False
def test_unknown_evidence_not_promoted():
    b=bundle([{"evidence":"UNKNOWN"}])
    assert len(b["missing_or_unknown"])==1 and not b["supported"]
def test_replay_fingerprint():
    assert compare([{"a":1}],[{"a":1}])["same"]
