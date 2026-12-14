FAMILIES={"BULLISH_REVERSAL","BEARISH_REVERSAL","BULLISH_CONTINUATION","BEARISH_CONTINUATION"}
def archive_case(family,source_event_ids,evidence_bundle,observed_at):
    if family not in FAMILIES: raise ValueError("unknown research family")
    return {"family":family,"source_event_ids":list(source_event_ids),"observed_at":observed_at,
            "evidence_bundle":evidence_bundle,"mode":"HISTORICAL_RESEARCH_LABEL_ONLY",
            "forward_prediction":False,"evidence":"HYPOTHESIS"}
