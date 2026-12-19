# 象外 WILDLIT 开发指南

日常启动用 `pnpm dev`。首次使用从下方安装步骤开始。创作流程见[上手指南](docs/UPGRADE.md)，仓库约定见 [AGENTS.md](AGENTS.md)。正式安装的内部标识、目录和发布文件名沿用 InkFrame。

[调试](#日常调试) · [VS Code](#vs-code-调试) · [模型配置](#本机模型配置) · [测试](#日常验证) · [真实模型跑测](#真实模型跑测) · [发布](#桌面安装与发布)

## Windows 和 macOS 本地开发

日常开发不需要安装 Release、签名证书或 GitHub 授权。两台机器各自克隆源码、安装依赖，使用 Git 交换代码。不要跨系统复制 `node_modules`、数据库或密钥。建议使用 Node 24 和仓库指定的 pnpm 10.33.0。Apple 芯片 Mac 用原生 arm64 Node，Intel Mac 和常见 Windows 开发机用 x64。

### 首次运行

在仓库根目录打开 PowerShell 或 macOS 终端。已安装 pnpm 时可以跳过第一条命令。

```sh
npm install -g pnpm@10.33.0
pnpm install --frozen-lockfile
pnpm dev:check
pnpm dev
```

`pnpm dev:check` 使用临时目录启动背景桌面窗口，验证 SQLite、Vite、Electron 和本地服务能打开同步向导，结束后自动清理。它不访问真实 GitHub 仓库，也不调用模型。拉取代码后，依赖有变化时重新安装，平时直接运行 `pnpm dev`。

### 日常调试

| 操作 | 效果 |
| --- | --- |
| `pnpm dev` | 一个终端启动 Vite、TypeScript 监听、Electron 和本地服务。Vite 从 127.0.0.1:5273 开始寻找空闲端口 |
| 修改 React 或 CSS | Vite 热更新，直接在桌面窗口看结果 |
| 修改主进程、预加载或后端 TypeScript | 编译通过后自动重启桌面和服务。编译失败时保留原窗口，修正后再重启。重启会中断运行中的任务 |
| 终端输入 `r` 回车 | 手动重启桌面和服务。适合修改数据库迁移等非 TypeScript 文件后使用 |
| `F12`（Mac 可用 `fn + F12`） | 打开或关闭桌面开发者工具 |
| `pnpm dev:debug` | 自动打开开发者工具，主进程监听 127.0.0.1:9229，本地服务监听 127.0.0.1:9230 |
| 终端输入 `q` 回车、Ctrl+C 或关闭主窗口 | 退出整套开发环境，包括 macOS |
| `pnpm build` 然后 `pnpm start` | 验证静态构建，不启动热更新。使用原有 Electron 用户目录，与下方开发目录不同 |
| `pnpm build` 然后 `pnpm preview:mac` | 在 `release/wildlit-preview/mac` 或 `mac-arm64` 下生成独立的 WildlitPreview.app。预览版使用单独的应用标识和数据目录，不签名、不更新安装版、不发布。可设置 `INKFRAME_PACKAGED_EXE` 指向包内的 `Contents/MacOS/WildlitPreview` 后运行 `node scripts/smoke-desktop.mjs` |

### 本机数据与排错

开发目录默认是 Windows 的 `%USERPROFILE%\.inkframe\dev` 或 macOS 的 `~/.inkframe/dev`。模型配置在 `models.json`，默认工作区在 `data/`，其他文件包括浏览器配置、密钥、备份和 `diag.log`。重启会保留数据。启动时终端打印实际路径。开发模式不自动导入安装版或原先 Electron 目录的配置。

如需额外的空白工作区，在新终端指定独立开发目录。不要让两个进程共用同一目录。

```powershell
$env:INKFRAME_DEV_HOME = "$HOME\.inkframe\sandbox"
pnpm dev
```

```sh
INKFRAME_DEV_HOME="$HOME/.inkframe/sandbox" pnpm dev
```

- 开发版首次启动看不到原来的模型时，按[本机模型配置](#本机模型配置)为这台电脑单独配置。
- 遇到 SQLite 原生模块错误，先用 `node -p "process.platform + ' ' + process.arch + ' ' + process.version"` 核对架构和 Node 版本，再执行 `pnpm install --frozen-lockfile` 和 `pnpm rebuild better-sqlite3`。需要本地编译时，Windows 安装 Visual Studio 2022 C++ 构建工具和 Python，Mac 运行 `xcode-select --install`。
- 断点无法连接时检查 9229、9230 是否被占用。渲染界面依赖 Electron 预加载桥接，直接在浏览器打开 Vite 地址不能代替桌面调试。

## VS Code 调试

在「运行和调试」中选择 **象外：启动并调试桌面应用**，按 F5。任务启动 `pnpm dev:debug`，窗口就绪后连接主进程和本地服务，可以在 TypeScript 源码中设置断点。渲染进程用桌面开发者工具调试。停止附加后，在任务终端输入 `q` 回车退出应用。

若已在终端运行 `pnpm dev:debug`，直接选择「象外：附加主进程」或「象外：附加本地服务」，避免重复启动。

Windows 用 `Ctrl+Shift+P`，macOS 用 `Cmd+Shift+P` 打开命令面板，选择 `Tasks: Run Task`。按「开发」「构建」「检查」「测试」「工具」查找任务，完整清单见 [tasks.json](.vscode/tasks.json)，断点配置见 [launch.json](.vscode/launch.json)。

## 本机模型配置

1. 在开发版打开「数据与设置 → AI 与模型 → 模型来源」。手动添加供应商时，应用会使用系统安全存储。
2. 要让本机 Agent 代配，点击「复制给 Agent 的指令」。可先展开「查看指令及本机路径」，核对 [Skill](skills/inkframe-model-config/SKILL.md) 和目标目录，再粘贴给能访问本机文件的 Agent。
3. 确认供应商、默认模型和本机密钥来源。完成后点击「重新读取配置」，核对来源和默认模型。若缺少新来源，检查目标目录、预设 key 和密钥是否匹配。

**Skill 会把密钥明文写入本机 `models.json`。** 不要在聊天中发送密钥，也不要提交配置文件。手动配置可参考 [models.example.json](docs/development/fixtures/models.example.json)。旧版 `presets.json` 和 `dev-keys.json` 仍可读取，同名配置以 `models.json` 为准。

在仓库根目录运行 `pnpm models list --dir ~/.inkframe/dev` 查看预设。自定义过开发目录时，把 `--dir` 改成启动日志中的实际路径。自动探测可能选中其他版本的目录。

## 日常验证

| 需要验证 | 在仓库根目录运行 |
| --- | --- |
| 开发环境可以启动 | `pnpm dev:check` |
| 代码规范与 Node 端类型 | `pnpm lint`、`pnpm typecheck` |
| 单元测试 | `pnpm test`，或按文件运行 `pnpm exec vitest run packages/server/test/sync.test.ts` |
| 离线核对对话与回想 | `pnpm eval:conversation`，用[原创合成题和千话题内存库](docs/development/CONVERSATION_BASELINE.md)，不用密钥 |
| 回想索引规模复测 | 设置 `INKFRAME_RECALL_SCALE` 为 `10000` 或 `50000` 后运行 `pnpm eval:conversation`，见[测试库与结果](docs/development/CONVERSATION_INDEX.md) |
| 包括渲染层类型检查在内的完整构建 | `pnpm build` |
| 桌面交互 | 先 `pnpm build`，再 `pnpm test:e2e`，或只跑 `pnpm exec playwright test e2e/sync.spec.ts e2e/sources.spec.ts` |

Playwright 加载构建产物。修改界面后重建再跑，避免测试旧代码。默认窗口位于屏幕外，截图和失败记录见 `e2e/.artifacts/`。需要看窗口时，在 VS Code 运行「测试：e2e（前台可见）」或在启动测试前将 `INKFRAME_BACKGROUND_WINDOW` 设为 `0`。

Windows 第一次保存密钥可能需要约 10 秒。[全局准备](e2e/globalSetup.ts)会预热系统主密钥，[备份测试](e2e/backup.spec.ts)另行验证强制退出后能否解密。

## 真实模型跑测

跑通脚本只能说明对应流程可用。涉及创作体验时，结合[愿景](VISION.md)和[从感受到表达的人工走查](docs/development/CONVERSATION_SAMPLES.md#从感受到表达)，区分模型表现、作者新增的想法和为纠正误读付出的力气。项目缘起与私人谈话不进入测试材料。

**只改角色或随聊语气时先跑 `pnpm eval:chat`。** 沿用[指定的开发配置和模型](docs/development/CONVERSATION_BASELINE.md#一个人如何复跑)，在内存里让墨团、罐头、老葛分别接同一句新消息，核对三者拿到同一段合成旧话。通常 3 次真实请求，含复核最多 4 次，限时 60 秒。直接看三条回复，判断谁有自己的偏好、谁在复述设定、谁说多了。无需先构建桌面。要查停顿、更多角色或其他场景时再用下方命令。

**只看连续几轮怎么接话**时，沿用同一组环境变量执行 `pnpm eval:chat:flow`。三段合成对话从固定前情开始，之后逐轮带上模型实际回复。认错狗的场景还会单独重放一次旧的错误回答，检查被纠正后怎么接。共 9 条新消息，含复核最多 12 次真实请求，限时 2 分钟。通过只代表上下文和返回状态符合预期，语气要看终端里的对话。

**从第一句开始对比模型**时，用同一组环境变量执行 `pnpm eval:chat:live`。只预填两段合成对话中的 7 条用户消息，由墨团和罐头各自接着自己实际发出的消息聊。终端另列复核前的原答和检查返回。每次只跑一个指定模型，含复核最多 10 次真实请求，限时 3 分钟。比较另一款时只换 `INKFRAME_REAL_MODEL`，不会修改应用默认模型。两组后续看到的角色回复不同，适合检视对话是否连贯。

**对照无提示和一句朋友设定**时，用同样的环境变量执行 `pnpm eval:chat:plain`。两组各用上面 7 条合成消息，独立保留每段的真实回复。第一组在客户端发出前移除系统消息，第二组的系统消息只有「你是我的朋友」。不走象外的角色、记忆与复核。每个模型共 14 次真实请求，限时 6 分钟。配合 `pnpm eval:chat:live` 可比较三组体验。客户端无法控制供应商内部的默认设置，后续各组的对话历史也会不同。

**验证随聊时机和角色差异**可按[回放说明](docs/development/CONVERSATION_BASELINE.md#一个人如何复跑)指定三个环境变量，执行 `pnpm eval:conversation:turns`。用合成题比较六个角色的第一反应、停顿与接话，再在临时库里验证自动回想。只用指定模型，单次最多 16 个真实请求，限时 4 分钟，可能消耗额度。见[实测与局限](docs/development/CONVERSATION_EVAL.md#接话与留白)。

**只测随聊和回想时**，按[回放说明](docs/development/CONVERSATION_BASELINE.md#一个人如何复跑)指定配置目录、预设和模型，运行 `pnpm eval:conversation:real`。仅发送合成情境，最多 16 次请求。未匹配时停止，不自动换源。该测试单独启用，不需要下面的真实书。

**比较两版随聊提示时**，使用同一组环境变量运行 `pnpm eval:conversation:compare`。每次随机排列七对合成输入的答复，最多 16 次真实请求，限时 4 分钟。命令会消耗所选模型额度。已有一份[完整盲评材料](docs/development/CONVERSATION_COMPARE.md)，阅读不需要额外请求。仅在开发中试用精简版时，可用 `INKFRAME_CHAT_VARIANT=light` 启动，去掉该变量即恢复标准版。

对话与跨媒介引导使用[合成场景和真实模型](docs/development/CONVERSATION_EVAL.md)。桌面实测在相同的三个环境变量下执行 `pnpm exec playwright test --config playwright.real.config.ts e2e/journey.real.spec.ts`。仅将选定的预设和密钥暂存在权限受限的测试目录，关闭测试窗口后自动删除。

按[工程约定](docs/development/CONVENTIONS.md)验证提示词、Agent 工具、分析流程或分析界面。真实测试会向供应商发送作品片段并可能产生费用。仅使用允许发送的文本和模型来源。日常单测和普通桌面测试无需真实模型。

1. 准备 `corpus/《极道天魔》作者：滚开.txt`，该目录已被 Git 忽略。确认本机配置文件中有可用密钥。仅在系统安全存储中填写的密钥无法供独立测试直接读取。
2. 在仓库根目录运行 `pnpm build`。独立终端不会继承 `pnpm dev` 为桌面进程设置的配置目录。下面展示如何在新终端指定默认开发目录，自定义过目录时替换成实际路径。
3. 运行前核对 [findDevModel](packages/server/src/presets.ts) 的选取逻辑。`INKFRAME_REAL_PRESET` 默认优先选择 `samplegw`，缺少密钥或模型时会继续查找其他可用来源。若只允许使用一家供应商，请确认测试可读取的配置中只有该来源可用。

**Windows PowerShell**（使用独立终端，结束后关闭该终端）

```powershell
$env:INKFRAME_CONFIG_DIR = "$HOME\.inkframe\dev"
pnpm test:real
```

**macOS**

```sh
INKFRAME_CONFIG_DIR="$HOME/.inkframe/dev" pnpm test:real
```

`INKFRAME_REAL_MODEL` 默认取预设的首个模型。[文学细读等拆法](packages/server/test/lenses.real.test.ts)支持用 `INKFRAME_REAL_DEPTH=deep` 验证深入档。[章节分析用例](packages/server/test/golden3.real.test.ts)支持 `INKFRAME_REAL_FROM`、`INKFRAME_REAL_TO`（默认第 1–3 章）和 `INKFRAME_REAL_DEPTH`（默认 `quick`，可选 `deep`）。

先运行服务端用例，再跑[桌面分析流程](e2e/analysis.real.spec.ts)。缺少真实书或模型时检查跳过记录。结合[评审样例](docs/design/lens-rubrics/)核对原文证据和结论，检查讨论、方法草稿及界面截图。截图可能包含原文，分享前检查内容。

只改积累或构思对话时，构建后按上文指定模型配置目录，运行 `pnpm exec vitest run --config vitest.real.config.ts packages/server/test/topics.real.test.ts`。这组测试使用合成对话，不需要真实书。新闻用例包括手动指定「外卖骑手 红灯停表」和模型从合成场景中提炼关键词的自动检索。关键词提交给 360 资讯，必要时改查央视网。本地服务还会读取公开新闻网站的报道正文，最多两篇、每篇 6,000 字交给所选模型。检查角色口吻、纠正后的反应、联想的具体联系、原文阅读状态和来源编号。普通桌面测试 `pnpm exec playwright test e2e/studio-news.spec.ts` 使用模拟新闻和模型，不需要外网。

## 备份、导出与诊断的位置

桌面应用把它们放在工作区之外的 `userData` 下：`backups/`、`exports/`、`restored/`、`diag.log`；切换过的工作区记在 `userData/workspace.json`。独立运行本地服务时放在工作区目录旁边（`<工作区>-backups` 等），也可以用 `INKFRAME_BACKUP_DIR` / `INKFRAME_EXPORT_DIR` / `INKFRAME_RESTORE_DIR` / `INKFRAME_DIAG_FILE` 指定。

## 官网

`site/` 是产品官网，纯静态页面（`index.html` + `styles.css` + `main.js`），没有构建步骤和依赖。本地预览：

```bash
python -m http.server 5917 --directory site
```

「站台上的干伞」是虚构示例。官网和测试截图只使用合成资料。推送到 `main` 时，[网站工作流](.github/workflows/pages.yml)会在官网文件变化后部署页面。桌面正式版另行发布。

## 桌面安装与发布

当前优先本地开发，旧预览版已撤下。恢复正式发布后，使用者可在 [GitHub Releases](https://github.com/asxiuxiu/inkframe/releases) 下载 `InkFrame-<版本>-windows-x64.exe` 或 `InkFrame-<版本>-mac-x64.dmg`。官网会按访问者的操作系统选择对应安装包。安装包内含桌面应用、同架构后台 Node 和 SQLite。只记下、查看脉络、构思自查和阅读不需要模型。需要 AI 时在「设置 → AI 与模型」配置来源。

发布构建使用 Node 24。Windows 安装包在 Windows x64 构建，macOS 安装包在同架构 macOS 构建。macOS x64 包可在 Apple 芯片 Mac 上通过 Rosetta 2 运行。

```powershell
pnpm install --frozen-lockfile
pnpm build
pnpm package:windows
node scripts/smoke-desktop.mjs
```

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm package:mac
node scripts/smoke-desktop.mjs
```

### 预览包与签名正式版

**Checks** 校验 PR 和 main，分别在 Windows x64 与 macOS x64 生成未签名预览包。预览包保留完整图标和资源编辑，但只提供手动查询和浏览器下载。未签名包不启用自动更新。

[Desktop release](.github/workflows/release.yml) 在推送 `v*` 标签或手动调度时触发。发布要求版本符合 `vMAJOR.MINOR.PATCH`。从默认分支手动调度时需指定版本标签，Windows 与 macOS 都通过检查后才创建草稿，再统一转为最新稳定版。触发会对外发布。请先在仓库限制可推送稳定标签、修改工作流及访问证书的人员。签名证书、密码和 Apple 凭据只在打包步骤注入，切勿提交或写入客户端。

| Actions 配置 | 值 |
| --- | --- |
| Secret `WIN_CSC_LINK` | Windows 代码签名 PFX 的 Base64 内容，使用有权签名且可信的证书 |
| Secret `WIN_CSC_KEY_PASSWORD` | PFX 密码 |
| Variable `INKFRAME_WINDOWS_PUBLISHER` | 与 PowerShell `(Get-AuthenticodeSignature -LiteralPath .\已签名.exe).SignerCertificate.Subject` 完全相同的完整证书主体 |
| Secret `MAC_CSC_LINK` | Apple Developer ID Application 证书，使用 electron-builder 接受的 Base64 内容或安全文件引用 |
| Secret `MAC_CSC_KEY_PASSWORD` | Developer ID 证书密码 |
| Variable `INKFRAME_MACOS_PUBLISHER` | Developer ID 证书的首行 `Authority` 完整名称，例如 `Developer ID Application: Name (TEAMID)` |
| Secret `APPLE_ID` | Apple 公证账号 |
| Secret `APPLE_APP_SPECIFIC_PASSWORD` | 专用于公证的 App 专用密码 |
| Secret `APPLE_TEAM_ID` | Apple Developer Team ID |

Windows 流程针对可导出的 PFX，macOS 流程使用 Developer ID 与 Apple 公证。硬件密钥或托管签名需改接对应签名服务。本地验证签名包时，设置 `INKFRAME_SIGNED_RELEASE=1`、`INKFRAME_PUBLISHER`、证书与 Apple 环境变量，以及不带 `v` 的 `INKFRAME_RELEASE_VERSION`，再执行打包和冒烟命令。脚本的 electron-builder 发布策略为 never，本地打包不上传。

发布作业检查构建、测试、发布者、签名、清单和 SHA-512。Windows 启动解包版与静默安装后的应用，macOS 启动打包后的 `.app` 并完成同一条导入与分析冒烟路径。上传 Windows 安装程序、macOS DMG/ZIP、SHA-256、blockmap、`latest.yml` 和 `latest-mac.yml`。失败后检查是否留下草稿和标签，核对提交和资产后再处理。不要用同名文件覆盖已发布版本。

### 更新与验收

默认仅手动检查。「设置 → 关于与更新」可开启自动提醒或后台下载，偏好按设备保存。开启时、启动约 30 秒后及每 6 小时查询一次。Windows 使用 NSIS 更新器并校验 Authenticode 发布者，macOS 使用 Squirrel.Mac，安装包与后续更新必须保持 Developer ID 签名连续。使用同一个公开 GitHub 仓库提供官网、手动检查和自动更新。变更仓库前先发布能找到新地址的过渡版本，保留旧版更新入口。参考 [electron-updater 文档](https://www.electron.build/docs/features/auto-update/)、[Windows 签名配置](https://www.electron.build/docs/features/code-signing/code-signing-win/) 和 [macOS 签名与公证](https://www.electron.build/docs/features/code-signing/code-signing-mac/)。

1. 首发前在独立 Windows x64 与 macOS x64 运行签名包。Windows 检查安装目录、开始菜单、任务栏图标和 Authenticode。macOS 检查 DMG 拖入 Applications、Finder/Dock 图标、Gatekeeper 与 Developer ID。两平台都检查「关于与更新」三档偏好。
2. 用两个递增的签名版本做升级演练，两个平台分别验证。旧版先写入测试作品、章纲、伏笔和阅读进度。验证只提醒不下载、后台下载不强退、点击稍后、正常退出不安装、断网重试。正式发布前可用独立测试仓库同步替换更新源与打包校验里的仓库名。
3. 安装前保存本机暂存卡片，等同步和分析结束。备份只含工作区已保存内容，不含本机草稿。确认备份失败、签名主体不符、文件损坏均不能安装。成功后核对版本和数据，从备份恢复到新目录抽查。发布者主体变更前要用旧证书发布兼容过渡版。
4. 发现严重问题时暂停推广，保留原始校验信息，发布更高版本号的修复版。不要直接用旧程序覆盖已经迁移过的工作区。正式放量前还要评估 Electron 版本支持状态、第三方依赖许可和安全更新计划。

图标源文件在 `site/inkframe.svg`。更换后在 macOS 仓库根目录执行 `pnpm exec electron scripts/build-icons.cjs`，将生成的 1024 PNG、多尺寸 ICO 和 ICNS 一并提交。

官网由 **Website** 工作流部署 `site/`，当前公网地址是 [https://asxiuxiu.github.io/inkframe/](https://asxiuxiu.github.io/inkframe/)。发布源在仓库 **Settings → Pages** 中设置为 **GitHub Actions**。
