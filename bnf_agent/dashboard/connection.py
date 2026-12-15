"""Local-only credential handling and read-only Angel One feed startup."""
from __future__ import annotations

import json
import os
import shlex
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from bnf_agent.local_env import ENV_KEYS, read_local_env

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "data"
CREDENTIALS_FILE = ROOT / "credentials.env"
TOKENS_FILE = ROOT / "config/smartapi_tokens.json"
INSTRUMENTS_FILE = ROOT / "config/smartapi_instruments.json"
MASTER_FILE = DATA / "OpenAPIScripMaster.json"
CONNECTION_STATUS_FILE = DATA / "connection_status.json"
STREAM_PID_FILE = DATA / "stream.pid"
LIVE_LOG_FILE = ROOT / "logs/smartapi-live.log"
INSTRUMENT_MASTER_URL = "https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json"

_LOCK = threading.Lock()
BROKER_OPERATION_LOCK = threading.Lock()
_WORKER: threading.Thread | None = None


def _read_local_env() -> dict[str, str]:
    return read_local_env(CREDENTIALS_FILE)


def _atomic_private_write(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    descriptor = os.open(
        temporary,
        os.O_WRONLY | os.O_CREAT | os.O_EXCL,
        0o600,
    )
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            output.write(content)
        os.replace(temporary, path)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
    except Exception:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass
        raise


def save_credentials(credentials: dict[str, str]) -> None:
    values = _read_local_env()
    values.update(credentials)
    if values.get("ANGEL_PIN") and values.get("ANGEL_TOTP_SECRET"):
        values["ANGEL_JWT_TOKEN"] = ""
        values["ANGEL_FEED_TOKEN"] = ""
    content = (
        "# Local Angel One settings; excluded from Git.\n"
        + "".join(f"{key}={shlex.quote(values.get(key, ''))}\n" for key in ENV_KEYS)
    )
    _atomic_private_write(CREDENTIALS_FILE, content)


def _write_status(state: str, message: str, **details) -> None:
    payload = {
        "state": state,
        "message": message,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    payload.update(details)
    _atomic_private_write(
        CONNECTION_STATUS_FILE,
        json.dumps(payload, separators=(",", ":")),
    )


def _safe_error(exc: Exception, credentials: dict[str, str]) -> str:
    message = str(exc)
    secrets = [*credentials.values(), *(os.environ.get(key, "") for key in ENV_KEYS)]
    for secret in secrets:
        if secret:
            message = message.replace(secret, "[redacted]")
    return " ".join(message.split())[:300] or type(exc).__name__


def _configured_credentials() -> dict[str, str]:
    saved = _read_local_env()
    return {
        key: os.environ.get(key) or saved.get(key, "")
        for key in ENV_KEYS
    }


def get_status() -> dict:
    if not CONNECTION_STATUS_FILE.is_file():
        status = {"state": "NOT_STARTED", "message": "No dashboard connection attempt yet."}
    else:
        try:
            status = json.loads(CONNECTION_STATUS_FILE.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            status = {"state": "STATUS_READ_ERROR", "message": "Connection status could not be read."}
        if not isinstance(status, dict):
            status = {"state": "STATUS_READ_ERROR", "message": "Connection status has an invalid format."}
    credentials = _configured_credentials()
    has_broker_identity = bool(
        credentials.get("ANGEL_API_KEY") and credentials.get("ANGEL_CLIENT_CODE")
    )
    has_automatic_login = bool(
        credentials.get("ANGEL_PIN") and credentials.get("ANGEL_TOTP_SECRET")
    )
    has_manual_session = bool(
        credentials.get("ANGEL_JWT_TOKEN") and credentials.get("ANGEL_FEED_TOKEN")
    )
    return {
        key: status[key]
        for key in (
            "state",
            "message",
            "updated_at",
            "stage",
            "checks",
            "subscriptions",
            "pid",
            "error",
            "diagnostics",
        )
        if key in status
    } | {
        "credentials_configured": has_broker_identity and (has_automatic_login or has_manual_session),
        "telegram_configured": bool(
            credentials.get("BNF_TELEGRAM_BOT_TOKEN") and credentials.get("BNF_TELEGRAM_CHAT_ID")
        ),
        "worker_running": _active_collector_pid() is not None,
    }


def _active_collector_pid() -> int | None:
    if not STREAM_PID_FILE.is_file():
        return None
    try:
        pid = int(STREAM_PID_FILE.read_text(encoding="utf-8").strip())
        os.kill(pid, 0)
    except (ValueError, ProcessLookupError):
        return None
    except PermissionError:
        return pid
    if sys.platform.startswith("linux"):
        try:
            command = Path(f"/proc/{pid}/cmdline").read_bytes().decode(errors="replace")
        except OSError:
            return None
        if "bnf_agent.cli" not in command or not any(
            name in command for name in ("live-run", "smartapi-stream")
        ):
            return None
    return pid


def _download_instrument_master() -> None:
    request = urllib.request.Request(
        INSTRUMENT_MASTER_URL,
        headers={"User-Agent": "BNF-Agent-Research/2.6"},
    )
    with urllib.request.urlopen(request, timeout=45) as response:
        payload = response.read()
    master = json.loads(payload.decode("utf-8"))
    if not isinstance(master, list) or not master:
        raise ValueError("Official instrument master response was empty or invalid.")
    MASTER_FILE.parent.mkdir(parents=True, exist_ok=True)
    temporary = MASTER_FILE.with_suffix(".json.tmp")
    temporary.write_bytes(payload)
    temporary.replace(MASTER_FILE)


def _load_instruments(strikes_each_side: int, atm: float | None) -> int:
    _write_status(
        "SYNCING_INSTRUMENTS",
        "Downloading the official instrument master for BANKNIFTY setup.",
        stage="instrument_master",
    )
    _download_instrument_master()
    from bnf_agent.smartapi.instruments_setup import setup

    result = setup(
        str(MASTER_FILE),
        tokens_out=str(TOKENS_FILE),
        map_out=str(INSTRUMENTS_FILE),
        atm=atm,
        strikes_each_side=strikes_each_side,
    )
    return int(result["total_subscriptions"])


def _checks_summary(report: dict) -> dict:
    websocket = report.get("websocket") or {}
    quote = report.get("rest_quote") or {}
    return {
        "session": bool((report.get("session") or {}).get("ok")),
        "rest_profile": bool((report.get("rest_profile") or {}).get("ok")),
        "rest_quote": quote.get("ok") is True,
        "websocket": bool(websocket.get("connected")),
        "first_packet": bool(websocket.get("first_packet")),
    }


def _launch_live_worker(credentials: dict[str, str]) -> int:
    env = os.environ.copy()
    env.update(credentials)
    env["BNF_DB"] = env.get("BNF_DB") or str(DATA / "research.sqlite")
    env["BNF_CONFIG"] = env.get("BNF_CONFIG") or str(ROOT / "config/research.json")
    DATA.mkdir(parents=True, exist_ok=True)
    LIVE_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
    log_fd = os.open(LIVE_LOG_FILE, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
    with os.fdopen(log_fd, "ab") as log:
        options = {}
        if os.name == "nt":
            options["creationflags"] = (
                getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                | getattr(subprocess, "DETACHED_PROCESS", 0)
            )
        else:
            options["start_new_session"] = True
        process = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "bnf_agent.cli",
                "live-run",
                "--tokens-json",
                str(TOKENS_FILE),
                "--instrument-map",
                str(INSTRUMENTS_FILE),
            ],
            cwd=ROOT,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            close_fds=True,
            **options,
        )
    STREAM_PID_FILE.parent.mkdir(parents=True, exist_ok=True)
    _atomic_private_write(STREAM_PID_FILE, f"{process.pid}\n")
    time.sleep(0.5)
    if process.poll() is not None:
        raise RuntimeError(
            f"Live worker exited during startup (exit {process.returncode}); inspect logs/smartapi-live.log."
        )
    return process.pid


def _run_connection(
    credentials: dict[str, str],
    atm: float | None,
    strikes_each_side: int,
) -> None:
    stage = "authentication"
    try:
        os.environ.update(credentials)
        _write_status(
            "AUTHENTICATING",
            "Authenticating with Angel One using the submitted local credentials.",
            stage=stage,
        )
        from bnf_agent.smartapi.auth import connect_check, ensure_session

        automatic_login = bool(credentials.get("ANGEL_PIN") and credentials.get("ANGEL_TOTP_SECRET"))
        ensure_session(force=automatic_login)

        stage = "instrument_setup"
        subscriptions = _load_instruments(strikes_each_side, atm)

        stage = "connection_check"
        _write_status(
            "VERIFYING",
            "Checking read-only REST access and the market-data WebSocket.",
            stage=stage,
            subscriptions=subscriptions,
        )
        report = connect_check(str(TOKENS_FILE), ws_wait=8)
        checks = _checks_summary(report)
        if not report.get("ready"):
            failed = [name for name, ok in checks.items() if name != "first_packet" and not ok]
            diagnostics = {}
            for name in failed:
                details = report.get(name) or {}
                error = details.get("error") or details.get("note")
                if error:
                    diagnostics[name] = _safe_error(RuntimeError(str(error)), credentials)
            _write_status(
                "CONNECTION_FAILED",
                "Angel One verification failed for: " + ", ".join(failed or ["connection"]),
                stage=stage,
                checks=checks,
                subscriptions=subscriptions,
                diagnostics=diagnostics,
            )
            return

        stage = "live_worker"
        _write_status(
            "STARTING_LIVE",
            "Connection verified; starting the read-only research feed.",
            stage=stage,
            checks=checks,
            subscriptions=subscriptions,
        )
        pid = _launch_live_worker(credentials)
        _write_status(
            "LIVE_STARTED",
            "Read-only live research worker started. Tick arrival depends on exchange hours and feed availability.",
            stage=stage,
            checks=checks,
            subscriptions=subscriptions,
            pid=pid,
        )
    except Exception as exc:
        message = _safe_error(exc, credentials)
        _write_status(
            "CONNECTION_FAILED",
            f"{stage.replace('_', ' ').capitalize()} failed ({type(exc).__name__}): {message}",
            stage=stage,
            error=message,
        )
    finally:
        BROKER_OPERATION_LOCK.release()


def _begin_connection(
    credentials: dict[str, str],
    atm: float | None,
    strikes_each_side: int,
    *,
    persist: bool,
) -> dict:
    global _WORKER
    with _LOCK:
        if _WORKER is not None and _WORKER.is_alive():
            raise RuntimeError("A dashboard connection attempt is already in progress.")
        if not BROKER_OPERATION_LOCK.acquire(blocking=False):
            raise RuntimeError("Another Angel One dashboard request is already in progress.")
        try:
            running_pid = _active_collector_pid()
            if running_pid is not None:
                raise RuntimeError("A market-data collector already appears to be running.")
            if persist:
                save_credentials(credentials)
            _write_status(
                "PREPARING",
                "Credentials saved locally. Starting Angel One verification.",
                stage="preparing",
            )
            _WORKER = threading.Thread(
                target=_run_connection,
                args=(credentials, atm, strikes_each_side),
                daemon=True,
                name="bnf-angelone-connection",
            )
            _WORKER.start()
        except Exception:
            BROKER_OPERATION_LOCK.release()
            raise
    return {"state": "PREPARING", "message": "Setup started; follow progress in the dashboard."}


def start_connection(
    credentials: dict[str, str],
    atm: float | None,
    strikes_each_side: int,
) -> dict:
    return _begin_connection(credentials, atm, strikes_each_side, persist=True)


def start_saved_connection() -> dict:
    credentials = _configured_credentials()
    has_broker_identity = bool(
        credentials.get("ANGEL_API_KEY") and credentials.get("ANGEL_CLIENT_CODE")
    )
    has_automatic_login = bool(
        credentials.get("ANGEL_PIN") and credentials.get("ANGEL_TOTP_SECRET")
    )
    has_manual_session = bool(
        credentials.get("ANGEL_JWT_TOKEN") and credentials.get("ANGEL_FEED_TOKEN")
    )
    if not has_broker_identity or not (has_automatic_login or has_manual_session):
        raise ValueError("Save Angel One credentials before starting services.")
    return _begin_connection(credentials, None, 10, persist=False)
