import csv
import json
from datetime import datetime, timezone

from bnf_agent.dashboard import market_data


def test_market_data_reads_distinct_asset_series_and_derivative_depth(tmp_path, monkeypatch):
    live_dir = tmp_path / "live"
    live_dir.mkdir()
    now = datetime.now(timezone.utc).isoformat()
    rows_path = live_dir / "rows-2026-12-14.csv"
    fields = [
        "timestamp", "receive_time", "instrument", "asset_class", "open",
        "high", "low", "close", "volume", "oi", "bid", "ask",
    ]
    with rows_path.open("w", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=fields)
        writer.writeheader()
        writer.writerows([
            {
                "timestamp": now, "receive_time": now, "instrument": "BANKNIFTY-SPOT",
                "asset_class": "SPOT", "open": 52000, "high": 52010, "low": 51990,
                "close": 52005,
            },
            {
                "timestamp": now, "receive_time": now, "instrument": "BANKNIFTY-FUT",
                "asset_class": "FUTURES", "open": 52010, "high": 52020, "low": 52000,
                "close": 52015, "volume": 25, "oi": 1200, "bid": 52014, "ask": 52016,
            },
            {
                "timestamp": now, "receive_time": now, "instrument": "BANKNIFTY-52000-CE",
                "asset_class": "OPTIONS", "open": 150, "high": 155, "low": 145,
                "close": 152, "volume": 10, "oi": 500, "bid": 151, "ask": 153,
            },
        ])
    depth_path = live_dir / "depth-2026-12-14.jsonl"
    depth_path.write_text(
        json.dumps({
            "timestamp": now, "receive_time": now, "instrument": "BANKNIFTY-52000-CE",
            "bids": [{"price": 151, "quantity": 12, "orders": 2}],
            "asks": [{"price": 153, "quantity": 14, "orders": 3}],
        }) + "\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(market_data, "LIVE_DIR", live_dir)
    monkeypatch.setattr(market_data, "HISTORY_FILE", tmp_path / "missing-history.json")

    result = market_data.get_live_market_data()

    assert result["coverage"]["SPOT"]["contracts"] == 1
    assert result["coverage"]["FUTURES"]["contracts"] == 1
    assert result["coverage"]["OPTIONS"]["contracts"] == 1
    assert len(result["latest"]) == 3
    spot = next(item for item in result["series"] if item["asset_class"] == "SPOT")
    assert spot["points"][0]["volume"] is None
    option_depth = next(item for item in result["depth"] if item["instrument"] == "BANKNIFTY-52000-CE")
    assert option_depth["snapshots"][0]["bids"][0]["quantity"] == 12
    assert result["is_stale"] is False


def test_market_data_includes_saved_spot_and_derivative_history(tmp_path, monkeypatch):
    history = tmp_path / "history.json"
    history.write_text(json.dumps({
        "instrument": "BANKNIFTY-SPOT",
        "source": "ANGEL_ONE_HISTORICAL",
        "candles": [{
            "timestamp": "2026-12-14T09:15:00+05:30",
            "open": 52000, "high": 52010, "low": 51990, "close": 52005, "volume": 0,
        }],
    }), encoding="utf-8")
    (tmp_path / "banknifty_contracts.json").write_text(json.dumps({
        "interval": "FIVE_MINUTE",
        "contracts": [{
            "instrument": "BANKNIFTY-FUT-20261230",
            "asset_class": "FUTURES",
            "candles": [{
                "timestamp": "2026-12-14T09:15:00+05:30",
                "open": 52000, "high": 52010, "low": 51990, "close": 52005, "volume": 5,
            }],
        }, {
            "instrument": "BANKNIFTY-52000-CE",
            "asset_class": "OPTIONS",
            "candles": [{
                "timestamp": "2026-12-14T09:15:00+05:30",
                "open": 150, "high": 155, "low": 145, "close": 152, "volume": 10,
            }],
        }],
    }), encoding="utf-8")
    monkeypatch.setattr(market_data, "LIVE_DIR", tmp_path / "missing-live")
    monkeypatch.setattr(market_data, "HISTORY_FILE", history)

    result = market_data.get_live_market_data()

    assert len(result["series"]) == 3
    assert result["coverage"]["SPOT"]["contracts"] == 1
    assert result["coverage"]["FUTURES"]["contracts"] == 1
    assert result["coverage"]["OPTIONS"]["contracts"] == 1
    spot = next(item for item in result["series"] if item["asset_class"] == "SPOT")
    assert spot["source"] == "ANGEL_ONE_HISTORICAL"
    assert spot["points"][0]["volume"] == 0
    assert any(item["instrument"] == "BANKNIFTY-52000-CE" for item in result["latest"])


def test_recent_ticks_are_bounded_and_mapped_to_contracts(tmp_path, monkeypatch):
    from bnf_agent.smartapi.stream import append_tick_sqlite

    database = tmp_path / "research.sqlite"
    append_tick_sqlite(str(database), {
        "received_at": "2026-12-14T09:15:01+05:30",
        "exchange_timestamp_ms": 1797239701000,
        "exchange_type": 2,
        "symbol_token": "12345",
        "sequence_number": 12,
        "subscription_mode": 3,
        "last_price": 52000,
        "open_interest": 300,
    })
    instrument_map = tmp_path / "instruments.json"
    instrument_map.write_text(json.dumps({
        "NFO:12345": {"instrument": "BANKNIFTY-52000-CE", "asset_class": "OPTIONS"},
    }), encoding="utf-8")
    monkeypatch.setenv("BNF_DB", str(database))
    monkeypatch.setattr(market_data, "INSTRUMENT_MAP_FILE", instrument_map)

    result = market_data.get_recent_ticks(10)

    assert result["count"] == 1
    assert result["ticks"][0]["asset_class"] == "OPTIONS"
    assert result["ticks"][0]["instrument"] == "BANKNIFTY-52000-CE"
    assert result["ticks"][0]["sequence_number"] == 12


def test_fetch_option_greeks_uses_broker_response_and_expiry(tmp_path, monkeypatch):
    monkeypatch.setenv("ANGEL_JWT_TOKEN", "test-jwt")
    monkeypatch.setenv("ANGEL_API_KEY", "test-key")
    monkeypatch.setenv("ANGEL_CLIENT_LOCAL_IP", "127.0.0.1")
    monkeypatch.setenv("ANGEL_CLIENT_PUBLIC_IP", "203.0.113.1")
    monkeypatch.setenv("ANGEL_MAC_ADDRESS", "00:00:00:00:00:00")
    requests = []

    class Response:
        def read(self):
            return json.dumps({
                "status": True,
                "data": [{
                    "strikePrice": "52000.000000",
                    "optionType": "CE",
                    "delta": "0.51",
                    "gamma": "0.001",
                    "theta": "-2.4",
                    "vega": "5.2",
                    "impliedVolatility": "18.5",
                }],
            }).encode()

        def close(self):
            pass

    def opener(request, timeout):
        requests.append((request, timeout))
        return Response()

    result = market_data.fetch_option_greeks("BANKNIFTY", "30dec2026", opener=opener)

    assert requests[0][0].full_url == market_data.GREEKS_URL
    assert json.loads(requests[0][0].data) == {"name": "BANKNIFTY", "expirydate": "30DEC2026"}
    assert result["contracts"][0]["delta"] == 0.51
    assert result["contracts"][0]["implied_volatility"] == 18.5


def test_greeks_refresh_is_same_origin_and_persists_broker_snapshot(tmp_path, monkeypatch):
    from fastapi import HTTPException
    from starlette.requests import Request
    from bnf_agent import api
    from bnf_agent.smartapi import auth

    instrument_map = tmp_path / "instruments.json"
    instrument_map.write_text(json.dumps({
        "NFO:1": {"asset_class": "OPTIONS", "expiry": "2026-12-30"},
    }), encoding="utf-8")
    greeks_file = tmp_path / "option_greeks.json"
    monkeypatch.setattr(api.dashboard_market_data, "INSTRUMENT_MAP_FILE", instrument_map)
    monkeypatch.setattr(api.dashboard_market_data, "GREEKS_FILE", greeks_file)
    monkeypatch.setattr(api.dashboard_market_data, "read_greeks_snapshot", lambda: {"state": "NOT_REQUESTED", "contracts": []})
    monkeypatch.setattr(api.dashboard_history, "_saved_credentials", lambda: {})
    monkeypatch.setattr(auth, "ensure_session", lambda: {"source": "test", "validated": True})
    monkeypatch.setattr(api.dashboard_market_data, "fetch_option_greeks", lambda name, expiry: {
        "source": "ANGEL_ONE_OPTION_GREEKS_API",
        "underlying": name,
        "expiry": expiry,
        "received_at": datetime.now(timezone.utc).isoformat(),
        "contracts": [{"strike": 52000, "option_type": "CE", "delta": 0.5}],
    })

    def request(origin):
        return Request({
            "type": "http",
            "method": "POST",
            "path": "/market-data/greeks/refresh",
            "headers": [
                (b"origin", origin.encode()),
                (b"host", b"dashboard.local"),
                (b"sec-fetch-site", b"same-origin"),
            ],
        })

    try:
        api.refresh_option_greeks(request("http://evil.local"))
    except HTTPException as error:
        assert error.status_code == 403
    else:
        raise AssertionError("cross-origin Greeks refresh must be rejected")

    result = api.refresh_option_greeks(request("http://dashboard.local"))

    assert result["state"] == "AVAILABLE"
    assert result["expiry"] == "30DEC2026"
    assert json.loads(greeks_file.read_text(encoding="utf-8"))["contracts"][0]["delta"] == 0.5
