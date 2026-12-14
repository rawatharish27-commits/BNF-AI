"""Read-only SmartAPI FULL quote client. No order endpoints are implemented."""
from __future__ import annotations
import json, os, urllib.request, urllib.error
from datetime import datetime, timezone

QUOTE_URL = "https://apiconnect.angelone.in/rest/secure/angelbroking/market/v1/quote/"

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
