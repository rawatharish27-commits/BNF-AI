"""Read-only, source-labelled market series for the dashboard."""
from __future__ import annotations

import csv
import json
import math
import os
import re
import sqlite3
import urllib.error
import urllib.request
from collections import defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path

from bnf_agent.local_env import load_local_env
from bnf_agent.smartapi.market_data import SmartAPIError

ROOT = Path(__file__).resolve().parents[2]
LIVE_DIR = ROOT / "data/live"
HISTORY_FILE = ROOT / "data/history/banknifty_5minute.json"
INSTRUMENT_MAP_FILE = ROOT / "config/smartapi_instruments.json"
GREEKS_FILE = LIVE_DIR / "option_greeks.json"
GREEKS_URL = "https://apiconnect.angelone.in/rest/secure/angelbroking/marketData/v1/optionGreek"
MAX_SESSIONS = 5
MAX_POINTS = 180
STALE_AFTER_SECONDS = 120


def _number(value):
    if value in (None, ""):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def _day_files(prefix: str) -> list[Path]:
    files = []
    for path in LIVE_DIR.glob(f"{prefix}-*.{'csv' if prefix == 'rows' else 'jsonl'}"):
        if re.fullmatch(rf"{re.escape(prefix)}-\d{{4}}-\d{{2}}-\d{{2}}\."
                        rf"{'csv' if prefix == 'rows' else 'jsonl'}", path.name):
            files.append(path)
    return sorted(files, key=lambda path: path.name)[-MAX_SESSIONS:]


def _sample(row: dict) -> dict | None:
    asset = row.get("asset_class")
    instrument = row.get("instrument")
    close = _number(row.get("close"))
    if asset not in {"SPOT", "FUTURES", "OPTIONS"} or not instrument or close is None:
        return None
    result = {
        "timestamp": row.get("timestamp"),
        "receive_time": row.get("receive_time"),
        "open": _number(row.get("open")),
        "high": _number(row.get("high")),
        "low": _number(row.get("low")),
        "close": close,
        "volume": _number(row.get("volume")),
        "oi": _number(row.get("oi")),
        "bid": _number(row.get("bid")),
        "ask": _number(row.get("ask")),
        "bid_size": _number(row.get("bid_size")),
        "ask_size": _number(row.get("ask_size")),
    }
    return result


def _read_live_series() -> tuple[list[dict], list[dict], list[str]]:
    grouped = defaultdict(lambda: deque(maxlen=MAX_POINTS))
    warnings = []
    for path in _day_files("rows"):
        try:
            with path.open(newline="", encoding="utf-8") as source:
                for row in csv.DictReader(source):
                    sample = _sample(row)
                    if sample is None:
                        continue
                    key = (row["asset_class"], row["instrument"])
                    grouped[key].append(sample)
        except OSError as exc:
            raise OSError(f"Unable to read live market rows from {path.name}.") from exc

    series = []
    latest_by_instrument = {}
    for (asset, instrument), points in sorted(grouped.items()):
        if not points:
            continue
        latest = points[-1]
        latest_by_instrument[instrument] = {
            "asset_class": asset,
            "instrument": instrument,
            "source": "ANGEL_ONE_SMARTAPI_WEBSOCKET",
            "interval": "10-second sampled OHLC",
            "timestamp": latest.get("timestamp"),
            "receive_time": latest.get("receive_time"),
            "last_price": latest["close"],
            "volume": latest.get("volume"),
            "oi": latest.get("oi"),
            "bid": latest.get("bid"),
            "ask": latest.get("ask"),
            "bid_size": latest.get("bid_size"),
            "ask_size": latest.get("ask_size"),
        }
        series.append({
            "id": f"live:{asset}:{instrument}",
            "asset_class": asset,
            "instrument": instrument,
            "source": "ANGEL_ONE_SMARTAPI_WEBSOCKET",
            "evidence": "BROKER_OBSERVED",
            "interval": "10-second sampled OHLC",
            "points": list(points),
        })
    return series, list(latest_by_instrument.values()), warnings


