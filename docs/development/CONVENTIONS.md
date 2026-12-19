# 工程约定与实现要点

本页记录工程约定、全局护栏和实现经验。此前已完成的 P0 范围对应旧版需求。新版交付条件见[路线图](../ROADMAP.md)，练习相关约定仅用于维护历史数据兼容。另见[架构](ARCHITECTURE.md)与[技术选型](TECH_DECISIONS.md)。

## 一、工程约定

- **契约先行**：接口改动先改 `packages/shared` 的 zod schema，再改实现，最后改调用方。每个 schema 导出 `z.infer` 类型，不手写重复 interface。
- **迁移只增**：可以加表、加列、加索引；不改列名、不改语义、不删列。需要变更时加新列，旧列保留。文件名 `NNN_描述.sql`，只前进；回滚靠备份恢复。
- **依赖**：新增运行时依赖必须用途不可替代、无原生编译（`better-sqlite3` 除外）、许可证 MIT / Apache-2.0 / BSD。
- **提交**：契约变更与界面实现分开提交，方便回退。
- **测试**：锚点、区间覆盖、失效计算、证据定位必须有单测；合成夹具优先，真实书用例在 `*.real.test.ts`。改提示词、工具、harness 或分析界面时，本机有 dev key 就跑 `pnpm test:real`（见 `DEV.md`），假模型只证明工程路径。
- **e2e 在后台运行**：窗口放到屏幕外、不抢焦点；`INKFRAME_BACKGROUND_WINDOW=0` 可在前台看着跑。用例走接口准备数据，只在界面上验证要验证的那一段，整轮控制在两分钟内。
- **五态先行**：加载、空、错误、取消、过期是界面的一部分，不是收尾工作；不用全屏转圈代替骨架。

## 二、全局护栏

违反任一条，即使功能可用也算不合格。

| # | 护栏 | 依据 |
|---|---|---|
| G1 | `core` 不得 import `fs` / `net` / `electron` / `db` | 领域层可纯函数测试 |
| G2 | 渲染层不得直连数据库或文件系统，也不得引用 `@inkframe/core` | 数据都经本地服务 |
| G3 | 坐标、缩放、折叠不得进入语义表 | GRAPH-040 |
| G4 | 不用一列 `status` 承载来源、审阅、有效性 | DEC-046 |
| G5 | 模型不得输出段号或字符偏移，位置只由 harness 定位 | DEC-004 |
| G6 | 读取路径不得写节点内容 | DEC-024 |
| G7 | GET 接口不得触发 AI 调用 | DEC-052 |
| G8 | 密钥不得进入日志、导出、错误信息 | MODEL-005 |
| G9 | 不为「以后可能用到」提前建通用插件或脚本系统 | LENS-085 |
| G10 | 不用全屏转圈或居中转圈代替骨架 | 交互契约 |
| G11 | 不得对正文表执行 UPDATE | DEC-003 |
| G12 | 书中判断由 Agent 阅读原文并给出证据，不能靠检索、词频、正则或打分公式判定。问答补充书外常识时须标明边界 | 3.9 |


## 三、实现要点

### 阅读与导入

- 首章从全书第一个段落开始，书名、作者、简介归入第 1 章。
- 正文字数按换行归一后的长度计；章节字数按非空白字符计。
- 搜索是原文定位（trigram FTS，短词降级 LIKE），不承担分析。
- 从图谱跳到原文核对证据时，不覆盖读者自己保存的阅读位置。

### 拆书 Agent

