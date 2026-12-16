# 侧栏订阅额度 / Sidebar quota for DSH

在 DeepSeek Harness 左侧栏按来源和模型查看累计 Token，同时显示 Codex、Antigravity 和千问 Token Plan 的剩余额度，以及 DeepSeek 钱包余额。此插件为社区项目。

## 安装

1. 在 DSH「插件 → 添加插件」粘贴 [v0.1.6 安装包直链](https://github.com/Opusfolio/dsh-sidebar-quota/releases/download/v0.1.6/dsh-sidebar-quota-0.1.6.tgz)，也可以下载 `.tgz` 后输入本地绝对路径，不需要执行构建脚本。
2. 本机统计无需登录额外的订阅服务。若要查看 Codex 或 Antigravity 额度，请启用并登录 `dsh-codex-subscription` 或 `dsh-agy-link`。千问额度还需要[安装并登录官方 CLI](#千问-ai-平台-token-plan)。
3. 展开左侧栏，在个人资料上方查看「剩余额度」卡片。如提示同名插件已安装，请先移除旧版侧栏插件再添加新版，并按提示重启。回滚可重新添加 [v0.1.5 安装包](https://github.com/Opusfolio/dsh-sidebar-quota/releases/download/v0.1.5/dsh-sidebar-quota-0.1.5.tgz)。

## 每日 Token 用量

在 **设置 → 侧栏订阅额度** 选择日期，或点击 7 天 / 30 天图表中的柱子，查看当天的总量、已报告用量的请求次数、缓存读取占输入的比例，以及各来源下按用量排列的模型明细。可直接选取更早的日期，点击「今天」返回最近记录。统计按请求结果写入时的 DSH 主机本地日期归类，缓存读取占比的分母为未缓存输入、缓存读取和缓存写入之和。仅统计本机留存记录，不等同于订阅账单。

## 本机累计 Token

点击「剩余额度」下方的 **本机累计 Token**，查看时间范围、来源小计和模型明细。点击模型展开未缓存输入、输出、缓存读取和缓存写入。明细页的刷新只读取本地记录，点「返回额度」恢复原视图。

- 按来源合并不同账号，统计本机 DSH 留存会话，包括子代理自己的请求，不重复计算继承历史或同一次请求的流式样本。
- 含缓存流量，不等于订阅扣费。没有本机记录的来源不会显示，不从额度百分比反推 Token。若部分会话读取失败或有请求未报告用量，合计以 `≥` 标注。
- 仅向 DSH 实例所有者提供统计。宿主按会话版本在内存缓存汇总，浏览器只收到来源、模型、统计数字和时间范围，不接收对话正文。

## 使用

- 卡片使用透明背景，不再添加紫色叠层、背景模糊或阴影。卡片底色来自所在位置的侧栏，额度条和边框保留。
- DeepSeek 区显示当前 DSH 登录账户的充值余额，以及有可用金额的赠送余额。各币种和钱包分别列出，不换算成百分比；未登录或读取失败时不会显示成零余额。折叠侧栏后可在额度提示中查看金额。
- 卡片默认只显示额度周期和剩余百分比，同一来源的多个窗口并排；点击「详情」查看本地重置时间、倒计时和钱包分类。鼠标悬停也可查看完整重置时间。倒计时可见时每分钟更新，不额外查询额度。「待刷新」表示已过重置时间，但上游仍报告未满额；AGY 的星号标记上次成功数据。
- 点击右上角刷新按钮可手动向上游插件请求更新。页面可见且小组件已挂载时，每 15 分钟自动读取；隐藏时暂停，重新可见且数据读取时间已超过 15 分钟时重读。
- 左侧栏折叠时，前两条显示 Codex 和 AGY 的最低剩余值；有千问额度数据时显示第三条。若 Windows 原生标题栏模式隐藏了折叠状态下的侧栏页脚，请展开侧栏查看。
- Antigravity 显示当前选定账户的额度，而不是累加账户池；Gemini、Claude、Argon 只在上游返回相应数据时显示。上游接口改变可能影响显示。

## 千问 AI 平台 Token Plan

支持 `platform.qianwenai.com` 的 **Token Plan 个人版**，不是阿里云百炼 Coding Plan、千问聊天会员或国际版。请在运行 DSH 的同一台电脑、同一个系统账号安装 [QianWen 官方 CLI](https://platform.qianwenai.com/cli) 1.14.0 或更新的 1.x 版本。在侧栏或 **设置 → 侧栏订阅额度 → 千问授权** 点击「去授权」，在千问官网确认后会自动刷新。若浏览器拦截了弹窗，请点击「打开授权页」。也可以在终端执行 `qianwen auth login`。插件不会自动安装 CLI 或读取浏览器 Cookie。Windows 默认识别 npm 全局安装；若使用非标准位置，可以通过 `DSH_QIANWEN_CLI_PATH` 给 DSH Host 指定官方 npm 包内 `dist/bin/qianwen.js` 的绝对路径。

- 「过期时自动发起授权」和「自动发起时打开浏览器」均默认关闭，偏好仅保存在当前浏览器的当前站点。启用后可点「检查状态」立即检测。侧栏可见时会定时检查额度，只有 CLI 明确报告授权过期才会尝试自动登录，不会因退出账号或网络故障而弹窗。
- 使用官方 CLI 的 `auth login --init-only` 和 `--complete`，仅向实例所有者显示经检查的 HTTPS 验证链接。必须由本人在官方网页确认；插件不会代为确认。每个运行中的插件实例同一时间只启动一个流程，每次过期自动尝试一次，最多等 5 分钟，超时可手动重试。「停止等待」不会退出账号或撤销已完成的授权。授权期间请勿另行运行 CLI 登录。
- 过期或临时错误时，若有上次成功读取的额度，将显示缓存及时间，不作为当前值。缓存仅在宿主插件内存中保留，明确退出、登录成功或重启时清除。

额度查询使用 [官方只读额度命令](https://platform.qianwenai.com/docs/api-reference/preparation/cli#subscription-tokenplan-status) `qianwen subscription tokenplan status --edition individual --format json`。通常显示月度剩余百分比；上游有周窗口或明确的重置时间时才显示对应数据。不按套餐标称值反推 Credits，不显示团队额度或独立的 Harness 权益。真实 Credits 绝对值可在[官方工作台](https://platform.qianwenai.com/home/analytics/token-plan/individual)查看。仅 DSH 实例所有者可查询；浏览器不接收 CLI 原始输出、登录凭据或账号信息。

**Qwen Token Plan (mainland China, Personal):** Install the official QianWen CLI on the DSH host. Select Sign in under Settings → Sidebar quota and confirm on the official site. Optionally enable one automatic attempt on expiry and browser opening. Both are off by default. If a popup is blocked, select Open sign-in. The widget reports remaining percentages and upstream-provided reset times only. It never extracts browser cookies or requests an inference key.

## 兼容性与隐私

开发环境为 Windows DSH NEXT、DSH 内核 `0.2.2-rc.5`、`dsh-codex-subscription` `3.2.39` 和 `dsh-agy-link` `0.6.145`。本机累计 Token 依赖 DSH 会话持久化服务。这里不承诺其他宿主或来源版本。小组件目前使用简体中文，DSH 插件列表元数据提供中英双语。

插件通过当前 DSH 实例的 Codex RPC 和同源 AGY 接口读取额度，通过 DSH 自带的账户服务读取 DeepSeek 钱包，通过宿主机的官方千问 CLI 查询 Token Plan。手动刷新会向各来源请求更新。本插件不保存凭据、不添加遥测，不向额外的第三方转发额度。AGY 的最近一次额度快照只在页面内存中保留。

关闭插件可恢复原侧栏，移除可卸载；如提示重启，请重启。不会删除上游插件或退出其账户。

## English

Open **Settings → Sidebar quota** to view daily token usage. Select a date or a bar in the 7-day or 30-day chart to see request counts, cached input share and model details. Days follow the DSH host’s local time zone.

Select **Local tokens** to see cumulative usage by provider and model across retained DSH sessions. Expand a model to inspect uncached input, output, cache reads and cache writes. Totals combine accounts, exclude inherited history and are not billing estimates. The widget also displays remaining Codex and Antigravity quota and reset times above the user profile in the DSH left sidebar. Install and sign in to `dsh-codex-subscription` and/or `dsh-agy-link` separately. Use the package URL from a GitHub Release, if available, or add the extracted source directory in DSH’s **Plugins → Add plugin**. No build is required. The widget is in Simplified Chinese, with English and Chinese Plugin Manager metadata.

The compact card shows remaining percentages side by side. Select Details to see local reset times, minute-by-minute countdowns, and wallet categories, or use the refresh icon to request fresh data. Automatic reads run every 15 minutes while the widget is mounted and the page is visible. The widget reads from the current DSH instance; it neither stores credentials nor adds telemetry. Disable or remove it in the Plugins page to restore the original sidebar.

## 开发 / Development

```sh
npm test
npm pack --ignore-scripts
```

测试离线覆盖额度解析、侧栏挂载、手动刷新、轮询、失败恢复和卸载清理。发布包只包含运行时、清单、补丁、图标、翻译和必要文档。
