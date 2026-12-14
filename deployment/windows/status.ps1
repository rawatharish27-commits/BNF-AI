if (Test-Path data/research.sqlite) { Write-Output "Database present" } else { Write-Output "Database not created yet" }
python -m bnf_agent.cli report --db data/research.sqlite
