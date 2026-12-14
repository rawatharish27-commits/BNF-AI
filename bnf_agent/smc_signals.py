"""Strict, completed-candle BANKNIFTY futures setup detection."""
from __future__ import annotations

import hashlib
from datetime import datetime
from decimal import Decimal, ROUND_CEILING, ROUND_FLOOR
from zoneinfo import ZoneInfo


def _time(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _pivots(bars: list[dict], lookback: int, kind: str) -> list[tuple[int, float]]:
    result = []
    field = "high" if kind == "HIGH" else "low"
    for index in range(lookback, len(bars) - lookback):
        window = bars[index - lookback : index + lookback + 1]
        price = bars[index][field]
        if price == (max(x[field] for x in window) if kind == "HIGH" else min(x[field] for x in window)):
            result.append((index, price))
    return result


def _completed(bars: list[dict], instrument: str, timeframe: str, now: datetime) -> list[dict]:
    return sorted(
        (
            bar for bar in bars
            if bar.get("instrument") == instrument
            and bar.get("timeframe") == timeframe
            and _time(bar["end"]) <= now
        ),
        key=lambda bar: bar["start"],
    )


def _choch(bars: list[dict], lookback: int) -> tuple[str, dict] | None:
    highs, lows = _pivots(bars, lookback, "HIGH"), _pivots(bars, lookback, "LOW")
    if len(highs) < 2 or len(lows) < 2:
        return None
    downtrend = highs[-1][1] < highs[-2][1] and lows[-1][1] < lows[-2][1]
    uptrend = highs[-1][1] > highs[-2][1] and lows[-1][1] > lows[-2][1]
    if not (downtrend or uptrend):
        return None
    last = bars[-1]
    if downtrend and last["close"] > highs[-1][1]:
        return "BULLISH", last
    if uptrend and last["close"] < lows[-1][1]:
        return "BEARISH", last
    return None


def _latest_sweep(
    bars: list[dict], lookback: int, direction: str, before_time: str
) -> dict | None:
    field = "LOW" if direction == "BULLISH" else "HIGH"
    pivots = _pivots(bars, lookback, field)
    for index in range(len(bars) - 1, lookback, -1):
        prior = [price for pivot_index, price in pivots if pivot_index + lookback < index]
        if not prior:
            continue
        bar = bars[index]
        if bar["start"] >= before_time:
            continue
        level = prior[-1]
        swept = bar["low"] < level and bar["close"] > level if direction == "BULLISH" else (
            bar["high"] > level and bar["close"] < level
        )
        if swept:
            return {**bar, "sweep_level": level}
    return None


def _displacement(
    bars: list[dict], direction: str, multiple: float, after: str, baseline: int = 20
) -> dict | None:
    for index in range(len(bars) - 1, baseline - 1, -1):
        bar = bars[index]
        if bar["start"] < after:
            continue
        history = bars[index - baseline : index]
        average_range = sum(x["high"] - x["low"] for x in history) / baseline
        directional = bar["close"] > bar["open"] if direction == "BULLISH" else bar["close"] < bar["open"]
        if directional and average_range > 0 and bar["high"] - bar["low"] >= average_range * multiple:
            return bar
    return None


def _atr(bars: list[dict], period: int = 14) -> float | None:
    if len(bars) < period + 1:
        return None
    ranges = []
    for previous, current in zip(bars[-period - 1 : -1], bars[-period:]):
        ranges.append(max(
            current["high"] - current["low"],
            abs(current["high"] - previous["close"]),
            abs(current["low"] - previous["close"]),
        ))
    return sum(ranges) / period


def _depth_status(snapshots: list[dict], instrument: str, now: datetime) -> tuple[str, float | None]:
    fresh = [
        item for item in snapshots
        if item.get("instrument") == instrument
        and item.get("bid_displayed_qty", 0) + item.get("ask_displayed_qty", 0) > 0
        and 0 <= (now - _time(item["timestamp"])).total_seconds() <= 30
    ]
    fresh = sorted(fresh, key=lambda item: item["timestamp"])[-3:]
    if len(fresh) < 3:
        return "UNAVAILABLE", None
    ratios = [
        (item["bid_displayed_qty"] - item["ask_displayed_qty"])
        / (item["bid_displayed_qty"] + item["ask_displayed_qty"])
        for item in fresh
    ]
    if all(value >= 0.20 for value in ratios):
        return "POSITIVE_DISPLAYED_DEPTH", ratios[-1]
    if all(value <= -0.20 for value in ratios):
        return "NEGATIVE_DISPLAYED_DEPTH", ratios[-1]
    return "NEUTRAL_DISPLAYED_DEPTH", ratios[-1]


def _round_tick(price: float, tick: float, direction: str) -> float:
    units = Decimal(str(price)) / Decimal(str(tick))
    rounding = ROUND_FLOOR if direction == "DOWN" else ROUND_CEILING
    return float(units.to_integral_value(rounding=rounding) * Decimal(str(tick)))


def _targets(
    direction: str,
    entry: float,
    stop: float,
    bars_3m: list[dict],
    bars_15m: list[dict],
    references: list[dict],
    instrument: str,
) -> tuple[float, float, float] | None:
    risk = abs(entry - stop)
    if risk <= 0:
        return None
    if direction == "BULLISH":
        internal = sorted(
            x["level"] for x in references
            if x.get("instrument") == instrument and x.get("kind") == "EQH" and x["level"] > entry
        )
        swing3 = sorted(x[1] for x in _pivots(bars_3m, 3, "HIGH") if x[1] > entry)
        swing15 = [x[1] for x in _pivots(bars_15m, 3, "HIGH") if x[1] > entry]
        internal_levels = internal or swing3
        swing = swing15
        external = max(
            [x["high"] for x in bars_15m]
            + [x["level"] for x in references if x.get("instrument") == instrument and x.get("kind") == "PDH" and x.get("level", 0) > entry],
            default=0,
        )
        candidates = (internal_levels[0] if internal_levels else None, swing[0] if swing else None, external)
        ratios = tuple((value - entry) / risk if value is not None else 0 for value in candidates)
    else:
        internal = sorted(
            (x["level"] for x in references if x.get("instrument") == instrument and x.get("kind") == "EQL" and x["level"] < entry),
            reverse=True,
        )
        swing3 = sorted(
            (x[1] for x in _pivots(bars_3m, 3, "LOW") if x[1] < entry),
            reverse=True,
        )
        swing = [x[1] for x in _pivots(bars_15m, 3, "LOW") if x[1] < entry]
        internal_levels = internal or swing3
        external = min(
            [x["low"] for x in bars_15m]
            + [x["level"] for x in references if x.get("instrument") == instrument and x.get("kind") == "PDL" and x.get("level", 0) < entry],
            default=entry,
        )
        candidates = (internal_levels[0] if internal_levels else None, swing[0] if swing else None, external)
        ratios = tuple((entry - value) / risk if value is not None else 0 for value in candidates)
    if not (ratios[0] >= 1 and ratios[1] >= 2 and ratios[2] >= 3):
        return None
    if direction == "BULLISH" and not candidates[0] < candidates[1] < candidates[2]:
        return None
    if direction == "BEARISH" and not candidates[0] > candidates[1] > candidates[2]:
        return None
    return candidates


def futures_signal_readiness(data: dict, instrument_map: dict, now: datetime) -> str:
    futures = [
        meta for meta in instrument_map.values()
        if meta.get("asset_class") == "FUTURES" and meta.get("underlying") == "BANKNIFTY"
    ]
    if not futures:
        return "FUTURES_CONTRACT_UNAVAILABLE"
    if not isinstance(futures[0].get("tick_size"), (int, float)) or futures[0]["tick_size"] <= 0:
        return "TICK_SIZE_METADATA_UNAVAILABLE"
    instrument = futures[0].get("instrument")
    counts = {
        timeframe: len(_completed(data.get("bars", []), instrument, timeframe, now))
        for timeframe in ("3m", "5m", "15m")
    }
    if counts["3m"] < 17 or counts["5m"] < 21 or counts["15m"] < 15:
        return "WAITING_FOR_COMPLETED_BARS"
    return "READY"


def evaluate_futures_setups(data: dict, instrument_map: dict, now: datetime) -> list[dict]:
    """Return fresh futures setups only; absent required evidence yields no signal."""
    config = data.get("config", {})
    lookback = int(config.get("swing_lookback", 3))
    displacement_multiple = float(config.get("displacement_range_multiple", 1.5))
    bars = data.get("bars", [])
    output = []
    futures = sorted(
        (
            (key, meta) for key, meta in instrument_map.items()
            if meta.get("asset_class") == "FUTURES" and meta.get("underlying") == "BANKNIFTY"
        ),
        key=lambda item: item[1].get("expiry", ""),
    )
    for _, meta in futures[:1]:
        instrument = meta["instrument"]
        tick = meta.get("tick_size")
        if not isinstance(tick, (int, float)) or tick <= 0:
            continue
        bars_3m = _completed(bars, instrument, "3m", now)
        bars_5m = _completed(bars, instrument, "5m", now)
        bars_15m = _completed(bars, instrument, "15m", now)
        if len(bars_3m) < 17 or len(bars_5m) < 21 or len(bars_15m) < 15:
            continue
        structure = _choch(bars_15m, lookback)
        if structure is None:
            continue
        direction, structure_bar = structure
        sweep = _latest_sweep(bars_3m, lookback, direction, structure_bar["start"])
        if sweep is None or sweep["end"] >= structure_bar["end"]:
            continue
        displacement = _displacement(bars_5m, direction, displacement_multiple, structure_bar["end"])
        if displacement is None or displacement["start"] < sweep["end"]:
            continue

        zone_type = "BULL" if direction == "BULLISH" else "BEAR"
        eligible_zones = []
        for zone in data.get("zones", []):
            zone_created = zone.get("displacement_bar") or zone.get("origin")
            if (
                zone.get("instrument") == instrument
                and zone.get("timeframe") == "3m"
                and zone.get("zone_type", "").startswith(zone_type)
                and zone_created
                and _time(zone_created) >= _time(sweep["end"])
                and _time(zone_created) >= _time(displacement["start"])
            ):
                eligible_zones.append(zone)
        if not eligible_zones:
            continue
        zone = max(eligible_zones, key=lambda item: item["origin"])
        zone_time = _time(zone["origin"])
        sequence = [bar for bar in bars_3m if _time(bar["start"]) > zone_time]
        by_start = {bar["start"]: index for index, bar in enumerate(bars_3m)}
        setup = None
        for rejection in sequence:
            intersects = rejection["low"] <= zone["upper"] and rejection["high"] >= zone["lower"]
            directional_close = rejection["close"] > zone["upper"] and rejection["close"] > rejection["open"] if direction == "BULLISH" else (
                rejection["close"] < zone["lower"] and rejection["close"] < rejection["open"]
            )
            if not (intersects and directional_close):
                continue
            index = by_start[rejection["start"]]
            if index + 1 >= len(bars_3m):
                continue
            breakout = bars_3m[index + 1]
            crossed = breakout["close"] > rejection["high"] if direction == "BULLISH" else breakout["close"] < rejection["low"]
            if crossed:
                setup = rejection, breakout
                break
        if setup is None:
            continue
        rejection, breakout = setup
        if (now - _time(breakout["end"])).total_seconds() > 180:
            continue
        atr = _atr(bars_3m[: by_start[breakout["start"]] + 1])
        if atr is None:
            continue
        stop = sweep["low"] - 0.10 * atr if direction == "BULLISH" else sweep["high"] + 0.10 * atr
        stop = _round_tick(stop, float(tick), "DOWN" if direction == "BULLISH" else "UP")
        entry = breakout["close"]
        target_bars = [bar for bar in bars_15m if _time(bar["end"]) <= _time(breakout["end"])]
        targets = _targets(
            direction, entry, stop, bars_3m[: by_start[breakout["start"]] + 1], target_bars,
            data.get("liquidity", {}).get("references", []), instrument,
        )
        if targets is None:
            continue
        depth_status, depth_imbalance = _depth_status(data.get("depth_snapshots", []), instrument, now)
        identity = "|".join((instrument, direction, sweep["start"], structure_bar["start"], breakout["start"]))
        signal_id = hashlib.sha256(identity.encode()).hexdigest()
        output.append({
            "signal_id": signal_id,
            "instrument": instrument,
            "expiry": meta.get("expiry"),
            "direction": direction,
            "signal_time": breakout["end"],
            "entry": entry,
            "stop_loss": stop,
            "targets": list(targets),
            "sweep_extreme": sweep["low"] if direction == "BULLISH" else sweep["high"],
            "atr_3m": atr,
            "structure": "CHoCH",
            "zone": zone["zone_type"],
            "rejection_time": rejection["end"],
            "depth_status": depth_status,
            "depth_imbalance": depth_imbalance,
            "lot_size": meta.get("lot_size"),
            "options_status": "MODEL_SL_UNAVAILABLE",
            "risk_reward_minimum": "1:2",
            "risk_cap_percent": 0.5,
            "quantity_status": "NOT_CALCULATED",
        })
    return output


def update_active_futures_signals(
    active_signals: list[dict], bars: list[dict], now: datetime
) -> tuple[list[dict], list[dict]]:
    """Track completed-bar target/stop updates; a stop wins if both occur in one bar."""
    updated = []
    notifications = []
    for signal in active_signals:
        if signal.get("state") != "ACTIVE":
            continue
        sequence = sorted(
            (
                bar for bar in bars
                if bar.get("instrument") == signal["instrument"]
                and bar.get("asset_class") == "FUTURES"
                and bar.get("timeframe") == "3m"
                and bar["start"] > signal["signal_time"]
                and _time(bar["end"]) <= now
            ),
            key=lambda bar: bar["start"],
        )
        for bar in sequence:
            bullish = signal["direction"] == "BULLISH"
            stop_hit = bar["low"] <= signal["stop_loss"] if bullish else bar["high"] >= signal["stop_loss"]
            if stop_hit:
                signal.update(state="STOP_LOSS_HIT", exit_time=bar["end"])
                notifications.append({"signal": signal.copy(), "event": "STOP_LOSS_HIT"})
                break
            next_target = signal.get("last_target", 0) + 1
            while next_target <= 3:
                target = signal["targets"][next_target - 1]
                hit = bar["high"] >= target if bullish else bar["low"] <= target
                if not hit:
                    break
                event = f"TARGET_{next_target}_HIT"
                signal["last_target"] = next_target
                notifications.append({"signal": signal.copy(), "event": event, "price": target})
                if next_target == 3:
                    signal.update(state="TARGET_3_HIT", exit_time=bar["end"])
                    break
                next_target += 1
            if signal.get("state") != "ACTIVE":
                break
        if signal.get("state") == "ACTIVE":
            local_now = now.astimezone(ZoneInfo("Asia/Kolkata"))
            if local_now.strftime("%H:%M") >= "15:30":
                signal.update(state="EXPIRED_AT_SESSION_CLOSE", exit_time=now.isoformat())
                notifications.append({"signal": signal.copy(), "event": "EXPIRED_AT_SESSION_CLOSE"})
        if signal.get("state") == "ACTIVE":
            updated.append(signal)
    return updated, notifications
