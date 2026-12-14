#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
echo "BNF Agent / Angel One SmartAPI READ-ONLY preflight"
echo "No order, modify, cancel, or trade endpoints are called."
python - <<'PY'
import json
from pathlib import Path
cfg=Path("config/smartapi_instruments.json")
if not cfg.exists():
    print("STATUS: NOT CONFIGURED")
    print("Copy config/smartapi_instruments.example.json to config/smartapi_instruments.json")
    print("Replace EXAMPLE_TOKEN values with verified exchange tokens and metadata.")
    raise SystemExit(0)
data=json.loads(cfg.read_text())
if not data:
    raise SystemExit("Instrument map is empty.")
bad=[]
for k,v in data.items():
    if "EXAMPLE" in k or "EXAMPLE" in str(v):
        bad.append(k)
    if v.get("asset_class") not in {"SPOT","FUTURES","OPTIONS"}:
        bad.append(k)
print("Instrument entries:",len(data))
print("Example/unconfigured entries:",len(bad))
if bad:
    print("STATUS: NOT READY — replace example entries:",", ".join(bad))
else:
    print("STATUS: instrument map structurally valid; live credentials/session still required.")
PY
