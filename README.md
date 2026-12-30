# DSH Status Float

**把当前对话的进展、余额与状态，放在桌面最上层。**

一个为 DeepSeek Harness 打造的全局对话状态浮窗：无边框、始终置顶、不抢焦点。它只占用桌面很小的一条空间，却能在你切换应用时，持续告诉你当前对话正在做什么、何时完成。

<p>
  <a href="https://github.com/zozi11/dsh-status-float">GitHub 仓库</a> ·
  <a href="https://www.npmjs.com/package/dsh-status-float">npm 包</a> ·
  <a href="https://github.com/zozi11/dsh-status-float/issues">问题反馈</a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-status-float"><img src="https://img.shields.io/npm/v/dsh-status-float?color=ff6600&label=npm" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3bd184.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/DeepSeek%20Harness-%E2%89%A50.4.0--rc.1-4c8dff.svg" alt="DeepSeek Harness 0.4.0-rc.1 or newer">
  <img src="https://img.shields.io/badge/platform-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-64748b.svg" alt="Windows, macOS, Linux">
</p>

<p align="center">
  <img src="assets/screenshots/01-working.png" alt="DSH Status Float 工作中：第一行显示余额、今日已用和状态，第二行显示实时步骤" width="100%">
</p>

<p align="center"><strong>空闲 → 工作中 → 已完成 → 5 秒后自动回到空闲</strong></p>

<p align="center">
  <img src="assets/demo.gif" alt="演示动图：浮窗从空闲进入工作中，实时步骤连续更新；完成后显示已完成，5 秒后回到空闲；关闭实时信息后自动收起为仅首行模式" width="100%">
</p>

<p align="center"><sub>演示动图由真实浮窗渲染代码生成；余额为虚构示例数据，不包含任何真实账户或对话内容。</sub></p>

---

## 为什么是它？

- **看得见的当前步骤**：不再只有笼统的「正在思考」。正在读取哪个文件、运行什么命令、调用什么工具，都会压缩成一行显示在第二行。
- **不打扰的桌面常驻**：独立 Electron 置顶窗口，不占任务栏、不抢焦点；可以一边工作一边扫一眼。
- **有始有终的状态**：一轮结束显示深绿色「已完成」，停留 **5 秒** 后自动回到浅绿色「空闲」；空闲时实时行固定重置为「等待新的输入」。
- **随手隐藏**：设置里的「显示浮窗」滑动开关默认开启；关闭后独立浮窗立即隐藏，所有设置与位置保留，重新开启即可原样出现。
- **只对当前对话负责**：切换会话，浮窗跟着切换；后台对话完成，不会覆盖你正在看的对话。
- **隐私优先**：余额复用 DSH 自己的账号登录态；本插件没有 API Key 输入框、没有遥测、没有第三方网络请求。

## 一分钟安装

### 通过 DSH 插件市场（推荐）

1. 打开 DeepSeek Harness，进入左侧 **插件市场**。
2. 搜索 **`dsh-status-float`** 并安装。
3. 启用插件。安装后如果没有立即看到浮窗，重启一次 DSH。
4. DSH 输入框下方统计行的最右侧会出现蓝黑色 **「⚙ 浮窗」** 小按钮；它固定在发送按钮正下方，并与输入框右边缘对齐，悬停时变为深蓝色。独立浮窗默认出现在主屏右上角。

> 也可以使用任意兼容 DSH 插件管理器，直接安装 npm 包 **`dsh-status-float`**。

### 环境要求

| 项目 | 要求 |
| --- | --- |
| DeepSeek Harness | `>= 0.4.0-rc.1`（已在 `0.4.0-rc.1` 桌面端实测） |
| Node.js | `>= 22` |
| 桌面端运行时 | DSH 自带的 Electron（`~/.dsh/electron/`） |
| 已验证平台 | Windows 11；macOS / Linux 使用了同一套 Electron 实现，但尚未实机验证 |

无需填写任何必填配置，也无需另外申请余额 API Key。

## 它能做什么

| 空闲 | 工作中 | 已完成 |
| :-: | :-: | :-: |
| ![空闲](assets/screenshots/03-idle.png) | ![工作中](assets/screenshots/01-working.png) | ![已完成](assets/screenshots/02-completed.png) |

### 状态与颜色

| 状态 | 标签文字 | 文字颜色 | 行为 |
| --- | --- | --- | --- |
| 空闲 | `空闲` | 浅绿 `#9be7b8` | 第二行固定显示「等待新的输入」 |
| 工作中 | `工作中` | 橙黄 `#ff6600`（即 `#f60`） | 实时显示当前对话的最新进展 |
| 已完成 | `已完成` | 深绿 `#1a9c50` | 一轮结束先显示 5 秒，然后自动回到「空闲」 |

