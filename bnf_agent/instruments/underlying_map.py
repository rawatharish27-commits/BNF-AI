"""Explicit symbol-to-underlying enrichment; no guessed contract matching."""
def apply_underlying_map(rows, mapping):
    if not isinstance(mapping,dict): raise ValueError("underlying_map must be a JSON object")
    out=[]
    for row in rows:
        x=dict(row)
        if not x.get("underlying"):
            key=str(x.get("instrument") or x.get("symbol") or "")
            value=mapping.get(key)
            if value: x["underlying"]=str(value)
        out.append(x)
    return out
