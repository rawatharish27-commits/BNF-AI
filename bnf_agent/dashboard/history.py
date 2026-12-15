"""Local historical BANKNIFTY candle sync and existing research-pipeline ingestion."""
from __future__ import annotations

import csv
import json
import os
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from bnf_agent.dashboard import connection

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
HISTORY_DIR = DATA / "history"
HISTORY_FILE = HISTORY_DIR / "banknifty_5minute.json"
CONTRACTS_HISTORY_FILE = HISTORY_DIR / "banknifty_contracts.json"
STATUS_FILE = HISTORY_DIR / "history_status.json"
INSTRUMENT_MAP_FILE = ROOT / "config/smartapi_instruments.json"
CONFIG_FILE = Path(os.environ.get("BNF_CONFIG", str(ROOT / "config/research.json")))
DB_FILE = Path(os.environ.get("BNF_DB", str(DATA / "research.sqlite")))
EXPORT_DIR = ROOT / "exports/history"
ENGINE_STATUS_FILE = HISTORY_DIR / "engine_status.json"
_LOCK = threading.Lock()
_WORKER: threading.Thread | None = None
IST = ZoneInfo("Asia/Kolkata")


def _credential_values() -> dict[str, str]:
    saved = connection._read_local_env()
    return {
        key: os.environ.get(key) or saved.get(key, "")
        for key in connection.ENV_KEYS
    }


def _saved_credentials() -> dict[str, str]:
    saved = connection._read_local_env()
    for key in connection.ENV_KEYS:
        if not os.environ.get(key) and saved.get(key):
            os.environ[key] = saved[key]
    return saved


def credentials_configured() -> bool:
    try:
        values = _credential_values()
    except (OSError, ValueError):
        return False
    has_auth = (
        values.get("ANGEL_PIN")
        and values.get("ANGEL_TOTP_SECRET")
    ) or (
        values.get("ANGEL_JWT_TOKEN")
        and values.get("ANGEL_FEED_TOKEN")
    ) or Path(
        os.environ.get(
            "BNF_SMARTAPI_SESSION",
            str(DATA / "smartapi_session.json"),
        )
    ).is_file()
    return bool(
        values.get("ANGEL_API_KEY")
        and values.get("ANGEL_CLIENT_CODE")
        and has_auth
    )


