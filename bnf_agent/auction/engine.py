def profile(bars,session_key="date",bins=None):
    if bins is None: return {"status":"NOT_CONFIGURED","profiles":[]}
    if bins<2: raise ValueError("bins must be >=2")
    out=[]; groups={}
    for b in bars:
        if b["volume"] is None: continue
        groups.setdefault((b["asset_class"],b["instrument"],b["start"][:10]),[]).append(b)
    for (asset,sym,day),seq in groups.items():
        lo=min(x["low"] for x in seq); hi=max(x["high"] for x in seq)
        if hi<=lo: continue
        hist=[0.0]*bins
        for b in seq:
            idx=min(bins-1,int((b["close"]-lo)/(hi-lo)*bins)); hist[idx]+=b["volume"]
        total=sum(hist); poc=hist.index(max(hist))
        out.append({"asset_class":asset,"instrument":sym,"date":day,"low":lo,"high":hi,
            "volume_by_close_bin":hist,"poc_bin":poc,"total_volume":total,
            "method":"BAR_CLOSE_VOLUME_ALLOCATION","evidence":"PROXY",
            "limitation":"Not a tick-level volume-at-price profile"})
    return {"status":"OK","profiles":out}
