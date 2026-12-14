from datetime import datetime, timedelta, timezone

from bnf_agent.smc_signals import (
    _depth_status,
    _round_tick,
    evaluate_futures_setups,
    futures_signal_readiness,
    update_active_futures_signals,
)


def test_depth_imbalance_requires_three_fresh_snapshots():
    now = datetime.now(timezone.utc)
    snapshots = [
        {
            "instrument": "BANKNIFTY-FUT",
            "timestamp": (now - timedelta(seconds=seconds)).isoformat(),
            "bid_displayed_qty": 150,
            "ask_displayed_qty": 100,
        }
        for seconds in (10, 20, 30)
    ]
    assert _depth_status(snapshots, "BANKNIFTY-FUT", now) == (
        "POSITIVE_DISPLAYED_DEPTH",
        0.2,
    )
    assert _depth_status(snapshots[:2], "BANKNIFTY-FUT", now) == ("UNAVAILABLE", None)


def test_futures_signal_requires_tick_metadata_and_completed_bars():
    now = datetime.now(timezone.utc)
    data = {"bars": [], "config": {}}
    instrument_map = {
        "NFO:1": {
            "instrument": "BANKNIFTY-FUT",
            "asset_class": "FUTURES",
            "underlying": "BANKNIFTY",
        }
    }
    assert evaluate_futures_setups(data, instrument_map, now) == []
    assert futures_signal_readiness(data, instrument_map, now) == "TICK_SIZE_METADATA_UNAVAILABLE"
    instrument_map["NFO:1"]["tick_size"] = 0.05
    assert futures_signal_readiness(data, instrument_map, now) == "WAITING_FOR_COMPLETED_BARS"
    assert _round_tick(100.04, 0.05, "DOWN") == 100.0
    assert _round_tick(100.04, 0.05, "UP") == 100.05


def test_futures_signal_emits_only_after_full_smc_sequence_and_r_targets():
    base = datetime(2026, 12, 14, 13, 0, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    bars_3m = []
    for index in range(19):
        start = base + timedelta(minutes=3 * index)
        bars_3m.append({
            "instrument": "BANKNIFTY-FUT",
            "timeframe": "3m",
            "start": start.isoformat(),
            "end": (start + timedelta(minutes=3)).isoformat(),
            "open": 100.0,
            "high": 101.0,
            "low": 99.0,
            "close": 100.0,
        })
    bars_3m[5]["low"] = 95.0
    bars_3m[9].update(low=94.0, close=96.0)
    bars_3m[17].update(open=100.0, high=102.0, low=99.5, close=101.5)
    bars_3m[18].update(open=101.5, high=104.0, low=101.0, close=103.0)

    bars_5m = []
    for index in range(21):
        start = base + timedelta(minutes=5 * index - 55)
        bar = {
            "instrument": "BANKNIFTY-FUT",
            "timeframe": "5m",
            "start": start.isoformat(),
            "end": (start + timedelta(minutes=5)).isoformat(),
            "open": 100.0,
            "high": 101.0,
            "low": 99.0,
            "close": 100.0,
        }
        bars_5m.append(bar)
    bars_5m[-1].update(high=105.0, low=99.0, close=104.0)

    bars_15m = []
    for index in range(15):
        start = base + timedelta(minutes=15 * index - 180)
        bars_15m.append({
            "instrument": "BANKNIFTY-FUT",
            "timeframe": "15m",
            "start": start.isoformat(),
            "end": (start + timedelta(minutes=15)).isoformat(),
            "open": 103.0,
            "high": 105.0,
            "low": 101.0,
            "close": 103.0,
        })
    bars_15m[3]["high"] = 130.0
    bars_15m[4]["low"] = 100.0
    bars_15m[10]["high"] = 110.0
    bars_15m[11]["low"] = 90.0
    bars_15m[-1].update(high=120.0, close=115.0)

    instrument_map = {
        "NFO:1": {
            "instrument": "BANKNIFTY-FUT",
            "asset_class": "FUTURES",
            "underlying": "BANKNIFTY",
            "expiry": "2026-12-30",
            "tick_size": 0.05,
            "lot_size": 15,
        }
    }
    data = {
        "bars": bars_3m + bars_5m + bars_15m,
        "config": {},
        "zones": [{
            "instrument": "BANKNIFTY-FUT",
            "timeframe": "3m",
            "zone_type": "BULL_OB",
            "origin": (base + timedelta(minutes=48)).isoformat(),
            "lower": 99.0,
            "upper": 101.0,
        }],
        "liquidity": {"references": [
            {"instrument": "BANKNIFTY-FUT", "kind": "EQH", "level": 115.0},
            {"instrument": "BANKNIFTY-FUT", "kind": "PDH", "level": 150.0},
        ]},
        "depth_snapshots": [],
    }

    signals = evaluate_futures_setups(
        data,
        instrument_map,
        base + timedelta(minutes=57),
    )

    assert len(signals) == 1
    signal = signals[0]
    assert signal["direction"] == "BULLISH"
    assert signal["entry"] == 103.0
    assert signal["stop_loss"] < 94.0
    assert signal["targets"] == [115.0, 130.0, 150.0]
    assert signal["options_status"] == "MODEL_SL_UNAVAILABLE"


def test_futures_signal_updates_prioritize_stop_and_advance_targets():
    now = datetime.now(timezone.utc)
    bar = {
        "instrument": "BANKNIFTY-FUT",
        "asset_class": "FUTURES",
        "timeframe": "3m",
        "start": (now - timedelta(minutes=3)).isoformat(),
        "end": now.isoformat(),
        "low": 99,
        "high": 121,
    }
    active = [{
        "signal_id": "signal-1",
        "signal_time": (now - timedelta(minutes=6)).isoformat(),
        "instrument": "BANKNIFTY-FUT",
        "direction": "BULLISH",
        "entry": 100,
        "stop_loss": 90,
        "targets": [110, 115, 120],
        "state": "ACTIVE",
        "last_target": 0,
    }]
    remaining, updates = update_active_futures_signals(active, [bar], now)
    assert [item["event"] for item in updates] == [
        "TARGET_1_HIT",
        "TARGET_2_HIT",
        "TARGET_3_HIT",
    ]
    assert remaining == []

    active[0].update(state="ACTIVE", last_target=0)
    bar["low"] = 89
    remaining, updates = update_active_futures_signals(active, [bar], now)
    assert [item["event"] for item in updates] == ["STOP_LOSS_HIT"]
    assert remaining == []
