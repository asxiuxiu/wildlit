# 墨构 INKFRAME · 技术选型决议

- **版本**：v1.1
- **日期**：2026-12-08
- **适用范围** 本文保留当时的选型依据。旧练习需求编号仅供兼容维护，后续开发按[新版需求](../PRD.md)和[路线图](../ROADMAP.md)执行。
- **性质**：记录「选了什么、为什么、否掉了什么、能不能反悔、现在是否已落地」。架构细节见 `ARCHITECTURE.md`，工程约定与实现要点见 `CONVENTIONS.md`。

---

## 一、环境基线（已实测）

| 项 | 值 | 影响 |
|---|---|---|
| 操作系统 | Windows 10/11 x64 | 密钥存储走 DPAPI，文件对话框走 Win32 |
| Node | v22.22.3 | 可直接用原生 ESM、`fetch`、`AbortSignal` |
| npm / pnpm | 10.9.8 / 10.33.0 | 用 pnpm workspace |
| Rust 工具链 | **不存在**（`cargo`、`rustc` 均不在 PATH） | Tauri 需额外安装与学习成本，本阶段排除 |
| 参考书 | 8,516,568 B，GB18030，4,381,356 字，120,027 行，1213 个章节标记，116,378 个全角缩进段 | 决定了导入、索引、虚拟化的性能预算 |

---

## 二、决策总表

| # | 决策 | 结论 | 可逆性 | 状态 |
|---|---|---|---|---|
| D1 | 桌面外壳 | Electron 33+ | 高（渲染层是纯 Web） | 已落地 |
| D2 | 实现语言 | 全栈 TypeScript，无 Rust | 中 | 已落地 |
| D3 | 进程架构 | 独立 `core` Node 进程 + 薄壳 Electron | 高 | 已落地 |
| D4 | 存储 | SQLite（better-sqlite3）+ FTS5 | 中（驱动可替换） | 已落地 |
| D5 | 正文模型 | 不可变 block 流 + 章节区间视图 | **低（最难改）** | 已落地 |
| D6 | 状态模型 | 来源 / 审阅 / 有效性三轴分离 | 中 | 已落地 |
| D7 | 分析镜头 | 版本化受控 JSON，非代码 | 中 | 已落地 |
| D8 | 证据定位 | harness 权威定位，模型只提供引文 | 中 | 已落地 |
| D9 | 前端栈 | React 19 + Vite + TanStack Query + Zustand + Tailwind | 高 | 已落地 |
| D10 | 阅读器 | 自研虚拟列表，不用编辑器充当阅读器 | 中 | 已落地 |
| D11 | 练习正文 | 段落化纯文本模型，暂不引入富文本编辑器 | 高 | 已落地 |
| D12 | 图谱渲染 | React Flow + elkjs(worker) + 虚拟列表 | 高（有适配接口） | 已落地 |
| D13 | 视图状态 | 布局持久化，与语义数据物理分离 | 高 | 已落地 |
| D14 | 密钥 | Electron `safeStorage`（Windows DPAPI） | 中 | 已落地 |
| D15 | MCP 暴露 | 与本地服务同进程，streamable HTTP | 高 | 未开始（P1） |
| D16 | 工程 | pnpm workspace + vitest + Playwright | 高 | 已落地 |
| D17 | 测试基准 | 合成小书为主，真实书为可选集成用例 | 高 | 已落地 |

---

## 三、逐项理由

### D1 · Electron 而非 Tauri

**选它**：渲染层要的是高信息密度工作台、可折叠面板、画布、虚拟列表——这四样在 Web 技术里最成熟。Node 侧同时能拿到 SQLite、文件系统、密钥存储、MCP SDK、各家模型 SDK。

**否掉 Tauri 2**：本机没有 Rust 工具链；更关键的是 Agent 循环、SQLite 仓储、流式取消这三块如果要在 Rust 侧重写，拆书 Agent 的迭代成本会翻倍，而它恰恰是整个产品方向的第一次真实检验——把风险押在语言迁移上不划算。

**代价**：安装包约 100–150 MB，冷启动约 1.5–2.5 s。可接受，因为这是单机工具而非分发型产品。

**何时该反悔**：如果将来要上 Mac 并严格要求包体，渲染层可原样复用，只换壳。

### D2 · 全 TypeScript

**选它**：领域模型、镜头 spec、工具入参出参、HTTP 契约四者能用同一份 Zod schema 表达，校验点和类型定义不重复。MCP 官方 SDK 是 TS 一等公民。

