"""Strict JSONL reader for displayed market-depth snapshots."""
import json
from datetime import datetime
from pathlib import Path

REQUIRED = {"timestamp", "instrument", "bids", "asks"}

def read_depth_jsonl(path):
    records, errors = [], []
    for line_no, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            obj = json.loads(line)
            missing = REQUIRED - set(obj)
            if missing:
                raise ValueError("missing fields: " + ", ".join(sorted(missing)))
            if not isinstance(obj["bids"], list) or not isinstance(obj["asks"], list):
                raise ValueError("bids and asks must be arrays")
            datetime.fromisoformat(obj["timestamp"].replace("Z", "+00:00"))
            if obj.get("receive_time"):
                datetime.fromisoformat(obj["receive_time"].replace("Z", "+00:00"))
            for side in ("bids", "asks"):
                for level in obj[side]:
                    if not isinstance(level, dict) or "price" not in level or "quantity" not in level:
                        raise ValueError(f"{side} levels require price and quantity")
                    level["price"] = float(level["price"])
                    level["quantity"] = float(level["quantity"])
                    if level["price"] <= 0 or level["quantity"] < 0:
                        raise ValueError(f"invalid {side} price/quantity")
            if not obj["instrument"]:
                raise ValueError("instrument is empty")
            records.append(obj)
        except Exception as exc:
            errors.append({"line": line_no, "code": "INVALID_DEPTH_JSONL", "message": str(exc)})
    return records, errors
