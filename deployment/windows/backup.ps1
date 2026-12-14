New-Item -ItemType Directory -Force backups | Out-Null
if (Test-Path data/research.sqlite) { Copy-Item data/research.sqlite ("backups/research-" + (Get-Date -Format yyyyMMdd-HHmmss) + ".sqlite") }
