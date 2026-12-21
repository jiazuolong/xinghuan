$ErrorActionPreference = 'Stop'
$launcher = Join-Path $env:LOCALAPPDATA 'Programs\HAPI\Start-HAPI.ps1'
if (Test-Path -LiteralPath $launcher -PathType Leaf) {
    & $launcher -NoBrowser 6>$null | Out-Null
}

# Only attach to the current user's Hub on IPv4 loopback.
$listeners = @(Get-NetTCPConnection -LocalPort 3006 -State Listen -ErrorAction SilentlyContinue)
if (!$listeners.Count) { exit 2 }
if ($listeners.Count -ne 1 -or $listeners[0].LocalAddress -ne '127.0.0.1' -or
    (Get-Process -Id $listeners[0].OwningProcess).ProcessName -ne 'hapi') { exit 3 }
$state = Join-Path $env:USERPROFILE '.hapi'
$id = (Get-Content -Raw -LiteralPath "$state\hub-id.json" | ConvertFrom-Json).hubId
$health = Invoke-RestMethod -Uri 'http://127.0.0.1:3006/health' -MaximumRedirection 0 -TimeoutSec 4
if (!$id -or $health.hubId -ne $id) { exit 3 }
$key = (Get-Content -Raw -LiteralPath "$state\settings.json" | ConvertFrom-Json).cliApiToken
@{port=3006;token=$key} | ConvertTo-Json -Compress
