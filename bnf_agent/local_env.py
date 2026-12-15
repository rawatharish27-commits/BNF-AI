"""Safe loader for device-local credentials.env settings."""
from __future__ import annotations

import os
import shlex
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CREDENTIALS_FILE = ROOT / "credentials.env"

ENV_KEYS = (
    "ANGEL_API_KEY",
    "ANGEL_CLIENT_CODE",
    "ANGEL_PIN",
    "ANGEL_TOTP_SECRET",
    "ANGEL_JWT_TOKEN",
    "ANGEL_FEED_TOKEN",
    "ANGEL_CLIENT_LOCAL_IP",
    "ANGEL_CLIENT_PUBLIC_IP",
    "ANGEL_MAC_ADDRESS",
    "BNF_TELEGRAM_BOT_TOKEN",
    "BNF_TELEGRAM_CHAT_ID",
)


def read_local_env(path: Path | None = None) -> dict[str, str]:
    credentials_file = path or CREDENTIALS_FILE
    if not credentials_file.exists() and credentials_file.name == "credentials.env":
        dotenv_file = credentials_file.with_name(".env")
        if dotenv_file.exists():
            credentials_file = dotenv_file
    if not credentials_file.exists():
        return {}
    values = {}
    for line in credentials_file.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        key, separator, raw_value = line.partition("=")
        if not separator or key not in ENV_KEYS:
            raise ValueError("credentials.env must contain only supported KEY=value lines")
        try:
            parts = shlex.split(raw_value, comments=False)
        except ValueError as exc:
            raise ValueError("credentials.env contains an invalid quoted value") from exc
        if len(parts) > 1:
            raise ValueError("credentials.env values containing spaces must be quoted")
        values[key] = parts[0] if parts else ""
    return values


def load_local_env(path: Path | None = None) -> dict[str, str]:
    """Load saved values without overriding explicit, non-empty process settings."""
    values = read_local_env(path)
    for key, value in values.items():
        if value and not os.environ.get(key):
            os.environ[key] = value
    return values
