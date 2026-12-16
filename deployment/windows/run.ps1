$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RootDir

if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[BNF-AI Windows] Created .env from .env.example. Add your Angel One API keys inside .env for automatic SmartAPI login."
}

if (-not (Test-Path "node_modules")) {
  node scripts/bnf-ops.mjs install
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host "[BNF-AI Windows] Starting local read-only research terminal on http://127.0.0.1:3000 (auto-opening browser & connecting .env)..."
node scripts/bnf-ops.mjs start --open
exit $LASTEXITCODE