def _read_status() -> dict:
    if not STATUS_FILE.is_file():
        return {
            "state": "NO_HISTORY",
            "message": "Historical candles have not been synced yet.",
        }
    try:
        status = json.loads(STATUS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {
            "state": "STATUS_READ_ERROR",
            "message": "Historical sync status could not be read.",
        }
    if not isinstance(status, dict):
        return {
            "state": "STATUS_READ_ERROR",
            "message": "Historical sync status has an invalid format.",
        }
    return status


def get_history() -> dict:
    status = _read_status()
    result = {
        key: status[key]
        for key in (
            "state",
            "message",
            "updated_at",
            "candle_count",
            "latest_candle",
            "instrument",
            "interval",
            "stage",
            "contract_index",
            "contracts_available",
            "contract_count",
            "contract_candle_count",
            "futures_available",
            "futures_candle_count",
            "options_available",
            "options_candle_count",
            "contract_failures",
        )
        if key in status
    }
    result["credentials_configured"] = credentials_configured()
    result["available"] = False
    if not HISTORY_FILE.is_file():
        return result
    try:
        payload = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        result.update(
            state="DATA_READ_ERROR",
            message="Historical candle data could not be read.",
        )
        return result
    candles = payload.get("candles") if isinstance(payload, dict) else None
    if not isinstance(candles, list):
        result.update(
            state="DATA_READ_ERROR",
            message="Historical candle data has an invalid format.",
        )
        return result
    result.update(
        available=bool(candles),
        candles=candles[-3000:],
        candle_count=len(candles),
        instrument=payload.get("instrument"),
        interval=payload.get("interval"),
        fetched_at=payload.get("fetched_at"),
        latest_candle=candles[-1].get("timestamp") if candles else None,
    )
    return result


def _write_status(state: str, message: str, **details) -> None:
    payload = {
        "state": state,
        "message": message,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    payload.update(details)
    connection._atomic_private_write(
        STATUS_FILE,
        json.dumps(payload, separators=(",", ":")),
    )


def _safe_error(exc: Exception) -> str:
    message = str(exc)
    for key in (
        "ANGEL_API_KEY",
        "ANGEL_CLIENT_CODE",
        "ANGEL_PIN",
        "ANGEL_TOTP_SECRET",
        "ANGEL_JWT_TOKEN",
        "ANGEL_FEED_TOKEN",
        "BNF_TELEGRAM_BOT_TOKEN",
    ):
        secret = os.environ.get(key)
        if secret:
            message = message.replace(secret, "[redacted]")
    return " ".join(message.split())[:240] or type(exc).__name__


def _select_banknifty_spot() -> tuple[str, str]:
    if not INSTRUMENT_MAP_FILE.is_file():
        raise ValueError("Connect Angel One first to build the official BANKNIFTY instrument map.")
    instrument_map = json.loads(INSTRUMENT_MAP_FILE.read_text(encoding="utf-8"))
    matches = [
        (key, meta)
        for key, meta in instrument_map.items()
        if isinstance(meta, dict)
        and meta.get("asset_class") == "SPOT"
        and meta.get("underlying") == "BANKNIFTY"
    ]
    if len(matches) != 1:
        raise ValueError("The configured instrument map must contain one BANKNIFTY Spot token.")
    exchange, token = matches[0][0].split(":", 1)
    if exchange != "NSE":
        raise ValueError("BANKNIFTY Spot history requires an NSE instrument token.")
    return token, matches[0][1].get("instrument", "BANKNIFTY-SPOT")


def _select_banknifty_derivatives() -> list[tuple[str, str, dict]]:
    if not INSTRUMENT_MAP_FILE.is_file():
        raise ValueError("Connect Angel One first to build the official BANKNIFTY instrument map.")
    instrument_map = json.loads(INSTRUMENT_MAP_FILE.read_text(encoding="utf-8"))
    if not isinstance(instrument_map, dict):
        raise ValueError("The configured BANKNIFTY instrument map is invalid.")
    contracts = []
    for key, metadata in instrument_map.items():
        if not isinstance(metadata, dict) or metadata.get("underlying") != "BANKNIFTY":
            continue
        if metadata.get("asset_class") not in {"FUTURES", "OPTIONS"}:
            continue
        exchange, separator, token = key.partition(":")
        if not separator or exchange != "NFO" or not token.isdigit():
            raise ValueError("A configured BANKNIFTY derivative has an invalid exchange token.")
        if not metadata.get("instrument"):
            raise ValueError("A configured BANKNIFTY derivative is missing its instrument name.")
        contracts.append((exchange, token, metadata))
    if not contracts:
        raise ValueError("The BANKNIFTY instrument map contains no Futures or Options contracts.")
    return sorted(contracts, key=lambda item: item[2]["instrument"])


def _normalise_candles(rows: list[dict], instrument: str) -> list[dict]:
    output = []
    for row in rows:
        timestamp = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
        if timestamp.tzinfo is None:
            timestamp = timestamp.replace(tzinfo=IST)
        output.append(
            {
                **row,
                "timestamp": timestamp.astimezone(IST).isoformat(),
                "instrument": instrument,
                "asset_class": "SPOT",
                "underlying": "BANKNIFTY",
                "source": "ANGEL_ONE_HISTORICAL",
                "evidence": "BROKER_HISTORICAL_CANDLE",
            }
        )
    return sorted(output, key=lambda candle: candle["timestamp"])


def _normalise_derivative_candles(rows: list[dict], metadata: dict) -> list[dict]:
    candles = _normalise_candles(rows, metadata["instrument"])
    for candle in candles:
        candle["asset_class"] = metadata["asset_class"]
        candle["expiry"] = metadata.get("expiry")
        if metadata["asset_class"] == "OPTIONS":
            candle["strike"] = metadata.get("strike")
            candle["option_type"] = metadata.get("option_type")
    return candles


def _sync_derivative_history(fromdate: str, todate: str) -> dict:
    from bnf_agent.smartapi.market_data import SmartAPIError, fetch_historical_candles

    contracts = _select_banknifty_derivatives()
    received = []
    failures = []
    for index, (exchange, token, metadata) in enumerate(contracts):
        _write_status(
            "FETCHING",
            f"Downloading derivative candles for {metadata['instrument']} ({index + 1}/{len(contracts)}).",
            stage="derivative_history",
            contract_index=index + 1,
            contract_count=len(contracts),
        )
        try:
            fetched = fetch_historical_candles(
                exchange, token, "FIVE_MINUTE", fromdate, todate
            )
            candles = _normalise_derivative_candles(fetched["candles"], metadata)
            if not candles:
                raise SmartAPIError("Angel One returned no candles for this contract.")
            received.append({
                "instrument": metadata["instrument"],
                "asset_class": metadata["asset_class"],
                "underlying": "BANKNIFTY",
                "exchange": exchange,
                "symbol_token": token,
                "expiry": metadata.get("expiry"),
                "strike": metadata.get("strike"),
                "option_type": metadata.get("option_type"),
                "candles": candles,
            })
        except (OSError, ValueError, SmartAPIError) as exc:
            failures.append({
                "instrument": metadata["instrument"],
                "error": _safe_error(exc),
            })
        if index + 1 < len(contracts):
            time.sleep(0.35)

    connection._atomic_private_write(
        CONTRACTS_HISTORY_FILE,
        json.dumps({
            "source": "ANGEL_ONE_HISTORICAL",
            "interval": "FIVE_MINUTE",
            "fromdate": fromdate,
            "todate": todate,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "contracts": received,
        }, separators=(",", ":")),
    )
    return {
        "contracts_available": len(received),
        "contract_count": len(contracts),
        "contract_candle_count": sum(len(item["candles"]) for item in received),
        "futures_available": sum(item["asset_class"] == "FUTURES" for item in received),
        "futures_candle_count": sum(
            len(item["candles"]) for item in received if item["asset_class"] == "FUTURES"
        ),
        "options_available": sum(item["asset_class"] == "OPTIONS" for item in received),
        "options_candle_count": sum(
            len(item["candles"]) for item in received if item["asset_class"] == "OPTIONS"
        ),
        "contract_failures": failures,
    }


def _run_pipeline(rows: list[dict]) -> None:
    HISTORY_DIR.mkdir(parents=True, exist_ok=True)
    fields = (
        "timestamp",
        "receive_time",
        "instrument",
        "asset_class",
        "open",
        "high",
        "low",
        "close",
        "volume",
        "source",
        "underlying",
    )
    with tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        newline="",
        suffix=".csv",
        prefix="history-",
        dir=HISTORY_DIR,
        delete=False,
    ) as stream:
        csv_path = Path(stream.name)
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)
    try:
        from bnf_agent.app.pipeline import run
        from bnf_agent.analytics.export import export
        from bnf_agent.storage.sqlite_store import Store
        from bnf_agent.system_status import save_engine_report

        data, parsed_rows = run(str(csv_path), str(CONFIG_FILE))
        store = Store(str(DB_FILE))
        try:
            store.append_raw(parsed_rows)
            store.append_events(data["events"])
            store.append_lifecycle(data["lifecycle"])
            store.append_config(data["config"])
        finally:
            store.close()
        HISTORY_DIR.mkdir(parents=True, exist_ok=True)
        save_engine_report(data, str(ENGINE_STATUS_FILE))
        export(data, str(EXPORT_DIR))
    finally:
        csv_path.unlink(missing_ok=True)


