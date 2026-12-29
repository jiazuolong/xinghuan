# Run with Windows PowerShell after desktop/build.ps1. Use synthetic data only.
$ErrorActionPreference = 'Stop'
$stage = Join-Path $PSScriptRoot '..\work\buildtools\app'
$assembly = [Reflection.Assembly]::LoadFrom((Join-Path $stage 'HapiWorkbench.exe'))
$type = $assembly.GetType('ProjectMemory', $true)
[string]$root = Join-Path ([IO.Path]::GetTempPath()) ('xh-test-' + [guid]::NewGuid().ToString('N'))
$key = '["fixture","/project"]'
$value = '[{"source":"test","text":"temporary memory"}]'
$local = [Activator]::CreateInstance($type, @($root, $true, 'Local'))
$remote = [Activator]::CreateInstance($type, @($root, $false, 'Local'))
$other = [Activator]::CreateInstance($type, @($root, $false, 'Other'))
function Read-Notes($store, $project) {
    return $type.GetMethod('Exchange').Invoke($store, @($project, $null))
}
if ((Read-Notes $local $key) -ne '[]') { throw 'Not empty' }
[void]$local.Exchange($key, $value)
[void]$remote.Exchange($key, $value)
if ((Read-Notes $other $key) -ne '[]') { throw 'Profile mismatch' }
if ((Read-Notes $local 'other') -ne '[]') { throw 'Project mismatch' }
$dir = Join-Path $root 'Memory'
$files = @(Get-ChildItem -LiteralPath $dir -File)
if ($files.Count -ne 2) { throw 'Expected isolated local and remote stores' }
foreach ($file in $files) {
    if ([IO.File]::ReadAllText($file.FullName).Contains('temporary memory')) { throw 'Plaintext storage' }
}
$reopen = [Activator]::CreateInstance($type, @($root, $true, 'Local'))
if ((Read-Notes $reopen $key) -ne $value) { throw 'Reopen failed' }
$edit = $value.Replace('temporary', 'changed')
[void]$reopen.Exchange($key, $edit)
if ((Read-Notes $local $key) -ne $edit -or (Read-Notes $remote $key) -ne $value) { throw 'Edit failed' }
[void]$local.Exchange($key, '[]')
[void]$remote.Exchange($key, '[]')
if (Get-ChildItem -LiteralPath $dir) { throw 'Expected cleared stores' }
[IO.Directory]::Delete($dir)
[IO.Directory]::Delete($root)
Write-Output 'Encrypted memory, reopen, isolation, edit and removal passed.'
