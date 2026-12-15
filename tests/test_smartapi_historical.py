import json
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest


class Response:
    def __init__(self, value):
        self.payload = json.dumps(value).encode("utf-8")
        self.closed = False

    def read(self):
        return self.payload

    def close(self):
        self.closed = True


def test_fetch_historical_candles_uses_smartapi_and_normalizes_ohlcv(monkeypatch):
    from bnf_agent.smartapi import market_data

    monkeypatch.setenv("ANGEL_JWT_TOKEN", "jwt-for-test")
    monkeypatch.setenv("ANGEL_API_KEY", "key-for-test")
    monkeypatch.setenv("ANGEL_CLIENT_CODE", "client-for-test")
    monkeypatch.setenv("ANGEL_CLIENT_LOCAL_IP", "127.0.0.1")
    monkeypatch.setenv("ANGEL_CLIENT_PUBLIC_IP", "192.0.2.1")
    monkeypatch.setenv("ANGEL_MAC_ADDRESS", "00:00:00:00:00:01")
    response = Response(
        {
            "status": True,
            "data": [
                ["2026-12-14T09:15:00+05:30", 65000, 65020, 64990, 65010, 0],
            ],
        }
    )
    seen = {}

    def opener(request, timeout):
        seen["url"] = request.full_url
        seen["body"] = json.loads(request.data)
        seen["authorization"] = request.get_header("Authorization")
        return response

    result = market_data.fetch_historical_candles(
        "NSE", "99926009", "FIVE_MINUTE",
        "2026-11-14 09:15", "2026-12-14 15:30", opener=opener,
    )

    assert seen["url"] == market_data.HISTORICAL_URL
    assert seen["body"]["symboltoken"] == "99926009"
    assert seen["body"]["interval"] == "FIVE_MINUTE"
    assert seen["authorization"] == "Bearer jwt-for-test"
    assert result["received"] == 1
    assert result["candles"][0]["close"] == 65010
    assert result["candles"][0]["volume"] == 0
    assert response.closed
    assert "jwt-for-test" not in json.dumps(result)


def test_fetch_historical_candles_rejects_invalid_ohlc(monkeypatch):
    from bnf_agent.smartapi import market_data
    from bnf_agent.smartapi.market_data import SmartAPIError

    for key, value in {
        "ANGEL_JWT_TOKEN": "jwt",
        "ANGEL_API_KEY": "key",
        "ANGEL_CLIENT_CODE": "client",
        "ANGEL_CLIENT_LOCAL_IP": "127.0.0.1",
        "ANGEL_CLIENT_PUBLIC_IP": "192.0.2.1",
        "ANGEL_MAC_ADDRESS": "00:00:00:00:00:01",
    }.items():
        monkeypatch.setenv(key, value)
    with pytest.raises(SmartAPIError, match="invalid OHLC"):
        market_data.fetch_historical_candles(
            "NSE", "99926009", "FIVE_MINUTE", "start", "end",
            opener=lambda request, timeout: Response(
                {"status": True, "data": [["2026-12-14T09:15:00+05:30", 100, 99, 101, 100, 0]]}
            ),
        )


def test_historical_rows_do_not_claim_retrieval_time_as_exchange_time():
    from bnf_agent.dashboard.history import _normalise_candles

    rows = _normalise_candles(
        [{
            "timestamp": "2026-12-14T09:15:00",
            "open": 65000,
            "high": 65020,
            "low": 64990,
            "close": 65010,
            "volume": 0,
        }],
        "BANKNIFTY-SPOT",
    )

    assert rows[0]["timestamp"] == "2026-12-14T09:15:00+05:30"
    assert rows[0]["source"] == "ANGEL_ONE_HISTORICAL"
    assert "receive_time" not in rows[0]


