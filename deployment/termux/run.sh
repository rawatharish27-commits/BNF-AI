#!/data/data/com.termux/files/usr/bin/bash
set -e
source .venv/bin/activate
python -m bnf_agent.cli run "$1" --db data/research.sqlite
