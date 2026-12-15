$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RootDir

Write-Host "[BNF-AI Windows] Installing dependencies & initializing SQLite workspace..."
node scripts/bnf-ops.mjs install
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "[BNF-AI Windows] Setup complete. Run START-BNF-AI.bat or deployment\windows\run.ps1."
