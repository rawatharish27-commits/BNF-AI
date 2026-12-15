#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

echo "[BNF-AI] Checking environment & dependencies (Read-Only Research Terminal)..."
node scripts/bnf-ops.mjs install

echo "[BNF-AI] Starting local research server on http://127.0.0.1:${PORT:-3000} ..."
exec node scripts/bnf-ops.mjs start
