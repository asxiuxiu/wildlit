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
