import json
from bnf_agent.smartapi.market_data import enrich_instrument_metadata, depth_to_jsonl
from bnf_agent.instruments.underlying_map import apply_underlying_map
from bnf_agent.classification.automatic import classify_historical_bars

def test_instrument_map_requires_explicit_metadata():
    rows=[{"exchange":"NFO","symbol_token":"123","instrument":"123"}]
    try: enrich_instrument_metadata(rows,{})
    except ValueError as e: assert "asset_class" in str(e)
    else: assert False
    out=enrich_instrument_metadata(rows,{"NFO:123":{"asset_class":"FUTURES","underlying":"BANKNIFTY","expiry":"2026-12-31"}})
    assert out[0]["underlying"]=="BANKNIFTY"

def test_basis_mapping_is_explicit():
    rows=[{"instrument":"BNF-FUT","asset_class":"FUTURES"}]
    assert apply_underlying_map(rows,{"BNF-FUT":"BANKNIFTY"})[0]["underlying"]=="BANKNIFTY"
    assert "underlying" not in apply_underlying_map(rows,{})[0]

def test_retrospective_engulfing_label_not_prediction():
    bars=[{"open":100,"high":102,"low":95,"close":96,"instrument":"X","bar_start":"t1"},
          {"open":95,"high":104,"low":94,"close":103,"instrument":"X","bar_start":"t2"}]
    out=classify_historical_bars(bars)
    assert out[0]["family"]=="BULLISH_REVERSAL"
    assert out[0]["forward_prediction"] is False

def test_depth_jsonl_keeps_depth_levels():
    line=depth_to_jsonl([{"timestamp":"2026-01-01T00:00:00+00:00","instrument":"X","depth":{"buy":[{"price":1,"quantity":2}],"sell":[{"price":2,"quantity":3}]}}])
    obj=json.loads(line)
    assert obj["bids"][0]["quantity"]==2 and obj["asks"][0]["price"]==2