- 镜头 = 一组节点类型（角度）+ 关系类型 + 练习设置。节点类型在 `core/src/lens/nodeTypes.ts` 声明问题、阅读指引、attrs 结构；按章计数的类型声明 `perChapter`，回答读者问题的类型声明 `askedByReader`。新增镜头只加 JSON 与类型，不改 harness。
- 自由提问（`ask:2`）将问题存入 `run.question`，选段、章节与可用的章内起始段号存入 `run.scope.selection`。段号与 `read_blocks` 一致，从 1 开始且计入空行。先核对原文，再以一个 `finding` 保存回答和 1–2 条引文。首句能答清时可省略 `summary`。不生成写作属性或关系，旧版 `ask:1` 的结果、属性与讨论保留。
- 按拆法分析时，只提示缺少的必需角度，允许零条关系。可用视图由完整结果决定，筛选不改变视图集合。见[交互规范 §4.4](../design/INTERACTION_SPEC.md#44-分析证据与返回)。
- 证据不成立就不建节点；引文由 harness 在已读范围内逐字定位。
- 「包含」是唯一参与失效计算的关系，不进拆书提示词，只由用户添加；失效只向上传播一层，用户逐层确认。
- 事件先落库再转发，SSE 可续传；本地服务启动时把 10 分钟无活动的运行标为失败并保留节点。

### 讨论与结论

- 讨论引文写在 `[[ ]]` 里，回复结束后定位，唯一命中才给跳转。讨论里引用的原文不写成节点证据，讨论不改节点。
- 结论改正文时新起一行并 `supersedes` 旧行；删除是软删除。
- 节点编辑用乐观锁（`If-Unmodified-Since` 带 `updated_at`）。

### 练习

- 产物注册表（`core/src/practice/artifacts/`）：一种产物 = 内容 schema + 空白内容 + 空白判定 + 可定位片段 + 专属检查 + 比较。已实现开篇结构、正文、场景清单；提交、版本、反馈、比较只认这个接口。
- 场景清单的场景 id 稳定（`s1`、`s2`…），移动与删除别的场景不改 id，反馈定位键是 `field:<场景id>.<栏>`。
- 创建与新一轮作答只接受空白内容（`PREFILL_REJECTED`）；重写由服务端从版本快照复制。
- 反馈分两步：机器校验立即返回，模型部分后台生成；防代写扫描丢弃示范句，界面只说丢了几条。
- 定稿后数据库触发器兜底，版本行不可 UPDATE。

### 数据与兜底

- 备份在副本里清空 `source_path`、视图状态、设置与索引后 VACUUM；恢复只进新目录，三项校验全过才可切换。
- 导出按白名单逐列 SELECT；再导入遇到同 id 整体拒绝，不覆盖。
- 诊断日志只有事件码、耗时、计数和版本，结构上不能放正文或路径。

### 多设备同步

- 设计见 `docs/design/SYNC.md`，代码在 `packages/server/src/sync/`。令牌和数据密钥只在安全存储（`sync-github-token`、`sync-dek`），从没连接过同步的工作区启动时不碰安全存储。
- 新增要同步的表或列：改 `sync/snapshot.ts` 的 `TABLES`（白名单列、主键、存 block id 的列与 JSON 列、本书与跨书范围的 WHERE），有父表的加进 `FOREIGN_KEYS`。新的标识如果每台设备不同，要像 book/block/lens 一样在序列化时转换。
- 章节表整体合并（`_chapters`），不按行；本机写不进去的行在基线里记 `!` 前缀，只在云端保留，不算本机删除。
- 测试：`packages/server/test/fakeGitHub.ts` 是进程内的假 GitHub，`sync.test.ts` 用两个工作区模拟两台设备；`INKFRAME_GITHUB_API` / `INKFRAME_GITHUB_WEB` 指向它。

### 已知的坑

- **开发模式的用户数据目录是 `%APPDATA%\Electron`**：`electron apps/desktop/dist/main.js` 拿不到应用名，Electron 用默认的 `Electron`。模型配置因此会按「配置目录 + 同级旧目录」一起读（`packages/server/src/presets.ts`），`%APPDATA%\inkframe` 里写的 `models.json` / `presets.json` / `dev-keys.json` 仍然有效。不要为了改目录名搬动现有数据库。
- **`appId`（`io.github.asxiuxiu.inkframe`）和 `productName`（`墨构 INKFRAME`）不能改**：在 `scripts/package-windows.mjs` 里。安装版的 userData 目录跟着它们走，改了以后升级会找不到原来的数据库、备份和密钥。
- **升级保护**：启动时有待执行的迁移且不是新库，先自动备份（文件名带 `pre-migrate-vN`，留最近 5 份），备份失败就不迁移；数据版本比应用认识的高（装回了旧版本），不打开数据库，进入维护页提示升级（`WORKSPACE_TOO_NEW`）。
- **Windows 上强杀后 API Key 解不开**：Chromium 的 Local State 主密钥首次加密后约 10 秒才写盘。保存 Key 时要等主密钥落盘再回复（`apps/desktop/src/main.ts`）。e2e 整轮只预热一次主密钥（`e2e/globalSetup.ts`）。
- **禁用端口**：本机动态端口从 1024 起，`listen(0)` 可能分到 10080 等 Fetch 规范的 bad port，Node fetch 与 Chromium 都会拒绝。本地服务与测试都用 `listenLocal` 重抽（`packages/server/src/listen.ts`）。
- **elkjs 0.12 的 partitioning 不生效**。图谱用不可见的章节「闸门」节点约束列顺序。
- **Electron 拉起 core 用系统 node**：打包前需要 `@electron/rebuild` 让 `better-sqlite3` 对齐 Electron ABI。
- **推理模型的输出上限包含思考**：讨论 4000、反馈 8000 token；推理时界面显示「正在思考…」。
