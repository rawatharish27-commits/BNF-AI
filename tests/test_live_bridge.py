import json, struct
from datetime import datetime, timedelta, timezone
from bnf_agent.smartapi import live_bridge as lb
from bnf_agent.smartapi.instruments_setup import build
from bnf_agent.smartapi.stream import split_by_mode

IMAP = {"NSE:99926009": {"instrument": "BANKNIFTY-SPOT", "asset_class": "SPOT", "underlying": "BANKNIFTY"},
        "NFO:1001": {"instrument": "BANKNIFTY-FUT-20261230", "asset_class": "FUTURES", "underlying": "BANKNIFTY", "expiry": "2026-12-30"}}

def tick(tok, ex, ts, ltp, cum=None, seq=1):
    d = {"exchange_type": ex, "symbol_token": tok, "sequence_number": seq, "last_price": ltp,
         "exchange_timestamp_ms": int(ts.timestamp() * 1000), "received_at": ts.isoformat()}
    if ex == 2:
        d.update(volume_trade_for_day=cum, last_traded_quantity=15, open_interest=1000,
                 best_five_buy=[{"price": ltp - 1, "quantity": 10, "orders": 1}] * 5,
                 best_five_sell=[{"price": ltp + 1, "quantity": 12, "orders": 1}] * 5)
    return d

def test_sampler_builds_ohlc_rows_with_incremental_volume():
    s = lb.TickSampler(IMAP, 10)
    t0 = datetime(2026, 12, 14, 4, 0, 0, tzinfo=timezone.utc)  # 09:30 IST
    from datetime import timedelta
    for i, (p, c) in enumerate([(100, 1000), (103, 1010), (99, 1025), (101, 1030)]):
        s.ingest(tick("1001", 2, t0 + timedelta(seconds=i), p, c, i))
    s.ingest(tick("99926009", 1, t0, 55000))
    s.ingest(tick("555", 2, t0, 5, 1))                       # unmapped token is ignored
    rows, depth = s.drain(now=t0 + timedelta(seconds=30))
    fut = next(r for r in rows if r["asset_class"] == "FUTURES")
    assert (fut["open"], fut["high"], fut["low"], fut["close"]) == (100, 103, 99, 101)
    assert fut["volume"] == 30.0 and fut["bid"] == 100 and fut["ask"] == 102 and fut["oi"] == 1000
    assert fut["timestamp"].endswith("+05:30") and fut["trade_size"] == 15
    spot = next(r for r in rows if r["asset_class"] == "SPOT")
    assert "volume" not in spot and "bid" not in spot            # index rows carry OHLC only
    assert len(depth) == 1 and s.stats["unmapped"] == 1


def test_sampler_keeps_five_level_depth_for_option_contracts():
    option_map = {
        "NFO:1002": {
            "instrument": "BANKNIFTY-52000-CE",
            "asset_class": "OPTIONS",
            "underlying": "BANKNIFTY",
            "expiry": "2026-12-30",
            "strike": 52000,
            "option_type": "CE",
        }
    }
    sampler = lb.TickSampler(option_map, 10)
    at = datetime(2026, 12, 14, 4, 0, tzinfo=timezone.utc)
    sampler.ingest(tick("1002", 2, at, 150, 1000))

    _, depth = sampler.drain(now=at + timedelta(seconds=30))

    assert len(depth) == 1
    assert depth[0]["asset_class"] == "OPTIONS"
    assert depth[0]["strike"] == 52000
    assert len(depth[0]["bids"]) == 5


