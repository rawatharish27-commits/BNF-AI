#!/data/data/com.termux/files/usr/bin/bash
set -Eeuo pipefail
cd "$(dirname "$0")"
exec bash deployment/termux/one-click.sh "$@"
