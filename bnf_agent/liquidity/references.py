from statistics import median
from collections import defaultdict
def calculate(bars,tolerance=None,min_touches=None):
    if tolerance is None or min_touches is None: return {"status":"NOT_CONFIGURED","references":[]}
    if tolerance<0 or min_touches<2: raise ValueError("tolerance must be >=0 and min_touches >=2")
    groups=defaultdict(list)
    for b in bars: groups[(b["asset_class"],b["instrument"])].append(b)
    refs=[]
    for (asset,sym),seq in groups.items():
        seq.sort(key=lambda x:x["start"]); clusters={"EQH":[],"EQL":[]}
        for b in seq:
            for kind,val in (("EQH",b["high"]),("EQL",b["low"])):
                bucket=clusters[kind]
                found=next((c for c in bucket if abs(val-median(c))<=max(abs(median(c))*tolerance,1e-12)),None)
                if found is None: bucket.append([val])
                else: found.append(val)
        for kind,cs in clusters.items():
            for c in cs:
                if len(c)>=min_touches:
                    refs.append({"asset_class":asset,"instrument":sym,"kind":kind,"level":median(c),"touches":len(c),"evidence":"DERIVED"})
        days=defaultdict(list)
        for b in seq: days[b["start"][:10]].append(b)
        dates=sorted(days)
        for i in range(1,len(dates)):
            prev=days[dates[i-1]]
            refs.extend([{"asset_class":asset,"instrument":sym,"date":dates[i],"kind":"PDH","level":max(x["high"] for x in prev),"evidence":"DERIVED"},
                         {"asset_class":asset,"instrument":sym,"date":dates[i],"kind":"PDL","level":min(x["low"] for x in prev),"evidence":"DERIVED"}])
    return {"status":"OK","references":refs}
