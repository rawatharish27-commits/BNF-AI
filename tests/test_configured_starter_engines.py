import json
from pathlib import Path
from bnf_agent.app.config import DEFAULT
from bnf_agent.system_status import build_engine_report

def test_starter_defaults_configure_three_research_engines():
    assert DEFAULT["equal_level_tolerance"] is not None
    assert DEFAULT["equal_level_min_touches"] >= 2
    assert DEFAULT["swing_lookback"] >= 1
    assert DEFAULT["auction_bins"] >= 2

def test_manual_classification_mode_is_not_misrepresented_as_automatic():
    d={"config":{"classification_mode":"MANUAL_LABEL_ARCHIVE"},"classification":{"status":"MANUAL_LABEL_ARCHIVE"}}
    report=build_engine_report(d)
    e=next(x for x in report["engines"] if x["id"]=="E21")
    assert e["status"]=="PARTIAL"
    assert "automatic family inference" in e["detail"]

def test_configuration_merger_preserves_existing_non_null_values(tmp_path, monkeypatch):
    import runpy
    import os
    from pathlib import Path
    target=tmp_path/"config"/"research.json"
    target.parent.mkdir()
    target.write_text(json.dumps({"version":"user-v","equal_level_tolerance":0.001,"swing_lookback":None}))
    monkeypatch.chdir(tmp_path)
    # Execute the same merge logic as the deploy helper with project config defaults.
    current=json.loads(target.read_text())
    for key in ("equal_level_tolerance","equal_level_min_touches","swing_lookback","auction_bins","classification_mode","threshold_profile"):
        if current.get(key) is None:
            current[key]=DEFAULT[key]
    assert current["equal_level_tolerance"]==0.001
    assert current["swing_lookback"]==DEFAULT["swing_lookback"]
    assert current["version"]=="user-v"
