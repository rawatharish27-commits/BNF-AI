"""Read-only SmartAPI FULL quote client. No order endpoints are implemented."""
from __future__ import annotations
import json, math, os, urllib.request, urllib.error
from datetime import datetime, timezone

from bnf_agent.local_env import load_local_env

QUOTE_URL = "https://apiconnect.angelone.in/rest/secure/angelbroking/market/v1/quote/"
HISTORICAL_URL = "https://apiconnect.angelone.in/rest/secure/angelbroking/historical/v1/getCandleData"
HISTORICAL_INTERVALS = {
    "ONE_MINUTE",
    "THREE_MINUTE",
    "FIVE_MINUTE",
    "TEN_MINUTE",
    "FIFTEEN_MINUTE",
    "THIRTY_MINUTE",
    "ONE_HOUR",
    "ONE_DAY",
}

class SmartAPIError(RuntimeError):
    pass

def _required_env(name):
    value=os.environ.get(name)
    if not value: raise SmartAPIError(f"Missing environment variable: {name}")
    return value

def fetch_full_quotes(exchange_tokens, *, timeout=20, opener=None):
    """Fetch FULL snapshots for exchange=>token-list; max 50 tokens/request.

    Credentials and client network metadata are read only from environment variables.
    Required: ANGEL_API_KEY, ANGEL_JWT_TOKEN, ANGEL_CLIENT_CODE,
    ANGEL_CLIENT_LOCAL_IP, ANGEL_CLIENT_PUBLIC_IP, ANGEL_MAC_ADDRESS.
    """
    load_local_env()
    if not isinstance(exchange_tokens,dict) or not exchange_tokens:
        raise ValueError("exchange_tokens must be a non-empty exchange-to-token mapping")
    flat=[]
    for exchange,tokens in exchange_tokens.items():
        for token in tokens: flat.append((str(exchange).upper(),str(token)))
    if len(flat)>50: raise ValueError("SmartAPI FULL quote accepts at most 50 tokens per request")
    grouped={}
    for ex,token in flat: grouped.setdefault(ex,[]).append(token)
    payload=json.dumps({"mode":"FULL","exchangeTokens":grouped}).encode()
    headers={"Authorization":"Bearer "+_required_env("ANGEL_JWT_TOKEN"),
      "X-PrivateKey":_required_env("ANGEL_API_KEY"),"Accept":"application/json",
      "X-UserType":"USER","X-SourceID":"WEB",
      "X-ClientLocalIP":_required_env("ANGEL_CLIENT_LOCAL_IP"),
      "X-ClientPublicIP":_required_env("ANGEL_CLIENT_PUBLIC_IP"),
      "X-MACAddress":_required_env("ANGEL_MAC_ADDRESS"),
      "Content-Type":"application/json"}
    req=urllib.request.Request(QUOTE_URL,data=payload,headers=headers,method="POST")
    try:
        response=(opener or urllib.request.urlopen)(req,timeout=timeout)
        raw=response.read().decode("utf-8")
        obj=json.loads(raw)
    except urllib.error.HTTPError as e:
        raise SmartAPIError(f"SmartAPI HTTP {e.code}: {e.read().decode('utf-8','replace')[:500]}") from e
    except Exception as e:
        raise SmartAPIError(f"SmartAPI request failed: {e}") from e
    if not obj.get("status"):
        raise SmartAPIError(f"SmartAPI rejected request: {obj.get('message')} ({obj.get('errorcode')})")
    data=obj.get("data") or {}
    fetched=data.get("fetched") or []
    unfetched=data.get("unfetched") or []
    now=datetime.now(timezone.utc).isoformat()
    records=[]
    for q in fetched:
        depth=q.get(" depth") or q.get("depth") or {}
        bids=depth.get("buy") or depth.get("bids") or []
        asks=depth.get("sell") or depth.get("asks") or []
        best_bid=bids[0] if bids else {}
        best_ask=asks[0] if asks else {}
        records.append({
          "timestamp":now,
          "exchange_time":q.get("exchFeedTime") or q.get("exchTradeTime"),
          "receive_time":now,"instrument":q.get("tradingSymbol") or q.get("symbolToken"),
          "asset_class":"UNKNOWN",
          "open":q.get("open"),"high":q.get("high"),"low":q.get("low"),"close":q.get("close"),
          "volume":q.get("tradeVolume"),"oi":q.get("opnInterest"),"bid":best_bid.get("price"),"ask":best_ask.get("price"),
          "bid_size":best_bid.get("quantity"),"ask_size":best_ask.get("quantity"),"total_buy_qty":q.get("totBuyQuan"),"total_sell_qty":q.get("totSellQuan"),
          "depth":depth,"last_price":q.get("ltp"),"last_trade_qty":q.get("lastTradeQty"),
          "exchange":q.get("exchange"),"symbol_token":q.get("symbolToken"),
          "average_price":q.get("avgPrice"),"source":"ANGEL_ONE_SMARTAPI_FULL","evidence":"BROKER_SNAPSHOT"})
    return {"records":records,"unfetched":unfetched,"requested":len(flat),"received":len(records),"received_at":now}


