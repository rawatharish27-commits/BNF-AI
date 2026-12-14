def positioning(rows,spot_rows=None,max_skew_seconds=None):
    out=[]; previous={}
    for r in sorted(rows,key=lambda x:x["timestamp"]):
        if r["asset_class"]!="FUTURES": continue
        key=(r["instrument"],r.get("expiry")); old=previous.get(key)
        d={"instrument":r["instrument"],"expiry":r.get("expiry"),"time":r["timestamp"],"oi":r.get("oi"),"volume":r.get("volume"),"evidence":"OBSERVED_FIELDS"}
        if old and r.get("oi") is not None and old.get("oi") is not None:
            d["oi_change"]=r["oi"]-old["oi"]; d["oi_change_evidence"]="DERIVED"
        else: d["oi_change"]=None; d["oi_change_evidence"]="UNKNOWN"
        out.append(d); previous[key]=r
    return out
