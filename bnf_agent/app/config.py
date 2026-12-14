import json,hashlib
from pathlib import Path

# Explicit starter research settings. Review against the source instrument/tick size
# before treating any threshold as market-calibrated.
DEFAULT={
"version":"2.3.3-starter",
"equal_level_tolerance":0.0005,
"equal_level_min_touches":2,
"swing_lookback":3,
"fvg_min_gap":0.0,
"ob_lookback":3,
"ob_minimum_body":0.0,
"displacement_range_multiple":1.5,
"auction_bins":20,
"max_timestamp_skew_seconds":60,
"sweep_followup_bars":6,
"session_timezone":"Asia/Kolkata",
"session_open":"09:15",
"session_close":"15:30",
"session_holidays":[],
"opening_range_minutes":15,
"opening_range_start":"09:15",
"session_calendar":"NOT_CONFIGURED",
"session_holidays_file":None,
"event_calendar_file":None,
"classification_labels_file":None,
"underlying_map_file":None,
"classification_mode":"MANUAL_LABEL_ARCHIVE",
"source_field_map":"USER_SUPPLIED",
"classification_mode":"MANUAL_LABEL_ARCHIVE",
"threshold_profile":"STARTER_DEFAULTS_REVIEW_REQUIRED"
}

def load(path=None):
    x=DEFAULT.copy()
    if path:
        x.update(json.loads(Path(path).read_text(encoding="utf-8")))
    x["config_hash"]=hashlib.sha256(json.dumps(x,sort_keys=True).encode()).hexdigest()
    return x
