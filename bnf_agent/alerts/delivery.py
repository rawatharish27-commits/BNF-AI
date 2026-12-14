import hashlib
class AlertLedger:
    def __init__(self): self.sent_keys=set(); self.attempts=[]
    def prepare(self,event_id,state,channel="telegram"):
        key=hashlib.sha256(f"{event_id}:{state}:{channel}".encode()).hexdigest()
        status="SUPPRESSED_DUPLICATE" if key in self.sent_keys else "PENDING"
        self.sent_keys.add(key); rec={"key":key,"status":status,"channel":channel,"attempt":1}
        self.attempts.append(rec); return rec
    def mark(self,key,status,error=None):
        if status not in {"SENT","FAILED","RETRYING"}: raise ValueError("invalid delivery status")
        rec=next((x for x in reversed(self.attempts) if x["key"]==key),None)
        if rec is None: raise KeyError(key)
        rec.update(status=status,error=error); return rec
    def retry(self,key):
        rec=next((x for x in reversed(self.attempts) if x["key"]==key),None)
        if rec is None: raise KeyError(key)
        if rec["status"] not in {"FAILED","RETRYING"}: raise ValueError("only failed/retrying delivery can retry")
        rec["attempt"]+=1; rec["status"]="RETRYING"; return rec
# Transport intentionally not embedded: use a separately configured operational-notification
# adapter; no market-event messages or broker interaction are sent by this module.