**代价**：CPU 密集任务（布局计算、大文本正则）需要放 worker，不能靠语言原生性能。已通过 D12 的 worker 方案处理。

### D3 · 独立 core 进程

**选它**：三个具体收益，不是风格偏好。

1. **原生模块简单。** `better-sqlite3` 编译一次，被 core 独占。
2. **Agent 不阻塞 UI。** 长任务与流式事件天然隔离。
3. **同一入口可无 UI 运行。** `node packages/server/dist/main.js` 就能跑完整链路，拆书 Agent 可以先在终端里验证，不必等界面。

**握手**：core 绑定 `127.0.0.1:0`，向 stdout 打一行 `{"port":54321,"token":"..."}`；Electron main 读取后注入 preload。所有请求带 `X-Inkframe-Token`，token 每次启动重新生成，不落盘。

**否掉「全塞主进程」**：MCP 对外暴露时仍要另起进程，等于两份实现。
**否掉「utilityProcess」**：Electron 官方做法，但拿不到独立可执行的 CLI 入口，Agent 的验证会被界面卡住。

### D4 · SQLite + FTS5

**选它**：单文件、事务、递归 CTE 做图层遍历、FTS5 同时服务「全文搜索」和「Agent 检索工具」两个需求。4.4 M 字完全在舒适区，整库预计 < 120 MB。

**驱动**：`better-sqlite3`，同步 API 在 core 进程里最简单。需要 `@electron/rebuild` 一次。驱动包在 `SqliteDriver` 接口后，将来 Electron 内置 Node 24 后可换 `node:sqlite`，无需改仓储层。

**中文分词问题（导入前必须先解决）**：FTS5 的 `unicode61` 会把连续汉字当成单个 token，导致「金手指」这类 3 字词搜不到。两条路：

- `tokenize='trigram'`：原生支持 CJK 子串匹配，但索引体积约为正文 3 倍，且查询需 ≥3 字；
- 入库前用 jieba 预分词 + `unicode61`：索引小，但需要维护词典，且高亮映射要自己做。

**决议**：先做一个 0.5 天的 spike，在真实书上测两者的建索引耗时、索引体积、10 组查询的召回与延迟，把数字写进本文件的追加记录里再定；2 字查询无论哪种都降级为 `LIKE` 扫描（116 k block，实测量级为几十毫秒）。**在 spike 出结论前不改任何上层代码**——搜索接口签名对两种方案是同一份。

### D5 · 不可变 block 流（本次最重要的一条）

PRD `DEC-003`「章节重切只改变章节与段落的归属，不改写原始正文」+ `DEC-004`「稳定文本锚点」两条合起来，已经把数据模型锁死了：

```text
book.text            整本正文，一行，永不改写
block(id, offset, length, kind)   正文切成的不可变片段，id 全书单调递增
chapter(start_block, end_block)   章节只是 block 区间
```

因此：

- 重切 = 只改 `chapter` 表的区间，**锚点按构造不会失效**；
- 证据 = `(block_id, char_start, char_end, quote)`，与章节无关；
- 用户改章节标题、合并、拆分，全部不影响任何已建证据。

**如果把正文存成「一章一个字符串」，证据在第一次重切后必然全废，且无法回补。** 这条是低可逆性决策，必须在导入器落地的同一天定死。

### D6 · 状态三轴

PRD `DEC-046` 把「AI 草稿 / 讨论中 / 待重读 / 有争议 / 用户确认 / 可能过期」列为同一组状态。这六个值不同维度，混成一个 enum 会让 `DEC-024`（上层标记可能过期、不静默改写）无法实现，因为「可能过期」是**算出来的**，不是用户或 AI 设的。

| 轴 | 取值 | 谁写 |
|---|---|---|
| `origin` | `ai` / `user` | 创建时 |
| `review` | `draft` / `discussing` / `confirmed` / `disputed` / `needs_reread` | 用户操作或讨论状态迁移 |
| `validity` | `fresh` / `potentially_stale` | **读取时计算，不入库** |

计算方式：节点写入时记 `children_hash`（其子节点内容哈希的排序拼接），读取时重算子节点哈希，不等即 `potentially_stale`。这样既不需要触发器，也不会因为漏写而失效。

### D7 · 镜头是数据

旧版 `LENS-087`、`PRAC-080`、`PRAC-084` 将练习生成与镜头绑定。下例保留当时的结构。新版镜头继续使用版本化定义驱动提示词与校验，新增镜头无须提供练习配置。

