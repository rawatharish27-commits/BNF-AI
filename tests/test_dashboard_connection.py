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
        "telegram_bot_token": "",
        "telegram_chat_id": "",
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


def test_dashboard_connection_form_accepts_optional_telegram_settings():
    from bnf_agent.api import _connection_form_values

    credentials, _, _ = _connection_form_values(_form_payload(
        telegram_bot_token="bot-secret",
        telegram_chat_id="-100123",
    ))

    assert credentials["BNF_TELEGRAM_BOT_TOKEN"] == "bot-secret"
    assert credentials["BNF_TELEGRAM_CHAT_ID"] == "-100123"


def test_dashboard_connection_form_accepts_manual_session_tokens():
    from bnf_agent.api import _connection_form_values

    credentials, _, _ = _connection_form_values(_form_payload(
        pin="",
        totp_secret="",
        jwt_token="private-jwt",
        feed_token="private-feed",
    ))

    assert credentials["ANGEL_JWT_TOKEN"] == "private-jwt"
    assert credentials["ANGEL_FEED_TOKEN"] == "private-feed"
    assert credentials["ANGEL_PIN"] == ""


def test_dashboard_connection_form_rejects_partial_authentication_pair():
    from fastapi import HTTPException
    from bnf_agent.api import _connection_form_values

    with pytest.raises(HTTPException, match="either both PIN/TOTP"):
        _connection_form_values(_form_payload(totp_secret=""))


def test_services_start_route_is_same_origin_and_returns_no_secrets(monkeypatch):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from bnf_agent import api

    monkeypatch.setattr(
        api.dashboard_connection,
        "start_saved_connection",
        lambda: {"state": "PREPARING", "message": "Setup started."},
    )
    client = TestClient(api.app)
    rejected = client.post(
        "/services/start",
        headers={"Origin": "https://attacker.example"},
    )
    response = client.post(
        "/services/start",
        headers={"Origin": "http://testserver"},
    )

    assert rejected.status_code == 403
    assert response.status_code == 202
    assert "secret" not in response.text


def test_connection_status_reports_only_saved_credential_presence(tmp_path, monkeypatch):
    from bnf_agent.dashboard import connection

    credentials_file = tmp_path / "credentials.env"
    status_file = tmp_path / "connection_status.json"
    credentials_file.write_text(
        "ANGEL_API_KEY=private-key\n"
        "ANGEL_CLIENT_CODE=client\n"
        "ANGEL_PIN=1234\n"
        "ANGEL_TOTP_SECRET=private-totp\n"
        "BNF_TELEGRAM_BOT_TOKEN=private-bot-token\n"
        "BNF_TELEGRAM_CHAT_ID=private-chat-id\n",
        encoding="utf-8",
    )
    status_file.write_text('{"state":"LIVE_STARTED"}', encoding="utf-8")
    monkeypatch.setattr(connection, "CREDENTIALS_FILE", credentials_file)
    monkeypatch.setattr(connection, "CONNECTION_STATUS_FILE", status_file)
    monkeypatch.setattr(connection, "_active_collector_pid", lambda: None)

    result = connection.get_status()

    assert result["credentials_configured"] is True
    assert result["telegram_configured"] is True
    assert result["worker_running"] is False
    assert "private-key" not in json.dumps(result)
    assert "private-bot-token" not in json.dumps(result)


def test_start_saved_connection_uses_saved_credentials_without_rewriting(tmp_path, monkeypatch):
    from bnf_agent.dashboard import connection
    from bnf_agent.local_env import ENV_KEYS

    credentials_file = tmp_path / "credentials.env"
    credentials_file.write_text(
        "ANGEL_API_KEY=private-key\n"
        "ANGEL_CLIENT_CODE=client\n"
        "ANGEL_JWT_TOKEN=private-jwt\n"
        "ANGEL_FEED_TOKEN=private-feed\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(connection, "CREDENTIALS_FILE", credentials_file)
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)
    started = {}

    def begin(credentials, atm, strikes, *, persist):
        started.update(credentials=credentials, atm=atm, strikes=strikes, persist=persist)
        return {"state": "PREPARING"}

    monkeypatch.setattr(connection, "_begin_connection", begin)

    assert connection.start_saved_connection() == {"state": "PREPARING"}
    assert started["credentials"]["ANGEL_JWT_TOKEN"] == "private-jwt"
    assert started["persist"] is False
    assert started["atm"] is None
    assert started["strikes"] == 10
    assert "ANGEL_JWT_TOKEN=private-jwt" in credentials_file.read_text(encoding="utf-8")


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


def test_saving_manual_tokens_preserves_the_session_pair(tmp_path, monkeypatch):
    from bnf_agent.dashboard import connection

    credentials_file = tmp_path / "credentials.env"
    monkeypatch.setattr(connection, "CREDENTIALS_FILE", credentials_file)

    connection.save_credentials({
        "ANGEL_API_KEY": "private-key",
        "ANGEL_CLIENT_CODE": "client",
        "ANGEL_PIN": "",
        "ANGEL_TOTP_SECRET": "",
        "ANGEL_JWT_TOKEN": "private-jwt",
        "ANGEL_FEED_TOKEN": "private-feed",
    })

    saved = connection._read_local_env()
    assert saved["ANGEL_JWT_TOKEN"] == "private-jwt"
    assert saved["ANGEL_FEED_TOKEN"] == "private-feed"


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
