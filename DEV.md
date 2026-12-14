# 墨构 INKFRAME 开发指南

## 快速开始

### 1. 安装依赖
```bash
pnpm install
```

### 2. 开发模式

#### 方式一：VSCode 任务（推荐）

`Ctrl+Shift+P` → `Tasks: Run Task`，选 **`开发：热更新开发环境（渲染进程 + 桌面应用）`**：先构建 Node 端，再并行启动 Vite 与连到它的桌面应用，改界面代码即时生效。全部任务见下文「VSCode 任务」。

`Ctrl+Shift+B` 运行默认构建任务（完整构建）。

#### 方式二：命令行

终端 1 启动渲染进程（Vite，`http://localhost:5273`）：
```bash
pnpm build:node
pnpm dev:renderer
```

终端 2 启动连到 Vite 的桌面应用（不设 `INKFRAME_RENDERER_URL` 时加载的是 `apps/renderer/dist` 的构建产物，不会热更新）：
```bash
INKFRAME_RENDERER_URL=http://localhost:5273 pnpm dev:desktop
```

### 3. 生产模式

构建并启动：
```bash
pnpm build
pnpm start
```

## 桌面安装与发布

使用者在 [GitHub Releases](https://github.com/asxiuxiu/inkframe/releases) 下载 `InkFrame-<版本>-windows-x64.exe` 或 `InkFrame-<版本>-mac-x64.dmg`。官网会按访问者的操作系统选择对应安装包。安装包内含桌面应用、同架构后台 Node 和 SQLite。创作首页、构思自查、阅读不需要模型。需要 AI 时在「设置 → AI 与模型」配置来源。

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

**Desktop release** 由稳定版标签 `vMAJOR.MINOR.PATCH` 或默认分支手动指定标签触发，Windows 与 macOS 都通过检查后才创建草稿，再统一转为最新稳定版。触发会对外发布。请先在仓库限制可推送稳定标签、修改工作流及访问证书的人员。签名证书、密码和 Apple 凭据只在打包步骤注入，切勿提交或写入客户端。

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
3. 安装前保存本机暂存卡片，等同步和分析结束。备份只含工作区已保存内容，不含首页留言和本机草稿。确认备份失败、签名主体不符、文件损坏均不能安装。成功后核对版本和数据，从备份恢复到新目录抽查。发布者主体变更前要用旧证书发布兼容过渡版。
4. 发现严重问题时暂停推广，保留原始校验信息，发布更高版本号的修复版。不要直接用旧程序覆盖已经迁移过的工作区。正式放量前还要评估 Electron 版本支持状态、第三方依赖许可和安全更新计划。

图标源文件在 `site/inkframe.svg`。更换后在 macOS 仓库根目录执行 `pnpm exec electron scripts/build-icons.cjs`，将生成的 1024 PNG、多尺寸 ICO 和 ICNS 一并提交。

官网由 **Website** 工作流部署 `site/`，当前公网地址是 [https://asxiuxiu.github.io/inkframe/](https://asxiuxiu.github.io/inkframe/)。发布源在仓库 **Settings → Pages** 中设置为 **GitHub Actions**。

## 真实模型跑测

改动提示词、Agent 工具、harness 或分析界面后，本机有 dev key 时直接用真实模型验证（规范见 `docs/development/CONVENTIONS.md` §一）。

### 1. 本机配置（不进仓库）

放在配置目录，默认是 `%APPDATA%\inkframe\`（打包后的应用是 `%APPDATA%\墨构 INKFRAME\`；macOS / Linux 用 skill 的 `detect` 看实际目录）。数据目录是 `.../data` 时，配置就放在它的上一级，`data` 里的旧文件也能读到。

开发模式用 `electron apps/desktop/dist/main.js` 启动时，Electron 的 userData 是 `%APPDATA%\Electron`；应用会自动读同级的 `%APPDATA%\inkframe` 与 `%APPDATA%\墨构 INKFRAME`，所以按文档放 `%APPDATA%\inkframe` 仍然有效。

推荐用 skill 一次写好（自动探测目录、校验 `/models`、回填真实模型清单）：

```bash
pnpm models detect
pnpm models apply --preset deepseek --key sk-...
```

（等价于 `node skills/inkframe-model-config/scripts/inkframe-models.mjs …`；skill 装到 agent 的 skills 目录后直接用脚本即可。）

也可以手写 `models.json`：

```json
{
  "presets": [
    {
      "key": "samplegw",
      "label": "SampleGW (本地测试)",
      "protocol": "openai-chat",
      "baseUrl": "https://gateway.example.com/v1",
      "models": [{ "id": "deepseek-v4.1-flash", "displayName": "DeepSeek v4.1 Flash", "contextWindow": 1048576 }]
    }
  ],
  "keys": { "samplegw": "sk-..." },
  "default": "samplegw/deepseek-v4.1-flash"
}
```

仍兼容旧的 `presets.json` 与 `dev-keys.json`（`{ "samplegw": "..." }`）；同名预设以 `models.json` 为准。格式示例见 `docs/development/fixtures/models.example.json`。应用启动时会把有密钥的预设自动导入「设置 · 模型来源」，没有可用默认模型时自动选第一个，所以打开应用就能直接分析。密钥不写进数据库或系统安全存储，请求时按来源回查配置；改完密钥下一次请求即生效；改预设后打开一次设置页或重启应用同步。

skill 的完整说明在 `skills/inkframe-model-config/SKILL.md`。打包时把整个 skill 目录作为 `extraResources` 带进应用资源（例如 `{ "from": "skills/inkframe-model-config", "to": "skills/inkframe-model-config" }`），终端用户就能用同一个 skill 配模型。

另需把真实书放在 `corpus/《极道天魔》作者：滚开.txt`（已被 `.gitignore` 忽略）。

### 2. 运行

```bash
pnpm build          # 界面跑测用打包后的桌面应用
pnpm test:real      # 先跑 harness 级跑测，再跑界面边跑边看
```

- `packages/server/test/*.real.test.ts`：直接驱动 harness，输出完成状态、角度覆盖、模型轮次、失败调用、token，以及全部节点（含它回答的问题）与关系的文字，供人工对照 `docs/design/lens-rubrics/` 的评审样例判断分析质量；`discussion.real.test.ts` 另外围绕节点讨论三轮（问依据、提异议、补原文）并重新检查一个节点，输出每轮的问答原文与引文定位情况；`practice.real.test.ts` 用真实书原文建一个来源节点，对开篇结构与正文各提交一次，输出三段反馈全文与被丢弃的条目；`method.real.test.ts` 从一条用户结论和一段讨论各请一次 AI 方法建议，输出草稿全文，并确认方法表没被写入；

- `e2e/*.real.spec.ts`：在桌面应用里导入真实书、发起运行，检查节点逐步出现、视图一致、证据跳转与返回、在检查器里和真实模型讨论一个节点、从节点新建练习并等真实反馈出现，截图在 `e2e/.artifacts/shots/real-*.png`。

可选环境变量：`INKFRAME_REAL_PRESET`（默认 `samplegw`）、`INKFRAME_REAL_MODEL`（默认该预设的第一个模型）、`INKFRAME_REAL_FROM` / `INKFRAME_REAL_TO`（默认第 1–3 章）、`INKFRAME_REAL_DEPTH`（`quick` 默认 / `deep`，只作用于 harness 层跑测）。没有 dev key 或真实书时全部跳过；日常 `pnpm test` 与 `pnpm test:e2e` 不调用真实模型。

## e2e 在后台运行

`pnpm test:e2e` 与 `pnpm test:real` 的界面部分默认把桌面应用窗口放在屏幕外、不抢焦点（`INKFRAME_BACKGROUND_WINDOW=1`，见 `playwright.config.ts`），跑测时可以照常用电脑。想在前台看着跑：

```bash
INKFRAME_BACKGROUND_WINDOW=0 pnpm test:e2e
```

Windows 上首次保存 API Key 要等系统主密钥写进 `userData/Local State`（约 10 秒，见 `docs/development/CONVENTIONS.md`「已知的坑」）。`e2e/globalSetup.ts` 整轮只预热一次，之后每个用例的新 profile 复制它；`s8-backup.spec.ts` 故意不复制，验证真实的首次保存与强杀后仍可解。

## 备份、导出与诊断的位置

桌面应用把它们放在工作区之外的 `userData` 下：`backups/`、`exports/`、`restored/`、`diag.log`；切换过的工作区记在 `userData/workspace.json`。独立运行本地服务时放在工作区目录旁边（`<工作区>-backups` 等），也可以用 `INKFRAME_BACKUP_DIR` / `INKFRAME_EXPORT_DIR` / `INKFRAME_RESTORE_DIR` / `INKFRAME_DIAG_FILE` 指定。

## VSCode 调试

按 `F5` 选择调试配置：

- **调试桌面应用**：完整构建后调试 Electron 主进程，加载构建产物
- **调试桌面应用（连接 Vite）**：只构建 Node 端，界面来自 Vite 开发服务器
- **调试渲染进程**：启动 Vite 并在 Chrome 里调试界面
- **完整调试环境（主进程 + 渲染进程）**：同时启动后两个

## VSCode 任务

`Ctrl+Shift+P` → `Tasks: Run Task`。标签前缀就是分组；测试类任务在独立面板静默运行，e2e 默认把窗口放在屏幕外。

| 任务 | 对应命令 | 说明 |
|---|---|---|
| 开发：热更新开发环境（渲染进程 + 桌面应用） | `pnpm build:node` 后并行两项 | 日常开发用这个 |
| 开发：渲染进程（Vite） | `pnpm dev:renderer` | 只启动 Vite |
| 开发：桌面应用（连接 Vite） | `INKFRAME_RENDERER_URL=… pnpm dev:desktop` | 主进程或本地服务改动后重跑 |
| 开发：启动已构建的桌面应用 | `pnpm build && pnpm start` | 与发布时一致 |
| 构建：完整构建 | `pnpm build` | 默认构建任务 |
| 构建：仅 Node 端 | `pnpm build:node` | |
| 构建：清理构建产物 | `tsc -b --clean` 并删 `apps/renderer/dist` | |
| 检查：类型检查 / 代码规范 / 代码规范并自动修复 | `pnpm typecheck` / `pnpm lint` / `pnpm lint --fix` | |
| 检查：提交前全套（规范 + 类型 + 单测） | 三项依次运行 | 任一失败即停 |
| 测试：单元测试 / 单元测试（监听） | `pnpm test` / `pnpm test:watch` | 默认测试任务 |
| 测试：当前文件的单元测试 | `vitest run <当前文件>` | |
| 测试：e2e（后台） / e2e（前台可见） | `pnpm test:e2e`（前台版设 `INKFRAME_BACKGROUND_WINDOW=0`） | 先完整构建 |
| 测试：当前文件的 e2e（后台） | `playwright test <当前文件>` | |
| 测试：e2e 交互界面 | `pnpm test:e2e:ui` | |
| 测试：真实模型跑测 / 当前文件的真实模型跑测 | `pnpm test:real` / `vitest run --config vitest.real.config.ts <当前文件>` | 需要 dev key，会产生费用 |
| 工具：性能基准 | `pnpm bench` | |
| 工具：预览官网 | `python -m http.server 5917 --directory site` | |

## 开发提示

1. **改界面**：Vite 热更新，无需重启。
2. **改主进程或本地服务**：重新运行「开发：桌面应用（连接 Vite）」，它会用最新的 Node 端构建。
3. **调试界面**：桌面应用里按 `Ctrl+Shift+I` 打开开发者工具。

## 项目结构

```
inkframe/
├── apps/
│   ├── desktop/      # Electron 主进程
│   └── renderer/     # React 渲染进程
├── packages/
│   ├── cli/          # 命令行工具
│   ├── core/         # 核心业务逻辑
│   ├── db/           # 数据库层
│   ├── server/       # 本地服务器
│   └── shared/       # 共享类型和工具
├── e2e/              # Playwright e2e 与假模型
├── bench/            # 性能基准
├── site/             # 产品官网（静态页面）
└── docs/             # 需求、路线图、架构与设计
```

## 官网

`site/` 是产品官网，纯静态页面（`index.html` + `styles.css` + `main.js`），没有构建步骤和依赖。本地预览：

```bash
cd site && python -m http.server 5917
```

示例作品《雾港守灯人》《沙漠驿站的最后一桶水》都是虚构的；官网不得使用真实作品的文本或截图。
