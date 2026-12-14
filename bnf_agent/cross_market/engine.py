from datetime import datetime
def basis(futures,spot,max_skew_seconds=None):
    if max_skew_seconds is None: return {"status":"NOT_CONFIGURED","observations":[]}
    out=[]
    spot_map={}
    for s in spot:
        if s["asset_class"]=="SPOT" and s.get("underlying"): spot_map.setdefault(s["underlying"],[]).append(s)
    for f in futures:
        if f["asset_class"]!="FUTURES" or not f.get("underlying"): continue
        candidates=spot_map.get(f["underlying"],[])
        if not candidates: continue
        tf=datetime.fromisoformat(f["timestamp"])
        s=min(candidates,key=lambda x:abs((tf-datetime.fromisoformat(x["timestamp"])).total_seconds()))
        skew=abs((tf-datetime.fromisoformat(s["timestamp"])).total_seconds())
        if skew<=max_skew_seconds:
            out.append({"future":f["instrument"],"spot":s["instrument"],"expiry":f.get("expiry"),
                "future_time":f["timestamp"],"spot_time":s["timestamp"],"skew_seconds":skew,
                "basis":f["close"]-s["close"],"evidence":"DERIVED"})
    return {"status":"OK","observations":out}
