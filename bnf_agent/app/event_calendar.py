import json
from pathlib import Path
from datetime import datetime
class EventCalendar:
    def __init__(self, events=None):
        self.events=events or []
        for e in self.events:
            datetime.fromisoformat(e["timestamp"].replace("Z","+00:00"))
            if not e.get("title") or not e.get("source"): raise ValueError("calendar event needs title and source")
    @classmethod
    def load(cls,path):
        return cls(json.loads(Path(path).read_text(encoding="utf-8")))
    def around(self,timestamp,window_minutes=60):
        t=datetime.fromisoformat(timestamp.replace("Z","+00:00")); out=[]
        for e in self.events:
            x=datetime.fromisoformat(e["timestamp"].replace("Z","+00:00"))
            delta=(x-t).total_seconds()/60
            if abs(delta)<=window_minutes: out.append({**e,"minutes_from_observation":delta,"evidence":"OBSERVED_CALENDAR_METADATA"})
        return sorted(out,key=lambda x:abs(x["minutes_from_observation"]))
