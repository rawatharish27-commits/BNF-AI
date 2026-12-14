#!/data/data/com.termux/files/usr/bin/bash
mkdir -p backups
[ -f data/research.sqlite ] && cp data/research.sqlite "backups/research-$(date +%Y%m%d-%H%M%S).sqlite"
