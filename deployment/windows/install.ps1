$ErrorActionPreference = "Stop"
$RootDir = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $RootDir

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "[BNF-AI Windows] Node.js >= 22 is required. Install Node.js 22+ LTS first."
  exit 1
}

$NodeMajor = [int](node -p "Number(process.versions.node.split('.')[0])")
if ($NodeMajor -lt 22) {
  Write-Error "[BNF-AI Windows] Node.js >= 22 is required (detected $(node -v))."
  exit 1
}

Write-Host "[BNF-AI Windows] Installing dependencies, initializing config/data directories & preserving existing DB/secrets..."
node scripts/bnf-ops.mjs install
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "[BNF-AI Windows] Setup complete. Double-click START-BNF-AI.bat (or run deployment\windows\run.ps1) and enter keys in the UI Setup Wizard."
