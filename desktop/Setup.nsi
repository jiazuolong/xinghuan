Unicode true
!include MUI2.nsh
!include x64.nsh
!define APP "HAPI Workbench"
!define STAGE "..\work\buildtools\app"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\HapiWorkbench"
Name "${APP}"
OutFile "..\outputs\HAPI-Workbench-Setup-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\HapiWorkbench"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "1.0.0.0"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "FileDescription" "${APP} 安装程序"
VIAddVersionKey "FileVersion" "1.0.0"
VIAddVersionKey "LegalCopyright" "HAPI Workbench contributors"
!define MUI_ICON "Workbench.ico"
!define MUI_UNICON "Workbench.ico"
!define MUI_WELCOMEPAGE_TITLE "安装 HAPI Workbench"
!define MUI_WELCOMEPAGE_TEXT "在独立窗口里管理 HAPI 会话。安装程序将为当前用户创建桌面和开始菜单快捷方式。$\r$\n$\r$\n本客户端使用电脑上已有的 HAPI、Codex 和 Microsoft Edge WebView2 运行时。请先关闭正在运行的 HAPI Workbench 窗口。"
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
    File "${STAGE}\Microsoft.Web.WebView2.Core.dll"
    File "${STAGE}\Microsoft.Web.WebView2.WinForms.dll"
    File "${STAGE}\WebView2Loader.dll"
    File "${STAGE}\Connect-Local.ps1"
    File "${STAGE}\LICENSE.txt"
    File "${STAGE}\NOTICE.txt"
    File "${STAGE}\NSIS-LICENSE.txt"
    WriteUninstaller "$INSTDIR\Uninstall.exe"
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\HapiWorkbench.exe"
    CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\HapiWorkbench.exe"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${APP}"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\HapiWorkbench.exe"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "1.0.0"
    WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
    WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
SectionEnd

Section "Uninstall"
    SetShellVarContext current
    Delete "$DESKTOP\${APP}.lnk"
    Delete "$SMPROGRAMS\${APP}.lnk"
    Delete "$INSTDIR\HapiWorkbench.exe"
    Delete "$INSTDIR\Microsoft.Web.WebView2.Core.dll"
    Delete "$INSTDIR\Microsoft.Web.WebView2.WinForms.dll"
    Delete "$INSTDIR\WebView2Loader.dll"
    Delete "$INSTDIR\Connect-Local.ps1"
    Delete "$INSTDIR\LICENSE.txt"
    Delete "$INSTDIR\NOTICE.txt"
    Delete "$INSTDIR\NSIS-LICENSE.txt"
    Delete "$INSTDIR\Uninstall.exe"
    RMDir "$INSTDIR"
    DeleteRegKey HKCU "${UNINSTALL}"
SectionEnd
