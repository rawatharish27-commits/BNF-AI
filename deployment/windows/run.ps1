$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Set-Location $Root

$Port = 8765
if ($env:BNF_PORT) {
    if ($env:BNF_PORT -notmatch '^\d{1,5}$' -or [int]$env:BNF_PORT -lt 1 -or [int]$env:BNF_PORT -gt 65535) {
        throw "BNF_PORT must be a valid TCP port between 1 and 65535."
    }
    $Port = [int]$env:BNF_PORT
}
$BaseUrl = "http://127.0.0.1:$Port"
$Python = Join-Path $Root ".venv\Scripts\python.exe"
$Venv = Join-Path $Root ".venv"

if (-not (Test-Path $Python)) {
    $PyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($PyLauncher) {
        & py -3 -m venv $Venv
    } else {
        $PythonCommand = Get-Command python -ErrorAction SilentlyContinue
        if (-not $PythonCommand) {
            throw "Python 3 is required. Install Python 3.10+ and enable the py launcher, then run this file again."
        }
        & python -m venv $Venv
    }
    if ($LASTEXITCODE -ne 0) {
        throw "Could not create the project's Python environment."
    }
}

Write-Host "Preparing BNF Agent dependencies..."
& $Python -m pip install --disable-pip-version-check -e ".[api]"
if ($LASTEXITCODE -ne 0) {
    throw "Dependency setup failed. Check your internet connection and Python installation."
}

$CredentialsFile = Join-Path $Root "credentials.env"
$DotEnvFile = Join-Path $Root ".env"
$ExampleFile = Join-Path $Root "credentials.env.example"
if (-not (Test-Path $CredentialsFile) -and -not (Test-Path $DotEnvFile) -and (Test-Path $ExampleFile)) {
    Copy-Item $ExampleFile $CredentialsFile
    Write-Host "Created credentials.env from the template. Fill it in locally before connecting Angel One."
}

$Logs = Join-Path $Root "logs"
New-Item -ItemType Directory -Force $Logs | Out-Null
$ApiOut = Join-Path $Logs "api.stdout.log"
$ApiError = Join-Path $Logs "api.stderr.log"
$ApiProcess = $null

try {
    $Health = Invoke-RestMethod -Uri "$BaseUrl/health" -TimeoutSec 3
} catch {
    $Health = $null
}

if ($null -eq $Health -or $Health.status -ne "ok") {
    Write-Host "Starting the local dashboard API..."
    $ApiProcess = Start-Process -FilePath $Python `
        -ArgumentList @("-m", "uvicorn", "bnf_agent.api:app", "--host", "127.0.0.1", "--port", "$Port") `
        -WorkingDirectory $Root `
        -RedirectStandardOutput $ApiOut `
        -RedirectStandardError $ApiError `
        -WindowStyle Hidden `
        -PassThru

    $Deadline = (Get-Date).AddSeconds(60)
    do {
        Start-Sleep -Seconds 2
        try {
            $Health = Invoke-RestMethod -Uri "$BaseUrl/health" -TimeoutSec 3
        } catch {
            $Health = $null
        }
        if ($null -ne $Health -and $Health.status -eq "ok") {
            break
        }
    } while ((Get-Date) -lt $Deadline -and -not $ApiProcess.HasExited)

    if ($null -eq $Health -or $Health.status -ne "ok") {
        throw "Dashboard API did not start. Inspect logs\api.stderr.log and logs\api.stdout.log."
    }
}

Write-Host "Dashboard ready: $BaseUrl"
Start-Process $BaseUrl

try {
    $Connection = Invoke-RestMethod -Uri "$BaseUrl/connection" -TimeoutSec 5
} catch {
    throw "Could not read local connection settings from $BaseUrl/connection."
}

if (-not $Connection.credentials_configured) {
    Write-Warning "Angel One credentials are not configured. Fill credentials.env (or .env), then use Settings > Connect & start all."
    exit 0
}

if ($Connection.worker_running) {
    Write-Host "The Angel One feed worker is already running."
    exit 0
}

$ActiveSetupStates = @("PREPARING", "AUTHENTICATING", "SYNCING_INSTRUMENTS", "VERIFYING", "STARTING_LIVE")
$RequestStarted = [DateTimeOffset]::UtcNow
if ($Connection.state -notin $ActiveSetupStates) {
    Write-Host "Starting Angel One verification, market-data feed, and research services..."
    try {
        Invoke-RestMethod -Uri "$BaseUrl/services/start" `
            -Method Post `
            -Headers @{ Origin = $BaseUrl } `
            -ContentType "application/json" `
            -Body "{}" | Out-Null
    } catch {
        throw "Could not start services through the dashboard API: $($_.Exception.Message)"
    }
} else {
    Write-Host "An Angel One setup is already in progress; waiting for it to finish..."
}

$Deadline = (Get-Date).AddMinutes(4)
$Started = $false
do {
    Start-Sleep -Seconds 3
    try {
        $Connection = Invoke-RestMethod -Uri "$BaseUrl/connection" -TimeoutSec 5
    } catch {
        continue
    }

    if ($Connection.state -eq "CONNECTION_FAILED") {
        $Details = @($Connection.message, $Connection.error)
        if ($Connection.diagnostics) {
            $Details += ($Connection.diagnostics | ConvertTo-Json -Compress)
        }
        throw "Angel One setup failed: $(($Details | Where-Object { $_ }) -join ' | ')"
    }

    $ConnectionUpdated = [DateTimeOffset]::MinValue
    $ConnectionIsFresh = [DateTimeOffset]::TryParse([string]$Connection.updated_at, [ref]$ConnectionUpdated) `
        -and $ConnectionUpdated -ge $RequestStarted.AddSeconds(-2)
    if ($ConnectionIsFresh -and $Connection.state -eq "LIVE_STARTED") {
        try {
            $Stream = Invoke-RestMethod -Uri "$BaseUrl/stream" -TimeoutSec 5
        } catch {
            continue
        }
        $StreamUpdated = [DateTimeOffset]::MinValue
        $StreamIsFresh = [DateTimeOffset]::TryParse([string]$Stream.updated_at, [ref]$StreamUpdated) `
            -and $StreamUpdated -ge $RequestStarted.AddSeconds(-2)
        if ($StreamIsFresh -and $Stream.state -eq "CONNECTED") {
            $Started = $true
            break
        }
        if ($StreamIsFresh -and $Stream.state -in @("ERROR", "CONTROL_ERROR", "PACKET_ERROR")) {
            throw "Angel One feed failed ($($Stream.state)): $($Stream.error) $($Stream.message)"
        }
    }
} while ((Get-Date) -lt $Deadline)

if (-not $Started) {
    throw "Services did not reach CONNECTED within four minutes. Check the dashboard Feed details and logs\smartapi-live.log."
}

Write-Host "All services started. Angel One WebSocket is connected."
Write-Host "The dashboard is open at $BaseUrl"
