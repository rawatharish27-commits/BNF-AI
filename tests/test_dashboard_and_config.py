import json
from pathlib import Path

def test_dashboard_renders_engine_table():
    from bnf_agent.dashboard.page import dashboard_html
    response = dashboard_html()
    body = response.body.decode()
    assert "Engine readiness" in body
    assert "Reason / limitation" in body
    assert '"/history/engines":"/engines"' in body
    assert 'name="viewport"' in body
    assert "Core strategy flow" in body
    assert "Liquidity references" in body
    assert "Angel One" in body
    assert 'get("/live")' in body
    assert '"/history/research":"/research"' in body
    assert 'id="open-connection"' in body
    assert 'id="save-consent"' in body
    assert 'fetch("/connection/start"' in body
    assert 'id="history-chart"' in body
    assert 'id="history-sync"' in body
    assert 'get("/history")' in body


def test_research_endpoint_reads_existing_pipeline_exports(tmp_path, monkeypatch):
    from bnf_agent import api

    (tmp_path / "liquidity.json").write_text(
        json.dumps({"status": "OK", "references": [{"kind": "EQH", "level": 100}]}),
        encoding="utf-8",
    )
    (tmp_path / "zones.json").write_text(json.dumps([]), encoding="utf-8")
    (tmp_path / "structure_labels.json").write_text(
        json.dumps(list(range(65))),
        encoding="utf-8",
    )
    monkeypatch.setattr(api, "EXPORTS", tmp_path)

    result = api.research()

    assert result["available"] is True
    assert result["sections"]["liquidity"]["references"][0]["level"] == 100
    assert result["sections"]["zones"] == []
    assert len(result["sections"]["structure_labels"]) == api.RESEARCH_ROW_LIMIT
    assert result["sections"]["structure_labels"][0] == 5
    assert "structure" in result["missing_sections"]


def test_research_endpoint_surfaces_invalid_export(tmp_path, monkeypatch):
    from fastapi import HTTPException
    from bnf_agent import api

    (tmp_path / "liquidity.json").write_text("{invalid", encoding="utf-8")
    monkeypatch.setattr(api, "EXPORTS", tmp_path)

    try:
        api.research()
    except HTTPException as error:
        assert error.status_code == 500
        assert "liquidity.json" in error.detail
    else:
        raise AssertionError("invalid research exports must be reported")

def test_starter_config_merge_preserves_existing_values(tmp_path, monkeypatch):
    import runpy
    import os
    project = Path(__file__).resolve().parents[1]
    monkeypatch.chdir(tmp_path)
    cfg = tmp_path / "config" / "research.json"
    cfg.parent.mkdir()
    cfg.write_text(json.dumps({"version":"my-config","equal_level_tolerance":0.001}))
    runpy.run_path(str(project / "deployment" / "termux" / "configure_starter_engines.py"))
    saved = json.loads(cfg.read_text())
    assert saved["version"] == "my-config"
    assert saved["equal_level_tolerance"] == 0.001
    assert saved["equal_level_min_touches"] == 2
    assert saved["classification_mode"] == "MANUAL_LABEL_ARCHIVE"
