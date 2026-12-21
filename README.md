# HAPI Workbench

HAPI Workbench 是 [HAPI](https://github.com/tiann/hapi) 的非官方 Windows 桌面客户端。它用 [Microsoft Edge WebView2](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution) 在独立窗口里显示已有的 HAPI 界面。日常使用时双击桌面图标即可。

## Windows 桌面版

1. 准备 Windows x64、.NET Framework 4.8、WebView2 运行时、HAPI Hub、Runner 和已登录的 Codex。客户端安装包仅包含桌面程序及其依赖，已测试 HAPI 0.37.3。
2. [构建安装包](desktop/README.md)，运行 `HAPI-Workbench-Setup-x64.exe`。程序会为当前用户创建桌面和开始菜单快捷方式。
3. 打开 **HAPI Workbench**，在顶部选择 **本机** 或已配置的服务器。点左上角 **＋**，选择工作目录，确认代理是 **Codex**，然后创建会话。已有会话可直接从左侧打开。

顶部的 **会话列表** 可以返回首页，**重新连接** 会重新验证当前工作台并加载会话列表。重新连接前请保存未发送的输入。关闭窗口不会停止 Hub、Runner 或正在执行的任务。可以从 Windows 的“已安装的应用”卸载客户端。

## 任务在哪台机器上执行？

| 想做的事 | 打开哪个工作台 | 文件保存位置 |
| --- | --- | --- |
| 处理电脑上的文档和代码 | Windows 工作台 | 电脑上的工作目录 |
| 运行服务器上的脚本 | 通过 SSH 连接的 Linux 工作台 | 服务器上的工作目录 |

顶部标签决定连接哪个工作台。左侧列表里显示的是该工作台的项目目录。新建会话时，先核对运行机器和工作目录。

## 第一次使用

1. 参考 [HAPI 安装说明](https://github.com/tiann/hapi/blob/main/docs/guide/installation.md) 启动 Hub 和 Runner。在执行任务的机器上完成 [Codex 官方登录](https://learn.chatgpt.com/docs/auth)。
2. 新建 Codex 会话，选择一个空的测试目录。
3. 按[工作台验收步骤](docs/checklist.md)检查对话、文件读写、命令执行和审批。

本仓库只维护桌面客户端和可公开的项目资料。HAPI 和 Codex 由各自的上游项目发布。个人配置、凭据、运行日志、会话记录和业务文件请保留在自己的设备上。