def test_historical_candles_run_through_existing_pipeline(tmp_path, monkeypatch):
    from bnf_agent.dashboard import history
    from bnf_agent.storage.sqlite_store import Store

    history_dir = tmp_path / "history"
    exports = tmp_path / "exports"
    database = tmp_path / "research.sqlite"
    engine_status = history_dir / "engine_status.json"
    monkeypatch.setattr(history, "HISTORY_DIR", history_dir)
    monkeypatch.setattr(history, "EXPORT_DIR", exports)
    monkeypatch.setattr(history, "DB_FILE", database)
    monkeypatch.setattr(history, "ENGINE_STATUS_FILE", engine_status)
    monkeypatch.setattr(
        history,
        "CONFIG_FILE",
        history.ROOT / "config/research.json",
    )
    start = datetime(2026, 12, 14, 9, 15, tzinfo=ZoneInfo("Asia/Kolkata"))
    rows = []
    for index in range(24):
        close = 65000 + index * 3
        rows.append(
            {
                "timestamp": (start + timedelta(minutes=5 * index)).isoformat(),
                "instrument": "BANKNIFTY-SPOT",
                "asset_class": "SPOT",
                "underlying": "BANKNIFTY",
                "open": close - 2,
                "high": close + 5,
                "low": close - 5,
                "close": close,
                "volume": 0,
                "source": "ANGEL_ONE_HISTORICAL",
            }
        )

    history._run_pipeline(rows)

    store = Store(str(database))
    try:
        stored = store.get("raw_events")
    finally:
        store.close()
    assert len(stored) == len(rows)
    assert all(row["source"] == "ANGEL_ONE_HISTORICAL" for row in stored)
    assert (exports / "liquidity.json").is_file()
    assert engine_status.is_file()


def test_derivative_history_sync_saves_broker_candles_and_reports_failures(tmp_path, monkeypatch):
    from bnf_agent.dashboard import history
    from bnf_agent.smartapi import market_data

    instrument_map = tmp_path / "instruments.json"
    instrument_map.write_text(json.dumps({
        "NFO:1": {
            "instrument": "BANKNIFTY-FUT-20261230",
            "asset_class": "FUTURES",
            "underlying": "BANKNIFTY",
            "expiry": "2026-12-30",
        },
        "NFO:2": {
            "instrument": "BANKNIFTY-52000-CE",
            "asset_class": "OPTIONS",
            "underlying": "BANKNIFTY",
            "expiry": "2026-12-30",
            "strike": 52000,
            "option_type": "CE",
        },
    }), encoding="utf-8")
    monkeypatch.setattr(history, "INSTRUMENT_MAP_FILE", instrument_map)
    monkeypatch.setattr(history, "CONTRACTS_HISTORY_FILE", tmp_path / "history" / "contracts.json")
    monkeypatch.setattr(history, "STATUS_FILE", tmp_path / "history_status.json")
    monkeypatch.setattr(history.time, "sleep", lambda _: None)
    calls = []

    def fetch(exchange, token, interval, fromdate, todate):
        calls.append((exchange, token, interval))
        if token == "2":
            raise market_data.SmartAPIError("historical entitlement denied")
        return {
            "candles": [{
                "timestamp": "2026-12-14T09:15:00+05:30",
                "open": 52000, "high": 52010, "low": 51990, "close": 52005, "volume": 4,
            }]
        }

    monkeypatch.setattr(market_data, "fetch_historical_candles", fetch)

    summary = history._sync_derivative_history("start", "end")
    saved = json.loads(history.CONTRACTS_HISTORY_FILE.read_text(encoding="utf-8"))

    assert calls == [("NFO", "2", "FIVE_MINUTE"), ("NFO", "1", "FIVE_MINUTE")]
    assert summary["futures_available"] == 1
    assert summary["options_available"] == 0
    assert summary["contract_failures"][0]["instrument"] == "BANKNIFTY-52000-CE"
    assert saved["contracts"][0]["candles"][0]["asset_class"] == "FUTURES"
    assert saved["contracts"][0]["candles"][0]["expiry"] == "2026-12-30"


def test_history_sync_api_rejects_cross_origin_and_accepts_same_origin(monkeypatch):
    pytest.importorskip("fastapi")
    from fastapi.testclient import TestClient
    from bnf_agent import api

    monkeypatch.setattr(
        api.dashboard_history,
        "start_history_sync",
        lambda: {"state": "PREPARING", "message": "Historical sync started."},
    )
    client = TestClient(api.app)
    rejected = client.post(
        "/history/sync",
        headers={"Origin": "https://attacker.example"},
    )
    accepted = client.post(
        "/history/sync",
        headers={"Origin": "http://testserver"},
    )

    assert rejected.status_code == 403
    assert accepted.status_code == 202
    assert accepted.json()["state"] == "PREPARING"
