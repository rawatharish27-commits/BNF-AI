import csv
from datetime import datetime, timezone
REQUIRED={"timestamp","instrument","asset_class","open","high","low","close"}
NUMERIC={"open","high","low","close","volume","bid","ask","bid_size","ask_size","trade_price","trade_size","oi","strike","iv","delta","gamma","vega","theta"}
def read_csv(path):
    out=[]; errors=[]
    with open(path,newline="",encoding="utf-8-sig") as f:
        rd=csv.DictReader(f)
        missing=REQUIRED-set(rd.fieldnames or [])
        if missing: raise ValueError("missing columns: "+",".join(sorted(missing)))
        for n,row in enumerate(rd,2):
            try:
                x=dict(row)
                x["timestamp"]=datetime.fromisoformat(row["timestamp"].replace("Z","+00:00")).isoformat()
                x["receive_time"]=datetime.fromisoformat(row["receive_time"].replace("Z","+00:00")).isoformat() if row.get("receive_time") else None
                x["asset_class"]=row["asset_class"].upper().strip()
                for k in NUMERIC: x[k]=float(row[k]) if row.get(k) not in (None,"") else None
                x["sequence"]=int(row["sequence"]) if row.get("sequence") else None
                x["row_number"]=n
                out.append(x)
            except Exception as e: errors.append({"row":n,"code":"PARSE_ERROR","message":str(e)})
    return out,errors
