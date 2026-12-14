def test_api_quality_uses_configured_skew(tmp_path, monkeypatch):
    import pytest
    pytest.importorskip("fastapi")
    from bnf_agent import api
    from bnf_agent.storage.sqlite_store import Store
    db = tmp_path / "api.sqlite"
    store = Store(db)
    store.append_raw([{
        "asset_class": "FUTURES", "instrument": "BANKNIFTY_FUT",
        "timestamp": "2026-12-14T09:15:00+05:30",
        "receive_time": "2026-12-14T09:15:20+05:30",
        "open": 100.0, "high": 102.0, "low": 99.0, "close": 101.0,
        "volume": None, "bid": None, "ask": None, "bid_size": None,
        "ask_size": None, "trade_price": None, "trade_size": None,
        "oi": None, "iv": None, "sequence": None, "row_number": 2
    }])
    store.close()
    config = tmp_path / "research.json"
    config.write_text('{"version":"test-v1","max_timestamp_skew_seconds":5}')
    monkeypatch.setattr(api, "DB", db)
    monkeypatch.setattr(api, "CONFIG", config)
    result = api.quality()
    assert result["config_version"] == "test-v1"
    assert any(x["code"] == "EVENT_RECEIVE_SKEW" for x in result["issues"])
