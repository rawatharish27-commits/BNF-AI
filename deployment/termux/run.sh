#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if [ ! -d "node_modules" ]; then
  node scripts/bnf-ops.mjs install
fi

exec node scripts/bnf-ops.mjs start
