"""Device-local risk settings and futures lot sizing."""
from __future__ import annotations

import json
import math
import os
from decimal import Decimal, InvalidOperation, ROUND_FLOOR
from pathlib import Path

from bnf_agent.dashboard import connection

ROOT = Path(__file__).resolve().parents[2]
SETTINGS_FILE = Path(
    os.environ.get("BNF_RISK_SETTINGS", str(ROOT / "data/risk_settings.json"))
)
RISK_FRACTION = Decimal("0.005")
_FIELDS = ("capital", "estimated_cost_per_lot", "slippage_per_unit")


def _amount(value, name: str, *, optional: bool, allow_zero: bool = False):
    if value is None or value == "":
        if optional:
            return None
        raise ValueError(f"{name} is required.")
    if isinstance(value, bool):
        raise ValueError(f"{name} must be a number.")
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError(f"{name} must be a valid number.") from exc
    if not amount.is_finite() or amount < 0 or (amount == 0 and not allow_zero):
        rule = "non-negative" if allow_zero else "greater than zero"
        raise ValueError(f"{name} must be {rule}.")
    return amount


def _public(settings: dict) -> dict:
    capital = _amount(settings.get("capital"), "capital", optional=True)
    costs = _amount(
        settings.get("estimated_cost_per_lot"),
        "estimated_cost_per_lot",
        optional=True,
        allow_zero=True,
    )
    slippage = _amount(
        settings.get("slippage_per_unit"),
        "slippage_per_unit",
        optional=True,
        allow_zero=True,
    )
    enabled = capital is not None and costs is not None and slippage is not None
    return {
        "capital": float(capital) if capital is not None else None,
        "risk_percent": 0.5,
        "estimated_cost_per_lot": float(costs) if costs is not None else None,
        "slippage_per_unit": float(slippage) if slippage is not None else None,
        "quantity_sizing": "ENABLED" if enabled else "DISABLED",
    }


def load() -> dict:
    if not SETTINGS_FILE.is_file():
        return _public({})
    try:
        saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError("Local risk settings could not be read.") from exc
    if not isinstance(saved, dict):
        raise ValueError("Local risk settings have an invalid format.")
    return _public(saved)


def save(payload: dict) -> dict:
    if not isinstance(payload, dict) or set(payload) - set(_FIELDS):
        raise ValueError("Risk settings must contain only capital, estimated_cost_per_lot, and slippage_per_unit.")
    result = {
        "capital": _amount(payload.get("capital"), "capital", optional=True),
        "estimated_cost_per_lot": _amount(
            payload.get("estimated_cost_per_lot"),
            "estimated_cost_per_lot",
            optional=True,
            allow_zero=True,
        ),
        "slippage_per_unit": _amount(
            payload.get("slippage_per_unit"),
            "slippage_per_unit",
            optional=True,
            allow_zero=True,
        ),
    }
    connection._atomic_private_write(
        SETTINGS_FILE,
        json.dumps({key: str(value) if value is not None else None for key, value in result.items()}),
    )
    return _public(result)


def size_futures_lots(
    settings: dict, entry: float, stop_loss: float, lot_size: int | None
) -> dict:
    safe = _public(settings)
    if safe["quantity_sizing"] != "ENABLED":
        return {"status": "DISABLED_SETTINGS_INCOMPLETE", "lots": None}
    if isinstance(lot_size, bool) or not isinstance(lot_size, int) or lot_size <= 0:
        return {"status": "DISABLED_LOT_SIZE_UNAVAILABLE", "lots": None}
    values = (entry, stop_loss)
    if any(
        not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0
        for value in values
    ):
        raise ValueError("entry and stop_loss must be finite positive numbers.")
    risk_budget = Decimal(str(safe["capital"])) * RISK_FRACTION
    loss_per_lot = (
        abs(Decimal(str(entry)) - Decimal(str(stop_loss))) * lot_size
        + Decimal(str(safe["slippage_per_unit"])) * lot_size
        + Decimal(str(safe["estimated_cost_per_lot"]))
    )
    if loss_per_lot <= 0:
        return {"status": "DISABLED_INVALID_COST_BASIS", "lots": None}
    lots = int((risk_budget / loss_per_lot).to_integral_value(rounding=ROUND_FLOOR))
    if lots < 1:
        return {"status": "RISK_LIMIT_TOO_SMALL", "lots": 0}
    return {
        "status": "SIZED",
        "lots": lots,
        "risk_budget": float(risk_budget),
        "estimated_loss": float(loss_per_lot * lots),
    }
