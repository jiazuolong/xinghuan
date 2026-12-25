$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Join-Path $env:LOCALAPPDATA 'HapiWorkbench\Local'
$hapi = Join-Path $env:LOCALAPPDATA 'Programs\HAPI\hapi.exe'
$codex = Join-Path $env:APPDATA 'npm\node_modules\@openai\codex\node_modules\@openai\codex-win32-x64\vendor\x86_64-pc-windows-msvc\bin\codex.exe'
$workspace = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'HAPI-Try'
$project = $env:XINGHUAN_PROJECT
$env:XINGHUAN_PROJECT = $null
$port = 3007
$url = "http://127.0.0.1:$port"
if (!(Test-Path -LiteralPath $hapi -PathType Leaf) -or !(Test-Path -LiteralPath $codex -PathType Leaf)) { exit 2 }

# Process scope only. Neither a parent Codex session nor a global Hub owns this Runner.
Get-ChildItem Env: | Where-Object { $_.Name -match '^(CODEX_|HAPI_|DB_PATH$|CLI_API_TOKEN$)' } |
    ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process') }
$env:CODEX_HOME = Join-Path $root 'Codex'
$env:HAPI_HOME = Join-Path $root 'Hub'
$env:HAPI_CODEX_APP_SERVER_BIN = $codex
$env:HAPI_CODEX_COMMAND = $codex
$env:HAPI_API_URL = $env:HAPI_PUBLIC_URL = $url
$env:HAPI_IOS_PUSH = $env:HAPI_ANDROID_PUSH = 'off'
$env:Path = "$(Split-Path $codex);$env:ProgramFiles\nodejs;$env:Path"
$logs = Join-Path $env:HAPI_HOME 'logs'
foreach ($folder in @((Split-Path $root), $root, $env:CODEX_HOME, $env:HAPI_HOME, $logs)) {
    if ($folder -eq $root -and !(Test-Path -LiteralPath $root)) {
        $acl = [Security.AccessControl.DirectorySecurity]::new()
        $acl.SetAccessRuleProtection($true, $false)
        foreach ($sid in @([Security.Principal.WindowsIdentity]::GetCurrent().User, [Security.Principal.SecurityIdentifier]::new('S-1-5-18'))) {
            $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
                $sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))
        }
        [IO.Directory]::CreateDirectory($root, $acl) | Out-Null
    }
    $info = [IO.Directory]::CreateDirectory($folder)
    if ($info.Attributes -band [IO.FileAttributes]::ReparsePoint) { exit 3 }
}
[IO.Directory]::CreateDirectory($workspace) | Out-Null
$config = Join-Path $env:CODEX_HOME 'config.toml'
if (!(Test-Path -LiteralPath $config)) {
    [IO.File]::WriteAllText($config, "[windows]`nsandbox = `"mxc`"`n")
}
$settings = Join-Path $env:HAPI_HOME 'settings.json'
if (!(Test-Path -LiteralPath $settings)) {
    [IO.File]::WriteAllText($settings, '{"peerSpawnDefaults":{"agent":"codex","permissionMode":"default"}}')
}
# Adding a project can replace the Runner. It needs the same agent environment as startup.
$login = Join-Path $root 'Sync-Login.ps1'
if (Test-Path -LiteralPath $login -PathType Leaf) {
    try { & $login 6>$null | Out-Null } catch { exit 4 }
}

function Get-WorkbenchHubPid {
    $tcp = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    if (!$tcp.Count) { return }
    if ($tcp.Count -ne 1 -or $tcp[0].LocalAddress -ne '127.0.0.1' -or
        (Get-Process -Id $tcp[0].OwningProcess).Path -ne $hapi) { exit 3 }
    return $tcp[0].OwningProcess
}

if (!(Get-WorkbenchHubPid)) {
    $hub = Start-Process -FilePath $hapi -ArgumentList "hub --no-relay --host 127.0.0.1 --port $port" `
        -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput "$logs\hub.log" -RedirectStandardError "$logs\hub-error.log"
    for ($i = 0; $i -lt 40; $i++) {
        if ($hub.HasExited) { throw 'Hub startup failed' }
        try {
            $null = Invoke-RestMethod "$url/health" -MaximumRedirection 0 -TimeoutSec 2
            break
        } catch { Start-Sleep -Milliseconds 300 }
    }
    if ((Get-WorkbenchHubPid) -ne $hub.Id) { exit 3 }
}
$health = Invoke-RestMethod "$url/health" -MaximumRedirection 0 -TimeoutSec 4
$id = (Get-Content -LiteralPath "$env:HAPI_HOME\hub-id.json" -Raw | ConvertFrom-Json).hubId
if (!$id -or $health.hubId -ne $id) { exit 3 }
$key = (Get-Content -LiteralPath $settings -Raw | ConvertFrom-Json).cliApiToken
$auth = Invoke-RestMethod "$url/api/auth" -Method Post -ContentType 'application/json' `
    -Body (@{accessToken=$key} | ConvertTo-Json) -MaximumRedirection 0 -TimeoutSec 4
$headers = @{Authorization="Bearer $($auth.token)"}
function Get-LocalRunnerState {
    # The Hub can briefly report a stale online machine after a restart.
    $file = Join-Path $env:HAPI_HOME 'runner.state.json'
    if (!(Test-Path -LiteralPath $file)) { return }
    $state = Get-Content -Raw -Encoding UTF8 -LiteralPath $file | ConvertFrom-Json
    if (!$state.pid -or $state.startedWithApiUrl -ne $url) { return }
    $process = Get-Process -Id $state.pid -ErrorAction SilentlyContinue
    if ($process.Path -eq $hapi) { return $state }
}
function Get-WorkbenchRunner {
    $state = Get-LocalRunnerState
    if (!$state) { return }
    # Windows PowerShell decodes application/json without a charset as Latin-1.
    $response = Invoke-WebRequest "$url/api/machines" -UseBasicParsing -Headers $headers -MaximumRedirection 0 -TimeoutSec 4
    $machines = ([Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json).machines
    $machines | Where-Object {
        $_.active -and $_.id -eq $state.startedWithMachineId -and $_.metadata.happyHomeDir -eq $env:HAPI_HOME -and
        $_.runnerState.pid -eq $state.pid -and ($_.metadata.workspaceRoots -join '|') -eq ($roots -join '|')
    }
}
# Only the native picker adds local folders. Keep the import directory first.
$folders = Join-Path $root 'Projects.txt'
$roots = @($workspace)
if (Test-Path -LiteralPath $folders) {
    foreach ($path in [IO.File]::ReadAllLines($folders)) {
        if ($path -and $path -notmatch '"' -and $roots -notcontains $path -and [IO.Directory]::Exists($path)) {
            $roots += $path
        }
    }
}
if ($project) {
    if ($project -match '["\r\n]' -or ![IO.Directory]::Exists($project)) { throw 'Invalid project folder' }
    $project = [IO.Path]::GetFullPath($project)
    $covered = $roots | Where-Object {
        $_ -eq $project -or $project.StartsWith($_.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)
    }
    if (!$covered) { $roots += $project }
}

# HAPI reads workspace roots at startup. Its runner start command replaces
# only this dedicated runner, keeping the Hub and detached sessions alive.
$state = Get-LocalRunnerState
$expected = @('runner', 'start-sync') + @(foreach ($path in $roots) { '--workspace-root'; $path })
if (!$state -or ($state.startedWithArgv -join '|') -ne ($expected -join '|')) {
    $flags = foreach ($path in $roots) { '--workspace-root "' + ($path -replace '\\$', '\.') + '"' }
    Start-Process -FilePath $hapi -ArgumentList ('runner start ' + ($flags -join ' ')) `
        -WorkingDirectory $workspace -WindowStyle Hidden `
        -RedirectStandardOutput "$logs\runner.log" -RedirectStandardError "$logs\runner-error.log"
}
# The launcher can time out before its detached runner finishes restoring
# sessions. Wait for the verified runner and its actual workspace list.
for ($i = 0; $i -lt 80; $i++) {
    $machine = Get-WorkbenchRunner
    if ($machine) {
        if ($project -and !$covered) {
            [IO.File]::AppendAllText($folders, $project + [Environment]::NewLine)
        }
        @{port=$port;token=$key;machineId=$machine.id;roots=$roots} | ConvertTo-Json -Compress
        return
    }
    Start-Sleep -Milliseconds 500
}
throw 'Dedicated Runner is not ready'
