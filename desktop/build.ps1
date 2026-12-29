$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-Location -LiteralPath $PSScriptRoot
$tools = [IO.Path]::GetFullPath("$PSScriptRoot\..\work\buildtools")
$stage = Join-Path $tools 'app'
New-Item -ItemType Directory -Force -Path $stage, '..\outputs' | Out-Null

function Get-VerifiedArchive($url, $file, $sha) {
    if (!(Test-Path -LiteralPath $file)) {
        Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing
    }
    if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $sha) {
        throw "Unexpected SHA256 for $file"
    }
}
Get-VerifiedArchive 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg' `
    "$tools\webview2.zip" 'ce932a5fc2e49a050839434eec3d31f8ff0b7cb8e2ffcc79cb541b256f4b1f2b'
Get-VerifiedArchive 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis%402.0.4/nsis-bundle-3.13.tar.gz' `
    "$tools\nsis.tar.gz" 'c18e9ad9684cf4c5bbd7b768cbf1b056d40771d7bd9ae1b513346452decf89d2'
$sdk = "$tools\webview2"
$env:NSISDIR = "$tools\nsis\nsis-bundle\windows"
if (!(Test-Path -LiteralPath "$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll")) {
    Expand-Archive -LiteralPath "$tools\webview2.zip" -DestinationPath $sdk -Force
}
if (!(Test-Path -LiteralPath "$env:NSISDIR\makensis.exe")) {
    New-Item -ItemType Directory -Path "$tools\nsis" -Force | Out-Null
    tar.exe -xzf "$tools\nsis.tar.gz" -C "$tools\nsis"
    if ($LASTEXITCODE) { throw 'NSIS extraction failed' }
}
$core = 'Microsoft.Web.WebView2.Core.dll'
$forms = 'Microsoft.Web.WebView2.WinForms.dll'
Copy-Item -LiteralPath "$sdk\lib\net462\$core","$sdk\lib\net462\$forms",`
    "$sdk\runtimes\win-x64\native\WebView2Loader.dll","$sdk\LICENSE.txt","$sdk\NOTICE.txt",`
    'Connect-Local.ps1','anygent.py' -Destination $stage -Force
Copy-Item -LiteralPath "$env:NSISDIR\COPYING" -Destination "$stage\NSIS-LICENSE.txt" -Force
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
New-Item -ItemType Directory -Force -Path "$stage\Background" | Out-Null
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ "/out:$stage\Background\git.exe" BackgroundGit.cs
if ($LASTEXITCODE) { throw 'Background Git launcher compilation failed' }
New-Item -ItemType Directory -Force -Path "$stage\Antigravity" | Out-Null
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /reference:System.Web.Extensions.dll "/out:$stage\Antigravity\agy.exe" Antigravity.cs
if ($LASTEXITCODE) { throw 'Antigravity launcher compilation failed' }
& $csc /nologo /target:winexe /platform:x64 /codepage:65001 /optimize+ /win32icon:Workbench.ico `
    /win32manifest:app.manifest "/out:$stage\HapiWorkbench.exe" /reference:Microsoft.VisualBasic.dll `
    /reference:System.Web.Extensions.dll /reference:System.Security.dll "/reference:$stage\$core" "/reference:$stage\$forms" `
    /resource:Workbench.ico,Workbench.ico /resource:WorkbenchDark.ico,WorkbenchDark.ico `
    /resource:logo.svg,logo.svg /resource:Workbench.css,Workbench.css `
    /resource:TaskClient.js,TaskClient.js /resource:Chat.js,Chat.js /resource:ChatImages.js,ChatImages.js `
    /resource:Handoff.js,Handoff.js /resource:ProjectMemory.js,ProjectMemory.js `
    /resource:SessionSwitch.js,SessionSwitch.js /resource:SidebarProjects.js,SidebarProjects.js /resource:Workbench.js,Workbench.js `
    Program.cs WindowFrame.cs Connection.cs ConnectionNotice.cs LocalListener.cs Workspace.cs ProjectFolder.cs SidebarProjects.cs ProjectMemory.cs HistoryImport.cs
if ($LASTEXITCODE) { throw 'Compilation failed' }
& "$env:NSISDIR\makensis.exe" /V2 /INPUTCHARSET UTF8 Setup.nsi
if ($LASTEXITCODE) { throw 'Packaging failed' }
Get-FileHash -LiteralPath '..\outputs\Xinghuan-Setup-x64.exe' -Algorithm SHA256
