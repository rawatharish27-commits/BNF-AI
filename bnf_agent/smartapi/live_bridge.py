"""Live mode: Angel One WebSocket ticks -> sampled rows/bars -> all research engines -> DB/dashboard.

Runs the WebSocket collector and an analysis loop in one process. Market-data only: no order
endpoints are used anywhere. Nothing is synthesised: every row comes from a decoded broker
packet for an instrument explicitly listed in config/smartapi_instruments.json.
"""
from __future__ import annotations
import csv, json, os, threading, time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from bnf_agent.smartapi.stream import EXCHANGE_TYPES

IST = ZoneInfo("Asia/Kolkata")
EXCH_NAME = {v: k for k, v in EXCHANGE_TYPES.items()}
FIELDS = ["timestamp", "receive_time", "instrument", "asset_class", "open", "high", "low", "close",
          "volume", "bid", "ask", "bid_size", "ask_size", "trade_price", "trade_size", "oi",
          "sequence", "underlying", "expiry", "strike", "option_type"]
MAX_CLOCK_SKEW_S = 6 * 3600


def _now_utc(): return datetime.now(timezone.utc)

def market_state(now=None, holidays=()):
    n = (now or _now_utc()).astimezone(IST)
    if n.weekday() >= 5: return "CLOSED_WEEKEND"
    if n.date().isoformat() in holidays: return "CLOSED_HOLIDAY"
    t = n.time()
    if t < datetime.strptime("09:15", "%H:%M").time(): return "PRE_OPEN"
    if t >= datetime.strptime("15:30", "%H:%M").time(): return "CLOSED_AFTER_HOURS"
    return "OPEN"


