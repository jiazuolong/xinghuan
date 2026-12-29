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

[void][Reflection.Assembly]::LoadFrom((Join-Path $PSScriptRoot 'HapiWorkbench.exe'))
$owner = [LocalListener]::Owner($port)
if ($owner -lt 0 -or ($owner -and (Get-Process -Id $owner).Path -ne $hapi)) { exit 3 }
if (!$owner) {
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
    if ([LocalListener]::Owner($port) -ne $hub.Id) { exit 3 }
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
function Get-WorkbenchRunner($state) {
    if (!$state) { return }
    # Windows PowerShell decodes application/json without a charset as Latin-1.
    $response = Invoke-WebRequest "$url/api/machines" -UseBasicParsing -Headers $headers -MaximumRedirection 0 -TimeoutSec 4
    $machines = ([Text.Encoding]::UTF8.GetString($response.RawContentStream.ToArray()) | ConvertFrom-Json).machines
    $machines | Where-Object {
        $_.active -and $_.id -eq $state.startedWithMachineId -and $_.metadata.happyHomeDir -eq $env:HAPI_HOME -and
        $_.runnerState.pid -eq $state.pid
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

# HAPI matches runner and start-sync as whitespace-delimited words in the
# Windows command line. Quoting either makes Claude spawn a second runner.
function Get-RunnerLaunchArguments([string[]]$words) {
    foreach ($word in $words) {
        if ($word -match '\s') { '"' + ($word -replace '\\$', '\\') + '"' }
        else { $word }
    }
}

$state = Get-LocalRunnerState
$expected = @('runner', 'start-sync') + @(foreach ($path in $roots) { '--workspace-root=' + $path })
# Parsed argv loses quotes, so also check the form HAPI sees before reuse.
$line = if ($state) {
    (Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($state.pid)" -Property CommandLine).CommandLine
}
$agy = (Get-Command agy.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
$agentUpdated = $state -and $agy -and (Get-Process -Id $state.pid).StartTime -lt (Get-Item -LiteralPath "$PSScriptRoot\Antigravity\agy.exe").LastWriteTime
if (!$state -or $agentUpdated -or $line -cnotmatch '\srunner\s+start-sync(?:\s|$)' -or ($state.startedWithArgv -join '|') -ne ($expected -join '|')) {
    if ($state) {
        $runner = Get-Process -Id $state.pid
        if ($state.httpPort -eq $port -or [LocalListener]::Owner($state.httpPort) -ne $runner.Id -or
            !(Get-WorkbenchRunner $state) -or $runner.HasExited) { exit 3 }
        $stop = Invoke-RestMethod "http://127.0.0.1:$($state.httpPort)/stop" -Method Post -Body '{}' `
            -ContentType 'application/json' -MaximumRedirection 0 -TimeoutSec 4
        if ($stop.status -ne 'stopping' -or !$runner.WaitForExit(6000)) { throw 'Runner did not stop' }
    }
    # Only the dedicated Runner and its children use the windowless Git entry point.
    $env:XINGHUAN_GIT = (Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if ($env:XINGHUAN_GIT) { $env:Path = "$PSScriptRoot\Background;$env:Path" }
    if ($agy) {
        $env:XINGHUAN_AGY = $agy
        $env:Path = "$PSScriptRoot\Antigravity;$env:Path"
    }
    $flags = Get-RunnerLaunchArguments $expected
    $launched = Start-Process -FilePath $hapi -ArgumentList $flags -PassThru `
        -WorkingDirectory $workspace -WindowStyle Hidden `
        -RedirectStandardOutput "$logs\runner.log" -RedirectStandardError "$logs\runner-error.log"
}
for ($i = 0; $i -lt 200; $i++) {
    if ($launched -and $launched.HasExited) { throw 'Runner exited during startup' }
    $machine = Get-WorkbenchRunner (Get-LocalRunnerState)
    if ($machine -and ($machine.metadata.workspaceRoots -join '|') -eq ($roots -join '|')) {
        if ($project -and !$covered) {
            [IO.File]::AppendAllText($folders, $project + [Environment]::NewLine)
        }
        @{port=$port;token=$key;machineId=$machine.id;roots=$roots} | ConvertTo-Json -Compress
        return
    }
    Start-Sleep -Milliseconds 200
}
throw 'Dedicated Runner is not ready'
