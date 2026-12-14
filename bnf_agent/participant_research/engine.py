def hypotheses(activity_observations):
    # Observation organizer. No identity/intent inference is asserted.
    out=[]
    for x in activity_observations:
        out.append({"source":x,"observable_facts":{k:x.get(k) for k in ("event","spread","depth_imbalance","price_change","range")},
                    "competing_hypotheses":[],"status":"INSUFFICIENT_EVIDENCE_FOR_PARTICIPANT_ATTRIBUTION",
                    "evidence":"HYPOTHESIS_NOT_ASSERTED"})
    return out
