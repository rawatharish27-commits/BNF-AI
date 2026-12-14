def quotes(rows):
    out=[]
    for r in rows:
        if r["asset_class"]!="FUTURES": continue
        if r.get("bid") is None or r.get("ask") is None:
            out.append({"time":r["timestamp"],"instrument":r["instrument"],"spread":None,"evidence":"UNKNOWN"}); continue
        out.append({"time":r["timestamp"],"instrument":r["instrument"],"spread":r["ask"]-r["bid"],"mid":(r["ask"]+r["bid"])/2,
                    "depth_imbalance":(r.get("bid_size")-r.get("ask_size")) if r.get("bid_size") is not None and r.get("ask_size") is not None else None,
                    "evidence":"DERIVED_FROM_FUTURES_QUOTES"})
    return out
