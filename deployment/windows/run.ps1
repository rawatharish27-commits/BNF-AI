$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RootDir

if (-not (Test-Path "node_modules")) {
  node scripts/bnf-ops.mjs install
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host "[BNF-AI Windows] Starting local read-only research terminal on http://127.0.0.1:3000 ..."
node scripts/bnf-ops.mjs start
exit $LASTEXITCODE
