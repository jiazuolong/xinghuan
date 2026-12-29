Unicode true
!include MUI2.nsh
!include x64.nsh
!define APP "星环"
!define STAGE "..\work\buildtools\app"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\HapiWorkbench"
Name "${APP}"
OutFile "..\outputs\Xinghuan-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\HapiWorkbench"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "1.15.3.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} 安装程序"
VIAddVersionKey "FileVersion" "1.15.3"
VIAddVersionKey "LegalCopyright" "星环 contributors"
!define MUI_ICON "Workbench.ico"
!define MUI_UNICON "Workbench.ico"
!define MUI_WELCOMEPAGE_TITLE "安装星环"
!define MUI_WELCOMEPAGE_TEXT "本机工作台使用独立的 HAPI 和 Codex 数据目录。旧会话保留在原应用中。安装程序会创建桌面和开始菜单快捷方式。$\r$\n$\r$\n需要本机已有的 HAPI、Codex CLI 和 WebView2。首次使用请为独立目录配置登录。更新前请先关闭工作台窗口。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\HapiWorkbench.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
    ${IfNot} ${RunningX64}
        MessageBox MB_OK "请在 64 位 Windows 上安装。"
        Abort
    ${EndIf}
FunctionEnd

Section
    SetShellVarContext current
    SetOutPath "$INSTDIR"
    File "${STAGE}\HapiWorkbench.exe"
    File "WorkbenchDesktop.ico"
    File "${STAGE}\Microsoft.Web.WebView2.Core.dll"
    File "${STAGE}\Microsoft.Web.WebView2.WinForms.dll"
    File "${STAGE}\WebView2Loader.dll"
    File "${STAGE}\Connect-Local.ps1"
    File "${STAGE}\anygent.py"
    File "${STAGE}\LICENSE.txt"
    File "${STAGE}\NOTICE.txt"
    File "${STAGE}\NSIS-LICENSE.txt"
    SetOutPath "$INSTDIR\Background"
    File "${STAGE}\Background\git.exe"
    SetOutPath "$INSTDIR\Antigravity"
    ; Existing sessions keep their launcher mapped after the window closes.
    Delete "$INSTDIR\Antigravity\agy.old"
    Rename "$INSTDIR\Antigravity\agy.exe" "$INSTDIR\Antigravity\agy.old"
    File "${STAGE}\Antigravity\agy.exe"
    Delete "$INSTDIR\Antigravity\agy.old"
    SetOutPath "$INSTDIR"
    WriteUninstaller "$INSTDIR\Uninstall.exe"
    Delete "$DESKTOP\HAPI Workbench.lnk"
    Delete "$SMPROGRAMS\HAPI Workbench.lnk"
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\HapiWorkbench.exe" "" "$INSTDIR\WorkbenchDesktop.ico" 0
    CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\HapiWorkbench.exe"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${APP}"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\HapiWorkbench.exe"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "1.15.3"
    WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
SectionEnd

Section "Uninstall"
    SetShellVarContext current
    Delete "$DESKTOP\${APP}.lnk"
    Delete "$SMPROGRAMS\${APP}.lnk"
    Delete "$INSTDIR\HapiWorkbench.exe"
    Delete "$INSTDIR\WorkbenchDesktop.ico"
    Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
    Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
    Delete "$INSTDIR\WebView2Loader.dll"
    Delete "$INSTDIR\Connect-Local.ps1"
    Delete "$INSTDIR\anygent.py"
    Delete "$INSTDIR\LICENSE.txt"
    Delete "$INSTDIR\NOTICE.txt"
    Delete "$INSTDIR\NSIS-LICENSE.txt"
    Delete "$INSTDIR\Background\git.exe"
    RMDir "$INSTDIR\Background"
    Delete "$INSTDIR\Antigravity\agy.exe"
    Delete "$INSTDIR\Antigravity\agy.old"
    RMDir "$INSTDIR\Antigravity"
    Delete "$INSTDIR\Uninstall.exe"
    RMDir "$INSTDIR"
    DeleteRegKey HKCU "${UNINSTALL}"
SectionEnd
