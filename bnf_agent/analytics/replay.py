import hashlib,json
def fingerprint(events):
    raw="\n".join(json.dumps(x,sort_keys=True,default=str) for x in events)
    return hashlib.sha256(raw.encode()).hexdigest()
def compare(a,b): return {"same":fingerprint(a)==fingerprint(b),"a_hash":fingerprint(a),"b_hash":fingerprint(b)}
