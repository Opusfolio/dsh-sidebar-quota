# 侧栏订阅额度 / Sidebar quota for DSH

在 DeepSeek Harness 左侧栏底部的个人资料上方，显示 Codex 和 Antigravity 的剩余额度和重置时间。此插件为社区项目，并非 DeepSeek、OpenAI 或 Google 的官方产品。

## 安装

1. 在 DSH 的「插件」中启用并登录 `dsh-codex-subscription` 或 `dsh-agy-link`。只启用一个也能查看该来源；未配置的来源会显示不可用或未登录。本插件不自动安装这两个插件。
2. 在「插件 → 添加插件」中粘贴 [v0.1.2 安装包直链](https://github.com/TCDS-Love/dsh-sidebar-quota/releases/download/v0.1.2/dsh-sidebar-quota-0.1.2.tgz)。也可以先下载 `.tgz`，再输入包的本地绝对路径。插件不需要执行构建脚本。
3. 已经装过旧版也可以用同一个入口更新。如 DSH 提示，按提示重启。展开左侧栏，在个人资料上方查看「剩余额度」卡片。要回滚，可重新添加 [v0.1.1 安装包](https://github.com/TCDS-Love/dsh-sidebar-quota/releases/download/v0.1.1/dsh-sidebar-quota-0.1.1.tgz)。

## 使用

- 卡片使用透明背景，不再添加紫色叠层、背景模糊或阴影。卡片底色来自所在位置的侧栏，额度条和边框保留。
- DeepSeek 区显示当前 DSH 登录账户的充值余额，以及有可用金额的赠送余额。各币种和钱包分别列出，不换算成百分比；未登录或读取失败时不会显示成零余额。折叠侧栏后可在额度提示中查看金额。
- 每条进度条上方直接显示额度周期、本地重置时间（月/日 时:分）和剩余百分比。若服务没有提供时间，显示「重置时间未知」。日期下方直接显示距离下次重置的时间，可见时每分钟更新，不额外查询额度。点击卡片可查看完整日期时间。「待刷新」表示已过重置时间，但上游仍报告未满额。AGY 保留上次可用数据时，星号标记陈旧数据。
- 点击右上角刷新按钮可手动向上游插件请求更新。页面可见且小组件已挂载时，每 15 分钟自动读取；隐藏时暂停，重新可见且数据读取时间已超过 15 分钟时重读。
- 左侧栏折叠时，双条分别显示 Codex 和 AGY 的最低剩余值。若 Windows 原生标题栏模式隐藏了折叠状态下的侧栏页脚，请展开侧栏查看。
- Antigravity 显示当前选定账户的额度，而不是累加账户池；Gemini、Claude、Argon 只在上游返回相应数据时显示。上游接口改变可能影响显示。

## 兼容性与隐私

本地版所用环境为 Windows DSH NEXT、DSH 内核 `0.2.2-rc.5`、`dsh-codex-subscription` `3.2.39` 和 `dsh-agy-link` `0.6.145`。发布候选包在同一内核的空白测试 profile 中以本地 `.tgz` 通过 `dsh plugin add` 安装并完成 bundle 注册。这里不承诺其他宿主或来源版本。小组件目前使用简体中文，DSH 插件列表元数据提供中英双语。

插件通过当前 DSH 实例的 Codex RPC 和同源 AGY 接口读取额度，通过 DSH 自带的账户服务读取已登录 DeepSeek 账户的充值和赠送余额。手动刷新会请求现有上游插件更新状态；本插件没有独立登录流程、不保存凭据、不添加遥测，也不连接额外的服务。AGY 的最近一次额度快照只在页面内存中保留。

关闭插件可恢复原侧栏，移除可卸载；如提示重启，请重启。不会删除上游插件或退出其账户。

## English

This community bundle displays remaining Codex and Antigravity quota and reset times above the user profile in the DSH left sidebar. Install and sign in to `dsh-codex-subscription` and/or `dsh-agy-link` separately. Use the package URL from a GitHub Release, if available, or add the extracted source directory in DSH’s **Plugins → Add plugin**. No build is required. The widget is in Simplified Chinese, with English and Chinese Plugin Manager metadata.

Each quota window shows its local reset date and time next to the remaining percentage. The countdown below each upcoming reset updates every minute while visible. Click the card for the full timestamp, or use the refresh icon to request fresh data. Automatic reads run every 15 minutes while the widget is mounted and the page is visible. The widget reads from the current DSH instance; it neither stores credentials nor adds telemetry. Disable or remove it in the Plugins page to restore the original sidebar.

## 开发 / Development

```sh
npm test
npm pack --ignore-scripts
```

测试离线覆盖额度解析、侧栏挂载、手动刷新、轮询、失败恢复和卸载清理。发布包只包含运行时、清单、补丁、图标、翻译和必要文档。
