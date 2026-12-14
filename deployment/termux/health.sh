#!/data/data/com.termux/files/usr/bin/bash
source .venv/bin/activate
python -m bnf_agent.cli report --db data/research.sqlite
