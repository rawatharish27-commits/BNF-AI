"""Read-only local API for BNF Agent research data."""
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit
from fastapi import FastAPI, HTTPException, Query, Request
from bnf_agent.storage.sqlite_store import Store
from bnf_agent.app.config import load
from bnf_agent.system_status import auction_readiness, build_engine_report
from bnf_agent.dashboard import connection as dashboard_connection
from bnf_agent.dashboard import history as dashboard_history
from bnf_agent.dashboard import market_data as dashboard_market_data
from bnf_agent.dashboard import risk_settings as dashboard_risk

app = FastAPI(title="BNF Agent Research API", version="2.3.3")
ROOT = Path(__file__).resolve().parents[1]
DB = Path(os.environ.get("BNF_DB", str(ROOT / "data/research.sqlite")))
CONFIG = Path(os.environ.get("BNF_CONFIG", str(ROOT / "config/research.json")))
STATUS = Path(os.environ.get("BNF_ENGINE_STATUS", str(ROOT / "data/engine_status.json")))
EXPORTS = ROOT / "exports/latest"
ACTIVE_SIGNALS = ROOT / "data/live/active_futures_signals.json"
RESEARCH_SECTIONS = (
    "opening_range",
    "liquidity",
    "sweep_observations",
    "sweep_resolutions",
    "structure",
    "structure_labels",
    "structure_breaks",
    "zones",
    "displacement",
    "volatility",
    "auction",
    "microstructure",
    "market_impact",
    "positioning",
    "options",
    "options_expiry_summary",
    "basis",
    "participant_hypotheses",
    "evidence_summary",
    "coverage_report",
)
RESEARCH_ROW_LIMIT = 60


def _limit_research_rows(value):
    if isinstance(value, list):
        return value[-RESEARCH_ROW_LIMIT:]
    if isinstance(value, dict):
        return {
            key: item[-RESEARCH_ROW_LIMIT:] if isinstance(item, list) else item
            for key, item in value.items()
        }
    return value