def fetch_historical_candles(
    exchange, symbol_token, interval, fromdate, todate, *, timeout=30, opener=None
):
    """Fetch official OHLCV candles from Angel One's read-only historical endpoint."""
    load_local_env()
    exchange = str(exchange).upper()
    symbol_token = str(symbol_token)
    if exchange not in {"NSE", "NFO", "BSE", "BFO", "CDS", "MCX"}:
        raise ValueError("Unsupported SmartAPI exchange.")
    if not symbol_token.isdigit():
        raise ValueError("Historical symbol token must contain digits only.")
    if interval not in HISTORICAL_INTERVALS:
        raise ValueError("Unsupported SmartAPI candle interval.")
    body = {
        "exchange": exchange,
        "symboltoken": symbol_token,
        "interval": interval,
        "fromdate": fromdate,
        "todate": todate,
    }
    headers = {
        "Authorization": "Bearer " + _required_env("ANGEL_JWT_TOKEN"),
        "X-PrivateKey": _required_env("ANGEL_API_KEY"),
        "X-UserType": "USER",
        "X-SourceID": "WEB",
        "X-ClientLocalIP": _required_env("ANGEL_CLIENT_LOCAL_IP"),
        "X-ClientPublicIP": _required_env("ANGEL_CLIENT_PUBLIC_IP"),
        "X-MACAddress": _required_env("ANGEL_MAC_ADDRESS"),
        "Accept": "application/json",
        "Content-Type": "application/json",
    }
    request = urllib.request.Request(
        HISTORICAL_URL,
        data=json.dumps(body).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        response = (opener or urllib.request.urlopen)(request, timeout=timeout)
        try:
            result = json.loads(response.read().decode("utf-8"))
        finally:
            close = getattr(response, "close", None)
            if close:
                close()
    except urllib.error.HTTPError as exc:
        raise SmartAPIError(f"SmartAPI historical request returned HTTP {exc.code}.") from exc
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise SmartAPIError(
            f"SmartAPI historical request failed ({type(exc).__name__})."
        ) from exc
    if not isinstance(result, dict) or result.get("status") is not True:
        error_code = result.get("errorcode") if isinstance(result, dict) else None
        raise SmartAPIError(f"SmartAPI historical request was rejected ({error_code or 'unknown error'}).")
    values = result.get("data") or []
    if not isinstance(values, list):
        raise SmartAPIError("SmartAPI historical response has an invalid candle list.")

    candles = []
    for row_number, values_row in enumerate(values, start=1):
        if not isinstance(values_row, list) or len(values_row) < 6:
            raise SmartAPIError(f"Historical candle {row_number} has an invalid shape.")
        try:
            timestamp = datetime.fromisoformat(
                str(values_row[0]).replace("Z", "+00:00")
            ).isoformat()
            ohlc = [float(value) for value in values_row[1:5]]
            volume = None if values_row[5] in (None, "") else float(values_row[5])
        except (TypeError, ValueError) as exc:
            raise SmartAPIError(f"Historical candle {row_number} contains invalid values.") from exc
        if not all(math.isfinite(value) for value in ohlc) or (
            volume is not None and not math.isfinite(volume)
        ):
            raise SmartAPIError(f"Historical candle {row_number} contains non-finite values.")
        open_price, high, low, close = ohlc
        if low > min(open_price, close) or high < max(open_price, close) or low > high:
            raise SmartAPIError(f"Historical candle {row_number} has invalid OHLC values.")
        candles.append(
            {
                "timestamp": timestamp,
                "open": open_price,
                "high": high,
                "low": low,
                "close": close,
                "volume": volume,
            }
        )
    return {
        "candles": candles,
        "received": len(candles),
        "requested": body,
        "received_at": datetime.now(timezone.utc).isoformat(),
    }


def enrich_instrument_metadata(records, instrument_map):
    """Attach trusted metadata keyed by exchange:token; never infer derivative type."""
    if not isinstance(instrument_map,dict): raise ValueError("instrument_map must be an object")
    out=[]
    for record in records:
        x=dict(record); key=f"{x.get('exchange')}:{x.get('symbol_token')}"
        meta=instrument_map.get(key,{})
        x.update({k:meta[k] for k in ("asset_class","underlying","expiry","strike","option_type","instrument") if k in meta})
        if x.get("asset_class") not in {"SPOT","FUTURES","OPTIONS"}:
            raise ValueError(f"Missing valid asset_class metadata for {key}")
        if not x.get("instrument"): x["instrument"]=x.get("instrument") or x.get("symbol_token")
        out.append(x)
    return out

def depth_to_jsonl(records):
    import json
    lines=[]
    for r in records:
        d=r.get("depth") or {}
        bids=d.get("buy") or d.get("bids") or []
        asks=d.get("sell") or d.get("asks") or []
        if bids or asks:
            lines.append(json.dumps({"timestamp":r["timestamp"],"instrument":r["instrument"],
                "bids":[{"price":x.get("price"),"quantity":x.get("quantity"),"orders":x.get("orders")} for x in bids],
                "asks":[{"price":x.get("price"),"quantity":x.get("quantity"),"orders":x.get("orders")} for x in asks]},separators=(",",":")))
    return "\n".join(lines)+("\n" if lines else "")