5 秒内开始下一轮，会直接回到「工作中」，不会被旧的完成计时器打断。

### 两行信息，一眼读完

- **第一行**：左侧 `余额 ¥…`、`今日已用 ¥…`；右侧是状态标签。余额来自 DSH 账号服务，今日已用来自可选的余额明细插件。
- **第二行**：当前会话的最新活动。例如：
  - `正在读取文件 · README.md`
  - `正在运行命令 · npm test`
  - `正在运行代码 · 更新状态机`
  - `正在写入文件 · client.js`
  - 助手回复流式输出时，也会同步最新一行。

> 当账号服务不可用、未登录，或者没有安装可选的今日用量适配插件时，相应数字显示 `--`，不会伪造数据。

### 只保留最需要的部分

关闭 **显示实时信息** 后，第二行自动收起：

<p align="center">
  <img src="assets/screenshots/04-compact.png" alt="仅首行模式：余额、今日已用和状态保持水平对齐" width="100%">
</p>

- 保留第一行的余额、今日已用与状态标签。
- 这三项自动垂直居中、水平对齐，字号一致。
- 宽度保持你的设置；重新开启实时信息后，恢复原先保存的窗口高度。
- Windows 对无边框窗口有最小外框高度限制，收起后实际外框通常约为 39–40 个物理像素（125% 缩放环境）。

### 实时字色，自定义

在设置里选择任意 HEX 颜色，只影响第二行实时信息文字，不影响余额、状态或背景透明度。

<p align="center">
  <img src="assets/screenshots/05-custom-color.png" alt="实时字色可调为 #FFD166" width="100%">
</p>

### 设置面板

<p align="center">
  <img src="assets/screenshots/06-settings.png" alt="设置面板：显示浮窗、透明度、宽高、实时信息开关、实时字色、定位与恢复默认" width="100%">
</p>

点击输入框下方统计行右侧的 **「⚙ 浮窗」** 打开。它固定在输入框右边缘、发送按钮下方，窗口缩放或侧栏变化时会自动重新对齐。所有更改立即生效并自动保存，面板不会因为保存/定位/恢复等成功提示而跳动或改变高度；只有出错时才显示错误信息。

| 设置项 | 默认值 | 可选范围 / 说明 |
| --- | --- | --- |
| 显示浮窗 | 开启 | 关闭后隐藏独立浮窗；设置、实时状态与位置仍保留，重新开启立即恢复显示，无需重启 |
| 背景透明度 | `82%` | `10%–100%`。**只改变浮窗背景底色的 alpha**；文字、余额、今日已用和状态标签始终 100% 不透明 |
| 浮窗宽度 | `450 px` | `240–2000 px` |
| 浮窗高度 | `40 px` | `40–160 px`，指两行模式下的高度 |
| 实时信息字色 | `#FFFFFF` | 任意 `#RRGGBB`，只影响第二行实时信息 |
| 显示实时信息 | 开启 | 关闭后隐藏第二行并自动收高；第一行保留 |
| 定位到主屏右上角 | — | 一键把浮窗移回主屏工作区右上角 |
| 恢复默认设置 | — | 恢复默认外观；位置保留，可再点定位按钮归位 |

### 顺手的小交互

- **拖动**：按住浮窗任意位置拖动。拖动时会锁定当前宽高，只移动位置并保存；松手后限制在当前屏幕工作区内。
- **双击**：双击浮窗，把 DSH 主窗口激活到最前。
- **持久化**：外观设置与上次位置写入 `~/.dsh/dsh-status-float/state.json`，下次启动自动恢复。
- **崩溃自愈**：浮窗辅助进程意外退出后，宿主会自动重新拉起它。

## 隐私与数据边界

这部分是设计约束，不只是口号：

- **不接触凭据**：本插件的代码不读取 API Key、Cookie、访问令牌或凭据文件，也不提供任何密钥输入框。
- **余额复用 DSH 账号服务**：宿主通过 DSH 自身提供的账号服务读取钱包余额并汇总充值钱包与赠送钱包；不把余额写进设置文件。
- **今日已用是可选的同源用量适配**：如果已安装 DSH 余额明细类插件，页面端只读取同源的今日用量数字与币种并上报给本机宿主；未安装时显示 `--`。浏览器上报接口不能修改钱包余额。
- **只在本机通信**：页面端与宿主之间使用 DSH 同源接口；辅助窗口与宿主之间只监听 `127.0.0.1`，并使用每次启动随机生成的令牌。
- **没有遥测、广告或第三方外部请求**。
- **只在磁盘留下两类文件**：`~/.dsh/dsh-status-float/state.json`（外观与坐标，不含会话内容、余额或凭据）和 `helper.log`（只在启动/通信错误时写入错误信息）。
- **导航状态只在内存里**：当前会话 ID、实时步骤缓存、钱包余额都只保存在进程内存中，不落盘；重启后重新获取。
- **公开截图已脱敏**：仓库内展示截图和动图由真实浮窗渲染代码配合虚构示例数据生成；设置面板截图只保留面板区域，不含工作区、对话标题或账户余额。

