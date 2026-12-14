#!/usr/bin/env python3
"""Send operational-only Telegram status; never sends market direction or trade signals."""
import os, sys
from bnf_agent.alerts.telegram_health import TelegramHealthTransport

transport = TelegramHealthTransport()
if not os.getenv("BNF_TELEGRAM_BOT_TOKEN") or not os.getenv("BNF_TELEGRAM_CHAT_ID"):
    print("TELEGRAM: NOT_CONFIGURED (optional; no credentials requested)")
    raise SystemExit(0)
kind = sys.argv[1] if len(sys.argv) > 1 else "ENGINE_HEALTH"
message = sys.argv[2] if len(sys.argv) > 2 else "BNF Agent startup completed. Read-only research mode; no order execution."
try:
    result = transport.send(kind, message)
    print("TELEGRAM:", result.get("status", "UNKNOWN"))
except Exception as exc:
    print("TELEGRAM: FAILED", type(exc).__name__)
