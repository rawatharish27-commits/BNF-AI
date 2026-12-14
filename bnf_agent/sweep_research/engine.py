def observe(bars,references):
    out=[]
    for ref in references.get("references",[]):
        for b in bars:
            if (b["asset_class"],b["instrument"])!=(ref["asset_class"],ref["instrument"]): continue
            lvl=ref["level"]
            if b["high"]>lvl and b["close"]<lvl: typ="BREACH_AND_CLOSE_BELOW"
            elif b["low"]<lvl and b["close"]>lvl: typ="BREACH_AND_CLOSE_ABOVE"
            else: continue
            out.append({"event":typ,"reference":ref,"bar_start":b["start"],"bar_end":b["end"],"source_rows":b["source_rows"],"evidence":"OBSERVED_OHLC"})
    return out
def resolve(observations,bars,max_bars=None):
    if max_bars is None: return {"status":"NOT_CONFIGURED","resolutions":[]}
    resolutions=[]
    for obs in observations:
        ref=obs["reference"]; later=[b for b in bars if b["asset_class"]==ref["asset_class"] and b["instrument"]==ref["instrument"] and b["start"]>obs["bar_start"]]
        later=sorted(later,key=lambda x:x["start"])[:max_bars]
        resolutions.append({"observation":obs,"observed_followup_bars":len(later),
            "last_close":later[-1]["close"] if later else None,"status":"FOLLOWUP_RECORDED" if later else "UNRESOLVED",
            "method":"fixed_historical_observation_window","evidence":"DERIVED"})
    return {"status":"OK","resolutions":resolutions}
