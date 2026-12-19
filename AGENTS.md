# 象外 WILDLIT · 仓库工作指南

象外是本地优先的个人创作工作台。用户从阅读、观察和闲聊出发，按自己的节奏积累、分岔和构思。小说、画面、视频与游戏可以共用一条思路，小说正文由作者自己写。保留原文证据、作者判断、AI 提议和后续修改的来处。包名、安装标识和数据目录沿用 InkFrame。

当前优先打磨 Windows 与 macOS 的稳定性和使用体验。日常开发在本地完成，只有用户明确要求发布时才推送版本标签、触发发布工作流或创建 GitHub Release。

## 先读愿景

[象外为什么出发](VISION.md)是产品取舍的最高依据。涉及产品、交互、模型行为、评测或方向的工作，先读它，再读相关需求。发生冲突时调整下游设计、排期和验收。除非发起人明确要求修订愿景，不随版本改写、压缩或替换它。私人谈话和个人原稿仅保留在本机，不得提交到仓库或用于模型提示、训练和评测。

描述体验改动时，给出一个具体时刻，说明它怎样帮助人发现或表达自己的想法、保住哪项选择，以及什么表现会说明它帮了倒忙。参考[愿景复查](docs/VISION_REVIEW.md)和[人工走查](docs/development/CONVERSATION_SAMPLES.md#从感受到表达)。纯工程改动说明保护的体验或边界即可。

## 开始工作

- 在仓库根目录执行命令。先看 `git status --short`，保留已有改动。沿相关界面、接口和测试确认当前行为，再修改。
- 推荐 Node 24、pnpm 10.33.0。首次安装或锁文件变化后运行 `pnpm install --frozen-lockfile`。跨平台脚本优先用 Node 和路径 API，避免只在一种 Shell 中可用的语法。
- `pnpm dev` 启动桌面和本地服务。界面热更新，Node 端编译通过后重启。需要断点时运行 `pnpm dev:debug`。环境异常先跑 `pnpm dev:check`。安装、目录和排错见 [DEV.md](DEV.md)。
- 日常开发目录为 `~/.inkframe/dev`，可用 `INKFRAME_DEV_HOME` 切换。测试用临时目录、合成作品和模拟服务，避免改动个人书库、真实同步仓库和安装版配置。

## 按任务查阅

| 任务 | 先看 |
| --- | --- |
| 产品范围、验收条件 | [需求基线](docs/PRD.md)、[路线图](docs/ROADMAP.md) |
| 对话、分岔、跨媒介构思 | [对话与积累](docs/design/COLLECTION.md)、[构思](docs/design/PLANNING.md)、[创作](docs/design/CREATION.md) |
| 回想、模型与评测 | [实测记录](docs/development/CONVERSATION_EVAL.md)、[长期记忆提案](docs/design/LONG_TERM_MEMORY.md)、[模型适配提案](docs/design/MODEL_ADAPTATION.md) |
| 界面、导航、键盘与焦点 | [交互规范](docs/design/INTERACTION_SPEC.md)、[设计资料索引](docs/design/README.md) |
| 接口、存储、依赖、迁移 | [工程约定与护栏](docs/development/CONVENTIONS.md)、[架构](docs/development/ARCHITECTURE.md) |
| 拆书、证据与模型质量 | [提示词设计](docs/design/ANALYSIS_PROMPTING.md)、[人工评审样例](docs/design/lens-rubrics/) |
| 同步、授权、口令与恢复 | [同步设计](docs/design/SYNC.md)、[同步实现说明](docs/development/SYNC_HANDOFF.md) |
| 给本机配置模型 | [模型配置 Skill](skills/inkframe-model-config/SKILL.md)、[本机配置步骤](DEV.md#本机模型配置) |

## 实现边界

- API 变更先在 `packages/shared` 定义 Zod 契约并推导类型，再改 `packages/server` 路由、`apps/renderer/src/lib/api.ts` 和使用方。GET 不触发模型调用。
- `apps/renderer` 通过本地服务访问业务数据。原生能力经 `apps/desktop` 的主进程和预加载桥接暴露。渲染层不直接访问文件系统、数据库或领域实现。
- `packages/core` 保持纯计算。`packages/db` 负责持久化，迁移在 `packages/db/migrations` 追加，保留旧字段语义。不要更新原文正文或把画布布局写进语义数据。
- 拆书结论应能回到原文。模型提供引文，由程序定位段落和偏移。区分 AI 草稿、用户结论和练习作答，分别表达来源、审阅和有效性。
- 多步流程要能返回或取消。加载、空、失败、过期要有明确反馈。失败时说明用户能做什么，保留可重试的输入。检查键盘焦点、窄窗口和长文本，避免只靠颜色传达状态。
- 模型配置优先使用应用内复制的 Skill 指令和指定的 `--dir`。不要在聊天、日志、截图、错误信息、导出或提交中暴露密钥。模型配置和密钥不参与书库同步。

## 验证与交付

- 按改动范围运行测试。单测可用 `pnpm exec vitest run packages/server/test/sync.test.ts` 这样的文件级命令。锚点、区间覆盖、失效计算和证据定位的改动要有单测。
- 改界面后在 Electron 中实际走通关键路径和失败恢复。运行桌面用例前先 `pnpm build`，再用 `pnpm exec playwright test e2e/sync.spec.ts` 等对应测试。检查截图和交互结果。启动自检只覆盖基本连通性。
- 提示词、工具、分析流程或分析界面变动，按 [真实模型跑测](DEV.md#真实模型跑测) 验证。区分模拟测试、真实模型结果和跳过的用例。
- 跨模块修改运行 `pnpm lint`、`pnpm build` 和 `pnpm test`。纯文档修改核对命令、链接及引用即可。交付时说明实际验证的平台、结果和未覆盖的风险。
