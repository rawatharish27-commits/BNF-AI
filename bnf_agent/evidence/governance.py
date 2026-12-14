VALID={"OBSERVED","DERIVED","PROXY","HYPOTHESIS","UNKNOWN"}
def bundle(items):
    supported=[]; missing=[]; conflicts=[]; seen={}
    for x in items:
        label=x.get("evidence","UNKNOWN")
        if label not in VALID: raise ValueError("invalid evidence label")
        (missing if label=="UNKNOWN" else supported).append(x)
        k=(x.get("instrument"),x.get("time")); direction=x.get("direction")
        if direction:
            if k in seen and seen[k]!=direction: conflicts.append({"key":k,"values":[seen[k],direction]})
            else: seen[k]=direction
    return {"supported":supported,"missing_or_unknown":missing,"conflicts":conflicts,
            "completeness_count":len(supported),"unknown_count":len(missing)}
