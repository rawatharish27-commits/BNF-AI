#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

echo "[BNF-AI Termux] Installing dependencies, seeding .env & creating Termux home-screen widget shortcut..."
node scripts/bnf-ops.mjs install

mkdir -p "$HOME/.shortcuts"
cat > "$HOME/.shortcuts/Start-BNF-AI.sh" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
cd "$ROOT_DIR"
bash "$ROOT_DIR/deployment/termux/run.sh"
EOF
chmod +x "$HOME/.shortcuts/Start-BNF-AI.sh"

echo "[BNF-AI Termux] Install complete."
echo " - Edit $ROOT_DIR/.env with your ANGEL_API_KEY, ANGEL_CLIENT_CODE, ANGEL_PIN, ANGEL_TOTP_SECRET"
echo " - Tap Termux Widget 'Start-BNF-AI.sh' or run: bash deployment/termux/run.sh"