def _save_history(payload: dict) -> None:
    connection._atomic_private_write(
        HISTORY_FILE,
        json.dumps(payload, separators=(",", ":")),
    )


def _sync_history() -> None:
    stage = "credentials"
    try:
        _saved_credentials()
        from bnf_agent.smartapi.auth import ensure_session
        from bnf_agent.smartapi.market_data import fetch_historical_candles

        stage = "authentication"
        ensure_session()
        stage = "instrument"
        token, instrument = _select_banknifty_spot()
        now = datetime.now(IST)
        fromdate = (now - timedelta(days=30)).strftime("%Y-%m-%d %H:%M")
        todate = now.strftime("%Y-%m-%d %H:%M")
        _write_status(
            "FETCHING",
            "Downloading 30 calendar days of official BANKNIFTY five-minute candles.",
            stage="historical_candles",
            instrument=instrument,
            interval="FIVE_MINUTE",
        )
        fetched = fetch_historical_candles(
            "NSE",
            token,
            "FIVE_MINUTE",
            fromdate,
            todate,
        )
        rows = _normalise_candles(fetched["candles"], instrument)
        if not rows:
            raise ValueError("Angel One returned no historical BANKNIFTY candles for this range.")
        stage = "research_pipeline"
        _write_status(
            "ANALYSING",
            "Historical candles received; running the existing BNF research engines.",
            stage=stage,
            candle_count=len(rows),
            instrument=instrument,
            interval="FIVE_MINUTE",
        )
        _run_pipeline(rows)
        latest = rows[-1]["timestamp"]
        _save_history(
            {
                "source": "ANGEL_ONE_HISTORICAL",
                "instrument": instrument,
                "interval": "FIVE_MINUTE",
                "fromdate": fromdate,
                "todate": todate,
                "fetched_at": fetched["received_at"],
                "candles": rows,
            }
        )
        stage = "derivative_history"
        derivative_summary = _sync_derivative_history(fromdate, todate)
        contract_state = (
            "PARTIAL"
            if derivative_summary["contract_failures"]
            else "READY"
        )
        _write_status(
            contract_state,
            "Historical Spot, Futures and Options candles are available."
            if contract_state == "READY"
            else "Spot history is ready; some configured Futures/Options candles were unavailable.",
            stage="complete",
            candle_count=len(rows),
            latest_candle=latest,
            instrument=instrument,
            interval="FIVE_MINUTE",
            fetched_at=fetched["received_at"],
            **derivative_summary,
        )
    except Exception as exc:
        _write_status(
            "FAILED",
            f"Historical sync failed at {stage}: {_safe_error(exc)}",
            stage=stage,
        )
    finally:
        connection.BROKER_OPERATION_LOCK.release()


def start_history_sync() -> dict:
    global _WORKER
    with _LOCK:
        if _WORKER is not None and _WORKER.is_alive():
            raise RuntimeError("Historical data sync is already running.")
        if not connection.BROKER_OPERATION_LOCK.acquire(blocking=False):
            raise RuntimeError("Another Angel One dashboard request is already in progress.")
        if not credentials_configured():
            connection.BROKER_OPERATION_LOCK.release()
            raise ValueError("Save Angel One credentials from the dashboard before syncing history.")
        try:
            _write_status(
                "PREPARING",
                "Preparing the local Angel One session for historical download.",
                stage="preparing",
            )
            _WORKER = threading.Thread(
                target=_sync_history,
                daemon=True,
                name="bnf-angelone-history",
            )
            _WORKER.start()
        except Exception:
            connection.BROKER_OPERATION_LOCK.release()
            raise
    return {"state": "PREPARING", "message": "Historical sync started."}