```ts
LensSpec = {
  key, version, name, description,
  scope: 'selection' | 'chapter' | 'chapter-range',
  questions: string[],
  nodeTypes: NodeTypeRef[],        // 必须来自受控注册表
  relationTypes: RelationTypeRef[],
  evidencePolicy: 'required' | 'optional',
  outputContract: { minNodes, requireEachNodeType?: boolean },
  exerciseHooks: { artifactKinds: string[], feedbackFocus: string[] }
}
```

`nodeTypes` 只能引用注册表里的键，不能自带字段——这就是 `LENS-085`「不能执行任意脚本、不能扩大 AI 权限」的实现方式。版本化字段让 `AI-015`（历史运行保留当时含义）自动成立。

### D8 · 证据由 harness 定位

**模型只输出引文（quote），绝不输出 block 号和字符偏移。** harness 拿到引文后自己检索、自己对位、自己写偏移；定位失败就拒绝建节点，并把失败原因返回给模型让它重试。

这一条的价值：把「AI 编造一个看起来对的跳转」变成**结构上不可能**。`DEC-033`「不伪造跳转」不需要靠提示词约束，靠契约就够了。

### D9 · 前端栈

React 19 + Vite + TanStack Query（把本地服务当远端服务对待，缓存与失效逻辑免费）+ Zustand（纯 UI 状态）+ Tailwind（工具类可按需使用，视觉以语义 CSS 变量为准）。

D18 · UI 令牌与陪伴主题（2026-12-09）：直接复用 `INKFRAME_App_References/tokens/inkframe.tokens.css` 与 `inkframe.companion-themes.css`，默认 `mochi + light`。角色、明暗、氛围、减少动态分别写根元素属性；主题切换不重挂 React 工作区。陪伴组件只订阅真实事件，可 quiet/隐藏插画，不保存业务状态。已实现页面以应用为准，P1/P2 页面参照保留的原型，禁止把原型演示数据接入正式 UI。

不用 Next.js：没有 SSR 场景，路由只有工作台切页。
不用 Redux：服务状态和 UI 状态分开管更省事。

### D10 · 阅读器自研

阅读器要的是：按段虚拟化、段落级高亮、锚点滚动定位、独立排版。用 CodeMirror/ProseMirror 当阅读器会带来光标、选区、输入法、撤销栈这些完全不需要的复杂度，还会让「参考原文不可变」变得难以保证。

**做法**：`content-visibility: auto` + 按章分块渲染，章内段落用 `IntersectionObserver` 增量挂载。116 k 段不一次性进 DOM。

### D11 · 练习正文先不引入富文本

`PRAC-040` 要求正文产物有「段落、范围、版本和反馈定位」。这三样用「按空行/换行切段 + 段落稳定序号」就能满足，反馈定位指向 `§3` 这样的段号即可。

TipTap/Lexical 留到实测证明需要行内标注（比如反馈要精确到句中某几个字）时再上。**不为一个还没验证的交互引入一个编辑器框架。**

### D12 · 图谱渲染

先承认这是四种图，不是一种：

| 视图 | 单视图规模 | 实现 |
|---|---|---|
| 结构树 | 1–3 层展开，数百行 | 虚拟列表（`@tanstack/react-virtual`），可折叠 |
| 场景流程 / 爽点链 | 20–80 | React Flow + elkjs |
| 人物关系 | 50–200 | React Flow + 力导向（`d3-force` 预计算后写回坐标） |
| 时间线 | 每章一道 | 自绘泳道，不走画布 |
| 列表 / 表格 | 数千行 | 虚拟表格 |

**否掉 Cytoscape.js**：万级节点性能是本产品的伪需求，单视图超过 200 节点就该折叠成阶段（`GRAPH-013` 本身要求展开/收起）。为它付出的代价是节点无法是富 UI 组件、详情面板要外挂、样式体系与 Tailwind 割裂。

**否掉自绘 SVG**：命中测试、拖拽、缩放锚点、键盘焦点全要自己写，工期约 2–3 倍。

**留退路**：定义 `GraphCanvas` 适配接口（`layout(graph) → Map<nodeId, XY>`、`render(graph, positions)`），换库只换实现。

**布局确定性**：elkjs 在 worker 里跑，结果按 `(viewKind, scopeKey)` 存进 `view_state`。同一份数据每次打开坐标一致，`GRAPH-024` 的「返回原位置」才有意义。

### D13 · 视图状态与语义分离

`GRAPH-040` 要求坐标、缩放、折叠只属于视图。物理上也分开：`view_state` 表只存 `{positions, zoom, pan, collapsed[], filters}`，导出时默认剔除。

### D14 · 密钥

