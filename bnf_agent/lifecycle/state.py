ALLOWED={"WATCH":{"OBSERVED","INVALIDATED","EXPIRED","DATA_WARNING"},
"OBSERVED":{"CONFIRMED_AS_RESEARCH","INVALIDATED","EXPIRED","DATA_WARNING"},
"CONFIRMED_AS_RESEARCH":{"INVALIDATED","EXPIRED","DATA_WARNING"},
"DATA_WARNING":{"WATCH","OBSERVED","EXPIRED"},
"INVALIDATED":set(),"EXPIRED":set()}
class Lifecycle:
    def __init__(self): self.history=[]; self.current={}
    def transition(self,case_id,new_state,reason,at,evidence_ids=None):
        old=self.current.get(case_id)
        if old is None and new_state!="WATCH": raise ValueError("new case must start at WATCH")
        if old is not None and new_state not in ALLOWED[old]: raise ValueError(f"invalid transition {old}->{new_state}")
        event={"case_id":case_id,"previous":old,"next":new_state,"reason":reason,"time":at,"evidence_ids":evidence_ids or []}
        self.history.append(event); self.current[case_id]=new_state; return event