class TickSampler:
    """Collapses ticks into fixed-length OHLC buckets per instrument (thread-safe)."""
    def __init__(self, imap, sample_seconds=10):
        self.imap, self.step = imap, sample_seconds
        self.cur, self.prev_cum = {}, {}
        self.rows, self.depth = [], []
        self.lock = threading.Lock()
        self.stats = {"ticks": 0, "unmapped": 0, "bad_price": 0, "last_tick_at": None, "instruments": set()}

    def _bucket(self, t):
        return t.replace(second=(t.second // self.step) * self.step, microsecond=0)

    def ingest(self, tick):
        key = f"{EXCH_NAME.get(tick.get('exchange_type'))}:{tick.get('symbol_token')}"
        meta = self.imap.get(key)
        with self.lock:
            self.stats["ticks"] += 1
            if not meta:
                self.stats["unmapped"] += 1; return
            ltp = tick.get("last_price")
            if not ltp or ltp <= 0:
                self.stats["bad_price"] += 1; return
            rec = datetime.fromisoformat(tick["received_at"])
            t = rec.astimezone(IST)
            ms = tick.get("exchange_timestamp_ms") or 0
            if ms > 0:
                et = datetime.fromtimestamp(ms / 1000, timezone.utc)
                if abs((et - rec).total_seconds()) <= MAX_CLOCK_SKEW_S: t = et.astimezone(IST)
            self.stats["last_tick_at"] = rec.isoformat(); self.stats["instruments"].add(meta["instrument"])
            b = self._bucket(t); name = meta["instrument"]; cls = meta["asset_class"]
            cur = self.cur.get(name)
            if cur and cur["bucket"] != b: self._finish(name)
            inc = 0.0
            cum = tick.get("volume_trade_for_day")
            if cls != "SPOT" and cum is not None:
                prev = self.prev_cum.get(key)
                if prev is not None and cum >= prev: inc = float(cum - prev)
                self.prev_cum[key] = cum
            cur = self.cur.get(name)
            if not cur:
                cur = self.cur[name] = {"bucket": b, "meta": meta, "open": ltp, "high": ltp, "low": ltp, "volume": 0.0}
            cur["high"] = max(cur["high"], ltp); cur["low"] = min(cur["low"], ltp)
            cur["close"] = ltp; cur["volume"] += inc; cur["tick"] = tick; cur["recv"] = rec.isoformat()

    def _finish(self, name):
        c = self.cur.pop(name, None)
        if not c: return
        m, tk = c["meta"], c["tick"]; cls = m["asset_class"]
        row = {"timestamp": c["bucket"].isoformat(), "receive_time": c["recv"], "instrument": name,
               "asset_class": cls, "open": c["open"], "high": c["high"], "low": c["low"], "close": c["close"],
               "underlying": m.get("underlying")}
        if cls != "SPOT":
            buys, sells = tk.get("best_five_buy") or [], tk.get("best_five_sell") or []
            b0 = buys[0] if buys else {}; a0 = sells[0] if sells else {}
            row["volume"] = c["volume"]
            if b0.get("price", 0) > 0 and b0.get("quantity", 0) > 0: row["bid"], row["bid_size"] = b0["price"], b0["quantity"]
            if a0.get("price", 0) > 0 and a0.get("quantity", 0) > 0: row["ask"], row["ask_size"] = a0["price"], a0["quantity"]
            if (tk.get("open_interest") or 0) > 0: row["oi"] = tk["open_interest"]
            row["expiry"] = m.get("expiry")
            if cls == "OPTIONS": row["strike"], row["option_type"] = m.get("strike"), m.get("option_type")
            if cls == "FUTURES" and (tk.get("last_traded_quantity") or 0) > 0:
                row["trade_price"], row["trade_size"] = tk["last_price"], tk["last_traded_quantity"]
            if cls in {"FUTURES", "OPTIONS"}:
                bids = [{"price": x["price"], "quantity": float(x["quantity"]), "orders": x.get("orders")} for x in buys if x.get("price", 0) > 0]
                asks = [{"price": x["price"], "quantity": float(x["quantity"]), "orders": x.get("orders")} for x in sells if x.get("price", 0) > 0]
                if bids and asks:
                    self.depth.append({"timestamp": row["timestamp"], "receive_time": c["recv"], "instrument": name,
                                       "asset_class": cls, "expiry": m.get("expiry"),
                                       "strike": m.get("strike"), "option_type": m.get("option_type"),
                                       "bids": bids, "asks": asks})
        self.rows.append(row)

    def drain(self, now=None):
        """Finish buckets that are over (also for instruments that went quiet); return new rows/depth."""
        with self.lock:
            cutoff = self._bucket((now or _now_utc()).astimezone(IST))
            for name in [n for n, c in self.cur.items() if c["bucket"] < cutoff]: self._finish(name)
            r, d = self.rows, self.depth
            self.rows, self.depth = [], []
            return r, d

    def snapshot_stats(self):
        with self.lock:
            return {**self.stats, "instruments": len(self.stats["instruments"])}


def _num(v):
    return None if v in (None, "") else float(v)

def _load_day(path):
    if not Path(path).exists(): return []
    with open(path, newline="", encoding="utf-8") as f: return list(csv.DictReader(f))


_IDX = {}

def fast_attribute(event, source_rows, bars):
    """Same output as analytics.attribution.attribute, but indexed (live windows have thousands
    of events; the original scans every row per event). Used only by live mode."""
    from bnf_agent.analytics.attribution import attribute
    key = (id(source_rows), len(source_rows), id(bars), len(bars))
    if _IDX.get("key") != key:
        rmap, bmap = {}, {}
        for i, r in enumerate(source_rows): rmap.setdefault(r.get("row_number"), []).append(i)
        for j, b in enumerate(bars):
            for n in b.get("source_rows", []): bmap.setdefault(n, set()).add(j)
        _IDX.clear(); _IDX.update(key=key, rmap=rmap, bmap=bmap)
    data = event.get("payload", {}).get("data", {})
    refs = set(data.get("source_rows", []))
    ri = sorted({i for n in refs for i in _IDX["rmap"].get(n, ())})
    bj = sorted({j for n in refs for j in _IDX["bmap"].get(n, ())})
    out = attribute({"event_id": event.get("event_id"), "payload": {"data": data}}, [], [])
    out["matched_source_records"] = [source_rows[i] for i in ri]
    out["bar_matches"] = [bars[j] for j in bj]
    return out


class LiveEngine:
    def __init__(self, tokens_path, instruments_path, mode=3, interval=60, sample_seconds=10,
                 window_rows=12000, db=None, config="config/research.json", out_dir="data/live",
                 stream_status="data/stream_status.json"):
        self.tokens_path, self.mode, self.interval = tokens_path, mode, interval
        self.window_rows = window_rows
        self.db = db or os.getenv("BNF_DB", "data/research.sqlite")
        self.out = Path(out_dir); self.out.mkdir(parents=True, exist_ok=True)
        self.stream_status = stream_status
        self.imap = json.loads(Path(instruments_path).read_text(encoding="utf-8"))
        bad = [k for k, v in self.imap.items() if v.get("asset_class") not in {"SPOT", "FUTURES", "OPTIONS"} or "REPLACE" in k]
        if not self.imap or bad:
            raise ValueError("instrument map empty or has unconfigured entries; run: python -m bnf_agent.cli smartapi-setup")
        self.sampler = TickSampler(self.imap, sample_seconds)
        self.cfg_path = self._write_config(config)
        self.day = None; self.day_rows = []; self.start_idx = 0
        self.runs = 0; self.last = {}; self.last_error = None
        self.signal_attempts_file = self.out / "signal_alert_attempts.json"
        if self.signal_attempts_file.is_file():
            saved_attempts = json.loads(self.signal_attempts_file.read_text(encoding="utf-8"))
            if not isinstance(saved_attempts, list) or any(not isinstance(x, str) for x in saved_attempts):
                raise ValueError("signal alert attempt ledger has an invalid format")
            self.signal_attempts = set(saved_attempts)
        else:
            self.signal_attempts = set()
        self.active_signals_file = self.out / "active_futures_signals.json"
        if self.active_signals_file.is_file():
            saved_signals = json.loads(self.active_signals_file.read_text(encoding="utf-8"))
            if not isinstance(saved_signals, list) or any(not isinstance(x, dict) for x in saved_signals):
                raise ValueError("active futures signal ledger has an invalid format")
            self.active_signals = saved_signals
        else:
            self.active_signals = []
        self.holidays = tuple(json.loads(Path("config/nse_fo_holidays_2026.json").read_text())) if Path("config/nse_fo_holidays_2026.json").exists() else ()

    def _write_config(self, base):
        cfg = json.loads(Path(base).read_text(encoding="utf-8")) if Path(base).exists() else {}
        cfg.update({"session_timezone": "Asia/Kolkata", "session_open": "09:15", "session_close": "15:30",
                    "classification_mode": "AUTO_RULES_RETROSPECTIVE"})
        if Path("config/nse_fo_holidays_2026.json").exists(): cfg["session_holidays_file"] = "config/nse_fo_holidays_2026.json"
        p = self.out / "research.live.json"; p.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
        return str(p)

    def _set_status(self, state, **extra):
        s = {"state": state, "updated_at": _now_utc().isoformat(), "market": market_state(holidays=self.holidays),
             "ticks": self.sampler.snapshot_stats(), "analysis_runs": self.runs, **self.last, **extra}
        if self.last_error: s["last_error"] = self.last_error
        if state == "WAITING_FOR_TICKS" and s["market"] != "OPEN":
            s["hint"] = "NSE market is not open now (Mon-Fri 09:15-15:30 IST); ticks start at the next session."
        (self.out / "live_status.json").write_text(json.dumps(s, indent=2, default=str), encoding="utf-8")

    def cycle(self):
        """One analysis pass: persist new rows, run all engines on the rolling window, store results."""
        rows, depth = self.sampler.drain()
        today = _now_utc().astimezone(IST).date().isoformat()
        if self.day != today:
            self.day = today; self.start_idx = 0
            self.day_rows = _load_day(self.out / f"rows-{today}.csv")
        csv_path = self.out / f"rows-{today}.csv"
        if rows:
            new = not csv_path.exists()
            with open(csv_path, "a", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore")
                if new: w.writeheader()
                w.writerows(rows)
            self.day_rows.extend({k: ("" if v is None else v) for k, v in r.items()} for r in rows)
        if depth:
            with open(self.out / f"depth-{today}.jsonl", "a", encoding="utf-8") as f:
                for d in depth: f.write(json.dumps(d, separators=(",", ":")) + "\n")
        if not self.day_rows:
            self._set_status("WAITING_FOR_TICKS"); return False
        if not rows and self.runs: self._set_status("CONNECTED_LIVE"); return False
        # Slide the window in blocks so row numbers (and event ids) stay stable between slides.
        if len(self.day_rows) - self.start_idx > self.window_rows:
            self.start_idx = len(self.day_rows) - self.window_rows // 2
        win = self.day_rows[self.start_idx:]
        wcsv = self.out / "window.csv"
        with open(wcsv, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore"); w.writeheader(); w.writerows(win)
        first_ts = win[0]["timestamp"]
        dpath = self.out / f"depth-{today}.jsonl"; wdepth = None
        if dpath.exists():
            wdepth = self.out / "window-depth.jsonl"
            with open(dpath, encoding="utf-8") as src, open(wdepth, "w", encoding="utf-8") as dst:
                for line in src:
                    if json.loads(line)["timestamp"] >= first_ts: dst.write(line)
        t0 = time.time()
        import bnf_agent.app.pipeline as pipeline
        pipeline.attribute = fast_attribute
        run = pipeline.run
        from bnf_agent.storage.sqlite_store import Store
        from bnf_agent.analytics.export import export
        from bnf_agent.system_status import save_engine_report
        data, _ = run(str(wcsv), self.cfg_path, str(wdepth) if wdepth else None, None, None)
        report = save_engine_report(data)
        trade_alert_status = "MARKET_CLOSED"
        trade_alert_candidates = 0
        last_trade_signal_id = None
        trade_update_count = 0
        from bnf_agent.alerts.telegram_signal import (
            TelegramTradeTransport,
            format_trade_update,
        )
        from bnf_agent.dashboard.connection import _atomic_private_write
        from bnf_agent.smc_signals import update_active_futures_signals

        signal_now = _now_utc().astimezone(IST)
        self.active_signals, updates = update_active_futures_signals(
            self.active_signals, data["bars"], signal_now
        )
        if updates:
            _atomic_private_write(
                self.active_signals_file,
                json.dumps(self.active_signals, separators=(",", ":")),
            )
        trade_transport = TelegramTradeTransport()
        for update in updates:
            delivery = trade_transport.send(
                format_trade_update(
                    update["signal"], update["event"], update.get("price")
                )
            )
            trade_update_count += delivery["status"] == "SENT"
        if market_state(holidays=self.holidays) == "OPEN":
            from bnf_agent.alerts.telegram_signal import TelegramFuturesSignal, format_futures_alert
            from bnf_agent.smc_signals import (
                evaluate_futures_setups,
                futures_signal_readiness,
            )

            last_tick = self.sampler.snapshot_stats().get("last_tick_at")
            if not last_tick or (signal_now - datetime.fromisoformat(last_tick)).total_seconds() > 120:
                signals = []
                trade_alert_status = "STALE_MARKET_DATA"
            else:
                trade_alert_status = futures_signal_readiness(data, self.imap, signal_now)
                signals = (
                    evaluate_futures_setups(data, self.imap, signal_now)
                    if trade_alert_status == "READY"
                    else []
                )
            from bnf_agent.dashboard import risk_settings

            risk = risk_settings.load()
            if trade_alert_status == "READY":
                trade_alert_status = "NO_VALID_SETUP"
            trade_alert_candidates = len(signals)
            for signal in signals:
                signal_id = signal["signal_id"]
                if signal_id in self.signal_attempts:
                    continue
                sizing = risk_settings.size_futures_lots(
                    risk, signal["entry"], signal["stop_loss"], signal["lot_size"]
                )
                quantity_status = (
                    f'{sizing["lots"]} lot(s)' if sizing["status"] == "SIZED" else sizing["status"]
                )
                alert = TelegramFuturesSignal(
                    direction=signal["direction"],
                    instrument=signal["instrument"],
                    expiry=signal["expiry"] or "UNKNOWN",
                    signal_time=signal["signal_time"],
                    entry=signal["entry"],
                    stop_loss=signal["stop_loss"],
                    futures_targets=tuple(signal["targets"]),
                    zone=signal["zone"],
                    depth_status=signal["depth_status"],
                    depth_imbalance=signal["depth_imbalance"],
                    quantity_status=quantity_status,
                )
                from bnf_agent.dashboard.connection import _atomic_private_write

                message = format_futures_alert(alert)
                if not trade_transport.token or not trade_transport.chat_id:
                    trade_alert_status = "NOT_CONFIGURED"
                    continue
                self.signal_attempts.add(signal_id)
                _atomic_private_write(
                    self.signal_attempts_file,
                    json.dumps(sorted(self.signal_attempts), separators=(",", ":")),
                )
                delivery = trade_transport.send(message)
                trade_alert_status = delivery["status"]
                last_trade_signal_id = signal_id
                if delivery["status"] == "SENT":
                    self.active_signals.append({
                        **signal,
                        "state": "ACTIVE",
                        "last_target": 0,
                    })
                    _atomic_private_write(
                        self.active_signals_file,
                        json.dumps(self.active_signals, separators=(",", ":")),
                    )
                    break
        st = Store(self.db)
        # Raw ledger keeps one row per instrument per minute (full detail stays in rows-<date>.csv).
        st.append_raw([self._raw(r) for r in rows if str(r["timestamp"])[17:19] == "00"])
        st.append_events(data["events"]); st.append_lifecycle(data["lifecycle"]); st.append_config(data["config"])
        if depth:
            from bnf_agent.ingestion.depth_jsonl import read_depth_jsonl
            tmp = self.out / "new-depth.jsonl"
            tmp.write_text("\n".join(json.dumps(d) for d in depth if d["timestamp"][17:19] == "00") + "\n", encoding="utf-8")
            recs, _ = read_depth_jsonl(str(tmp)); st.append_depth(recs)
        st.close()
        export(data, "exports/latest")
        self.runs += 1
        self.last = {"rows_today": len(self.day_rows), "window_rows": len(win), "bars": len(data["bars"]),
                     "events": len(data["events"]), "engine_counts": report["counts"],
                     "trade_alert_status": trade_alert_status,
                     "trade_alert_candidates": trade_alert_candidates,
                     "trade_update_count": trade_update_count,
                     "options_alert_status": "MODEL_SL_UNAVAILABLE",
                     "last_trade_signal_id": last_trade_signal_id,
                     "last_analysis_at": _now_utc().isoformat(), "analysis_seconds": round(time.time() - t0, 2)}
        self._set_status("LIVE_ANALYSING")
        return True

    @staticmethod
    def _raw(r):
        x = {k: v for k, v in r.items() if v is not None}
        return x

    def _loop(self, stop):
        while not stop.wait(self.interval):
            try: self.cycle(); self.last_error = None
            except Exception as exc:
                self.last_error = f"{type(exc).__name__}: {str(exc)[:300]}"
                try: self._set_status("ANALYSIS_ERROR")
                except Exception: pass

    def run(self):
        from bnf_agent.smartapi.stream import run_stream
        stop = threading.Event()
        self._set_status("STARTING")
        threading.Thread(target=self._loop, args=(stop,), daemon=True).start()
        try:
            run_stream(self.tokens_path, str(self.out / "unused_ticks.jsonl"), self.stream_status, self.mode,
                       on_tick=self.sampler.ingest, raw_log=False)
        finally:
            stop.set()
            try: self.cycle()
            except Exception: pass
