# 墨构 INKFRAME 开发指南

## 快速开始

### 1. 安装依赖
```bash
pnpm install
```

### 2. 开发模式

#### 方式一：使用 VSCode Tasks（推荐）

按 `Ctrl+Shift+P` 打开命令面板，输入 `Tasks: Run Task`，选择：

- **`dev: 完整开发环境（两个终端）`** - 一键启动渲染进程和桌面应用（推荐）
- `dev: 启动开发环境` - 构建并启动渲染进程
- `dev: 启动渲染进程` - 仅启动 Vite 开发服务器
- `dev: 启动桌面应用` - 仅启动 Electron 应用

**快捷键**：按 `Ctrl+Shift+B` 运行默认构建任务

#### 方式二：命令行手动启动

终端 1 - 启动渲染进程（Vite 开发服务器）：
```bash
pnpm dev:renderer
```

终端 2 - 启动桌面应用：
```bash
pnpm dev:desktop
```

#### 方式三：一键启动（先构建再启动渲染进程）
```bash
pnpm dev
```

### 3. 生产模式

构建并启动：
```bash
pnpm build
pnpm start
```

## 真实模型跑测

改动提示词、Agent 工具、harness 或分析界面后，本机有 dev key 时直接用真实模型验证（规范见 `docs/development/CONVENTIONS.md` §一）。

### 1. 本机配置（不进仓库）

放在数据目录 `%APPDATA%\inkframe\`（macOS / Linux 为 `~/.local/share/inkframe/`）：

- `presets.json`：供应商预设，格式同 `docs/development/fixtures/presets.example.json`；
- `dev-keys.json`：`{ "<预设 key>": "<API key>" }`，例如 `{ "samplegw": "..." }`。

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

按 `F5` 或选择调试配置：

- **调试桌面应用** - 调试 Electron 主进程
- **调试渲染进程** - 在 Chrome 中调试渲染进程
- **完整调试环境** - 同时启动两个调试器

## 常用命令

| 命令 | 说明 | VSCode Task |
|------|------|-------------|
| `pnpm dev` | 构建 Node 端并启动渲染进程 | `dev: 启动开发环境` |
| `pnpm dev:renderer` | 仅启动渲染进程（Vite） | `dev: 启动渲染进程` |
| `pnpm dev:desktop` | 仅启动桌面应用 | `dev: 启动桌面应用` |
| `pnpm build` | 完整构建（Node + Renderer） | `build: 完整构建` |
| `pnpm build:node` | 仅构建 Node 端 | `build: 仅构建 Node 端` |
| `pnpm start` | 启动已构建的桌面应用 | - |
| `pnpm test` | 运行单元测试 | `test: 运行单元测试` |
| `pnpm test:watch` | 监听模式运行测试 | `test: 监听模式` |
| `pnpm test:e2e` | 运行 E2E 测试 | `test: E2E 测试` |
| `pnpm test:e2e:ui` | UI 模式运行 E2E 测试 | `test: E2E UI 模式` |
| `pnpm test:real` | 真实模型跑测（本机有 dev key 时） | - |
| `pnpm typecheck` | TypeScript 类型检查 | `typecheck: 类型检查` |
| `pnpm lint` | ESLint 检查 | `lint: 代码检查` |

## 开发提示

1. **修改样式后**：Vite 会自动热更新，无需重启
2. **修改主进程代码后**：需要重新运行 `build: 仅构建 Node 端` 任务并重启桌面应用
3. **端口**：渲染进程默认运行在 `http://localhost:5273`
4. **调试**：桌面应用启动后，按 `Ctrl+Shift+I` 打开开发者工具
5. **任务面板**：VSCode 底部会显示所有运行中的任务，可以方便地查看日志和停止任务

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
└── docs/             # 文档和设计资源
```

## 官网

`site/` 是产品官网，纯静态页面（`index.html` + `styles.css` + `main.js`），没有构建步骤和依赖。本地预览：

```bash
cd site && python -m http.server 5917
```

示例作品《雾港守灯人》《沙漠驿站的最后一桶水》都是虚构的；官网不得使用真实作品的文本或截图。
