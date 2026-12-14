#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SHORTCUTS="$HOME/.shortcuts"
mkdir -p "$SHORTCUTS"
cat > "$SHORTCUTS/BNF Agent.sh" <<'EOF'
#!/data/data/com.termux/files/usr/bin/bash
ROOT="$HOME/BNF_AGENT/BNF_AGENT_FINAL"
if [ ! -f "$ROOT/ONE-CLICK.sh" ]; then
  termux-toast "BNF Agent folder not found"
  exit 1
fi
cd "$ROOT"
bash ONE-CLICK.sh
EOF
chmod 700 "$SHORTCUTS/BNF Agent.sh"
echo "Termux:Widget shortcut installed at: $SHORTCUTS/BNF Agent.sh"
echo "Install/open the Termux:Widget add-on and add its widget to your home screen."
