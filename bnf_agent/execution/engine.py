def execution_records(rows):
    out=[]
    for r in rows:
        if r["asset_class"]!="FUTURES": continue
        if r.get("trade_price") is None or r.get("trade_size") is None: continue
        side=r.get("trade_side")
        method="SOURCE_PROVIDED" if side in {"BUY","SELL"} else "UNKNOWN"
        out.append({"time":r["timestamp"],"instrument":r["instrument"],"price":r["trade_price"],"size":r["trade_size"],"side":side if method=="SOURCE_PROVIDED" else None,"side_method":method,"notional":r["trade_price"]*r["trade_size"],"evidence":"OBSERVED_FIELDS"})
    return out
