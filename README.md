# HAPI Workbench

本项目记录如何在 Windows 电脑和 Linux 服务器上分别运行 [HAPI](https://github.com/tiann/hapi)，用浏览器管理 Codex 会话。

## 任务在哪台机器上执行？

| 想做的事 | 打开哪个工作台 | 文件保存位置 |
| --- | --- | --- |
| 处理电脑上的文档和代码 | Windows 工作台 | 电脑上的工作目录 |
| 运行服务器上的脚本 | 通过 SSH 连接的 Linux 工作台 | 服务器上的工作目录 |

浏览器可以同时打开两个工作台。新建会话时，先核对运行机器和工作目录。即使两个网址都显示 `127.0.0.1`，它们也可能分别连接本机服务和经 SSH 转发的远程服务。

## 第一次使用

1. 参考 [HAPI 安装说明](https://github.com/tiann/hapi/blob/main/docs/guide/installation.md) 启动 Hub 和 Runner。在执行任务的机器上完成 [Codex 官方登录](https://learn.chatgpt.com/docs/auth)。
2. 新建 Codex 会话，选择一个空的测试目录。
3. 按[工作台验收步骤](docs/checklist.md)检查对话、文件读写、命令执行和审批。

本仓库只维护可公开的项目资料。安装程序由上游项目发布。个人配置、凭据、运行日志、会话记录和业务文件请保留在自己的设备上。