def _read_history_series() -> list[dict]:
    result = []
    if HISTORY_FILE.is_file():
        try:
            payload = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ValueError("Saved BANKNIFTY historical candles are unreadable.") from exc
        candles = payload.get("candles") if isinstance(payload, dict) else None
        if not isinstance(candles, list):
            raise ValueError("Saved BANKNIFTY historical candles have an invalid format.")
        instrument = str(payload.get("instrument", "BANKNIFTY-SPOT-HISTORICAL"))
        points = []
        for candle in candles[-MAX_POINTS:]:
            if isinstance(candle, dict):
                sample = _sample({**candle, "asset_class": "SPOT", "instrument": instrument})
                if sample:
                    points.append(sample)
        if points:
            result.append({
                "id": "history:SPOT:" + instrument,
                "asset_class": "SPOT",
                "instrument": instrument,
                "source": payload.get("source", "ANGEL_ONE_HISTORICAL"),
                "evidence": "BROKER_HISTORICAL_CANDLE",
                "interval": "5-minute historical OHLC",
                "points": points,
            })

    contracts_file = HISTORY_FILE.parent / "banknifty_contracts.json"
    if not contracts_file.is_file():
        return result
    try:
        payload = json.loads(contracts_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError("Saved BANKNIFTY derivative history is unreadable.") from exc
    contracts = payload.get("contracts") if isinstance(payload, dict) else None
    if not isinstance(contracts, list):
        raise ValueError("Saved BANKNIFTY derivative history has an invalid format.")
    for contract in contracts:
        if not isinstance(contract, dict) or contract.get("asset_class") not in {"FUTURES", "OPTIONS"}:
            continue
        candles, instrument = contract.get("candles"), contract.get("instrument")
        if not isinstance(candles, list) or not isinstance(instrument, str):
            continue
        points = []
        for candle in candles[-MAX_POINTS:]:
            if isinstance(candle, dict):
                sample = _sample({**candle, "asset_class": contract["asset_class"], "instrument": instrument})
                if sample:
                    points.append(sample)
        if points:
            result.append({
                "id": f'history:{contract["asset_class"]}:{instrument}',
                "asset_class": contract["asset_class"],
                "instrument": instrument,
                "source": "ANGEL_ONE_HISTORICAL",
                "evidence": "BROKER_HISTORICAL_CANDLE",
                "interval": payload.get("interval", "5-minute historical OHLC"),
                "points": points,
            })
    return result


def _read_depth() -> tuple[list[dict], list[str]]:
    grouped = defaultdict(lambda: deque(maxlen=MAX_POINTS))
    warnings = []
    for path in _day_files("depth"):
        try:
            with path.open(encoding="utf-8") as source:
                lines = source.readlines()
        except OSError as exc:
            raise OSError(f"Unable to read displayed market depth from {path.name}.") from exc
        for index, line in enumerate(lines):
            try:
                item = json.loads(line)
            except json.JSONDecodeError as exc:
                if index == len(lines) - 1:
                    warnings.append("The final depth record is incomplete and was skipped.")
                    continue
                raise ValueError(f"Depth record {index + 1} in {path.name} is invalid.") from exc
            if not isinstance(item, dict) or not item.get("instrument"):
                continue
            bids, asks = item.get("bids"), item.get("asks")
            if not isinstance(bids, list) or not isinstance(asks, list):
                continue
            grouped[item["instrument"]].append({
                "timestamp": item.get("timestamp"),
                "receive_time": item.get("receive_time"),
                "bids": [
                    {"price": _number(level.get("price")), "quantity": _number(level.get("quantity")),
                     "orders": _number(level.get("orders"))}
                    for level in bids if isinstance(level, dict)
                    and _number(level.get("price")) is not None
                    and _number(level.get("quantity")) is not None
                ],
                "asks": [
                    {"price": _number(level.get("price")), "quantity": _number(level.get("quantity")),
                     "orders": _number(level.get("orders"))}
                    for level in asks if isinstance(level, dict)
                    and _number(level.get("price")) is not None
                    and _number(level.get("quantity")) is not None
                ],
            })
    return [
        {"instrument": instrument, "snapshots": list(snapshots)}
        for instrument, snapshots in sorted(grouped.items())
    ], warnings


def get_live_market_data() -> dict:
    """Return bounded live/history series, with no synthetic values or remote requests."""
    live_series, latest, row_warnings = _read_live_series()
    historical_series = _read_history_series()
    depth, depth_warnings = _read_depth()
    all_series = live_series + historical_series
    for item in historical_series:
        point = item["points"][-1]
        latest.append({
            "asset_class": item["asset_class"],
            "instrument": item["instrument"],
            "source": item["source"],
            "interval": item["interval"],
            "timestamp": point.get("timestamp"),
            "receive_time": point.get("receive_time"),
            "last_price": point["close"],
            "volume": point.get("volume"),
            "oi": point.get("oi"),
            "bid": point.get("bid"),
            "ask": point.get("ask"),
            "bid_size": point.get("bid_size"),
            "ask_size": point.get("ask_size"),
        })
    counts = {
        asset: {
            "series": sum(item["asset_class"] == asset for item in all_series),
            "contracts": len({item["instrument"] for item in all_series if item["asset_class"] == asset}),
        }
        for asset in ("SPOT", "FUTURES", "OPTIONS")
    }
    timed_points = []
    live_timed_points = []
    for item in all_series:
        for point in item["points"]:
            value = point.get("receive_time") or point.get("timestamp")
            if not value:
                continue
            try:
                stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
                if stamp.tzinfo is None:
                    stamp = stamp.replace(tzinfo=timezone.utc)
                entry = (stamp.astimezone(timezone.utc), value)
                timed_points.append(entry)
                if item["source"] == "ANGEL_ONE_SMARTAPI_WEBSOCKET":
                    live_timed_points.append(entry)
            except ValueError:
                continue
    newest = max(timed_points, default=(None, None), key=lambda item: item[0])[1]
    live_newest = max(live_timed_points, default=(None, None), key=lambda item: item[0])[1]
    age_seconds = None
    if live_newest:
        try:
            stamp = datetime.fromisoformat(live_newest.replace("Z", "+00:00"))
            if stamp.tzinfo is None:
                stamp = stamp.replace(tzinfo=timezone.utc)
            age_seconds = max(0, int((datetime.now(timezone.utc) - stamp.astimezone(timezone.utc)).total_seconds()))
        except ValueError:
            age_seconds = None
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "source_as_of": newest,
        "live_as_of": live_newest,
        "age_seconds": age_seconds,
        "stale_after_seconds": STALE_AFTER_SECONDS,
        "has_live_data": bool(live_series),
        "is_stale": age_seconds is None or age_seconds > STALE_AFTER_SECONDS,
        "series": all_series,
        "latest": latest,
        "depth": depth,
        "coverage": counts,
        "limitations": {
            "spot": "BANKNIFTY Spot index feed is LTP/OHLC only; index volume, OI, bid/ask and depth are not supplied.",
            "derivatives": "Futures/options are broker WebSocket samples; volume is the cumulative-volume delta per sample.",
            "depth": "Displayed five-level book is a snapshot proxy, not executed flow or hidden liquidity.",
            "greeks": "Greeks are available only after an explicit Angel One option-Greeks refresh.",
        },
        "warnings": row_warnings + depth_warnings,
    }


