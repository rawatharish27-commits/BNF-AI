def price_response(bars,activity=None,window=3):
    # A time-window price path descriptor; not a causal market-impact estimator.
    if window<1: raise ValueError("window must be >=1")
    out=[]; by={}
    for b in bars: by.setdefault((b["asset_class"],b["instrument"],b["timeframe"]),[]).append(b)
    for key,seq in by.items():
        seq.sort(key=lambda x:x["start"])
        for i,b in enumerate(seq):
            j=i+window
            if j<len(seq):
                later=seq[j]
                out.append({"instrument":key[1],"asset_class":key[0],"time":b["start"],"window_bars":window,
                    "price_change":later["close"]-b["close"],"max_favorable_excursion":max(x["high"] for x in seq[i:j+1])-b["close"],
                    "max_adverse_excursion":min(x["low"] for x in seq[i:j+1])-b["close"],
                    "evidence":"DERIVED_DESCRIPTIVE","causality":"NOT_ESTABLISHED"})
    return out
