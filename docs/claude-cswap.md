# Claude 与 cswap 屏幕

控制台提供「Claude 订阅」和「Claude 额度」两个页面，支持 1280×720 横屏和 720×1280 竖屏。「Claude 额度」随账号数量自动调整布局。0 个账号显示空态。卡片显示套餐、数据状态、当前标记及 5h、7d、Fable · 7d 用量。卡片省略账号编号、名称和邮箱。

所有 Claude 数值和进度条表示「已使用」，直接使用服务端 `utilization` 百分比，不再取补数。Fable 使用 `seven_day_fable`，不代替总周额度。未知额度显示破折号。

每个窗口只显示一行相对重置时间，例如「2小时25分后重置」。缺失、无效或已过去的时间留空，不推算下一次时间。旧采样仍可使用已有的未来重置时刻计算倒计时，数值保留弱化样式。页面不显示上次读取提示、绝对日期、时区、计划时段、调度说明或刷新提示。

单账号页同样包含 5h、7d、Fable 三个窗口，其他模型额度仅在来源返回有效值时显示已使用比例。背景使用用户选定的 v3 Claude 01 从容站姿，默认使用图片亮度 112%、色彩浓度 85%、淡化 12% 的浅亮处理，实体输出沿用用户确认的全局位置/色调校准和 BRG 色序。

横屏 1 个账号使用大卡片，2–3 个账号并列，4–5 个账号按行排列。竖屏沿纵向堆叠卡片。各卡片对齐额度、进度条和重置倒计时。超过 5 个账号时，每页按行排列 3–5 个账号。进入页面或账号增减后，副屏先显示当前账号所在页，每 8 秒轮播一页。图片来源和提示词见 `design/claude/character-brief.md`。

## 使用

启动本项目的 `server.py`，打开 `http://127.0.0.1:8765/`，选择页面。「刷新账号额度」通知本机 cswap 调度服务读取最新额度。查看页面本身不触发模型推理。

cswap 项目单独位于 `/Users/zhy/Github/cswap`。其调度服务负责账号凭据、额度请求、每日最小调用和 99% 切换。调度命令与安装方式以该项目的调度文档为准。

## 数据

账号额度读取 cswap 生成的 `schedule-status.json`。macOS 默认路径为 `~/.claude-swap-backup/schedule-status.json`；Linux 使用 XDG 数据目录的 `claude-swap/schedule-status.json`。可通过 `TURZX_CSWAP_STATUS_PATH` 指定路径。

服务每 2 秒读取本地快照。手动刷新写入同目录的 `schedule-refresh.request`，由 cswap 执行网络读取。网络请求仍遵循 cswap 的限流和退避规则。

`/api/claude` 和 `/api/state` 的 `claude` 字段只含白名单字段。邮箱经过脱敏。屏幕服务不读取 OAuth 凭据，也不向浏览器传递 token。来源缺失、读取失败、过期和未知额度分别显示。未知值不会转换为零或无限。

卡片状态只读同目录 `cache/usage.json` 中 cswap 记录的 `authDeadStrikes`。该值大于等于 1 表示 cswap 刷新登录被拒（`invalid_grant` 或缺少 refresh token），接口为该账号输出 `auth_invalid: true`，卡片显示「账号失效」。服务只在槽位编号和邮箱一致时采用该值；缓存缺失或无法解析时不标记失效。可通过 `TURZX_CSWAP_USAGE_PATH` 指定缓存路径。仅采样过期而登录有效时，卡片不显示状态文字，额度区仍按过期样式变淡。卡片不再显示「旧数据」。读取缓存不切换账号、不登录、不刷新 token。

5 小时、7 天、Fable 与其他模型数据均展示「已使用」，直接读取服务端已用百分比。不推算调用次数、账单金额或续费日期。

## 计划时段与实际窗口

三个账号按 cswap 原编号对应北京时间 07:00–12:00、12:00–17:00、17:00–22:00。计划时段是本机调度目标。实际窗口由 Anthropic 服务端控制，页面单独显示服务端返回的重置时间。

最小模型调用能够启动空闲窗口，但不能提前重置已有窗口。账号已用额度达到 99% 时，调度服务切换到可用账号；提前启用备用账号可以使其实际窗口偏离计划时段。屏幕不会将计划时段显示为已确认的服务端窗口。

macOS 全局账号切换与已运行的 Claude Code 会话读取凭据之间存在延迟；独立的 `cswap run` 会话有自己的账号上下文。详见 cswap 项目说明。

## 验证

```sh
.venv/bin/python -m unittest discover -s tests -v
node tests/test_claude_ui.cjs
node tests/test_subscription_ui.cjs
```

检查两种方向的页面布局，并将完整页面转换为原生 `720×1280`、alpha=255 的 RGBA PNG，确认小于 1 MiB。USB 驱动验证须以实际画面为准，不能只依据成功 ACK。


## 图片调节

管理页选择 Claude 或 OpenAI 场景，在「显示 → 背景图片」调整图片亮度（80–140%）、色彩浓度（50–120%）和淡化（0–50%）。桌面设置栏直接显示此分组。松开滑块后自动保存，预览和副屏读取同一组参数。重启服务后保留设置。

「推荐浅亮」应用 112%、85%、12%。「恢复原图色彩」应用 100%、100%、0%。调节只作用于背景图片，不修改文字、额度进度条、USB 色序和位置校准。OpenAI 原有背景透明度继续单独生效。


## 选择背景