def get_recent_ticks(limit: int = 50) -> dict:
    """Return the newest persisted raw Angel One ticks, oldest first."""
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 500:
        raise ValueError("Tick limit must be between 1 and 500.")
    db_path = Path(os.environ.get("BNF_DB", str(ROOT / "data/research.sqlite")))
    if not db_path.is_file():
        return {"ticks": [], "count": 0}
    try:
        with sqlite3.connect(db_path, timeout=5) as database:
            exists = database.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='live_ticks'"
            ).fetchone()
            if not exists:
                return {"ticks": [], "count": 0}
            rows = database.execute(
                "SELECT payload_json FROM live_ticks ORDER BY id DESC LIMIT ?",
                (limit,),
            ).fetchall()
    except sqlite3.Error as exc:
        raise OSError("Unable to read persisted live ticks.") from exc

    try:
        instrument_map = json.loads(INSTRUMENT_MAP_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        instrument_map = {}
    if not isinstance(instrument_map, dict):
        instrument_map = {}
    from bnf_agent.smartapi.stream import EXCHANGE_TYPES

    exchange_names = {value: key for key, value in EXCHANGE_TYPES.items()}
    ticks = []
    for (payload_json,) in reversed(rows):
        try:
            tick = json.loads(payload_json)
        except json.JSONDecodeError as exc:
            raise ValueError("Persisted live tick has invalid JSON.") from exc
        if not isinstance(tick, dict):
            raise ValueError("Persisted live tick has an invalid format.")
        exchange = exchange_names.get(tick.get("exchange_type"))
        token = tick.get("symbol_token")
        metadata = instrument_map.get(f"{exchange}:{token}", {})
        if not isinstance(metadata, dict):
            metadata = {}
        ticks.append({
            "timestamp": tick.get("exchange_timestamp_ms"),
            "received_at": tick.get("received_at"),
            "exchange": exchange,
            "symbol_token": token,
            "instrument": metadata.get("instrument", token),
            "asset_class": metadata.get("asset_class", "UNKNOWN"),
            "sequence_number": tick.get("sequence_number"),
            "subscription_mode": tick.get("subscription_mode"),
            "last_price": tick.get("last_price"),
            "last_traded_quantity": tick.get("last_traded_quantity"),
            "volume_trade_for_day": tick.get("volume_trade_for_day"),
            "open_interest": tick.get("open_interest"),
        })
    return {"ticks": ticks, "count": len(ticks)}


def _required_env(name: str) -> str:
    value = os.environ.get(name)
    if not value:
        raise SmartAPIError(f"Missing environment variable: {name}")
    return value


def fetch_option_greeks(underlying: str, expirydate: str, *, timeout=20, opener=None) -> dict:
    """Fetch current Angel One option Greeks for a single underlying/expiry."""
    load_local_env()
    try:
        expiry = datetime.strptime(expirydate.upper(), "%d%b%Y").strftime("%d%b%Y").upper()
    except (TypeError, ValueError) as exc:
        raise ValueError("Expiry must use the Angel One DDMMMYYYY format.") from exc
    name = underlying.strip().upper()
    if not re.fullmatch(r"[A-Z0-9]+", name):
        raise ValueError("Underlying name is invalid.")
    payload = json.dumps({"name": name, "expirydate": expiry}).encode("utf-8")
    headers = {
        "Authorization": "Bearer " + _required_env("ANGEL_JWT_TOKEN"),
        "X-PrivateKey": _required_env("ANGEL_API_KEY"),
        "Accept": "application/json",
        "X-UserType": "USER",
        "X-SourceID": "WEB",
        "X-ClientLocalIP": _required_env("ANGEL_CLIENT_LOCAL_IP"),
        "X-ClientPublicIP": _required_env("ANGEL_CLIENT_PUBLIC_IP"),
        "X-MACAddress": _required_env("ANGEL_MAC_ADDRESS"),
        "Content-Type": "application/json",
    }
    request = urllib.request.Request(GREEKS_URL, data=payload, headers=headers, method="POST")
    try:
        response = (opener or urllib.request.urlopen)(request, timeout=timeout)
        try:
            result = json.loads(response.read().decode("utf-8"))
        finally:
            close = getattr(response, "close", None)
            if close:
                close()
    except urllib.error.HTTPError as exc:
        raise SmartAPIError(f"Angel One option Greeks request returned HTTP {exc.code}.") from exc
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise SmartAPIError(f"Angel One option Greeks request failed ({type(exc).__name__}).") from exc
    if not isinstance(result, dict) or result.get("status") is not True:
        code = result.get("errorcode") if isinstance(result, dict) else None
        raise SmartAPIError(f"Angel One rejected the option Greeks request ({code or 'unknown error'}).")
    data = result.get("data")
    if not isinstance(data, list):
        raise SmartAPIError("Angel One option Greeks response has an invalid contract list.")
    contracts = []
    for row in data:
        if not isinstance(row, dict):
            continue
        strike = _number(row.get("strikePrice", row.get("strikeprice")))
        option_type = str(row.get("optionType", row.get("optiontype", ""))).upper()
        if strike is None or option_type not in {"CE", "PE"}:
            continue
        contracts.append({
            "strike": strike,
            "option_type": option_type,
            "delta": _number(row.get("delta")),
            "gamma": _number(row.get("gamma")),
            "theta": _number(row.get("theta")),
            "vega": _number(row.get("vega")),
            "implied_volatility": _number(row.get("impliedVolatility", row.get("impliedvolatility"))),
        })
    if not contracts:
        raise SmartAPIError("Angel One returned no valid option-Greeks contracts for this expiry.")
    return {
        "source": "ANGEL_ONE_OPTION_GREEKS_API",
        "evidence": "BROKER_OBSERVED_GREEKS",
        "underlying": name,
        "expiry": expiry,
        "received_at": datetime.now(timezone.utc).isoformat(),
        "contracts": contracts,
    }


def read_greeks_snapshot() -> dict:
    if not GREEKS_FILE.is_file():
        return {"state": "NOT_REQUESTED", "contracts": []}
    try:
        payload = json.loads(GREEKS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError("Saved option-Greeks snapshot is unreadable.") from exc
    if not isinstance(payload, dict) or not isinstance(payload.get("contracts"), list):
        raise ValueError("Saved option-Greeks snapshot has an invalid format.")
    return {"state": "AVAILABLE", **payload}
