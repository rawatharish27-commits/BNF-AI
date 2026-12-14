from dataclasses import dataclass, asdict, field
from typing import Any
from datetime import datetime, timezone
EVIDENCE={"OBSERVED","DERIVED","PROXY","HYPOTHESIS","UNKNOWN"}
ASSETS={"SPOT","FUTURES","OPTIONS"}
@dataclass
class Event:
    event_id:str
    event_type:str
    instrument_id:str
    asset_class:str
    event_time:str
    receive_time:str|None
    source:str|None
    evidence:str
    payload:dict[str,Any]=field(default_factory=dict)
    source_ids:list[str]=field(default_factory=list)
    code_version:str="2.0.0"
    config_version:str="unversioned"
    def __post_init__(self):
        if self.asset_class not in ASSETS: raise ValueError("invalid asset_class")
        if self.evidence not in EVIDENCE: raise ValueError("invalid evidence class")
        datetime.fromisoformat(self.event_time.replace("Z","+00:00"))
        if self.receive_time: datetime.fromisoformat(self.receive_time.replace("Z","+00:00"))
    def dict(self): return asdict(self)
