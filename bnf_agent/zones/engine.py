def detect_fvg(bars,min_gap=None):
    if min_gap is None: return {"status":"NOT_CONFIGURED","zones":[]}
    out=[]; streams={}
    for b in bars: streams.setdefault((b["asset_class"],b["instrument"],b["timeframe"]),[]).append(b)
    for key,seq in streams.items():
        seq.sort(key=lambda x:x["start"])
        for a,mid,c in zip(seq,seq[1:],seq[2:]):
            if c["low"]>a["high"] and c["low"]-a["high"]>=min_gap:
                out.append({"zone_type":"BULL_FVG","asset_class":key[0],"instrument":key[1],"timeframe":key[2],"lower":a["high"],"upper":c["low"],"origin":mid["start"],"state":"FRESH","evidence":"DERIVED"})
            if a["low"]>c["high"] and a["low"]-c["high"]>=min_gap:
                out.append({"zone_type":"BEAR_FVG","asset_class":key[0],"instrument":key[1],"timeframe":key[2],"lower":c["high"],"upper":a["low"],"origin":mid["start"],"state":"FRESH","evidence":"DERIVED"})
    return {"status":"OK","zones":out}
def detect_order_blocks(bars,lookback=None,minimum_body=None):
    # Conservative annotation: last opposite-colour candle before a configurable
    # multi-bar directional displacement. Not a universal OB definition.
    if lookback is None or minimum_body is None:
        return {"status":"NOT_CONFIGURED","zones":[]}
    out=[]; streams={}
    for b in bars: streams.setdefault((b["asset_class"],b["instrument"],b["timeframe"]),[]).append(b)
    for key,seq in streams.items():
        seq.sort(key=lambda x:x["start"])
        for i in range(lookback,len(seq)):
            cur=seq[i]; body=abs(cur["close"]-cur["open"])
            if body<minimum_body: continue
            prior=seq[i-lookback:i]
            if cur["close"]>cur["open"]:
                opp=[x for x in prior if x["close"]<x["open"]]
                typ="BULL_OB"
            else:
                opp=[x for x in prior if x["close"]>x["open"]]
                typ="BEAR_OB"
            if opp:
                origin=opp[-1]
                out.append({"zone_type":typ,"asset_class":key[0],"instrument":key[1],"timeframe":key[2],
                    "lower":origin["low"],"upper":origin["high"],"origin":origin["start"],"displacement_bar":cur["start"],
                    "state":"FRESH","method":"LAST_OPPOSITE_CANDLE_BEFORE_RANGE_FILTERED_BODY","evidence":"DERIVED"})
    return {"status":"OK","zones":out}
def update_lifecycle(zones,bars):
    events=[]
    for z in zones:
        state=z["state"]
        for b in sorted(bars,key=lambda x:x["start"]):
            if (b["asset_class"],b["instrument"],b["timeframe"])!=(z["asset_class"],z["instrument"],z["timeframe"]) or b["start"]<=z["origin"]: continue
            overlap=b["low"]<=z["upper"] and b["high"]>=z["lower"]
            if overlap and state=="FRESH":
                state="TESTED"; events.append({"zone":z,"state":state,"time":b["start"]})
            full=(b["low"]<=z["lower"]) if z["zone_type"] in {"BULL_FVG","BULL_OB"} else (b["high"]>=z["upper"])
            if full and state not in {"INVALIDATED","EXPIRED","FULL_MITIGATION"}:
                state="FULL_MITIGATION"; events.append({"zone":z,"state":state,"time":b["start"]}); break
        z["state"]=state
    return events
