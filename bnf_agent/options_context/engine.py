def summarize(rows):
    out=[]
    for r in rows:
        if r["asset_class"]!="OPTIONS": continue
        out.append({"instrument":r["instrument"],"expiry":r.get("expiry"),"strike":r.get("strike"),"option_type":r.get("option_type"),
            "premium":r.get("close"),"volume":r.get("volume"),"oi":r.get("oi"),"iv":r.get("iv"),
            "greeks":{k:r.get(k) for k in ("delta","gamma","vega","theta")},"evidence":"OBSERVED_IF_SUPPLIED"})
    return out
def aggregate_by_expiry(option_records):
    groups={}
    for x in option_records:
        key=(x.get("expiry"),x.get("option_type"))
        d=groups.setdefault(key,{"expiry":key[0],"option_type":key[1],"contracts":0,"volume_sum":0.0,"oi_sum":0.0,"iv_observations":[]})
        d["contracts"]+=1
        if x.get("volume") is not None: d["volume_sum"]+=x["volume"]
        if x.get("oi") is not None: d["oi_sum"]+=x["oi"]
        if x.get("iv") is not None: d["iv_observations"].append(x["iv"])
    for d in groups.values():
        vals=d.pop("iv_observations"); d["mean_iv"]=sum(vals)/len(vals) if vals else None
        d["iv_evidence"]="DERIVED_FROM_SUPPLIED_IV" if vals else "UNKNOWN"
    return list(groups.values())
