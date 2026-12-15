#!/data/data/com.termux/files/usr/bin/bash
# BNF Agent single-start launcher: safe, repeatable, read-only research mode.
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
ROOT="$PWD"
# Load optional local secrets file. credentials.env takes precedence over .env.
CREDENTIALS_FILE="$ROOT/credentials.env"
if [ ! -f "$CREDENTIALS_FILE" ] && [ -f "$ROOT/.env" ]; then
  CREDENTIALS_FILE="$ROOT/.env"
fi
if [ -f "$CREDENTIALS_FILE" ]; then
  chmod 600 "$CREDENTIALS_FILE" 2>/dev/null || true
  set -a
  # The local secrets file must contain KEY=value lines only; no commands.
  source "$CREDENTIALS_FILE"
  set +a
else
  echo "credentials.env or .env not found; broker and Telegram connections remain disabled."
fi
DB="$ROOT/data/research.sqlite"
PORT="${BNF_PORT:-8765}"
mkdir -p "$ROOT/data/import" "$ROOT/data/backups" "$ROOT/exports/latest" "$ROOT/logs"
# Register the optional Android home-screen shortcut; the Termux:Widget add-on
# must be installed separately by the user from Android.
if [ -f "$ROOT/deployment/termux/widget/install-widget.sh" ]; then
  bash "$ROOT/deployment/termux/widget/install-widget.sh" || echo "Widget shortcut setup skipped."
fi
exec > >(tee -a "$ROOT/logs/one-click.log") 2>&1
trap 'rc=$?; echo; echo "[ERROR] Startup stopped (exit $rc). Log: $ROOT/logs/one-click.log"; exit "$rc"' ERR

echo "=================================================="
echo " BNF AGENT — ONE CLICK START"
echo " Project: $ROOT"
echo " Database: $DB"
echo " Mode: LOCAL READ-ONLY RESEARCH (no order execution)"
echo "=================================================="

# Termux prerequisites. Never run apt/pkg upgrade automatically.
if ! command -v python >/dev/null 2>&1; then pkg install -y python; fi
if ! command -v curl >/dev/null 2>&1; then pkg install -y curl; fi

# Preserve existing DB before any schema initialization/migration.
if [ -s "$DB" ]; then
  cp -p "$DB" "$ROOT/data/backups/research-before-start-$(date +%Y%m%d-%H%M%S).sqlite"
fi

# Create/update isolated Python environment and install declared dependencies.
if [ ! -d .venv ]; then python -m venv .venv; fi
source .venv/bin/activate
python -m pip install --disable-pip-version-check --upgrade pip
python -m pip install --disable-pip-version-check -e '.[api,test,stream]'

# Validate the user's config without replacing it; initialize/upgrade DB schema safely.
python - <<'PY'
import json
from pathlib import Path
from bnf_agent.storage.sqlite_store import Store
root=Path.cwd()
cfg=root/'config/research.json'
if not cfg.exists():
    raise SystemExit('Missing config/research.json; refusing to invent user settings.')
json.loads(cfg.read_text(encoding='utf-8'))
db=root/'data/research.sqlite'
s=Store(str(db)); result=s.verify(); s.close()
print('CONFIG: valid JSON')
print('DATABASE: initialized; integrity:', 'PASS' if result['ok'] else 'FAIL')
if not result['ok']:
    raise SystemExit('Database integrity check failed; backup retained. No data was deleted.')
PY

# Run packaged tests and engine registry check before serving.
python -m pytest -q
python -m bnf_agent.cli system-check > "$ROOT/logs/engine-readiness.json"
python -m bnf_agent.cli report --db "$DB" > "$ROOT/logs/database-report.json"
python -m bnf_agent.cli verify --db "$DB" > "$ROOT/logs/database-verify.json"

# Process exactly one unambiguous primary CSV; otherwise keep stored DB and continue.
CSV="${1:-}"
if [ -z "$CSV" ]; then
  shopt -s nullglob
  files=("$ROOT"/data/import/*.csv)
  if [ "${#files[@]}" -eq 1 ]; then CSV="${files[0]}"
  elif [ "${#files[@]}" -gt 1 ]; then
    echo "Multiple CSV files found; no file was guessed. Existing database retained."
    printf '  %s\n' "${files[@]##*/}"
    echo "To process one, run: bash ONE-CLICK.sh data/import/your-file.csv"
  else
    echo "No imported CSV found. Database and dashboard will start; no synthetic data will be created."
  fi
fi
if [ -n "$CSV" ]; then
  [ -f "$CSV" ] || { echo "CSV not found: $CSV"; exit 2; }
  args=("$CSV" --db "$DB" --config "$ROOT/config/research.json")
  [ -z "${BNF_DEPTH_JSONL:-}" ] || args+=(--depth-jsonl "$BNF_DEPTH_JSONL")
  [ -z "${BNF_SPOT_CSV:-}" ] || args+=(--spot-csv "$BNF_SPOT_CSV")
  [ -z "${BNF_OPTIONS_CSV:-}" ] || args+=(--options-csv "$BNF_OPTIONS_CSV")
  python -m bnf_agent.cli run "${args[@]}"
  python -m bnf_agent.cli report --db "$DB" > "$ROOT/logs/database-report.json"
  python -m bnf_agent.cli verify --db "$DB" > "$ROOT/logs/database-verify.json"
fi

