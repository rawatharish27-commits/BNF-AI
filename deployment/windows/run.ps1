$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RootDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "[BNF-AI Windows] Node.js >= 22 is required."
  exit 1
}

if (Test-Path ".env") {
  Write-Host "[BNF-AI Windows] Detected existing .env override (preserved)."
} else {
  Write-Host "[BNF-AI Windows] Using automatic configuration and Setup Wizard (Settings tab) for encrypted credentials."
}

if (-not (Test-Path "node_modules")) {
  node scripts/bnf-ops.mjs install
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

if (-not $env:NODE_OPTIONS) {
  $env:NODE_OPTIONS = "--max-old-space-size=1536"
}

node scripts/bnf-ops.mjs rotate-logs | Out-Null

Write-Host "[BNF-AI Windows] Starting local read-only research terminal on http://127.0.0.1:3000 (bounded heap, auto-opening browser when services are ready)..."
node scripts/bnf-ops.mjs start --open
exit $LASTEXITCODE
