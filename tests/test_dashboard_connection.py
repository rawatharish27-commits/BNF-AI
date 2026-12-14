import json
import os
import stat

import pytest


def _form_payload(**overrides):
    payload = {
        "api_key": "rotated-api-key",
        "client_code": "client-123",
        "pin": "1234",
        "totp_secret": "JBSWY3DPEHPK3PXP",
        "atm": None,
        "strikes_each_side": 10,
        "save_locally": True,
    }
    payload.update(overrides)
    return payload


def test_dashboard_connection_form_requires_local_storage_consent():
    from fastapi import HTTPException
    from bnf_agent.api import _connection_form_values

    with pytest.raises(HTTPException, match="Confirm local credential storage"):
        _connection_form_values(_form_payload(save_locally=False))


def test_dashboard_connection_form_validates_strike_range():
    from fastapi import HTTPException
    from bnf_agent.api import _connection_form_values

    with pytest.raises(HTTPException, match="Strike range"):
        _connection_form_values(_form_payload(strikes_each_side=26))


def test_dashboard_connection_route_rejects_cross_origin():
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from bnf_agent import api

    response = TestClient(api.app).post(
        "/connection/start",
        json=_form_payload(),
        headers={"Origin": "https://attacker.example"},
    )

    assert response.status_code == 403


def test_dashboard_connection_route_returns_no_credentials(monkeypatch):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from bnf_agent import api

    submitted = {}

    def start_connection(credentials, atm, strikes):
        submitted.update(credentials)
        return {"state": "PREPARING", "message": "Setup started."}

    monkeypatch.setattr(api.dashboard_connection, "start_connection", start_connection)
    response = TestClient(api.app).post(
        "/connection/start",
        json=_form_payload(client_local_ip="192.0.2.1"),
        headers={"Origin": "http://testserver"},
    )

    assert response.status_code == 202
    assert "rotated-api-key" not in response.text
    assert submitted["ANGEL_API_KEY"] == "rotated-api-key"
    assert submitted["ANGEL_CLIENT_LOCAL_IP"] == "192.0.2.1"


def test_dashboard_connection_credentials_are_owner_only(tmp_path, monkeypatch):
    from bnf_agent.dashboard import connection

    credentials_file = tmp_path / "credentials.env"
    status_file = tmp_path / "connection_status.json"
    monkeypatch.setattr(connection, "CREDENTIALS_FILE", credentials_file)
    monkeypatch.setattr(connection, "CONNECTION_STATUS_FILE", status_file)

    connection.save_credentials({"ANGEL_API_KEY": "private-key"})
    connection._write_status("PREPARING", "Setup started.")

    assert stat.S_IMODE(os.stat(credentials_file).st_mode) == 0o600
    assert "ANGEL_API_KEY=private-key" in credentials_file.read_text()
    assert "private-key" not in str(connection.get_status())


def test_dashboard_connection_applies_selected_subscription_range(tmp_path, monkeypatch):
    from bnf_agent.dashboard import connection
    from bnf_agent.smartapi import instruments_setup

    tokens_file = tmp_path / "tokens.json"
    instruments_file = tmp_path / "instruments.json"
    tokens_file.write_text(
        json.dumps([{"exchangeType": 1, "tokens": ["old-token"]}]),
        encoding="utf-8",
    )
    instruments_file.write_text('{"NSE:old-token":{}}', encoding="utf-8")
    monkeypatch.setattr(connection, "TOKENS_FILE", tokens_file)
    monkeypatch.setattr(connection, "INSTRUMENTS_FILE", instruments_file)
    monkeypatch.setattr(connection, "_download_instrument_master", lambda: None)
    monkeypatch.setattr(connection, "_write_status", lambda *args, **kwargs: None)
    received = {}

    def setup(master_path, **kwargs):
        received.update(kwargs)
        return {"total_subscriptions": 43}

    monkeypatch.setattr(instruments_setup, "setup", setup)

    assert connection._load_instruments(7, 51_250.0) == 43
    assert received == {
        "tokens_out": str(tokens_file),
        "map_out": str(instruments_file),
        "atm": 51_250.0,
        "strikes_each_side": 7,
    }
