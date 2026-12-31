# Claude 账号面板 App

macOS 独立 App 复用副屏的 Claude 多账号页面。当前三个账号分别显示为可点击的卡片。点击卡片切换本机默认 Claude Code 账号。支持鼠标、触摸和 Tab / Enter 键盘操作。

App 从现有副屏服务读取背景选择、图片亮度、色彩浓度和淡化值。App 使用同一份账号快照。副屏服务未运行时，App 仍可读取账号服务的快照，背景保留最近读取的样式；首次启动默认使用「侧望凝思」。App 使用暖橙色三卡片图标。图标覆盖 16–1024 像素，并写入 macOS 应用包与网页 favicon。窗口随尺寸缩放。横屏使用 1280×720 构图，竖屏使用 720×1280 构图。高度不足 640 px 的竖窗使用 720×840 紧凑画布，底部为操作提示留出 36 px。

面板每 3 秒通过同一次只读请求从 `127.0.0.1:8765/api/state` 同步样式和 `realtime_agents`。若服务不可达或没有该对象，同步线程在本地采样，峰值单独保存在 `~/Library/Application Support/Claude 账号面板/agent-peaks.json`。服务恢复后停止本地采样。过期或报错的快照仍使用服务状态，不触发重复采样。页面每 2 秒读取 `/api/app-state`，同步更新实时卡和已打开的 Token 明细。统计口径见[实时 Agent 和 Token](claude-cswap.md#实时-agent-和-token)。

## 打开与构建

本机安装位置：`~/Applications/Claude 账号面板.app`。双击打开。关闭窗口或按 Command-Q 退出。App 不注册登录启动项。

重新构建时指定尚不存在的输出目录：

```sh
python3 macos/build_account_app.py --output "$HOME/Applications/Claude 账号面板.app"
```

构建需要 macOS Swift 编译器、已安装 psutil 的 Python 3.10+ 和已安装的 `cswap`。App 包含网页、图片、Python 服务和原生窗口程序。App 使用构建时的本机 Python 和 cswap 路径，因此不是跨机器分发包。移动本机代码仓库不影响已经构建的 App。Python 或 cswap 的安装路径改变时，需要重新构建。

App 内的布局和图片是构建时的副本。更新投屏源码不会更新已安装的 App。投屏页面更新后，须从包含相同 `web/claude.js`、`web/claude.css` 和图片资源的源码重建 App，再替换安装包。构建脚本检查所选 Python 能否导入实时统计模块。原生窗口以 `-B` 启动服务，避免在包内写入字节码。

2026-11-16 校验：构建号 3 使用与现有投屏服务相同的布局和图片，并将默认字重同步为 450。30 组浏览器图像对比覆盖横屏、竖屏、0–5 个账号和 10 种背景。对比隐藏 App 专用的操作提示，账号画面逐字节一致。实体屏画面未在本次验证中拍照。

也可在浏览器使用：

```sh
python3 account_app.py --port 8766
```

打开 `http://127.0.0.1:8766/`。账号服务须已配置账号并生成 `schedule-status.json`。App 不创建示例账号。

## 切换行为

每次点击调用 `cswap switch <账号编号> --json`。cswap 管理凭据、文件锁和切换保护。App 不读取或复制 OAuth 凭据，不使用 `--force`。运行中的 Claude Code 会话可能需要重新打开才能采用新账号。已有自动调度规则继续生效，因此自动调度可以再次变更当前账号。

服务验证账号编号存在于有效快照中。切换请求串行执行。页面在请求期间禁用所有卡片。命令返回目标账号后，页面更新「当前」标记，并请求账号服务刷新。更新后的调度快照优先于命令结果。切换确认最多补偿 30 秒的快照延迟。

命令超时为 45 秒。超时或无法确认目标时，页面显示错误，不宣称切换成功。快照过期或连接中断时，页面禁用切换。

独立服务只监听 `127.0.0.1`。原生 App 每次启动使用系统分配的空闲端口。切换接口检查 Host、Origin、随机会话令牌和 JSON 请求格式。浏览器只能读取公开页面资源及脱敏账号快照。CLI 输出不返回浏览器。

## 验证

```sh
python3 -m py_compile account_app.py macos/build_account_app.py
python3 -m unittest discover -s tests -p test_account_app.py -v
node --check web/account-app.js
node tests/test_claude_ui.cjs
# 启动 account_app.py 后执行：
node tests/test_account_app_ui.cjs
node tests/test_account_app_parity.cjs
```

图像对比要求同时运行副屏服务与账号面板服务，并使用同一份模拟数据。`ACCOUNT_APP_URL` 和 `SCREEN_URL` 可分别指定测试服务地址。图像对比不修改投屏状态，也不切换真实账号。

后端测试使用模拟命令，覆盖成功、已是当前账号、目标不符、错误返回、超时、无效编号、过期快照、并发请求和跨站请求。浏览器测试使用模拟数据，验证 1280×720、720×1280、390×844 和 390×420 布局，以及点击、键盘、焦点、请求锁定和失败显示。测试不切换真实账号。

图标矢量源文件为 `web/assets/account-panel.svg`。macOS 图标为 `macos/AccountPanel.icns`，原始 PNG 为 `macos/AccountPanel.png`。构建脚本自动复制图标并设置 `CFBundleIconFile`。

2026-11-17 构建号 6 同步今日与本周 token / 等价美元汇总，并移除标题中的账号数量。美元四舍五入为整数，不显示千位逗号、小数部分或近似符号。安装包包含统计模块和价格快照，数据口径见 [Claude 使用统计](claude-cswap.md#今日与本周-token)。更新后须重建并替换已安装 App。

2026-12-30 更新：当前页面只显示今日、昨日、本周、上周和本月的 Token 数量，并提供 Token 明细弹窗，不再显示等价美元。API 仍保留 cost_usd 字段。统计口径见 [Claude 使用统计](claude-cswap.md#token-用量)。已安装的旧版 App 仍是构建时的副本，须重建并替换后才会应用此变更。
