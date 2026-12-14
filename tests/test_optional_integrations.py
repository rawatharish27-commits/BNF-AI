import pytest
from bnf_agent.alerts.telegram_health import TelegramHealthTransport
from bnf_agent.alerts.telegram_signal import (
    TelegramFuturesSignal,
    TelegramOptionAlert,
    format_futures_alert,
    format_option_alert,
)
from bnf_agent.app.event_calendar import EventCalendar
from decimal import Decimal

def test_telegram_transport_rejects_non_health_messages():
    x=TelegramHealthTransport(token="x",chat_id="y")
    with pytest.raises(ValueError): x.send("BUY","not permitted")

def test_telegram_signal_formatter_uses_standard_smc_option_template():
    signal=TelegramOptionAlert(
        direction="BULLISH",
        strike=58000,
        option_type="CE",
        expiry="2026-12-30",
        signal_time="2026-12-14T10:00:00+05:30",
        futures_entry=Decimal("55000"),
        futures_stop=Decimal("54900"),
        premium_entry=Decimal("100"),
        premium_stop=Decimal("90"),
        premium_targets=(Decimal("115"), Decimal("130"), Decimal("150")),
        zone="BULL_OB",
    )
    message=format_option_alert(signal)
    assert "🟢 BULLISH SETUP – BUY CE" in message
    assert "📌 Strike: BANKNIFTY 58000 CE" in message
    assert "💵 Entry premium: ₹100.00" in message
    assert "🛑 Options model SL: ₹90.00" in message
    assert "🥉 Target 3: ₹150.00" in message
    assert message.endswith("👑 BANKNIFTY SMC OPTIONS ALERT")

def test_telegram_signal_formatter_rejects_invalid_long_option_levels():
    signal=TelegramOptionAlert(
        direction="BEARISH",
        strike=58000,
        option_type="CE",
        expiry="2026-12-30",
        signal_time="2026-12-14T10:00:00+05:30",
        futures_entry=Decimal("55000"),
        futures_stop=Decimal("55100"),
        premium_entry=Decimal("100"),
        premium_stop=Decimal("110"),
        premium_targets=(Decimal("115"), Decimal("130"), Decimal("150")),
        zone="BEAR_OB",
    )
    with pytest.raises(ValueError,match="option_type"):
        format_option_alert(signal)

def test_futures_alert_format_labels_depth_as_a_proxy():
    signal=TelegramFuturesSignal(
        direction="BULLISH",
        instrument="BANKNIFTY-FUT-20261230",
        expiry="2026-12-30",
        signal_time="2026-12-14T10:00:00+05:30",
        entry=Decimal("55000"),
        stop_loss=Decimal("54900"),
        futures_targets=(Decimal("55100"),Decimal("55200"),Decimal("55300")),
        zone="BULL_OB",
        depth_status="POSITIVE_DISPLAYED_DEPTH",
        depth_imbalance=0.25,
        quantity_status="DISABLED_SETTINGS_INCOMPLETE",
    )
    message=format_futures_alert(signal)
    assert "BULLISH SETUP – LONG FUTURES" in message
    assert "Depth is a displayed-book proxy" in message
    assert "no broker order is placed" in message

def test_calendar_requires_source_and_title():
    with pytest.raises(ValueError): EventCalendar([{"timestamp":"2026-01-01T00:00:00+00:00"}])
def test_calendar_finds_nearby_metadata():
    x=EventCalendar([{"timestamp":"2026-01-01T00:30:00+00:00","title":"Scheduled item","source":"user-file"}])
    assert x.around("2026-01-01T00:00:00+00:00")[0]["minutes_from_observation"]==30
