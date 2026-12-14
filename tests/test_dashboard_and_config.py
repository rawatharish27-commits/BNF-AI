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
    assert "Engines assessed" in body
    assert "Positive volume" in body
    assert "all supplied bar volume is zero" in body
    assert 'id="data-lab"' in body
    assert 'id="market-volume-chart"' in body
    assert 'id="market-oi-chart"' in body
    assert 'id="market-delta-chart"' in body
    assert "Refresh Angel One Greeks" in body
    assert 'get("/market-data")' in body
    assert 'id="quality-coverage-rows"' in body
    assert 'class="card quality-card"' in body
    assert 'const receiving=connected&&!failed&&recentTick;' in body
    assert "MARKET CLOSED · STALE DATA" in body
    assert 'className="live-chip"+(visualState?" "+visualState:"")' in body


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


def test_historical_engine_endpoint_reconciles_zero_volume_auction(tmp_path, monkeypatch):
    from bnf_agent import api

    report_path = tmp_path / "engine_status.json"
    export_dir = tmp_path / "exports"
    export_dir.mkdir()
    report_path.write_text(json.dumps({
        "engine_count": 27,
        "counts": {"PASS": 1, "PARTIAL": 0},
        "engines": [{"id": "E10", "status": "PASS", "detail": "Old persisted status"}],
    }))
    (export_dir / "auction.json").write_text(json.dumps({
        "status": "OK",
        "profiles": [{"total_volume": 0}],
    }))
    monkeypatch.setattr(api.dashboard_history, "ENGINE_STATUS_FILE", report_path)
    monkeypatch.setattr(api.dashboard_history, "EXPORT_DIR", export_dir)

    result = api.historical_engines()

    assert result["counts"] == {"PASS": 0, "PARTIAL": 1}
    assert result["engines"][0]["status"] == "PARTIAL"
    assert "volume is zero" in result["engines"][0]["detail"]


def test_signal_book_returns_active_alert_levels_without_unrelated_fields(tmp_path, monkeypatch):
    from bnf_agent import api

    active_file = tmp_path / "active_futures_signals.json"
    active_file.write_text(json.dumps([
        {
            "signal_id": "signal-1",
            "instrument": "BANKNIFTY-FUT",
            "direction": "BULLISH",
            "signal_time": "2026-12-14T10:00:00+05:30",
            "entry": 55000,
            "stop_loss": 54900,
            "targets": [55200, 55400, 55600],
            "state": "ACTIVE",
            "capital": 500000,
        },
        {"signal_id": "closed", "state": "STOP_LOSS_HIT"},
    ]))
    monkeypatch.setattr(api, "ACTIVE_SIGNALS", active_file)

    result = api.signals()

    assert len(result["active_signals"]) == 1
    assert result["active_signals"][0]["targets"] == [55200, 55400, 55600]
    assert "capital" not in result["active_signals"][0]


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