# Start/reuse only the local loopback API; no LAN exposure.
if ! curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
  if [ -f "$ROOT/data/api.pid" ]; then
    oldpid="$(cat "$ROOT/data/api.pid" 2>/dev/null || true)"
    [ -z "$oldpid" ] || ! kill -0 "$oldpid" 2>/dev/null || kill "$oldpid" 2>/dev/null || true
  fi
  nohup env BNF_DB="$DB" BNF_CONFIG="$ROOT/config/research.json" \
    BNF_ENGINE_STATUS="$ROOT/data/engine_status.json" \
    python -m uvicorn bnf_agent.api:app --host 127.0.0.1 --port "$PORT" \
    > "$ROOT/logs/api.log" 2>&1 &
  echo $! > "$ROOT/data/api.pid"
fi
ready=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
[ "$ready" -eq 1 ] || { echo "API failed to start. Inspect logs/api.log"; exit 1; }

# Open the dashboard automatically when Termux:API is installed; otherwise print URL.
URL="http://127.0.0.1:$PORT"
if command -v termux-open-url >/dev/null 2>&1; then termux-open-url "$URL" || true; fi

echo
echo "STARTUP COMPLETE"
echo "Dashboard: $URL"
echo "Health:    $URL/health"
echo "Engines:   $URL/engines"
echo "Summary:   $URL/summary"
echo "Quality:   $URL/quality"
echo "DB verify: $URL/verify"
echo "Logs:      logs/one-click.log and logs/api.log"
echo "Database:  existing records preserved; backup created before startup"
echo "SmartAPI: read-only FULL Quote connector included; live data requires local credentials and verified token map."
echo "No order placement/modification/cancellation code is used."
if [ -f "$ROOT/deployment/termux/smartapi-preflight.sh" ]; then
  bash "$ROOT/deployment/termux/smartapi-preflight.sh" || echo "SmartAPI preflight needs configuration."
fi
echo "Widget: if Termux:Widget add-on is installed, add the BNF Agent shortcut to Android home screen."
# Start read-only WebSocket market-data collection only when locally configured.
TOKENS_FILE="$ROOT/config/smartapi_tokens.json"
TOKENS_READY=0
if [ -s "$TOKENS_FILE" ]; then
  TOKENS_READY="$(python -c 'import json,sys; x=json.load(open(sys.argv[1])); print(1 if isinstance(x,list) and len(x)>0 else 0)' "$TOKENS_FILE" 2>/dev/null || echo 0)"
fi
# Credentials are enough when either manual JWT+FEED tokens or PIN+TOTP (auto login) are set.
AUTH_READY=0
if [ -n "${ANGEL_API_KEY:-}" ] && [ -n "${ANGEL_CLIENT_CODE:-}" ]; then
  if [ -n "${ANGEL_JWT_TOKEN:-}" ] && [ -n "${ANGEL_FEED_TOKEN:-}" ]; then AUTH_READY=1; fi
  if [ -n "${ANGEL_PIN:-}" ] && [ -n "${ANGEL_TOTP_SECRET:-}" ]; then AUTH_READY=1; fi
fi
if [ "$AUTH_READY" = "1" ]; then
  # Live REST + WebSocket link check (read-only); result saved for the dashboard/logs.
  python -m bnf_agent.cli smartapi-connect --tokens-json "$TOKENS_FILE" --ws-wait 5 \
    > "$ROOT/logs/smartapi-connect.json" 2>> "$ROOT/logs/smartapi-stream.log" \
    && echo "SmartAPI live check: REST + WebSocket OK (logs/smartapi-connect.json)" \
    || echo "SmartAPI live check: FAILED — see logs/smartapi-connect.json"
fi
if [ "$AUTH_READY" = "1" ] && [ "$TOKENS_READY" = "1" ]; then
  if [ -f "$ROOT/data/stream.pid" ] && kill -0 "$(cat "$ROOT/data/stream.pid")" 2>/dev/null; then
    echo "SmartAPI stream: already running"
  else
    if [ -s "$ROOT/config/smartapi_instruments.json" ] && ! grep -q "REPLACE_WITH" "$ROOT/config/smartapi_instruments.json"; then
      # LIVE MODE: WebSocket -> bars -> all engines -> database/dashboard (market data only).
      nohup env BNF_DB="$DB" python -m bnf_agent.cli live-run --tokens-json "$TOKENS_FILE" \
        --instrument-map "$ROOT/config/smartapi_instruments.json" \
        > "$ROOT/logs/smartapi-stream.log" 2>&1 &
      echo $! > "$ROOT/data/stream.pid"
      echo "LIVE MODE: started (stream + engines); status: $URL/live"
    else
      nohup env BNF_DB="$DB" python -m bnf_agent.cli smartapi-stream --tokens-json "$TOKENS_FILE" \
        --out "$ROOT/data/live_ticks.jsonl" --status "$ROOT/data/stream_status.json" --mode 3 \
        > "$ROOT/logs/smartapi-stream.log" 2>&1 &
      echo $! > "$ROOT/data/stream.pid"
      echo "SmartAPI stream: started (tick archive only; run 'python -m bnf_agent.cli smartapi-setup' for live mode)"
    fi
  fi
else
  echo "SmartAPI stream: NOT STARTED — local credentials and config/smartapi_tokens.json are required."
fi
# Operational Telegram notification only; no price-direction or trading alerts.
if [ -n "${BNF_TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${BNF_TELEGRAM_CHAT_ID:-}" ]; then
  python "$ROOT/deployment/termux/send-startup-health.py" ENGINE_HEALTH "Startup completed; dashboard is available at $URL. Read-only research mode."
else
  echo "TELEGRAM: NOT_CONFIGURED (optional operational health alerts only)"
fi
