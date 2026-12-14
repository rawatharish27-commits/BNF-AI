import json,csv
from pathlib import Path
def export(data,out):
    p=Path(out); p.mkdir(parents=True,exist_ok=True)
    for k,v in data.items():
        if k=="bars":
            if v:
                with open(p/"bars.csv","w",newline="",encoding="utf-8") as f:
                    w=csv.DictWriter(f,fieldnames=list(v[0])); w.writeheader(); w.writerows(v)
        else: (p/f"{k}.json").write_text(json.dumps(v,indent=2,default=str),encoding="utf-8")
    return str(p)
