from dataclasses import dataclass, asdict
@dataclass(frozen=True)
class Instrument:
    instrument_id:str
    asset_class:str
    symbol:str
    venue:str|None=None
    expiry:str|None=None
    underlying:str|None=None
    strike:float|None=None
    option_type:str|None=None
    token:str|None=None
    def __post_init__(self):
        if self.asset_class not in {"SPOT","FUTURES","OPTIONS"}: raise ValueError("invalid asset class")
        if self.asset_class in {"FUTURES","OPTIONS"} and not self.expiry: raise ValueError("expiry required for derivative contracts")
        if self.asset_class=="OPTIONS" and (self.strike is None or self.option_type not in {"CE","PE"}): raise ValueError("option strike and CE/PE required")
class Registry:
    def __init__(self): self.items={}
    def add(self,x):
        if x.instrument_id in self.items and self.items[x.instrument_id]!=x: raise ValueError("instrument id collision")
        self.items[x.instrument_id]=x; return x
    def get(self,k): return self.items.get(k)
    def all(self): return list(self.items.values())
    def rollover(self,old_id,new_instrument):
        if old_id not in self.items: raise KeyError(old_id)
        self.add(new_instrument)
        return {"event":"ROLLOVER","from":old_id,"to":new_instrument.instrument_id,"evidence":"OBSERVED_METADATA"}
