# Run with Windows PowerShell after desktop/build.ps1. No live HAPI data is used.
$ErrorActionPreference = 'Stop'
$stage = Join-Path $PSScriptRoot '..\work\buildtools\app'
[void][Reflection.Assembly]::LoadFrom((Join-Path $stage 'HapiWorkbench.exe'))
foreach ($address in @([Net.IPAddress]::Loopback, [Net.IPAddress]::Any)) {
    $listener = [Net.Sockets.TcpListener]::new($address, 0)
    try {
        $listener.Start()
        $port = $listener.LocalEndpoint.Port
        $expected = if ($address -eq [Net.IPAddress]::Loopback) { $PID } else { -1 }
        if ([LocalListener]::Owner($port) -ne $expected) { throw 'Incorrect listener owner' }
    } finally {
        $listener.Stop()
    }
    if ([LocalListener]::Owner($port) -ne 0) { throw 'Closed listener still reported' }
}

$git = (Get-Command git.exe -CommandType Application | Select-Object -First 1).Source
$launcher = Join-Path $stage 'Background\git.exe'
function Invoke-GitTest($file, $arguments) {
    $start = [Diagnostics.ProcessStartInfo]::new($file, $arguments)
    $start.WorkingDirectory = $PSScriptRoot
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.EnvironmentVariables['XINGHUAN_GIT'] = $git
    $start.RedirectStandardInput = $start.RedirectStandardOutput = $start.RedirectStandardError = $true
    $process = [Diagnostics.Process]::Start($start)
    try {
        if ($arguments -eq 'hash-object --stdin') { $process.StandardInput.Write('sample') }
        $process.StandardInput.Close()
        $output = $process.StandardOutput.ReadToEndAsync()
        $errors = $process.StandardError.ReadToEndAsync()
        if (!$process.WaitForExit(5000)) { throw 'Git timed out' }
        return @($process.ExitCode, $output.Result, $errors.Result)
    } finally {
        $process.Dispose()
    }
}
foreach ($arguments in @('rev-parse --is-inside-work-tree', 'hash-object --stdin',
    '-c "test.message=text with spaces & #" config test.message', 'rev-parse --verify refs/invalid/missing')) {
    $direct = Invoke-GitTest $git $arguments
    $wrapped = Invoke-GitTest $launcher $arguments
    if ($direct[0] -ne $wrapped[0] -or $direct[1] -cne $wrapped[1] -or $direct[2] -cne $wrapped[2]) {
        throw "Git result changed for $arguments"
    }
}
# Load only the formatter from the shipped script. Do not start or stop a live runner.
$scriptPath = Join-Path $stage 'Connect-Local.ps1'
$tree = [System.Management.Automation.Language.Parser]::ParseFile($scriptPath, [ref]$null, [ref]$null)
$formatter = $tree.Find({
    param($node)
    $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Get-RunnerLaunchArguments'
}, $false)
. ([scriptblock]::Create($formatter.Extent.Text))
$flags = Get-RunnerLaunchArguments @('runner', 'start-sync', '--workspace-root=D:\Demo', '--workspace-root=D:\With Space\')
$line = 'hapi.exe ' + ($flags -join ' ')
if ($line -cnotmatch '\srunner\s+start-sync(?:\s|$)') { throw 'HAPI cannot identify this runner' }
if ($line -cne 'hapi.exe runner start-sync --workspace-root=D:\Demo "--workspace-root=D:\With Space\\"') {
    throw 'Incorrect Windows workspace argument quoting'
}
'Loopback listener ownership, Git process and runner command checks passed.'