@app.get("/health")
def health():
    stream_file = DB.parent / "stream_status.json"
    stream_state = None
    if stream_file.exists():
        try:
            stream_state = json.loads(stream_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            stream_state = {"state": "STATUS_READ_ERROR"}
    return {"status": "ok", "mode": "read-only-research", "database": str(DB),
            "market_stream": stream_state, "order_execution": False}

@app.get("/engines")
def engines():
    if STATUS.exists():
        try:
            return json.loads(STATUS.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            pass
    return build_engine_report()


@app.get("/risk-settings")
def risk_settings():
    try:
        return dashboard_risk.load()
    except ValueError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/risk-settings")
async def update_risk_settings(request: Request):
    _require_same_origin(request)
    try:
        body = await request.body()
        if len(body) > 4096:
            raise HTTPException(status_code=413, detail="Risk settings are too large.")
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid risk settings.") from exc
    try:
        return dashboard_risk.save(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Unable to save device-local risk settings.") from exc


@app.get("/summary")
def summary():
    store = Store(str(DB))
    try:
        return {table: len(store.get(table)) for table in
                ("raw_events", "research_events", "lifecycle", "depth_events", "config_versions")}
    finally:
        store.close()

@app.get("/events")
def events():
    store = Store(str(DB))
    try:
        return store.get("research_events")[-1000:]
    finally:
        store.close()


@app.get("/signals")
def signals():
    if not ACTIVE_SIGNALS.is_file():
        return {"active_signals": []}
    try:
        rows = json.loads(ACTIVE_SIGNALS.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=500, detail="Unable to read the active signal book.") from exc
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise HTTPException(status_code=500, detail="Active signal book has an invalid format.")
    fields = (
        "signal_id", "instrument", "expiry", "direction", "signal_time", "entry",
        "stop_loss", "targets", "zone", "depth_status", "state",
    )
    return {
        "active_signals": [
            {key: row[key] for key in fields if key in row}
            for row in rows
            if row.get("state") == "ACTIVE"
        ]
    }


@app.get("/research")
def research():
    sections = {}
    missing = []
    for name in RESEARCH_SECTIONS:
        path = EXPORTS / f"{name}.json"
        if not path.is_file():
            missing.append(name)
            continue
        try:
            sections[name] = _limit_research_rows(
                json.loads(path.read_text(encoding="utf-8"))
            )
        except (OSError, json.JSONDecodeError) as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Unable to read research export {path}: {exc}",
            ) from exc
    return {
        "available": bool(sections),
        "missing_sections": missing,
        "sections": sections,
    }


@app.get("/instruments")
def instruments():
    store = Store(str(DB))
    try:
        rows = store.get("raw_events")
    finally:
        store.close()
    return sorted({(x.get("asset_class"), x.get("instrument")) for x in rows})

@app.get("/quality")
def quality():
    store = Store(str(DB))
    try:
        rows = store.get("raw_events")
    finally:
        store.close()
    from bnf_agent.quality.validator import validate, coverage
    cfg = load(str(CONFIG) if CONFIG.exists() else None)
    return {"issues": validate(rows, cfg.get("max_timestamp_skew_seconds")),
            "coverage": coverage(rows), "config_version": cfg["version"],
            "config_hash": cfg["config_hash"]}

@app.get("/verify")
def verify():
    store = Store(str(DB))
    try:
        return store.verify()
    finally:
        store.close()

@app.get("/")
def dashboard():
    from bnf_agent.dashboard.page import dashboard_html
    return dashboard_html()


@app.get("/stream")
def stream_status():
    stream_file = DB.parent / "stream_status.json"
    if not stream_file.exists():
        return {"state": "NOT_CONFIGURED"}
    try:
        return json.loads(stream_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"state": "STATUS_READ_ERROR"}


@app.get("/live")
def live_status():
    f = DB.parent / "live" / "live_status.json"
    if not f.exists():
        return {"state": "NOT_STARTED"}
    try:
        return json.loads(f.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"state": "STATUS_READ_ERROR"}


@app.get("/market")
def market_status():
    from bnf_agent.smartapi.live_bridge import market_state

    holidays_file = ROOT / "config/nse_fo_holidays_2026.json"
    holidays = ()
    if holidays_file.is_file():
        try:
            holidays = json.loads(holidays_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise HTTPException(
                status_code=500,
                detail="Unable to read the configured NSE holiday calendar.",
            ) from exc
        if not isinstance(holidays, list) or any(not isinstance(day, str) for day in holidays):
            raise HTTPException(status_code=500, detail="NSE holiday calendar has an invalid format.")
    return {
        "state": market_state(holidays=holidays),
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "holiday_calendar_configured": holidays_file.is_file(),
    }


@app.get("/connection")
def connection_status():
    try:
        return dashboard_connection.get_status()
    except (OSError, ValueError) as exc:
        raise HTTPException(
            status_code=500,
            detail="Local connection settings are unreadable or malformed.",
        ) from exc


@app.get("/market-data")
def market_data():
    try:
        return dashboard_market_data.get_live_market_data()
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/market-data/ticks")
def recent_market_ticks(limit: int = Query(default=50, ge=1, le=500)):
    try:
        return dashboard_market_data.get_recent_ticks(limit)
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/market-data/greeks")
def option_greeks_status():
    try:
        return dashboard_market_data.read_greeks_snapshot()
    except (OSError, ValueError) as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/market-data/greeks/refresh")
def refresh_option_greeks(request: Request):
    _require_same_origin(request)
    if not dashboard_connection.BROKER_OPERATION_LOCK.acquire(blocking=False):
        raise HTTPException(status_code=409, detail="Another Angel One request is in progress.")
    try:
        if not dashboard_market_data.INSTRUMENT_MAP_FILE.is_file():
            raise HTTPException(
                status_code=409,
                detail="Connect Angel One and load the BANKNIFTY options instrument map first.",
            )
        instrument_map = json.loads(
            dashboard_market_data.INSTRUMENT_MAP_FILE.read_text(encoding="utf-8")
        )
        if not isinstance(instrument_map, dict) or any(
            not isinstance(item, dict) for item in instrument_map.values()
        ):
            raise ValueError("BANKNIFTY instrument map has an invalid format.")
        expiries = sorted({
            item.get("expiry")
            for item in instrument_map.values()
            if item.get("asset_class") == "OPTIONS" and item.get("expiry")
        })
        if not expiries:
            raise HTTPException(
                status_code=409,
                detail="Connect Angel One and load the BANKNIFTY options instrument map first.",
            )
        cached = dashboard_market_data.read_greeks_snapshot()
        if cached.get("state") == "AVAILABLE" and cached.get("received_at"):
            cached_at = datetime.fromisoformat(
                cached["received_at"].replace("Z", "+00:00")
            )
            cache_age = (datetime.now(timezone.utc) - cached_at.astimezone(timezone.utc)).total_seconds()
            if 0 <= cache_age < 60:
                return cached
        dashboard_history._saved_credentials()
        from bnf_agent.smartapi.auth import ensure_session

        ensure_session()
        expiry = datetime.strptime(expiries[0], "%Y-%m-%d").strftime("%d%b%Y").upper()
        snapshot = dashboard_market_data.fetch_option_greeks("BANKNIFTY", expiry)
        dashboard_connection._atomic_private_write(
            dashboard_market_data.GREEKS_FILE,
            json.dumps(snapshot, separators=(",", ":")),
        )
        return {"state": "AVAILABLE", **snapshot}
    except HTTPException:
        raise
    except (OSError, ValueError, dashboard_market_data.SmartAPIError) as exc:
        raise HTTPException(
            status_code=502,
            detail=f"Angel One option Greeks refresh failed ({type(exc).__name__}).",
        ) from exc
    finally:
        dashboard_connection.BROKER_OPERATION_LOCK.release()


@app.get("/history")
def historical_status():
    return dashboard_history.get_history()


@app.get("/history/research")
def historical_research():
    sections = {}
    missing = []
    for name in RESEARCH_SECTIONS:
        path = dashboard_history.EXPORT_DIR / f"{name}.json"
        if not path.is_file():
            missing.append(name)
            continue
        try:
            sections[name] = _limit_research_rows(
                json.loads(path.read_text(encoding="utf-8"))
            )
        except (OSError, json.JSONDecodeError) as exc:
            raise HTTPException(
                status_code=500,
                detail=f"Unable to read historical research export {name}.",
            ) from exc
    return {
        "available": bool(sections),
        "missing_sections": missing,
        "sections": sections,
    }


@app.get("/history/engines")
def historical_engines():
    path = dashboard_history.ENGINE_STATUS_FILE
    if not path.is_file():
        return build_engine_report()
    try:
        report = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=500,
            detail="Unable to read historical engine status.",
        ) from exc
    if not isinstance(report, dict):
        raise HTTPException(status_code=500, detail="Historical engine status has an invalid format.")
    auction_path = dashboard_history.EXPORT_DIR / "auction.json"
    if auction_path.is_file():
        try:
            auction = json.loads(auction_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise HTTPException(
                status_code=500,
                detail="Unable to read historical auction coverage.",
            ) from exc
        if not isinstance(auction, dict):
            raise HTTPException(status_code=500, detail="Historical auction coverage has an invalid format.")
        status, detail = auction_readiness(auction)
        engine = next((item for item in report.get("engines", []) if item.get("id") == "E10"), None)
        if engine is not None and engine.get("status") != status:
            counts = report.get("counts", {})
            previous = engine["status"]
            counts[previous] = max(0, counts.get(previous, 0) - 1)
            counts[status] = counts.get(status, 0) + 1
            engine.update(status=status, detail=detail)
    return report


def _require_same_origin(request: Request) -> None:
    origin = request.headers.get("origin")
    host = request.headers.get("host")
    parsed_origin = urlsplit(origin) if origin else None
    if (
        not parsed_origin
        or parsed_origin.scheme not in {"http", "https"}
        or not host
        or parsed_origin.netloc.casefold() != host.casefold()
    ):
        raise HTTPException(status_code=403, detail="Request must be submitted from this dashboard.")
    fetch_site = request.headers.get("sec-fetch-site")
    if fetch_site and fetch_site != "same-origin":
        raise HTTPException(status_code=403, detail="Cross-origin requests are not allowed.")


@app.post("/history/sync", status_code=202)
async def sync_historical_data(request: Request):
    _require_same_origin(request)
    try:
        return dashboard_history.start_history_sync()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Unable to prepare local historical storage.") from exc


def _connection_form_values(payload):
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Expected a connection settings object.")
    if payload.get("save_locally") is not True:
        raise HTTPException(status_code=400, detail="Confirm local credential storage to continue.")

    fields = {
        "ANGEL_API_KEY": ("api_key", 256),
        "ANGEL_CLIENT_CODE": ("client_code", 64),
    }
    credentials = {}
    for key, (field, limit) in fields.items():
        value = payload.get(field)
        if not isinstance(value, str):
            raise HTTPException(status_code=400, detail=f"{field} is required.")
        value = value.strip()
        if not value or len(value) > limit or any(c in value for c in "\r\n\x00"):
            raise HTTPException(status_code=400, detail=f"{field} is empty or invalid.")
        credentials[key] = value
    authentication_fields = {
        "ANGEL_PIN": ("pin", 64),
        "ANGEL_TOTP_SECRET": ("totp_secret", 128),
        "ANGEL_JWT_TOKEN": ("jwt_token", 4096),
        "ANGEL_FEED_TOKEN": ("feed_token", 4096),
    }
    authentication = {}
    for key, (field, limit) in authentication_fields.items():
        value = payload.get(field, "")
        if not isinstance(value, str):
            raise HTTPException(status_code=400, detail=f"{field} must be text.")
        value = value.strip()
        if len(value) > limit or any(c in value for c in "\r\n\x00"):
            raise HTTPException(status_code=400, detail=f"{field} is invalid.")
        authentication[key] = value
    automatic_login = bool(authentication["ANGEL_PIN"] and authentication["ANGEL_TOTP_SECRET"])
    manual_session = bool(authentication["ANGEL_JWT_TOKEN"] and authentication["ANGEL_FEED_TOKEN"])
    partial_auth = any(authentication.values()) and not (automatic_login or manual_session)
    if partial_auth or automatic_login == manual_session:
        raise HTTPException(
            status_code=400,
            detail="Provide either both PIN/TOTP or both JWT/feed token; do not mix login methods.",
        )
    credentials.update(authentication)
    for key, field, limit in (
        ("BNF_TELEGRAM_BOT_TOKEN", "telegram_bot_token", 256),
        ("BNF_TELEGRAM_CHAT_ID", "telegram_chat_id", 128),
    ):
        value = payload.get(field, "")
        if not isinstance(value, str):
            raise HTTPException(status_code=400, detail=f"{field} must be text.")
        value = value.strip()
        if len(value) > limit or any(c in value for c in "\r\n\x00"):
            raise HTTPException(status_code=400, detail=f"{field} is invalid.")
        if value:
            credentials[key] = value
    for key, field, limit in (
        ("ANGEL_CLIENT_LOCAL_IP", "client_local_ip", 64),
        ("ANGEL_CLIENT_PUBLIC_IP", "client_public_ip", 64),
        ("ANGEL_MAC_ADDRESS", "mac_address", 64),
    ):
        value = payload.get(field, "")
        if not isinstance(value, str):
            raise HTTPException(status_code=400, detail=f"{field} must be text.")
        value = value.strip()
        if len(value) > limit or any(c in value for c in "\r\n\x00"):
            raise HTTPException(status_code=400, detail=f"{field} is invalid.")
        if value:
            credentials[key] = value

    atm_value = payload.get("atm")
    if atm_value is None or atm_value == "":
        atm = None
    elif (
        isinstance(atm_value, bool)
        or not isinstance(atm_value, (int, float))
        or not math.isfinite(atm_value)
        or atm_value <= 0
    ):
        raise HTTPException(status_code=400, detail="ATM level must be a positive number.")
    else:
        atm = float(atm_value)

    strikes = payload.get("strikes_each_side", 10)
    if isinstance(strikes, bool) or not isinstance(strikes, int) or not 1 <= strikes <= 25:
        raise HTTPException(status_code=400, detail="Strike range must be between 1 and 25.")
    return credentials, atm, strikes


@app.post("/connection/start", status_code=202)
async def start_connection(request: Request):
    _require_same_origin(request)
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > 16_384:
                raise HTTPException(status_code=413, detail="Connection settings are too large.")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid connection settings.") from exc
    try:
        body = await request.body()
        if len(body) > 16_384:
            raise HTTPException(status_code=413, detail="Connection settings are too large.")
        payload = json.loads(body)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid connection settings.") from exc
    credentials, atm, strikes = _connection_form_values(payload)
    try:
        return dashboard_connection.start_connection(credentials, atm, strikes)
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Unable to save credentials securely on this device.") from exc


@app.post("/services/start", status_code=202)
async def start_all_services(request: Request):
    _require_same_origin(request)
    try:
        return dashboard_connection.start_saved_connection()
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail="Unable to read local service settings.") from exc
