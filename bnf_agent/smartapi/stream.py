"""Angel One SmartAPI WebSocket 2.0 read-only market-data stream.

Supports LTP/QUOTE/SNAP_QUOTE packet decoding. No order APIs are imported or called.
"""
from __future__ import annotations
import json, os, struct, threading, time
from datetime import datetime, timezone
from pathlib import Path

WS_URL = "wss://smartapisocket.angelone.in/smart-stream"
EXCHANGE_TYPES = {"NSE": 1, "NFO": 2, "BSE": 3, "BFO": 4, "MCX": 5, "NCX": 7, "CDS": 13}

def _safe_message(value):
    message = str(value)
    for key in ("ANGEL_API_KEY", "ANGEL_CLIENT_CODE", "ANGEL_PIN", "ANGEL_TOTP_SECRET",
                "ANGEL_JWT_TOKEN", "ANGEL_FEED_TOKEN"):
        secret = os.getenv(key)
        if secret:
            message = message.replace(secret, "[redacted]")
    return message[:300]

def _i64(buf, start):
    return struct.unpack_from("<q", buf, start)[0]

def decode_packet(buf: bytes) -> dict:
    """Decode SmartAPI WebSocket 2.0 LTP/QUOTE/SNAP_QUOTE packets.

    Layout follows Angel One's published little-endian packet table:
    LTP=51 bytes, QUOTE=123 bytes, SNAP_QUOTE=379 bytes.
    """
    if len(buf) < 51:
        raise ValueError(f"packet too short: {len(buf)}")
    mode = buf[0]
    if mode not in (1, 2, 3):
        raise ValueError(f"unsupported subscription mode: {mode}")
    out = {
        "subscription_mode": mode,
        "exchange_type": buf[1],
        "symbol_token": buf[2:27].split(b"\0", 1)[0].decode("ascii", "replace"),
        "sequence_number": _i64(buf, 27),
        "exchange_timestamp_ms": _i64(buf, 35),
        "last_traded_price_raw": _i64(buf, 43),
        "last_price": _i64(buf, 43) / 100.0,
    }
    if mode == 1:
        return out
    if len(buf) < 123:
        raise ValueError(f"QUOTE packet must be at least 123 bytes; got {len(buf)}")
    out.update({
        "last_traded_quantity": _i64(buf, 51),
        "average_traded_price": _i64(buf, 59) / 100.0,
        "volume_trade_for_day": _i64(buf, 67),
        "total_buy_quantity": struct.unpack_from("<d", buf, 75)[0],
        "total_sell_quantity": struct.unpack_from("<d", buf, 83)[0],
        "open": _i64(buf, 91) / 100.0,
        "high": _i64(buf, 99) / 100.0,
        "low": _i64(buf, 107) / 100.0,
        "close": _i64(buf, 115) / 100.0,
    })
    if mode == 2:
        return out
    if len(buf) < 379:
        raise ValueError(f"SNAP_QUOTE packet must be 379 bytes; got {len(buf)}")
    out.update({
        "last_traded_timestamp": _i64(buf, 123),
        "open_interest": _i64(buf, 131),
        # Angel One documents this field as dummy/garbage: intentionally do not use it.
        "oi_change_percent": None,
    })
    buys, sells = [], []
    for idx in range(10):
        off = 147 + idx * 20
        flag = struct.unpack_from("<h", buf, off)[0]
        qty = _i64(buf, off + 2)
        price = _i64(buf, off + 10) / 100.0
        orders = struct.unpack_from("<h", buf, off + 18)[0]
        level = {"flag": flag, "quantity": qty, "price": price, "orders": orders}
        (buys if idx < 5 else sells).append(level)
    out["best_five_buy"] = buys
    out["best_five_sell"] = sells
    out["upper_circuit"] = _i64(buf, 347) / 100.0
    out["lower_circuit"] = _i64(buf, 355) / 100.0
    out["week_52_high"] = _i64(buf, 363) / 100.0
    out["week_52_low"] = _i64(buf, 371) / 100.0
    return out

def append_tick_sqlite(db_path, tick):
    """Persist a raw market tick in a separate SQLite table; does not alter research events."""
    import sqlite3
    from pathlib import Path
    Path(db_path).parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(db_path, timeout=20) as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS live_ticks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            received_at TEXT NOT NULL,
            exchange_timestamp_ms INTEGER,
            exchange_type INTEGER,
            symbol_token TEXT NOT NULL,
            subscription_mode INTEGER,
            last_price REAL,
            volume_trade_for_day INTEGER,
            open_interest INTEGER,
            payload_json TEXT NOT NULL
        )""")
        conn.execute("""INSERT INTO live_ticks
            (received_at, exchange_timestamp_ms, exchange_type, symbol_token,
             subscription_mode, last_price, volume_trade_for_day, open_interest, payload_json)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (tick.get("received_at"), tick.get("exchange_timestamp_ms"),
             tick.get("exchange_type"), tick.get("symbol_token"),
             tick.get("subscription_mode"), tick.get("last_price"),
             tick.get("volume_trade_for_day"), tick.get("open_interest"),
             json.dumps(tick, separators=(",", ":"))))

def load_tokens(path):
    obj=json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(obj,list) or not obj:
        raise ValueError("tokens JSON must be a non-empty list of {exchangeType,tokens}")
    total=0
    for group in obj:
        if group.get("exchangeType") not in set(EXCHANGE_TYPES.values()):
            raise ValueError(f"invalid exchangeType: {group.get('exchangeType')}")
        if not isinstance(group.get("tokens"),list) or not group["tokens"]:
            raise ValueError("each token group needs a non-empty tokens list")
        total += len(group["tokens"])
    if total > 1000:
        raise ValueError("SmartAPI WebSocket subscription quota documented as 1000 token-mode subscriptions")
    return obj

