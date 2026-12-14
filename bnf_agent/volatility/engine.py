from math import sqrt
def regimes(bars,window=20):
    out=[]; groups={}
    for b in bars: groups.setdefault((b["asset_class"],b["instrument"],b["timeframe"]),[]).append(b)
    for key,seq in groups.items():
        seq.sort(key=lambda x:x["start"])
        for i in range(window,len(seq)):
            w=seq[i-window:i]; ranges=[x["high"]-x["low"] for x in w]
            mean=sum(ranges)/len(ranges); var=sum((x-mean)**2 for x in ranges)/len(ranges)
            out.append({"instrument":key[1],"asset_class":key[0],"timeframe":key[2],"time":seq[i]["start"],"mean_range":mean,"range_stddev":sqrt(var),"evidence":"DERIVED"})
    return out
