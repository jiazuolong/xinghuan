<img src="desktop/logo.svg" width="72" alt="星环标志">

# 星环

星环是 [HAPI](https://github.com/tiann/hapi) 的非官方 Windows 桌面客户端。它用 [Microsoft Edge WebView2](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution) 在独立窗口中显示任务首页、项目侧栏和 HAPI 对话。日常使用时双击桌面图标即可。

## Windows 桌面版

1. 准备支持 MXC 的 Windows x64、.NET Framework 4.8、WebView2 运行时、HAPI 和 Codex CLI。已测试 HAPI 0.37.3 和 Codex CLI 0.177.3。
2. [构建安装包并配置独立登录](desktop/README.md)。安装程序会为当前用户创建桌面和开始菜单快捷方式。
3. 打开 **星环**，先在顶部选好工作台。点左上角 **新建会话**，选择工作目录，确认代理是 **Codex**，然后创建会话。

也可以先在首页写任务，按 **Enter** 进入下一步，按 **Shift + Enter** 换行。输入框下方可切换 **新建会话** 和 **选择会话**。进入目标会话后，检查草稿再发送。如果用 **＋** 添加了附件，选定或创建会话后就会开始上传附件。

从 1.1 开始，本机工作台使用自己的 Hub、Runner 和 Codex 数据目录。既有会话保留在创建它们的应用中。项目文件夹仍可共用，编辑同一个文件时要避免多个会话同时写入。桌面版不会向其他应用导入会话。

标题栏右侧的小屋图标可返回 **首页**，环形箭头可 **重新连接** 当前工作台。将鼠标停在图标上可查看名称。拖动标题栏空白处可移动窗口，双击可最大化或还原。

重新连接或关闭窗口前请保存未发送的输入。关闭窗口不会停止 Hub、Runner 或正在执行的任务。可以从 Windows 的“已安装的应用”卸载客户端。

## 任务在哪台机器上执行？

| 想做的事 | 打开哪个工作台 | 文件保存位置 |
| --- | --- | --- |
| 处理电脑上的文档和代码 | Windows 工作台 | 电脑上的工作目录 |
| 运行服务器上的脚本 | 通过 SSH 连接的 Linux 工作台 | 服务器上的工作目录 |

顶部标签决定连接哪个工作台。左侧列表里显示的是该工作台的项目目录。新建会话时，先核对运行机器和工作目录。

## 第一次使用

1. 参考 [HAPI 安装说明](https://github.com/tiann/hapi/blob/main/docs/guide/installation.md) 准备运行程序。桌面客户端会按需启动专用的本机 Hub 和 Runner。服务器需要单独设置服务和 [Codex 登录](https://learn.chatgpt.com/docs/auth)。
2. 新建 Codex 会话，选择一个空的测试目录。
3. 按[工作台验收步骤](docs/checklist.md)检查对话、文件读写、命令执行和审批。

本仓库只维护桌面客户端和可公开的项目资料。HAPI 和 Codex 由各自的上游项目发布。个人配置、凭据、运行日志、会话记录和业务文件请保留在自己的设备上。
