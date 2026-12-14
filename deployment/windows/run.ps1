$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $Root

$Python = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    throw "Run deployment/windows/install.ps1 first to create the local environment."
}

$Port = if ($env:BNF_PORT) { $env:BNF_PORT } else { "8765" }
Write-Output "Starting the local BNF dashboard at http://127.0.0.1:$Port"
Write-Output "Use the dashboard's Start all services button after local settings are saved."
Write-Output "Market-data only; broker order execution is disabled."
& $Python -m uvicorn bnf_agent.api:app --host 127.0.0.1 --port $Port