def _auto_session():
    """Load local credentials and establish/validate a SmartAPI session."""
    from bnf_agent.smartapi.auth import ensure_session
    return ensure_session()

def split_by_mode(groups, default_mode):
    """Group token groups by subscription mode. A group may carry its own optional "mode"
    (1=LTP, 2=QUOTE, 3=SNAP_QUOTE), e.g. LTP for index tokens; the key is not sent to Angel."""
    by_mode={}
    for g in groups:
        m=g.get("mode",default_mode)
        if m not in (1,2,3): raise ValueError(f"invalid group mode: {m}")
        by_mode.setdefault(m,[]).append({k:v for k,v in g.items() if k!="mode"})
    return by_mode

def run_stream(tokens_path, out_path="data/live_ticks.jsonl", status_path="data/stream_status.json",
               mode=3, reconnect_delay=5, max_reconnect_delay=60, on_tick=None, raw_log=True):
    """on_tick(tick): optional callback per decoded packet (live pipeline).
    raw_log=False skips the per-tick JSONL/SQLite archive (used by live mode to save phone storage)."""
    try:
        import websocket
    except ImportError as exc:
        raise RuntimeError("websocket-client dependency missing; install project dependencies") from exc
    _auto_session()
    required=("ANGEL_API_KEY","ANGEL_JWT_TOKEN","ANGEL_CLIENT_CODE","ANGEL_FEED_TOKEN")
    missing=[x for x in required if not os.getenv(x)]
    if missing:
        raise RuntimeError("Missing local environment variables: "+", ".join(missing))
    tokens=load_tokens(tokens_path)
    if mode not in (1,2,3):
        raise ValueError("mode must be 1 (LTP), 2 (QUOTE), or 3 (SNAP_QUOTE)")
    out=Path(out_path); out.parent.mkdir(parents=True,exist_ok=True)
    status=Path(status_path); status.parent.mkdir(parents=True,exist_ok=True)
    stop=threading.Event()
    def set_status(state, **extra):
        payload={"state":state,"updated_at":datetime.now(timezone.utc).isoformat(),
                 "mode":mode,"token_groups":len(tokens),**extra}
        status.write_text(json.dumps(payload,indent=2),encoding="utf-8")
    delay=reconnect_delay
    first_connect=True
    while not stop.is_set():
        if not first_connect:
            _auto_session()  # session may have expired while disconnected; re-login if possible
        first_connect=False
        received={"count":0,"last_tick":None}
        heartbeat_stop=threading.Event()
        def on_open(ws):
            nonlocal delay
            delay=reconnect_delay
            for i,(m,grp) in enumerate(sorted(split_by_mode(tokens,mode).items())):
                ws.send(json.dumps({"correlationID":f"BNFAGENT{i+1:02d}","action":1,
                                    "params":{"mode":m,"tokenList":grp}}))
            set_status("CONNECTED",received=received["count"])
            def beat():
                while not heartbeat_stop.wait(25):
                    try: ws.send("ping")
                    except Exception: return
            threading.Thread(target=beat,daemon=True).start()
        def on_message(ws,msg):
            if isinstance(msg,str):
                if msg.lower()=="pong": return
                safe_msg = _safe_message(msg)
                is_error = any(term in safe_msg.lower() for term in ("error", "invalid", "reject", "failed"))
                if is_error:
                    received["error"] = safe_msg
                set_status(
                    "CONTROL_ERROR" if is_error else "CONTROL_MESSAGE",
                    message=safe_msg[:200],
                    received=received["count"],
                )
                if is_error:
                    ws.close()
                return
            try:
                tick=decode_packet(msg)
                tick["received_at"]=datetime.now(timezone.utc).isoformat()
                tick["source"]="ANGEL_ONE_SMARTAPI_WEBSOCKET2"
                if raw_log:
                    line=json.dumps(tick,separators=(",",":"))+"\n"
                    with out.open("a",encoding="utf-8") as f: f.write(line)
                    append_tick_sqlite(os.getenv("BNF_DB", "data/research.sqlite"), tick)
                if on_tick is not None:
                    on_tick(tick)
                received["count"]+=1; received["last_tick"]=tick["received_at"]
                if received["count"]==1 or received["count"]%20==0:
                    set_status("CONNECTED",received=received["count"],last_tick=received["last_tick"])
            except Exception as exc:
                set_status("PACKET_ERROR",error=type(exc).__name__,received=received["count"])
        def on_error(ws,err):
            received["error"] = _safe_message(err)
            set_status("ERROR",error=received["error"],received=received["count"])
        def on_close(ws,code,msg):
            heartbeat_stop.set()
            set_status(
                "ERROR" if received.get("error") else "DISCONNECTED",
                error=received.get("error"),
                close_code=code,
                received=received["count"],
            )
        headers=[
            "Authorization: "+os.environ["ANGEL_JWT_TOKEN"],
            "x-api-key: "+os.environ["ANGEL_API_KEY"],
            "x-client-code: "+os.environ["ANGEL_CLIENT_CODE"],
            "x-feed-token: "+os.environ["ANGEL_FEED_TOKEN"],
        ]
        app=websocket.WebSocketApp(WS_URL,header=headers,on_open=on_open,
                                   on_message=on_message,on_error=on_error,on_close=on_close)
        set_status("CONNECTING")
        try:
            app.run_forever(ping_interval=0, ping_timeout=None, reconnect=0)
        except KeyboardInterrupt:
            set_status("STOPPED"); return
        except Exception as exc:
            set_status("ERROR",error=type(exc).__name__)
        set_status("RECONNECT_WAIT",delay_seconds=delay)
        time.sleep(delay)
        delay=min(max_reconnect_delay,delay*2)
