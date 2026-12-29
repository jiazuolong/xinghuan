# HAPI 原生两字搜索

[补丁](two-character-search.patch) 适用于 [HAPI v0.37.3](https://github.com/tiann/hapi/tree/12f090e00f937ff0e7860ad85b97273e20645bae)，修改 Hub 的消息搜索和对应测试。补丁沿用上游的 [AGPL-3.0-only](LICENSE) 许可。部署在提供搜索接口的 Hub 上，浏览器和星环都可使用。每个独立工作台的 Hub 需要分别更新。

## 查询方式

HAPI 的双字符索引只取每条消息首尾合计约 2,048 个 UTF-16 代码单元。正文索引的上限为 32,768。若关键词只在中段，旧版可能既漏掉整个会话，也少算会话内的匹配消息。

- 以索引行号合并双字符命中和两类被截断的记录，在读取正文前限定命名空间和会话范围。
- 正文索引完整时直接核对其中的文字。正文也被截断时，解码对应的已发送消息，用 HAPI 的可搜索文本提取器读取正文。沿用已有消息去重、工具过滤和 Markdown 处理。
- 全局请求按会话更新时间排序，逐个会话保留最新匹配。会话内按消息倒序排列，先统计匹配消息总数，再按接口上限返回相应数量的摘录。每条消息只计一次。
- 直接使用原有索引和消息表，无需数据库升级或重建索引。截断消息较多时，短词查询会多花一些时间。超过两字符的查询、接口返回条数上限及写入时的存储限制均沿用上游行为。

## 构建与验证

使用 Git、Bun 1.4.4 和 Node.js 24。在独立的 HAPI v0.37.3 源码目录中执行以下命令，把补丁路径换成实际位置。构建步骤使用上游工作区的锁文件和打包脚本。

```sh
git apply --check /path/to/two-character-search.patch
git apply /path/to/two-character-search.patch
bun install --frozen-lockfile --ignore-scripts
bun run download:tunwg
bun run build:web
bun run --cwd hub generate:embedded-web-assets
bun run --cwd hub typecheck
bun test hub/src/store/messageContentSearch.test.ts hub/src/store/messages.test.ts hub/src/web/routes/sessions.test.ts shared/src/messages.test.ts
bun run --cwd cli build:exe:allinone --target bun-windows-x64
bun run --cwd cli build:exe:allinone --target bun-linux-x64-baseline
```

按目标平台选择最后两个命令之一。产物位于 `cli/dist-exe/<target>/`。部署前检查运行中的任务，并保留原程序和 SQLite 一致性备份。在没有任务执行时替换程序并重启 Hub，保持工作目录、配置、数据目录和监听地址不变。以后覆盖安装官方 HAPI 时，需先确认新版是否已修复相同问题。

## 验收

1. 同一会话发送两条消息，将相同两字词分别放在约 12,000 字符和 40,000 字符的正中间。用不同的标记区分两条消息。会话标题和助手回复不含该词。
2. 侧栏 **搜索会话 → 消息正文** 应列出该会话的最新匹配。点开后检查 `1/2`，跳到下一项后检查 `2/2` 和较早的原文，再返回上一项。
3. 核对全局 GET、带会话范围的 POST 和会话内 GET。测试不匹配的词和不在范围内的会话。对两字查询，确认 `hasPotentiallyIncompleteResults` 为 `false`，会话内即使只取一条，`total` 仍为 2。
