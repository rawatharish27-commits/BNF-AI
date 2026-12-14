"""Build config/smartapi_tokens.json + config/smartapi_instruments.json for BANKNIFTY
from Angel One's OFFICIAL instrument master (nothing is guessed or hard-coded).

Subscribes: BANKNIFTY index (Spot, LTP mode), nearest future, and nearest-expiry CE/PE
options for N strikes either side of the at-the-money strike.
"""
from __future__ import annotations
import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

NAME = "BANKNIFTY"

def _expiry(x):
    try: return datetime.strptime(x["expiry"], "%d%b%Y").date()
    except Exception: return None

def _strike(x):
    try: return float(x["strike"]) / 100.0  # master stores strike x100
    except Exception: return None

def _tick_size(x):
    try: return float(x["tick_size"]) / 100.0
    except (KeyError, TypeError, ValueError): return None

def _lot_size(x):
    try: return int(x["lotsize"])
    except (KeyError, TypeError, ValueError): return None

def build(master, atm, strikes_each_side=10, today=None, underlying=NAME):
    """Return (tokens_groups, instrument_map, summary). master = parsed OpenAPIScripMaster list."""
    today = today or datetime.now(ZoneInfo("Asia/Kolkata")).date()
    spot = [x for x in master if x.get("exch_seg") == "NSE" and x.get("instrumenttype") in ("AMXIDX", "")
            and (x.get("symbol") == "Nifty Bank" or x.get("name") == underlying)
            and x.get("symbol") == "Nifty Bank"]
    if not spot: raise ValueError("BANKNIFTY index (NSE 'Nifty Bank') not found in instrument master")
    futs = [x for x in master if x.get("exch_seg") == "NFO" and x.get("instrumenttype") == "FUTIDX"
            and x.get("name") == underlying and _expiry(x) and _expiry(x) >= today]
    if not futs: raise ValueError("No live BANKNIFTY futures found in instrument master")
    fut = min(futs, key=_expiry)
    opts = [x for x in master if x.get("exch_seg") == "NFO" and x.get("instrumenttype") == "OPTIDX"
            and x.get("name") == underlying and _expiry(x) and _expiry(x) >= today and _strike(x)]
    if not opts: raise ValueError("No live BANKNIFTY options found in instrument master")
    oexp = min(_expiry(x) for x in opts)
    chain = [x for x in opts if _expiry(x) == oexp]
    strikes = sorted({_strike(x) for x in chain})
    near = min(range(len(strikes)), key=lambda i: abs(strikes[i] - atm))
    chosen = set(strikes[max(0, near - strikes_each_side): near + strikes_each_side + 1])
    imap, nfo = {}, [fut["token"]]
    s = spot[0]
    imap[f"NSE:{s['token']}"] = {"instrument": f"{underlying}-SPOT", "asset_class": "SPOT", "underlying": underlying}
    fe = _expiry(fut)
    imap[f"NFO:{fut['token']}"] = {"instrument": f"{underlying}-FUT-{fe:%Y%m%d}", "asset_class": "FUTURES",
                                   "underlying": underlying, "expiry": fe.isoformat(),
                                   "tick_size": _tick_size(fut), "lot_size": _lot_size(fut)}
    for x in chain:
        k = _strike(x)
        if k not in chosen: continue
        typ = "CE" if x["symbol"].endswith("CE") else "PE" if x["symbol"].endswith("PE") else None
        if typ is None: continue
        nfo.append(x["token"])
        imap[f"NFO:{x['token']}"] = {"instrument": f"{underlying}-{int(k)}-{typ}-{oexp:%Y%m%d}",
                                     "asset_class": "OPTIONS", "underlying": underlying,
                                     "expiry": oexp.isoformat(), "strike": k, "option_type": typ,
                                     "tick_size": _tick_size(x), "lot_size": _lot_size(x)}
    tokens = [{"exchangeType": 1, "tokens": [s["token"]], "mode": 1},
              {"exchangeType": 2, "tokens": nfo}]
    summary = {"spot_token": s["token"], "future": fut["symbol"], "future_expiry": fe.isoformat(),
               "options_expiry": oexp.isoformat(), "atm_used": atm, "option_contracts": len(nfo) - 1,
               "total_subscriptions": 1 + len(nfo)}
    return tokens, imap, summary

def _write(path, obj):
    p = Path(path); p.parent.mkdir(parents=True, exist_ok=True)
    if p.exists(): p.replace(p.with_suffix(p.suffix + ".bak"))
    p.write_text(json.dumps(obj, indent=2), encoding="utf-8")

def setup(master_path="data/OpenAPIScripMaster.json", tokens_out="config/smartapi_tokens.json",
          map_out="config/smartapi_instruments.json", atm=None, strikes_each_side=10, quote_fn=None):
    master = json.loads(Path(master_path).read_text(encoding="utf-8"))
    if atm is None:
        # ATM from a live REST quote of the official index token; falls back to an error, never a guess.
        spot_tok = next((x["token"] for x in master if x.get("exch_seg") == "NSE" and x.get("symbol") == "Nifty Bank"), None)
        if not spot_tok: raise ValueError("BANKNIFTY index not found in instrument master")
        if quote_fn is None:
            from bnf_agent.smartapi.auth import ensure_session
            from bnf_agent.smartapi.market_data import fetch_full_quotes
            ensure_session()
            quote_fn = fetch_full_quotes
        q = quote_fn({"NSE": [spot_tok]})
        if not q["records"] or not q["records"][0].get("last_price"):
            raise ValueError("Could not read BANKNIFTY LTP via REST; pass --atm <level> explicitly")
        atm = float(q["records"][0]["last_price"])
    tokens, imap, summary = build(master, atm, strikes_each_side)
    _write(tokens_out, tokens); _write(map_out, imap)
    return {**summary, "tokens_file": tokens_out, "instrument_map": map_out}
