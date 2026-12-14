import pytest
import stat

from bnf_agent.dashboard import risk_settings


def test_local_risk_settings_and_futures_lot_sizing(tmp_path, monkeypatch):
    monkeypatch.setattr(risk_settings, "SETTINGS_FILE", tmp_path / "risk.json")
    assert risk_settings.load()["quantity_sizing"] == "DISABLED"

    saved = risk_settings.save({
        "capital": "500000",
        "estimated_cost_per_lot": "20",
        "slippage_per_unit": "1",
    })
    assert saved["quantity_sizing"] == "ENABLED"
    sized = risk_settings.size_futures_lots(saved, 100, 90, 15)
    assert sized == {
        "status": "SIZED",
        "lots": 13,
        "risk_budget": 2500.0,
        "estimated_loss": 2405.0,
    }


def test_risk_settings_reject_invalid_values(tmp_path, monkeypatch):
    monkeypatch.setattr(risk_settings, "SETTINGS_FILE", tmp_path / "risk.json")
    with pytest.raises(ValueError, match="capital"):
        risk_settings.save({"capital": "-1"})
    with pytest.raises(ValueError, match="only capital"):
        risk_settings.save({"capital": "1000", "risk_percent": 5})


def test_risk_settings_api_is_same_origin_and_private(tmp_path, monkeypatch):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from bnf_agent import api

    path = tmp_path / "risk.json"
    monkeypatch.setattr(api.dashboard_risk, "SETTINGS_FILE", path)
    client = TestClient(api.app)
    rejected = client.post(
        "/risk-settings",
        headers={"Origin": "https://attacker.example"},
        json={"capital": "500000", "estimated_cost_per_lot": "20", "slippage_per_unit": "1"},
    )
    saved = client.post(
        "/risk-settings",
        headers={"Origin": "http://testserver"},
        json={"capital": "500000", "estimated_cost_per_lot": "20", "slippage_per_unit": "1"},
    )

    assert rejected.status_code == 403
    assert saved.status_code == 200
    assert saved.json()["quantity_sizing"] == "ENABLED"
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
