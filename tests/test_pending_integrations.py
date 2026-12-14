import json
from pathlib import Path
import pytest

def test_event_calendar_reads_only_user_supplied_events(tmp_path):
    from bnf_agent.app.event_calendar import EventCalendar
    p=tmp_path/"events.json"
    p.write_text(json.dumps([{"timestamp":"2026-12-14T10:00:00+05:30",
                              "title":"User supplied event","source":"user calendar"}]))
    cal=EventCalendar.load(p)
    found=cal.around("2026-12-14T10:15:00+05:30",60)
    assert len(found)==1
    assert found[0]["evidence"]=="OBSERVED_CALENDAR_METADATA"

def test_manual_classification_archives_only_known_event_ids(tmp_path):
    from bnf_agent.app.pipeline import _manual_classifications
    p=tmp_path/"labels.json"
    p.write_text(json.dumps([{"family":"BULLISH_REVERSAL","source_event_ids":["evt-1"],
                              "observed_at":"2026-12-14T10:00:00+05:30",
                              "evidence_bundle":{"source":"manual review"}}]))
    cases=_manual_classifications([],str(p),[{"event_id":"evt-1"}])
    assert len(cases)==1
    assert cases[0]["forward_prediction"] is False
    with pytest.raises(ValueError):
        _manual_classifications([],str(p),[])

def test_holiday_file_is_loaded_by_pipeline(tmp_path):
    from bnf_agent.app.pipeline import run
    csv=tmp_path/"x.csv"
    csv.write_text("timestamp,instrument,asset_class,open,high,low,close,volume\n"
                   "2026-12-14T09:15:00+05:30,BANKNIFTY_FUT,FUTURES,100,102,99,101,10\n")
    holidays=tmp_path/"holidays.json"
    holidays.write_text(json.dumps(["2026-12-14"]))
    config=tmp_path/"config.json"
    config.write_text(json.dumps({"session_holidays_file":str(holidays)}))
    data,_=run(str(csv),str(config))
    assert data["config"]["session_calendar"]=="USER_SUPPLIED"
    assert data["session_states"][0]["state"]=="HOLIDAY"