Electron `safeStorage`（Windows 下即 DPAPI，绑定当前用户账户）加密后写入应用数据目录的 `secrets.bin`。不用 `keytar`：它是原生模块，多一份编译负担，而 `safeStorage` 已经满足 `MODEL-005`「操作系统安全存储」。

界面只回显 `sk-…abcd` 形式掩码。日志与导出包在序列化层白名单取字段，不靠「记得别写」。

### D15 · MCP

与 core 同进程，`@modelcontextprotocol/sdk` 的 streamable HTTP 挂在 `/mcp`。工具注册表只有一份，应用内 Agent 和外部客户端调的是同一批 handler，`HARNESS-008`「结果同构」因此是结构保证而非约定。

默认只读；写工具需要用户在一次会话内显式授权，授权存在内存里，随进程退出消失（`HARNESS-009`）。

### D16 · 工程

pnpm workspace；vitest 跑单测与集成；Playwright 跑 Electron 端到端。约定：core 包零 I/O 依赖，违者由 lint 规则（`eslint-plugin-boundaries`）挡住。

### D17 · 测试基准

`corpus/` 在 `.gitignore` 里，CI 不能依赖它。所以：

- 主力夹具是**合成小书**（5 章、约 1.2 万字，UTF-8 与 GB18030 各一份），覆盖全角缩进、空行、卷标、错位标题等边角；
- 真实书用例标记为 `@real-book`，检测到 `corpus/` 存在才运行；
- 锚点解析写**属性测试**：随机重切 1000 次，断言所有锚点仍 `resolved`。这是 `DEC-003`/`DEC-004` 的机器化证明。

---

## 四、未决

| # | 问题 | 影响 | 需要谁定 |
|---|---|---|---|
| U1 | 内置 `samplegw` 来源的地址与协议从哪来（`MODEL-008`） | 决定模型配置能否「开箱即用」 | **已决**：改为供应商预设（`MODEL-008`/`010`），预设只含名称/协议/地址/模型清单，密钥由用户自填。产品不分发密钥 |
| U2 | FTS5 分词方案（见 D4） | 索引体积与召回 | **已决**：trigram，2 字及以下降级 LIKE（见 D4 追加记录） |
| U3 | 长任务是否允许后台继续（窗口最小化/关闭） | 影响 core 生命周期 | 用户 |
| U4 | 导出格式：只导 JSON，还是同时导 Markdown 合集 | 影响导出能力 | **已决**：两种都导；JSON 可再导入，Markdown 给人读 |

**U1 说明**：`MODEL-005` 要求密钥不进源码。所以「内置来源」只能是**来源模板**（名称、baseUrl、协议），密钥仍须用户首次填写一次，之后由 DPAPI 保管。若希望真正零配置，需要在安装包外提供一个受控的凭据注入方式——这属于产品决策，不属于技术选型。

---

## 五、D4 追加记录 · 2026-12-08（索引方案实测）

环境：Windows 11 / Node 22.22.3 / better-sqlite3 13.2.0（SQLite 3.54.1）。
样本：真实书归一化后 4,261,324 字、120,021 个 block（116,381 段）。
脚本：`bench/fts-spike.ts`（定案后已删除，可从提交 `8e02ed8` 找回）。

| 指标 | trigram | unicode61 |
|---|---|---|
| 建索引耗时 | 1.7–2.5 s | 0.54–0.71 s |
| 索引体积 | 29.9 MB | 12.3 MB |
| 「金手指」3 字 | 1 条 | 0 条 |
| 「气血」2 字 | 0 条（需 LIKE 降级） | 1 条（整 token 偶然命中） |
| 「血」1 字 | 0 条（需 LIKE 降级） | 5 条（整 token 偶然命中） |
| 查询延迟 | 0.1–0.2 ms | 0.1 ms |

查询样本只取字面串（1/2/3 字各一）。分析概念（爽点、期待、伏笔）不是检索词，由拆书 Agent 读原文建节点，不参与本表对比——搜索只做原文定位。

**jieba 列未测**：`nodejieba` 需要原生编译，违反依赖规则（`CONVENTIONS.md` §一）；纯 JS 的 `segmentit` 没有 license 字段，不能作为候选。未分词的 unicode61 对任意子串召回接近 0，已足以排除「词典分词 + unicode61」中不引入分词器的形态；如果将来引入分词器，需要补测这一列。

**决议**：`tokenize='trigram'`。2 字及以下查询在仓储层降级为 LIKE 全表扫描，实测首屏 50–120 ms、缓存后 4–5 ms，均在 150 ms 预算内。索引体积增加到 29.9 MB，仍远低于整库 120 MB 的预期上限。
