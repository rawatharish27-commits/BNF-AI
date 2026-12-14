def attribute(event, source_rows, bars):
    data=event.get("payload",{}).get("data",{})
    refs=set(data.get("source_rows",[]))
    matched=[r for r in source_rows if r.get("row_number") in refs]
    event_time=data.get("time") or data.get("timestamp") or data.get("bar_start")
    return {"event_id":event.get("event_id"),"source_rows":sorted(refs),
            "matched_source_records":matched,"bar_matches":[b for b in bars if refs.intersection(b.get("source_rows",[]))],
            "event_time":event_time,"receive_time":data.get("receive_time"),
            "detection_time":None,"recording_time":None,
            "note":"detection_time and recording_time are assigned by runtime/storage; event_time is source-derived"}