## 常见问题

<details>
<summary><strong>浮窗突然无法拖动</strong></summary>

`1.4.2` 起，拖动由辅助进程的全局光标跟踪驱动，并由系统鼠标按键状态负责收尾；焦点切换、其他置顶窗口或丢失 `pointerup` 都不会再让拖动提前中断或卡住。按住不动时不会重复调用窗口定位 API，因此也不会再出现窗口越拖越大。更新后若当前辅助进程仍是旧版本，请在插件管理中禁用再启用 **dsh-status-float**（或重启 DSH），再试一次拖动。

`1.5.1` 修复了关闭再打开「显示浮窗」后无法拖动的问题：Windows 下隐藏时改为将窗口淡至全透明并开启点击穿透，而不是销毁原生显示状态；再次打开时恢复不透明和鼠标输入。这样浮窗在恢复显示后仍能立即拖动，关闭期间也不会遮挡或拦截桌面点击。

</details>

<details>
<summary><strong>关闭 DSH 时另一个软件（例如 GreenTV）也被关闭</strong></summary>

这不是状态浮窗的清理逻辑：辅助进程只终止自己的 Electron 进程，不会向系统广播结束信号，也不会按进程名结束其他软件。Windows 版 DSH 会用 Job Object 管理从 DSH 终端或工具启动的子进程；从 DSH 中启动的 GreenTV 会随父任务一起退出，属于 DSH 的进程树回收。要让它独立于 DSH，请从桌面、开始菜单或资源管理器重新启动 GreenTV，而不要从 DSH 的终端启动。本插件的辅助窗口只应在 DSH 退出时一起退出。

</details>

<details>
<summary><strong>安装或更新后没有看到浮窗 / 设置按钮</strong></summary>

先确认插件已启用，然后完整重启一次 DSH。更新已链接的本地插件时，先在插件管理中禁用再启用，让宿主重新加载并重启辅助进程；如果页面端模块仍是旧版本，刷新 DSH 页面或重启 DSH。

</details>

<details>
<summary><strong>「今日已用」一直显示 --，但余额正常</strong></summary>

余额直接来自 DSH 账号服务；「今日已用」还需要一个可选的同源用量适配插件。没有它时，余额与状态仍照常工作。浮窗每 15 秒刷新一次今日用量；如果遇到面板正在刷新、接口短暂不可用等单次失败，会保留最近一次有效数字并自动重试，不再把它误清成 `--`。若连续超过 45 秒仍无法取得有效数据，才按不可用状态显示 `--`。显示/隐藏浮窗不会停止数据刷新。

</details>

<details>
<summary><strong>实时行一直显示「正在思考…」或没有变化</strong></summary>

确认 DSH 账号与页面连接正常，并在更新后重启过 DSH。浮窗依赖 DSH 的全局会话事件与页面端当前会话上报；如果宿主或辅助进程只重载了一半，先完整重启一次。

</details>

<details>
<summary><strong>关闭「显示实时信息」后，窗口高度和设置的高度不一样？</strong></summary>

这是预期行为：设置里保存的是两行模式的高度；关闭实时信息后窗口临时收缩到第一行所需高度，重新打开后恢复保存值。

</details>

<details>
<summary><strong>透明度为什么没有把文字一起变淡？</strong></summary>

透明度只作用于 `.shell` 的背景色 alpha。浮窗顶层窗口透明，文字、余额、今日已用与状态标签始终以 100% 不透明度绘制。

</details>

## 开发与验证

```powershell
# 语法检查
node --check dsh-status-float/lib/index.js
node --check dsh-status-float/lib/client.js
node --check dsh-status-float/lib/helper/main.cjs
node --check dsh-status-float/lib/helper/preload.cjs
node --check dsh-status-float/lib/helper/renderer.js
node --check dsh-status-float/test/smoke.mjs

# 离线烟雾回归
node dsh-status-float/test/smoke.mjs
```

