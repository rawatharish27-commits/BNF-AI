"""Descriptive analytics over displayed depth snapshots only."""
def analyze(depth_events, max_age_seconds=None):
    out=[]; previous={}
    for e in sorted(depth_events,key=lambda x:x.get("timestamp","")):
        bids=e.get("bids"); asks=e.get("asks")
        if bids is None or asks is None:
            out.append({"event":"DEPTH_UNAVAILABLE","evidence":"UNKNOWN","timestamp":e.get("timestamp")}); continue
        bid_qty=sum(float(x["quantity"]) for x in bids); ask_qty=sum(float(x["quantity"]) for x in asks)
        bp=[float(x["price"]) for x in bids if "price" in x]
        ap=[float(x["price"]) for x in asks if "price" in x]
        best_bid=max(bp,default=None); best_ask=min(ap,default=None)
        item={"event":"DEPTH_SNAPSHOT","instrument":e.get("instrument"),"bid_displayed_qty":bid_qty,
              "ask_displayed_qty":ask_qty,"imbalance":bid_qty-ask_qty,"bid_levels":len(bids),
              "ask_levels":len(asks),"best_bid":best_bid,"best_ask":best_ask,
              "spread":best_ask-best_bid if best_bid is not None and best_ask is not None else None,
              "crossed_or_locked":best_bid is not None and best_ask is not None and best_bid>=best_ask,
              "sequence":e.get("sequence"),"source":e.get("source"),"receive_time":e.get("receive_time"),
              "evidence":"DERIVED_FROM_DISPLAYED_DEPTH","timestamp":e.get("timestamp")}
        prev=previous.get(e.get("instrument"))
        if prev:
            def levels(side):
                return {float(x["price"]):float(x["quantity"]) for x in side if "price" in x}
            ob,oa=levels(prev["bids"]),levels(prev["asks"]); nb,na=levels(bids),levels(asks)
            item["level_changes"]={"bid_added":sorted(set(nb)-set(ob)),"bid_removed":sorted(set(ob)-set(nb)),
              "ask_added":sorted(set(na)-set(oa)),"ask_removed":sorted(set(oa)-set(na)),
              "bid_qty_delta":{str(k):nb.get(k,0)-ob.get(k,0) for k in sorted(set(nb)|set(ob))},
              "ask_qty_delta":{str(k):na.get(k,0)-oa.get(k,0) for k in sorted(set(na)|set(oa))}}
        else: item["level_changes"]=None
        previous[e.get("instrument")]=e; out.append(item)
    return out

def changes(snapshots):
    out=[]; previous={}
    for s in sorted(snapshots,key=lambda x:x.get("timestamp","")):
        key=s.get("instrument"); old=previous.get(key)
        if old:
            out.append({"event":"DISPLAYED_DEPTH_CHANGE","instrument":key,"time":s.get("timestamp"),
              "bid_qty_change":s["bid_displayed_qty"]-old["bid_displayed_qty"],
              "ask_qty_change":s["ask_displayed_qty"]-old["ask_displayed_qty"],
              "evidence":"DERIVED_FROM_DISPLAYED_SNAPSHOTS",
              "interpretation":"displayed quantity changed; executions, cancellations, hidden liquidity and intent cannot be inferred"})
        previous[key]=s
    return out