def test_rows_flow_through_pipeline(tmp_path):
    import csv
    from bnf_agent.app.pipeline import run
    s = lb.TickSampler(IMAP, 10); t0 = datetime(2026, 12, 14, 4, 0, 0, tzinfo=timezone.utc)
    from datetime import timedelta
    for i in range(120):
        t = t0 + timedelta(seconds=i * 5)
        s.ingest(tick("1001", 2, t, 100 + (i % 7), 1000 + i * 3, i)); s.ingest(tick("99926009", 1, t, 55000 + i))
    rows, _ = s.drain(now=t0 + timedelta(minutes=30))
    f = tmp_path / "w.csv"
    with open(f, "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=lb.FIELDS, extrasaction="ignore"); w.writeheader(); w.writerows(rows)
    data, _ = run(str(f)); assert data["bars"] and data["source_coverage"]["futures_records"] > 0
    assert not data["parse_errors"] and not [i for i in data["quality_issues"] if i["severity"] == "ERROR"]

def test_fast_attribute_matches_original():
    from bnf_agent.analytics.attribution import attribute
    rows = [{"row_number": n} for n in range(1, 8)]
    bars = [{"source_rows": [1, 2]}, {"source_rows": [3]}, {"source_rows": [2, 3]}]
    ev = {"event_id": "e", "payload": {"data": {"source_rows": [3, 2, 99], "time": "t"}}}
    assert lb.fast_attribute(ev, rows, bars) == attribute(ev, rows, bars)

def test_setup_builds_from_official_master_shape():
    m = [{"token": "99926009", "symbol": "Nifty Bank", "name": "BANKNIFTY", "expiry": "", "strike": "-1", "instrumenttype": "AMXIDX", "exch_seg": "NSE"},
         {"token": "1", "symbol": "BANKNIFTY30DEC2026FUT", "name": "BANKNIFTY", "expiry": "30DEC2026", "strike": "-1", "instrumenttype": "FUTIDX", "exch_seg": "NFO", "tick_size": "5.000000", "lotsize": "15"},
         {"token": "0", "symbol": "BANKNIFTY30NOV2026FUT", "name": "BANKNIFTY", "expiry": "30NOV2026", "strike": "-1", "instrumenttype": "FUTIDX", "exch_seg": "NFO", "tick_size": "5.000000", "lotsize": "15"}]
    n = 100
    for k in range(50000, 52000, 100):
        for ty in ("CE", "PE"):
            n += 1; m.append({"token": str(n), "symbol": f"BANKNIFTY30DEC2026{k}{ty}", "name": "BANKNIFTY", "expiry": "30DEC2026", "strike": f"{k*100}.0", "instrumenttype": "OPTIDX", "exch_seg": "NFO", "tick_size": "5.000000", "lotsize": "15"})
    tokens, imap, summ = build(m, 51000, 2, today=datetime(2026, 12, 14).date())
    assert summ["future"] == "BANKNIFTY30DEC2026FUT" and summ["option_contracts"] == 10   # 5 strikes x CE/PE
    assert imap["NSE:99926009"]["asset_class"] == "SPOT" and tokens[0]["mode"] == 1
    assert all(v["strike"] % 100 == 0 for v in imap.values() if v["asset_class"] == "OPTIONS")
    assert imap["NFO:1"]["tick_size"] == 0.05 and imap["NFO:1"]["lot_size"] == 15

def test_split_by_mode_strips_mode_key():
    g = [{"exchangeType": 1, "tokens": ["a"], "mode": 1}, {"exchangeType": 2, "tokens": ["b"]}]
    out = split_by_mode(g, 3)
    assert out[1] == [{"exchangeType": 1, "tokens": ["a"]}] and out[3] == [{"exchangeType": 2, "tokens": ["b"]}]

def test_market_state_after_hours():
    assert lb.market_state(datetime(2026, 12, 14, 10, 38, tzinfo=timezone.utc)) == "CLOSED_AFTER_HOURS"   # 16:08 IST
    assert lb.market_state(datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)) == "CLOSED_AFTER_HOURS"    # 15:30 IST
    assert lb.market_state(datetime(2026, 12, 14, 5, 0, tzinfo=timezone.utc)) == "OPEN"


def test_live_engine_archives_raw_ticks(tmp_path, monkeypatch):
    from bnf_agent.smartapi import stream

    tokens = tmp_path / "tokens.json"
    tokens.write_text('[{"exchangeType":2,"tokens":["1001"]}]', encoding="utf-8")
    instruments = tmp_path / "instruments.json"
    instruments.write_text(json.dumps(IMAP), encoding="utf-8")
    config = tmp_path / "research.json"
    config.write_text("{}", encoding="utf-8")
    calls = {}

    class NoStartThread:
        def __init__(self, *args, **kwargs):
            pass

        def start(self):
            pass

    monkeypatch.setattr(lb.threading, "Thread", NoStartThread)
    monkeypatch.setattr(stream, "run_stream", lambda *args, **kwargs: calls.update(args=args, kwargs=kwargs))
    engine = lb.LiveEngine(
        str(tokens),
        str(instruments),
        db=str(tmp_path / "research.sqlite"),
        config=str(config),
        out_dir=str(tmp_path / "live"),
        stream_status=str(tmp_path / "stream-status.json"),
    )
    monkeypatch.setattr(engine, "_set_status", lambda *args, **kwargs: None)
    monkeypatch.setattr(engine, "cycle", lambda: None)

    engine.run()

    assert calls["kwargs"]["raw_log"] is True
    assert calls["args"][1].endswith("ticks.jsonl")
