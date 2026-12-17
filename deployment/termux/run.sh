#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "[BNF-AI Termux] Node.js >= 22 is required. Install with: pkg install nodejs-lts"
  exit 1
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp ".env.example" ".env"
  chmod 600 ".env" || true
  echo "[BNF-AI Termux] Created starter .env from .env.example."
fi

if [ ! -d "node_modules" ]; then
  node scripts/bnf-ops.mjs install
fi

node scripts/bnf-ops.mjs rotate-logs >/dev/null 2>&1 || true

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi

echo "[BNF-AI Termux] Starting BNF-AI on http://127.0.0.1:${PORT:-3000} (read-only research terminal)..."
exec node scripts/bnf-ops.mjs start --open
