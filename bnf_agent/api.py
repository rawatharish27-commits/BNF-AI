"""Read-only local API for BNF Agent research data."""
import json
import os
from pathlib import Path
from fastapi import FastAPI, HTTPException
from bnf_agent.storage.sqlite_store import Store
from bnf_agent.app.config import load
from bnf_agent.system_status import build_engine_report

app = FastAPI(title="BNF Agent Research API", version="2.3.3")
ROOT = Path(__file__).resolve().parents[1]
DB = Path(os.environ.get("BNF_DB", str(ROOT / "data/research.sqlite")))
CONFIG = Path(os.environ.get("BNF_CONFIG", str(ROOT / "config/research.json")))
STATUS = Path(os.environ.get("BNF_ENGINE_STATUS", str(ROOT / "data/engine_status.json")))
EXPORTS = ROOT / "exports/latest"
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