管理页「显示 → 背景图片」提供三张新版人物缩略图：01 从容站姿、02 侧望凝思、03 抬手相伴，以及纯色背景。点击后自动保存。Claude 订阅和 Claude 多账号共用选择，横竖屏自动适配。原有图片亮度、色彩浓度和淡化参数继续生效。

`claude_background` 仅接受 `stand`、`thought`、`greeting`、`none`。旧配置默认使用 `stand`。OpenAI 背景独立保存，选择入口也在「显示 → 背景图片」。

## Token 用量

「Claude 多账号」标题旁显示今日、昨日、本周、上周和本月的 Token 总量。预览和投屏都只显示数量，投屏与 macOS 账号面板使用相同统计。今日从 Asia/Shanghai 当日 00:00 开始。昨日统计前一日 00:00 至当日 00:00 之前的记录。本周从周一 00:00 开始。上周统计上周一 00:00 至本周一 00:00 之前的记录。本月从当月 1 日 00:00 累计至采样时刻。

统计范围是这台机器的 Claude + Codex 日志。Claude Code 读取：`${CLAUDE_CONFIG_DIR:-~/.claude}/projects` 与 `~/.claude-swap-backup/sessions`。Codex 读取 `~/.codex/sessions`，按事件时间计入累计 token 的新增量；相同事件在会话副本和分叉历史中只计一次。Codex 的缓存和推理 token 已含在总量中。Codex 按每次请求的模型和 [OpenAI 标准 API 单价](https://developers.openai.com/api/docs/pricing#astra) 折算。缓存读取按缓存价，剩余输入按输入价，输出含推理 token。单次输入超过 272,000 token 时使用长上下文价格。续写文件首条记录只计本次请求。汇总各账号在本机留下的记录，不能补齐其他设备或已删除的日志。token 包含输入、输出、缓存写入与缓存读取。同一请求和消息的多段记录及文件副本只计一次。

数量使用 K（10³）、M（10⁶）、B（10⁹）、T（10¹²），保留 1 位小数。页面不显示等价美元。API 的 `cost_usd` 字段保留按模型标准 API 单价折算的估值。估值不代表订阅费用或实际扣费，也不包含工具请求费用、快速模式、批处理或地区定价差异。价格快照位于 `claude-token-pricing.json`，来源为 LiteLLM 公共价格表，并保存抓取时间与来源哈希。Codex 模型价格使用 OpenAI 标准 API 价格，包含 `gpt-6.3-astra` 和 `gpt-5.6-luna`。支持缓存时长和长上下文价差。未知模型保留 Token 数量，`cost_usd` 为 `null`。

服务每 30 秒增量扫描日志。SQLite 缓存位于 `~/.cache/turzx/claude-token-usage.sqlite3`，仅保存文件游标、哈希化消息标识、时间、token 与金额，不保存对话正文。缺失日志目录时显示 `—`；可用目录无记录时显示零。读取失败时保留最近一次数值，悬停统计区可查看统计时间及未更新状态。查看页面不调用模型。

## 实时 Agent 和 Token

Studio 启动独立线程，每 3 秒采样一次。采样不依赖页面、账号轮播或 USB 连接。投屏服务 `/api/state` 和[独立账号面板](account-app.md) `/api/app-state` 的 `realtime_agents` 在采样成功时返回 `status`、`updated_at`、`claude`、`codex`、`claude_tokens_per_second`、`codex_tokens_per_second`、`tokens_per_second` 和 `peaks`。两端都显示两个工作中 Agent 数和两个独立速率。四项全部为零时显示空闲。

- Claude：读取配置目录的 `sessions/*.json`。只接受存活且不是僵尸的 PID。每个 `sessionId` 取最近的状态。工作状态为 `busy`、`working`、`running`、`active`、`processing`。主会话在最近 300 秒内须有状态时间或主日志活动。空闲状态不计入主会话。
- Claude 子 Agent：读取 `projects/*/<sessionId>/subagents/agent-*.jsonl`。要求父进程存活，按父会话和子日志文件名去重。最近 300 秒内的 user、progress、api-request、assistant 表示活动。assistant 的 stop_reason 为空、tool_use 或 pause_turn 时仍在工作。end_turn 等终止原因结束计数。附件不重新激活子 Agent。
- Codex：每份日志取首条有效 session_meta 的 id，缺失时依次用 session_id、文件名。子线程可能包含父线程的历史 session_meta，不能覆盖当前线程标识。task_started 开始计数，task_complete、turn_aborted 停止计数。连续 300 秒没有 event_msg 时停止计数。线程副本按同一标识合并。
- 速率：使用累计统计的日志目录和解析函数。Claude 使用请求和消息标识，Codex 使用事件时间及用量字段。重复记录取最早时间和最大数量。区间为 (采样时刻 − 60 秒, 采样时刻]。Claude 和 Codex 分别将输入、输出和缓存的去重总量除以 60。两个未取整的速率相加得到 `tokens_per_second`。采集器只在内存保留游标和近期记录，不读写累计统计 SQLite。
- 峰值：`peaks.today` 和 `peaks.week` 分别记录 Claude、Codex 和同一次采样的合计最大值。按 UTC+8 每日和每周一 00:00 重置。只记录服务运行期间的有效采样，不回算历史。变化时原子替换 `runtime/agent-peaks.json`，重启后恢复当前周期。
- 采样未完成、采集异常、超过 12 秒未更新或页面轮询失败时，实时卡显示「—」和「统计暂未更新」。无有效峰值时显示「—」。有效零值显示 0。打开的 Token 明细随页面轮询更新。
