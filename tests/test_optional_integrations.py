import pytest
from bnf_agent.alerts.telegram_health import TelegramHealthTransport
from bnf_agent.app.event_calendar import EventCalendar

def test_telegram_transport_rejects_non_health_messages():
    x=TelegramHealthTransport(token="x",chat_id="y")
    with pytest.raises(ValueError): x.send("BUY","not permitted")
def test_calendar_requires_source_and_title():
    with pytest.raises(ValueError): EventCalendar([{"timestamp":"2026-01-01T00:00:00+00:00"}])
def test_calendar_finds_nearby_metadata():
    x=EventCalendar([{"timestamp":"2026-01-01T00:30:00+00:00","title":"Scheduled item","source":"user-file"}])
    assert x.around("2026-01-01T00:00:00+00:00")[0]["minutes_from_observation"]==30
