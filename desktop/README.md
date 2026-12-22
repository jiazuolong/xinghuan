# 构建 Windows 客户端

在 Windows x64 上安装 .NET Framework 4.8 和 [WebView2 Evergreen 运行时](https://developer.microsoft.com/microsoft-edge/webview2/)。在仓库根目录运行以下 PowerShell 命令。

```powershell
powershell.exe -NoProfile -File .\desktop\build.ps1
```

脚本下载固定版本的 WebView2 SDK 和 NSIS，校验 SHA-256 后使用系统的 C# 编译器打包。安装包生成在 `outputs\Xinghuan-Setup-x64.exe`。安装前请关闭旧窗口。安装程序使用当前用户的目录，不会安装后端服务或写入登录凭据。

## 桌面界面

1.4 将工作台切换、首页、重新连接和窗口控制放在同一行标题栏。左侧应用名和中间空白处均可拖动窗口，双击可最大化或还原。

标题栏和连接页在启动时读取 Windows 应用模式。工作区默认跟随系统，可在左下角 **设置 → 显示** 中调整主题和字号。拖动侧栏边缘可以调整宽度。窗口较窄时，对话单独占用整个工作区。

`Workbench.js`、`Workbench.css` 和 `Planet.svg` 随客户端编译，只在已验证工作台的顶层页面加载。首页通过 HAPI 的共享草稿机制传入文字和附件。页面地址只携带交接编号，文字需要在会话中确认发送。附件会在进入目标会话时上传。桌面样式使用 HAPI 0.37.3 的界面结构，升级 HAPI 时请复测下列流程。

## 本机

将 HAPI 的 Windows 可执行文件放在 `%LOCALAPPDATA%\Programs\HAPI\hapi.exe`。本机使用 npm 全局安装的 `@openai/codex` 及其 win32-x64 原生程序。启动器由 Windows PowerShell 5.1 运行，仅在子进程中设置环境变量，不会修改 Windows 全局变量或原有服务。

| 用途 | 工作台使用的位置 |
| --- | --- |
| 仅在本机监听的 Hub | `http://127.0.0.1:3007` |
| HAPI 会话、运行日志及服务设置 | `%LOCALAPPDATA%\HapiWorkbench\Local\Hub` |
| Codex 历史、配置及登录 | `%LOCALAPPDATA%\HapiWorkbench\Local\Codex` |
| 项目文件 | 当前用户“文档”目录中的 `HAPI-Try` |

第一次打开后，客户端会创建专用目录并验证 Hub 和 Runner。首次配置使用 Codex 的 [Windows MXC 沙箱](https://developers.openai.com/codex/windows/)，权限模式为 Default。工作台不会读取或迁移桌面端的历史记录。两个环境若使用同一个项目目录，项目内的代码和项目级配置仍是共享的。

在新电脑上，先打开一次工作台。在单独的 PowerShell 窗口内运行以下命令，完成 [Codex 登录](https://developers.openai.com/codex/auth/) 后关闭该终端，在工作台点 **重新连接**。变量只作用于该终端及子进程。

```powershell
$env:CODEX_HOME = Join-Path $env:LOCALAPPDATA 'HapiWorkbench\Local\Codex'
codex login
codex login status
```

已有本机登录集成的设备无需重复登录。若存在用户自行配置的 `Local\Sync-Login.ps1`，启动器会在打开或重新连接本机工作台时执行它。安装包不包含此脚本和账号信息。只使用自己信任的登录脚本，请勿复制含有刷新令牌的整份登录文件。

## 可选的远程工作台

远程连接依赖用户自己的 SSH 设置。将一份可信的 PowerShell 连接脚本放入 `%LOCALAPPDATA%\HapiWorkbench\Profiles`。此目录只有一个 `.ps1` 文件时，程序会用其文件名作为第二个标签。重启客户端后点击标签才会运行该脚本。脚本以当前用户身份执行，请勿放入来源不明的文件。

脚本需验证 SSH 主机和 Hub 身份，建立仅监听 `127.0.0.1` 的转发，成功后向标准输出写一行紧凑 JSON。字段 `port` 为本地端口号，`token` 为运行时获取的 HAPI 访问令牌。失败时以非零状态退出。避免将令牌写入脚本、日志、命令行参数或仓库。

客户端使用两个独立的 WebView2 InPrivate 配置，按 HAPI 的启动方式将令牌放在工作台地址的片段中。关闭窗口后再次启动时会重新连接，本次窗口中的未发送内容和界面偏好可能丢失。卸载保留用户的连接脚本、HAPI 服务和工作数据。

## 验收

- 分别从桌面和开始菜单打开，确认只有一个程序窗口。点 **新建会话** 检查默认代理，再返回首页。
- 在不同缩放比例下确认顶部只有一行。拖动标题栏和窗口边缘，反复最小化、最大化和还原，核对还原后的窗口尺寸不变、最大化时不遮挡任务栏。
- 依次将鼠标移入、移出各按钮，检查首页和重新连接的悬停提示，确认图标、文字和圆角周围没有残影或黑块。缩窄侧栏，确认设备状态能换行显示。
- 在首页选一条快捷指令，输入多行文字，添加一个测试附件。进入下一步再取消，确认首页保留草稿。移除附件后分别测试新建会话和选择已有会话，确认文字只进入目标会话且没有自动发送。
- 验证侧栏搜索、排序筛选、拖动宽度和设置。切换浅色与深色，缩小窗口，检查聊天输入框、创建按钮和会话返回操作。
- 用测试目录创建新会话，核对工作台的 Codex 会话目录和数据库中存在该会话，其他应用的本地历史中没有相同 ID。重启专用服务后检查 Runner 进程和在线机器是否匹配。
- 测试 **重新连接**，确认本机会话仍可访问。若配置了服务器，验证远程服务不可用时可以切回本机。
- 按[工作台验收步骤](../docs/checklist.md)检查实际执行机器、文件读写和审批。
