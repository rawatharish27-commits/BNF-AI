def swings(bars,lookback=None):
    if lookback is None: return {"status":"NOT_CONFIGURED","events":[]}
    if lookback<1: raise ValueError("lookback must be >=1")
    out=[]
    for asset,sym in sorted({(b["asset_class"],b["instrument"]) for b in bars}):
        seq=sorted([b for b in bars if b["asset_class"]==asset and b["instrument"]==sym and b["timeframe"]=="5m"],key=lambda x:x["start"])
        for i in range(lookback,len(seq)-lookback):
            w=seq[i-lookback:i+lookback+1]; cur=seq[i]
            if cur["high"]==max(x["high"] for x in w): out.append({"event":"CONFIRMED_SWING_HIGH","instrument":sym,"asset_class":asset,"time":cur["end"],"price":cur["high"],"source_rows":cur["source_rows"],"evidence":"DERIVED_RETROSPECTIVE"})
            if cur["low"]==min(x["low"] for x in w): out.append({"event":"CONFIRMED_SWING_LOW","instrument":sym,"asset_class":asset,"time":cur["end"],"price":cur["low"],"source_rows":cur["source_rows"],"evidence":"DERIVED_RETROSPECTIVE"})
    return {"status":"OK","events":out}
def classify_transitions(swing_events):
    out=[]; by={}
    for e in sorted(swing_events,key=lambda x:x["time"]):
        k=(e["asset_class"],e["instrument"],e["event"]); prev=by.get(k); label=None
        if prev is not None:
            label=("HH" if e["price"]>prev["price"] else "LH") if "HIGH" in e["event"] else ("HL" if e["price"]>prev["price"] else "LL")
        if label: out.append({**e,"label":label,"evidence":"DERIVED_RETROSPECTIVE"})
        by[k]=e
    return out
def structure_breaks(bars,swing_events):
    # Confirmed only on completed 5m bars. Uses the most recent prior confirmed pivot.
    out=[]; pivots={}
    seq=sorted([b for b in bars if b["timeframe"]=="5m"],key=lambda x:(x["asset_class"],x["instrument"],x["start"]))
    for b in seq:
        key=(b["asset_class"],b["instrument"])
        prior=[p for p in swing_events if (p["asset_class"],p["instrument"])==key and p["time"]<b["start"]]
        highs=[p for p in prior if p["event"]=="CONFIRMED_SWING_HIGH"]
        lows=[p for p in prior if p["event"]=="CONFIRMED_SWING_LOW"]
        if highs and b["close"]>highs[-1]["price"]:
            out.append({"event":"CLOSE_ABOVE_PRIOR_CONFIRMED_SWING_HIGH","instrument":key[1],"asset_class":key[0],"time":b["end"],"reference":highs[-1]["price"],"source_rows":b["source_rows"],"evidence":"DERIVED_RETROSPECTIVE"})
        if lows and b["close"]<lows[-1]["price"]:
            out.append({"event":"CLOSE_BELOW_PRIOR_CONFIRMED_SWING_LOW","instrument":key[1],"asset_class":key[0],"time":b["end"],"reference":lows[-1]["price"],"source_rows":b["source_rows"],"evidence":"DERIVED_RETROSPECTIVE"})
    return out
