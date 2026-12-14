from datetime import datetime,timezone
from bnf_agent.liquidity_depth.engine import analyze,changes
from bnf_agent.zones.engine import detect_order_blocks
from bnf_agent.app.session import SessionConfig
from bnf_agent.options_context.engine import aggregate_by_expiry
from bnf_agent.alerts.delivery import AlertLedger
from bnf_agent.sweep_research.engine import resolve

def test_depth_snapshot_and_change():
    s=analyze([{"timestamp":"t1","instrument":"F","bids":[{"quantity":4}],"asks":[{"quantity":2}]}])
    assert s[0]["imbalance"]==2
    c=changes(s+[{"timestamp":"t2","instrument":"F","bid_displayed_qty":5,"ask_displayed_qty":3}])
    assert c[0]["bid_qty_change"]==1
def test_order_block_engine_requires_config():
    bars=[]
    assert detect_order_blocks(bars)["status"]=="NOT_CONFIGURED"
def test_session_explicitly_unconfigured():
    assert SessionConfig().status("2026-01-01T09:30:00+05:30")["state"]=="NOT_CONFIGURED"
def test_options_grouping_preserves_missing():
    x=aggregate_by_expiry([{"expiry":"2026-01-29","option_type":"CE","volume":3,"oi":None,"iv":None}])
    assert x[0]["volume_sum"]==3 and x[0]["oi_sum"]==0 and x[0]["mean_iv"] is None
def test_alert_dedupe_and_retry():
    a=AlertLedger(); first=a.prepare("e","HEALTH_WARNING")
    assert first["status"]=="PENDING"
    a.mark(first["key"],"FAILED")
    assert a.retry(first["key"])["attempt"]==2
    assert a.prepare("e","HEALTH_WARNING")["status"]=="SUPPRESSED_DUPLICATE"
def test_sweep_resolution_config_gate():
    assert resolve([],[])["status"]=="NOT_CONFIGURED"

def test_ist_session_works_without_system_tzdata():
    state = SessionConfig("Asia/Kolkata", "09:15", "15:30").status("2026-12-14T03:45:00+00:00")
    assert state["state"] == "IN_SESSION"
    assert state["timezone"] == "Asia/Kolkata"


def test_cross_market_requires_separate_spot_and_futures_streams():
    from bnf_agent.cross_market.engine import basis
    futures = [{"asset_class": "FUTURES", "instrument": "BANKNIFTY_FUT", "underlying": "BANKNIFTY",
                "timestamp": "2026-12-14T09:15:00+05:30", "close": 48100.0}]
    spot = [{"asset_class": "SPOT", "instrument": "BANKNIFTY", "underlying": "BANKNIFTY",
             "timestamp": "2026-12-14T09:15:30+05:30", "close": 48000.0}]
    result = basis(futures, spot, 60)
    assert result["status"] == "OK"
    assert result["observations"][0]["basis"] == 100.0
    assert result["observations"][0]["skew_seconds"] == 30.0


def test_cross_market_does_not_use_futures_as_spot():
    from bnf_agent.cross_market.engine import basis
    futures = [{"asset_class": "FUTURES", "instrument": "F", "underlying": "BANKNIFTY",
                "timestamp": "2026-12-14T09:15:00+00:00", "close": 100.0}]
    assert basis(futures, futures, 60)["observations"] == []
