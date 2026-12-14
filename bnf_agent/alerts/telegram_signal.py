"""Formatting for precomputed BANKNIFTY long-option Telegram alerts."""
from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
import json
import os
from typing import Literal
import urllib.error
import urllib.parse
import urllib.request


@dataclass(frozen=True)
class TelegramOptionAlert:
    direction: Literal["BULLISH", "BEARISH"]
    option_type: Literal["CE", "PE"]
    expiry: str
    strike: int
    signal_time: str
    futures_entry: Decimal
    futures_stop: Decimal
    premium_entry: Decimal
    premium_stop: Decimal
    premium_targets: tuple[Decimal, Decimal, Decimal]
    zone: str


@dataclass(frozen=True)
class TelegramFuturesSignal:
    direction: Literal["BULLISH", "BEARISH"]
    instrument: str
    expiry: str
    signal_time: str
    entry: Decimal
    stop_loss: Decimal
    futures_targets: tuple[Decimal, Decimal, Decimal]
    zone: str
    depth_status: str
    depth_imbalance: Decimal | float | None
    quantity_status: str


def _price(value: Decimal) -> Decimal:
    try:
        result = value if isinstance(value, Decimal) else Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValueError("signal prices must be valid decimal values") from exc
    if not result.is_finite() or result <= 0:
        raise ValueError("signal prices must be finite and greater than zero")
    return result


def _format_price(value: Decimal) -> str:
    return f"₹{value:,.2f}"


def format_futures_alert(signal: TelegramFuturesSignal) -> str:
    if signal.direction not in ("BULLISH", "BEARISH"):
        raise ValueError("direction must be BULLISH or BEARISH")
    entry = _price(signal.entry)
    stop = _price(signal.stop_loss)
    targets = tuple(_price(value) for value in signal.futures_targets)
    bullish = signal.direction == "BULLISH"
    if bullish and not (stop < entry < targets[0] < targets[1] < targets[2]):
        raise ValueError("bullish futures levels must be ordered SL < entry < T1 < T2 < T3")
    if not bullish and not (targets[2] < targets[1] < targets[0] < entry < stop):
        raise ValueError("bearish futures levels must be ordered T3 < T2 < T1 < entry < SL")
    if not signal.instrument or not signal.expiry or not signal.signal_time:
        raise ValueError("instrument, expiry, and signal_time are required")
    icon, setup = ("🟢", "BULLISH SETUP – LONG FUTURES") if bullish else (
        "🔴", "BEARISH SETUP – SHORT FUTURES"
    )
    depth = (
        f"{signal.depth_status} ({signal.depth_imbalance:.2f})"
        if signal.depth_imbalance is not None
        else signal.depth_status
    )
    return (
        "👑 BANKNIFTY SMC FUTURES ALERT\n\n"
        f"{icon} {setup}\n\n"
        "━━━━━━━━━━━━━━━━━━\n"
        f"⏰ Signal time: {signal.signal_time}\n"
        "📊 Strategy: SMC\n"
        f"📈 Structure: {signal.direction.title()} CHoCH\n"
        f"💧 Liquidity: {'SSL' if bullish else 'BSL'} sweep\n"
        f"📦 Setup: {signal.zone}\n"
        "⚡ Confirmation: completed 3-minute breakout\n\n"
        f"📌 Futures: {signal.instrument}\n"
        f"📌 Expiry: {signal.expiry}\n"
        f"🎯 Entry: {_format_price(entry)}\n"
        f"🛑 Futures structural SL: {_format_price(stop)}\n"
        f"🥇 Target 1: {_format_price(targets[0])}\n"
        f"🥈 Target 2: {_format_price(targets[1])}\n"
        f"🥉 Target 3: {_format_price(targets[2])}\n\n"
        "📊 Displayed depth: " + depth + "\n"
        "⚠️ Depth is a displayed-book proxy, not executed order flow.\n"
        "💰 Max planned capital risk: 0.5%\n"
        f"📦 Quantity: {signal.quantity_status}\n\n"
        "⚠️ Signal only; no broker order is placed. Never widen the stop.\n"
        "👑 BANKNIFTY SMC FUTURES ALERT"
    )


