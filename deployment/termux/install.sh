#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

echo "[BNF-AI Termux] Checking Node.js >= 22 & workspace folders..."
node scripts/bnf-ops.mjs install
echo "[BNF-AI Termux] Install complete. Run: bash deployment/termux/run.sh"
