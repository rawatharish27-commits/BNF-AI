#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")/../.."
echo "Running one-time setup, tests, database check and dashboard startup."
exec bash deployment/termux/one-click.sh
