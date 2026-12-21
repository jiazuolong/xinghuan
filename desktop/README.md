# 构建 Windows 客户端

在 Windows x64 上安装 .NET Framework 4.8 和 [WebView2 Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。在仓库根目录运行以下 PowerShell 命令。

```powershell
powershell.exe -NoProfile -File .\desktop\build.ps1
```

脚本下载固定版本的 WebView2 SDK 和 NSIS，校验 SHA-256 后使用系统的 C# 编译器打包。安装包生成在 `outputs\HAPI-Workbench-Setup-x64.exe`。安装前请关闭旧窗口。安装程序使用当前用户的目录，不会安装后端服务或写入登录凭据。

## 本机

默认连接 `http://127.0.0.1:3006`。客户端检查监听进程及 Hub 身份，使用当前用户的 `.hapi` 配置。请将 Hub 绑定到 IPv4 回环地址并启动 Runner。若电脑上已有 `%LOCALAPPDATA%\Programs\HAPI\Start-HAPI.ps1`，客户端会先运行该脚本并传入 `-NoBrowser` 来启动或检查服务。脚本需要支持此选项且启动失败时要报错。

## 可选的远程工作台

远程连接依赖用户自己的 SSH 设置。将一份可信的 PowerShell 连接脚本放入 `%LOCALAPPDATA%\HapiWorkbench\Profiles`。此目录只有一个 `.ps1` 文件时，程序会用其文件名作为第二个标签。重启客户端后点击标签才会运行该脚本。脚本以当前用户身份执行，请勿放入来源不明的文件。

脚本需验证 SSH 主机和 Hub 身份，建立仅监听 `127.0.0.1` 的转发，成功后向标准输出写一行紧凑 JSON。字段 `port` 为本地端口号，`token` 为运行时获取的 HAPI 访问令牌。失败时以非零状态退出。避免将令牌写入脚本、日志、命令行参数或仓库。

客户端使用两个独立的 WebView2 InPrivate 配置，按 HAPI 的启动方式将令牌放在工作台地址的片段中。关闭窗口后再次启动时会重新连接，本次窗口中的未发送内容和界面偏好可能丢失。卸载保留用户的连接脚本、HAPI 服务和工作数据。

## 验收

- 分别从桌面和开始菜单打开，确认只有一个程序窗口。点 **＋** 检查默认代理，再返回会话列表。
- 测试 **重新连接**，确认本机会话仍可访问。若配置了服务器，验证远程服务不可用时可以切回本机。
- 按[工作台验收步骤](../docs/checklist.md)检查实际执行机器、文件读写和审批。
