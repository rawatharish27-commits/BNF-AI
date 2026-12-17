#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "[BNF-AI Termux] Node.js >= 22 is required. Install with: pkg install nodejs-lts"
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[BNF-AI Termux] Detected Node $(node -v). Node.js >= 22 is required."
  exit 1
fi

if [ -n "${TERMUX_VERSION:-}" ] && [ ! -d "$HOME/storage" ]; then
  echo "[BNF-AI Termux] Shared storage not mounted yet (optional). Run 'termux-setup-storage' if exporting to /sdcard."
fi

echo "[BNF-AI Termux] Installing dependencies, verifying SQLite & permissions, preserving .env/DB, and creating Termux:Widget shortcut..."
node scripts/bnf-ops.mjs install

mkdir -p "$HOME/.shortcuts"
cat > "$HOME/.shortcuts/Start-BNF-AI.sh" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
cd "$ROOT_DIR"
bash "$ROOT_DIR/deployment/termux/run.sh"
EOF
chmod +x "$HOME/.shortcuts/Start-BNF-AI.sh"

echo "[BNF-AI Termux] Install complete."
echo " - Edit $ROOT_DIR/.env with your ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET (existing secrets preserved)"
echo " - Tap Termux Widget 'Start-BNF-AI.sh' or run: bash deployment/termux/run.sh"
