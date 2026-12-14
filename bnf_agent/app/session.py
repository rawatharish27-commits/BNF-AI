from dataclasses import dataclass
from datetime import datetime, time, timezone, timedelta
@dataclass(frozen=True)
class SessionConfig:
    timezone_name:str="Asia/Kolkata"
    open_time:str|None=None
    close_time:str|None=None
    holidays:tuple[str,...]=()
    def status(self, timestamp):
        if not self.open_time or not self.close_time:
            return {"state":"NOT_CONFIGURED","session_date":timestamp[:10]}
        raw=datetime.fromisoformat(timestamp.replace("Z","+00:00"))
        if raw.tzinfo is None:
            raise ValueError("session timestamps must include an explicit UTC offset")
        if self.timezone_name == "Asia/Kolkata":
            tz=timezone(timedelta(hours=5, minutes=30), name="IST")
        else:
            from zoneinfo import ZoneInfo
            try:
                tz=ZoneInfo(self.timezone_name)
            except Exception as exc:
                raise ValueError(f"timezone data unavailable for {self.timezone_name}; install tzdata") from exc
        dt=raw.astimezone(tz)
        op=time.fromisoformat(self.open_time); cl=time.fromisoformat(self.close_time)
        if dt.date().isoformat() in self.holidays: state="HOLIDAY"
        elif op<=dt.time().replace(tzinfo=None)<=cl: state="IN_SESSION"
        else: state="OUT_OF_SESSION"
        return {"state":state,"session_date":dt.date().isoformat(),"timezone":self.timezone_name}
def opening_range(bars, open_time=None, duration_minutes=None):
    if not open_time or duration_minutes is None:
        return {"status":"NOT_CONFIGURED","ranges":[]}
    from datetime import timedelta
    out=[]
    groups={}
    for b in bars: groups.setdefault((b["asset_class"],b["instrument"],b["start"][:10]),[]).append(b)
    for (asset,symbol,day),seq in groups.items():
        seq.sort(key=lambda x:x["start"])
        start=datetime.fromisoformat(seq[0]["start"])
        target=start.replace(hour=int(open_time[:2]),minute=int(open_time[3:5]),second=0,microsecond=0)
        end=target+timedelta(minutes=duration_minutes)
        selected=[x for x in seq if target<=datetime.fromisoformat(x["start"])<end]
        if selected:
            out.append({"asset_class":asset,"instrument":symbol,"date":day,"start":target.isoformat(),"end":end.isoformat(),
                        "high":max(x["high"] for x in selected),"low":min(x["low"] for x in selected),"source_rows":[n for x in selected for n in x["source_rows"]],"evidence":"DERIVED"})
    return {"status":"OK","ranges":out}