def format_option_alert(signal: TelegramOptionAlert) -> str:
    if signal.direction not in ("BULLISH", "BEARISH"):
        raise ValueError("direction must be BULLISH or BEARISH")
    expected_type = "CE" if signal.direction == "BULLISH" else "PE"
    if signal.option_type != expected_type:
        raise ValueError("option_type must match the SMC direction")
    if isinstance(signal.strike, bool) or signal.strike <= 0:
        raise ValueError("option strike must be a positive integer")
    if not signal.expiry or not signal.signal_time or not signal.zone:
        raise ValueError("expiry, signal_time, and zone are required")
    futures_entry = _price(signal.futures_entry)
    futures_stop = _price(signal.futures_stop)
    premium_entry = _price(signal.premium_entry)
    premium_stop = _price(signal.premium_stop)
    targets = tuple(_price(value) for value in signal.premium_targets)
    if signal.direction == "BULLISH" and futures_stop >= futures_entry:
        raise ValueError("bullish futures stop must be below entry")
    if signal.direction == "BEARISH" and futures_stop <= futures_entry:
        raise ValueError("bearish futures stop must be above entry")
    if not (premium_stop < premium_entry < targets[0] < targets[1] < targets[2]):
        raise ValueError("option premium levels must be ordered SL < entry < T1 < T2 < T3")
    icon, setup = ("🟢", "BULLISH SETUP – BUY CE") if signal.direction == "BULLISH" else (
        "🔴", "BEARISH SETUP – BUY PE"
    )
    liquidity = "SSL" if signal.direction == "BULLISH" else "BSL"
    return (
        "👑 BANKNIFTY SMC PREMIUM ALERT\n\n"
        f"{icon} {setup}\n\n"
        "━━━━━━━━━━━━━━━━━━\n"
        f"⏰ Signal time: {signal.signal_time}\n"
        "📊 Strategy: SMC\n"
        f"📈 Structure: {signal.direction.title()} CHoCH\n"
        f"💧 Liquidity: {liquidity} Sweep\n"
        f"📦 Setup: {signal.zone}\n"
        "⚡ Confirmation: completed 3-minute breakout\n\n"
        f"📌 Expiry: {signal.expiry}\n"
        f"📌 Strike: BANKNIFTY {signal.strike} {signal.option_type}\n"
        f"🎯 Futures entry: {_format_price(futures_entry)}\n"
        f"🛑 Futures structural SL: {_format_price(futures_stop)}\n"
        f"💵 Entry premium: {_format_price(premium_entry)}\n"
        f"🛑 Options model SL: {_format_price(premium_stop)}\n"
        f"🥇 Target 1: {_format_price(targets[0])}\n"
        f"🥈 Target 2: {_format_price(targets[1])}\n"
        f"🥉 Target 3: {_format_price(targets[2])}\n\n"
        "💰 Max planned capital risk: 0.5% · Minimum RR: 1:2\n"
        "⚠️ Signal only; no broker order is placed. Never widen the stop.\n"
        "👑 BANKNIFTY SMC OPTIONS ALERT"
    )


def format_trade_update(signal: dict, event: str, price: float | None = None) -> str:
    labels = {
        "TARGET_1_HIT": "TARGET 1 HIT",
        "TARGET_2_HIT": "TARGET 2 HIT",
        "TARGET_3_HIT": "TARGET 3 HIT · FINAL EXIT",
        "STOP_LOSS_HIT": "STOP LOSS HIT · EXIT",
        "EXPIRED_AT_SESSION_CLOSE": "INTRADAY SETUP EXPIRED · FINAL EXIT",
    }
    if event not in labels:
        raise ValueError("unsupported trade update event")
    level = signal["stop_loss"] if event == "STOP_LOSS_HIT" else price
    price_line = f"\n📍 Level: {_format_price(_price(level))}" if level is not None else ""
    return (
        "📊 BANKNIFTY SMC TRADE UPDATE\n\n"
        f"📌 Futures: {signal['instrument']}\n"
        f"📈 Setup: {signal['direction']}\n"
        f"🔔 Update: {labels[event]}"
        f"{price_line}\n"
        "⚠️ Signal update only; no broker order is placed."
    )


class TelegramTradeTransport:
    """Delivers explicitly generated trade alerts; never places broker orders."""

    def __init__(self, token: str | None = None, chat_id: str | None = None):
        self.token = token or os.getenv("BNF_TELEGRAM_BOT_TOKEN")
        self.chat_id = chat_id or os.getenv("BNF_TELEGRAM_CHAT_ID")

    def send(self, message: str, timeout: int = 10) -> dict:
        if not self.token or not self.chat_id:
            return {"status": "NOT_CONFIGURED"}
        if not isinstance(message, str) or not message.strip():
            raise ValueError("trade alert message must be non-empty text")
        body = urllib.parse.urlencode({"chat_id": self.chat_id, "text": message}).encode()
        request = urllib.request.Request(
            f"https://api.telegram.org/bot{self.token}/sendMessage",
            data=body,
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                result = json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return {"status": "FAILED", "error": f"HTTP_{exc.code}"}
        except (OSError, TimeoutError, UnicodeDecodeError, json.JSONDecodeError) as exc:
            return {"status": "FAILED", "error": type(exc).__name__}
        if not isinstance(result, dict):
            return {"status": "FAILED", "error": "INVALID_PROVIDER_RESPONSE"}
        return {"status": "SENT" if result.get("ok") is True else "FAILED"}
