from collections import defaultdict
from datetime import datetime,timedelta
def build_bars(rows,timeframes=(1,3,5,15)):
    result=[]
    for tf in timeframes:
        groups=defaultdict(list)
        for r in rows:
            dt=datetime.fromisoformat(r["timestamp"]); start=dt.replace(minute=(dt.minute//tf)*tf,second=0,microsecond=0)
            groups[(r["asset_class"],r["instrument"],start)].append(r)
        for (asset,symbol,start),rs in sorted(groups.items(),key=lambda z:(z[0][0],z[0][1],z[0][2])):
            rs.sort(key=lambda x:x["timestamp"])
            vol=[x.get("volume") for x in rs]
            # Volume remains null if no actual volume field was supplied.
            bar={"asset_class":asset,"instrument":symbol,"timeframe":f"{tf}m","start":start.isoformat(),"end":(start+timedelta(minutes=tf)).isoformat(),
                 "open":rs[0]["open"],"high":max(x["high"] for x in rs),"low":min(x["low"] for x in rs),"close":rs[-1]["close"],
                 "volume":sum(x for x in vol if x is not None) if any(x is not None for x in vol) else None,
                 "complete_source_count":len(rs),"source_rows":[x.get("row_number") for x in rs]}
            result.append(bar)
    return result
