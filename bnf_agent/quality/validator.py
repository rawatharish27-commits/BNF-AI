from collections import defaultdict
from datetime import datetime
def validate(rows, max_skew_seconds=None):
    issues=[]; seen=set(); last={}
    for r in rows:
        n=r.get("row_number")
        if r.get("asset_class") not in {"SPOT","FUTURES","OPTIONS"}: issues.append({"row":n,"code":"BAD_ASSET_CLASS","severity":"ERROR"})
        key=(r.get("asset_class"),r.get("instrument"),r.get("timestamp"),r.get("sequence"))
        if key in seen: issues.append({"row":n,"code":"DUPLICATE","severity":"WARNING"})
        seen.add(key)
        o,h,l,c=[r.get(k) for k in ("open","high","low","close")]
        if None not in (o,h,l,c) and not (l<=min(o,c)<=max(o,c)<=h): issues.append({"row":n,"code":"INVALID_OHLC","severity":"ERROR"})
        if r.get("asset_class")=="SPOT" and any(r.get(k) is not None for k in ("bid","ask","bid_size","ask_size","volume","oi")):
            issues.append({"row":n,"code":"SPOT_HAS_NON_INDEX_FIELDS","severity":"WARNING"})
        if r.get("bid") is not None and r.get("ask") is not None and r["bid"]>r["ask"]: issues.append({"row":n,"code":"CROSSED_QUOTE","severity":"WARNING"})
        for k in ("volume","bid_size","ask_size","trade_size","oi"):
            if r.get(k) is not None and r[k]<0: issues.append({"row":n,"code":"NEGATIVE_"+k.upper(),"severity":"ERROR"})
        stream=(r.get("asset_class"),r.get("instrument"))
        if stream in last and r["timestamp"]<last[stream]: issues.append({"row":n,"code":"OUT_OF_ORDER","severity":"WARNING"})
        last[stream]=max(last.get(stream,r["timestamp"]),r["timestamp"])
        if max_skew_seconds is not None and r.get("receive_time"):
            a=datetime.fromisoformat(r["timestamp"]); b=datetime.fromisoformat(r["receive_time"])
            if abs((b-a).total_seconds())>max_skew_seconds: issues.append({"row":n,"code":"EVENT_RECEIVE_SKEW","severity":"WARNING"})
    return issues
def coverage(rows):
    out={}
    fields=("volume","bid","ask","bid_size","ask_size","trade_price","trade_size","oi","iv")
    for r in rows:
        k=f'{r["asset_class"]}:{r["instrument"]}'
        d=out.setdefault(k,{"records":0,**{f"{x}_count":0 for x in fields}})
        d["records"]+=1
        for x in fields: d[f"{x}_count"]+=r.get(x) is not None
    return out
