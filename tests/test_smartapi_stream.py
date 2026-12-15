import struct
import pytest
from bnf_agent.smartapi.stream import decode_packet, load_tokens, append_tick_sqlite

def make_packet(mode=3):
    size={1:51,2:123,3:379}[mode]
    b=bytearray(size)
    b[0]=mode; b[1]=2; b[2:27]=b"12345"+b"\0"*20
    struct.pack_into("<q",b,27,77)
    struct.pack_into("<q",b,35,1700000000000)
    struct.pack_into("<q",b,43,456700)
    if mode in (2,3):
        for off,val in [(51,10),(59,450000),(67,1000),(91,440000),(99,460000),(107,430000),(115,445000)]:
            struct.pack_into("<q",b,off,val)
        struct.pack_into("<d",b,75,123.0); struct.pack_into("<d",b,83,456.0)
    if mode==3:
        struct.pack_into("<q",b,123,1700000000)
        struct.pack_into("<q",b,131,987654)
        for i in range(10):
            off=147+i*20
            struct.pack_into("<h",b,off,1 if i<5 else 0)
            struct.pack_into("<q",b,off+2,100+i)
            struct.pack_into("<q",b,off+10,450000+i*100)
            struct.pack_into("<h",b,off+18,2)
        for off,val in [(347,500000),(355,400000),(363,600000),(371,300000)]:
            struct.pack_into("<q",b,off,val)
    return bytes(b)

def test_decode_ltp_packet():
    x=decode_packet(make_packet(1))
    assert x["symbol_token"]=="12345" and x["last_price"]==4567.0

def test_decode_quote_packet():
    x=decode_packet(make_packet(2))
    assert x["volume_trade_for_day"]==1000 and x["close"]==4450.0

def test_decode_snap_quote_and_best_five():
    x=decode_packet(make_packet(3))
    assert x["open_interest"]==987654
    assert len(x["best_five_buy"])==5 and len(x["best_five_sell"])==5
    assert x["best_five_buy"][0]["price"]==4500.0
    assert x["week_52_low"]==3000.0
    assert x["oi_change_percent"] is None

def test_short_snap_packet_rejected():
    with pytest.raises(ValueError): decode_packet(make_packet(2)+b"x" if False else make_packet(3)[:147])

def test_tokens_require_explicit_exchange_and_tokens(tmp_path):
    f=tmp_path/"tokens.json"; f.write_text('[{"exchangeType":2,"tokens":["123"]}]')
    assert load_tokens(f)[0]["tokens"]==["123"]
    f.write_text("[]")
    with pytest.raises(ValueError): load_tokens(f)

def test_tick_sqlite_persistence(tmp_path):
    db=tmp_path/"research.sqlite"
    append_tick_sqlite(str(db),{"received_at":"2026-12-14T00:00:00Z","symbol_token":"123","last_price":42.5})
    import sqlite3
    with sqlite3.connect(db) as c:
        assert c.execute("select count(*) from live_ticks").fetchone()[0]==1

def test_stream_errors_redact_credentials(monkeypatch):
    from bnf_agent.smartapi.stream import _safe_message

    monkeypatch.setenv("ANGEL_API_KEY", "private-key")

    assert _safe_message("request failed for private-key") == "request failed for [redacted]"
