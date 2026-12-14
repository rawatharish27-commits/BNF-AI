def measure(bars,range_multiple=None,baseline=20):
    if range_multiple is None: return {"status":"NOT_CONFIGURED","events":[]}
    out=[]
    groups={}
    for b in bars: groups.setdefault((b["asset_class"],b["instrument"],b["timeframe"]),[]).append(b)
    for key,seq in groups.items():
        seq.sort(key=lambda x:x["start"])
        for i,b in enumerate(seq):
            hist=seq[max(0,i-baseline):i]
            if len(hist)<baseline: continue
            avg=sum(x["high"]-x["low"] for x in hist)/len(hist)
            if avg and (b["high"]-b["low"])>=avg*range_multiple:
                out.append({"event":"RANGE_EXPANSION_OBSERVATION","instrument":key[1],"asset_class":key[0],"timeframe":key[2],"time":b["start"],"range":b["high"]-b["low"],"baseline_range":avg,"evidence":"DERIVED"})
    return {"status":"OK","events":out}
