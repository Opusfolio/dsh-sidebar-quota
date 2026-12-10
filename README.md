# 侧栏订阅额度 / Sidebar quota for DSH

在 DeepSeek Harness 左侧栏底部的个人资料上方，显示 Codex 和 Antigravity 的剩余额度和重置时间。此插件为社区项目，并非 DeepSeek、OpenAI 或 Google 的官方产品。

## 安装

1. 在 DSH 的「插件」中启用并登录 `dsh-codex-subscription` 或 `dsh-agy-link`。只启用一个也能查看该来源；未配置的来源会显示不可用或未登录。本插件不自动安装这两个插件。
2. 在「插件 → 添加插件」输入 [v0.1.0 安装包地址](https://github.com/TCDS-Love/dsh-sidebar-quota/releases/download/v0.1.0/dsh-sidebar-quota-0.1.0.tgz)。若 DSH 无法直接访问 GitHub，请先下载 `.tgz`，再填写其本地绝对路径。也可以下载源码，解压后选择包含 `package.json` 的目录安装；保留该目录，DSH 的本地安装会引用它。插件不需要执行构建脚本。
3. 如 DSH 提示，按提示重启。展开左侧栏，查看个人资料上方的「额度」卡片。如果已安装同名本地旧版，请先保留旧目录作为备份，再通过插件管理移除旧版后安装新来源。

## 使用

- 每条进度条显示一个额度窗口的剩余百分比；点击卡片正文查看重置倒计时，悬停查看本地重置时间。「待刷新」表示已过重置时间，但上游仍报告未满额。AGY 保留上次可用数据时，星号标记陈旧数据。
- 点击右上角刷新按钮可手动向上游插件请求更新。页面可见且小组件已挂载时，每 15 分钟自动读取；隐藏时暂停，重新可见且数据读取时间已超过 15 分钟时重读。
- 左侧栏折叠时，双条分别显示 Codex 和 AGY 的最低剩余值。若 Windows 原生标题栏模式隐藏了折叠状态下的侧栏页脚，请展开侧栏查看。
- Antigravity 显示当前选定账户的额度，而不是累加账户池；Gemini、Claude、Argon 只在上游返回相应数据时显示。上游接口改变可能影响显示。

## 兼容性与隐私

本地版所用环境为 Windows DSH NEXT、DSH 内核 `0.2.2-rc.5`、`dsh-codex-subscription` `3.2.39` 和 `dsh-agy-link` `0.6.145`。发布候选包在同一内核的空白测试 profile 中以本地 `.tgz` 通过 `dsh plugin add` 安装并完成 bundle 注册。这里不承诺其他宿主或来源版本。小组件目前使用简体中文，DSH 插件列表元数据提供中英双语。

插件通过当前 DSH 实例的 Codex RPC 和同源 AGY 接口读取额度。手动刷新会请求现有上游插件更新状态；本插件没有独立登录流程、不保存凭据、不添加遥测，也不连接额外的服务。AGY 的最近一次额度快照只在页面内存中保留。

关闭插件可恢复原侧栏，移除可卸载；如提示重启，请重启。不会删除上游插件或退出其账户。

## English

This community bundle displays remaining Codex and Antigravity quota and reset times above the user profile in the DSH left sidebar. Install and sign in to `dsh-codex-subscription` and/or `dsh-agy-link` separately. Use the package URL from a GitHub Release, if available, or add the extracted source directory in DSH’s **Plugins → Add plugin**. No build is required. The widget is in Simplified Chinese, with English and Chinese Plugin Manager metadata.

Click the card to show reset times or its refresh icon to request fresh data. Automatic reads run every 15 minutes while the widget is mounted and the page is visible. The widget reads from the current DSH instance; it neither stores credentials nor adds telemetry. Disable or remove it in the Plugins page to restore the original sidebar.

## 开发 / Development

```sh
npm test
npm pack --ignore-scripts
```

测试离线覆盖额度解析、侧栏挂载、手动刷新、轮询、失败恢复和卸载清理。发布包只包含运行时、清单、补丁、图标、翻译和必要文档。