测试覆盖：三态转换与 5 秒回落、空闲文案重置、会话切换、真实工具步骤、推理与流式文字过滤、实时字色、透明度分层、两行/首行高度、DSH 账号钱包解析、可选用量适配、隐私扫描、页面清单与卸载清理。

### 发布新版本（维护者）

发布令牌不写入仓库，也不放进 npm 包：它由 Windows 当前用户的 DPAPI 加密后保存在 `~/.dsh/dsh-status-float/npm-publish-token.dpapi`，旁边只有账号、用途和到期日等非敏感元数据。令牌到期后按 npm 页面提示重新生成并覆盖保存即可；不要提交或分享 `.dpapi` 文件。

```powershell
# 先确认 package.json 版本与变更已提交并打标签，然后发布当前版本
powershell -NoProfile -ExecutionPolicy Bypass -File dsh-status-float\scripts\publish-npm.ps1
```

上传后由 npm 后台处理，通常约 1–2 分钟可见；用 `npm view dsh-status-float version` 或 registry 的 `dist-tags.latest` 核对。

### 重新生成演示素材（可选）

```powershell
# 1) 用生产浮窗渲染代码抓取脱敏状态帧（需 DSH 自带的 Electron）
#    先移除继承的 ELECTRON_RUN_AS_NODE，确保 Electron 以 GUI 模式启动
$env:ELECTRON_RUN_AS_NODE = $null
& "$HOME\.dsh\electron\electron.exe" dsh-status-float\scripts\capture-demo.cjs

# 2) 合成画廊截图、设置面板卡片和 assets/demo.gif（需要 Python + Pillow）
python dsh-status-float\scripts\build-gallery.py
```

`capture-demo.cjs` 只通过生产渲染器的正常状态通道喂入虚构数据，不读取 DSH 账号或对话；`assets/raw/` 是中间产物，不随 npm 包发布。

## 配置项与默认值

`cordis.patch.yml` 中的默认值：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `opacity` | `0.82` | 背景透明度 0.1–1 |
| `width` | `450` | 宽度（px） |
| `height` | `40` | 两行模式高度（px） |
| `showFloat` | `true` | 是否显示独立浮窗 |
| `showLive` | `true` | 是否显示第二行实时信息 |
| `liveColor` | `#ffffff` | 实时信息字色 |

页面设置面板保存的值优先于默认值；要恢复默认外观，请使用设置里的「恢复默认设置」。

## 文件结构

```text
dsh-status-float/
├─ package.json               npm 与 DSH 插件清单
├─ screenshots.json           dsh-market 截图清单（1–8 张）
├─ cordis.patch.yml           默认配置与插件插入项
├─ README.md / LICENSE
├─ assets/
│  ├─ demo.gif                演示动图
│  ├─ icon.svg                插件图标
│  └─ screenshots/            脱敏截图与画廊卡片
├─ scripts/
│  ├─ capture-demo.cjs        用生产渲染器生成演示状态帧
│  ├─ build-gallery.py        合成画廊截图与演示 GIF
│  └─ publish-npm.ps1         用本机 DPAPI 令牌发布 npm 版本
├─ test/
│  └─ smoke.mjs               离线回归测试
└─ lib/
   ├─ index.js                宿主：事件、状态机、设置、账号余额、控制 API
   ├─ client.js               DSH 页面端：当前会话检测、可选今日用量、设置面板
   └─ helper/
      ├─ main.cjs             独立 Electron 置顶浮窗与拖动、心跳
      ├─ preload.cjs          contextBridge 白名单 IPC
      ├─ index.html           第一行与第二行结构
      ├─ style.css            两行布局、字色、三态配色、透明度分层
      └─ renderer.js          状态渲染与交互
```

## English

**DSH Status Float** is an always-on-top desktop widget for DeepSeek Harness. It follows the currently active conversation and shows the latest real step on its second row, with balance and today's spend on the left of the first row and a color-coded status on the right:

- **Idle** — mint `空闲`; the live row resets to “waiting for new input”.
- **Working** — orange `#ff6600` `工作中`; real steps update live.
- **Completed** — deep green `已完成` for 5 seconds, then back to idle.

The background opacity is applied only to the widget's background; all text and status colors stay fully opaque. Width, height, live-text visibility, and live-text color are configurable and persisted. Turning live information off collapses the widget to its first row while keeping balance, spend, and status aligned.

Install `dsh-status-float` from the DSH plugin market or npm, enable it, and restart DSH once if needed. Balances come from DSH's own account service; the plugin stores no credentials, conversation content, or balance figures on disk. See the sections above for full privacy details, configuration, and troubleshooting.

## License

[MIT](LICENSE)
