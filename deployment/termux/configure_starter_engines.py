#!/usr/bin/env python3
"""Fill only missing/null starter settings; preserve all existing user values."""
import json
from pathlib import Path
from bnf_agent.app.config import DEFAULT

path=Path("config/research.json")
path.parent.mkdir(parents=True,exist_ok=True)
current=json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
targets=("equal_level_tolerance","equal_level_min_touches","swing_lookback",
         "auction_bins","classification_mode","threshold_profile")
changed=[]
for key in targets:
    if current.get(key) is None:
        current[key]=DEFAULT[key]
        changed.append(key)
# Keep the original config version if supplied; mark provenance separately.
current.setdefault("version","2.3.3-starter")
current["configuration_profile"]="STARTER_DEFAULTS_REVIEW_REQUIRED"
path.write_text(json.dumps(current,indent=2,ensure_ascii=False)+"\n",encoding="utf-8")
print(json.dumps({"config_path":str(path),"updated_keys":changed,
                  "preserved_existing_values":True,
                  "profile":"STARTER_DEFAULTS_REVIEW_REQUIRED"},indent=2))
