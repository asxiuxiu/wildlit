# 墨构 INKFRAME · 架构设计

> 本文记录已有实现的设计。下文练习表、接口和旧界面用于理解历史行为。[新版需求](../PRD.md)已取消练习，兼容和迁移工作见[开发路线图](../ROADMAP.md)。

- **版本**：v1.2
- **日期**：2026-12-09
- **前置**：`docs/development/TECH_DECISIONS.md`
- **性质**：描述分层、数据模型、关键算法与进程契约。不重复 PRD 的产品语义，只说明「这些语义用什么结构承载」。

---

## 一、分层与依赖

```text
┌──────────────────────────────────────────────────────────┐
│ renderer (React)                                         │
│  只认 shared 契约 + HTTP/SSE，不碰数据库、不碰文件系统    │
└───────────────▲──────────────────────────────────────────┘
                │ HTTP + SSE（127.0.0.1，token 鉴权）
┌───────────────┴──────────────────────────────────────────┐
│ server  路由 / 鉴权 / 装配 / 流式事件                     │
├──────────────┬──────────────────┬────────────────────────┤
│ agent       │ mcp               │ views(服务端聚合)      │
│ harness+工具 │ 复用工具注册表     │ 树/流程/时间线投影      │
├──────────────┴──────────────────┴────────────────────────┤
│ db  迁移 / 仓储实现                                       │
├──────────────────────────────────────────────────────────┤
│ core  实体 / 不变量 / 校验 / 状态机  （纯 TS，零 I/O）      │
└──────────────────────────────────────────────────────────┘
```

**硬规则**（由 `eslint-plugin-boundaries` 强制）：

| 包 | 允许依赖 | 禁止 |
|---|---|---|
| `core` | 仅 `zod` | 任何 `fs`、`net`、`electron`、`db` |
| `db` | `core`、`better-sqlite3` | `agent`、`server` |
| `agent` | `core`、`db` | `server` |
| `server` | 全部 | — |
| `renderer` | `shared`（仅类型与 zod schema） | 其余全部 |

这条规则的作用不是整洁，而是让「AI 不直接访问数据库」(`AI-001`) 与「AI 只能通过受控工具写入」(`AI-002`) 变成编译期与运行期双重约束：`agent` 包拿到的仓储对象是**只读投影**，写能力只存在于工具 handler 内部，且 handler 走的是同一个校验器。

## 二、目录

```text
inkframe/
├─ apps/
│  ├─ desktop/              Electron main / preload / electron-builder
│  └─ renderer/             React 19 + Vite
│     └─ src/
│        ├─ workbench/      顶栏、五项导航、面板、陪伴、快捷键与焦点
│        ├─ reader/         阅读器、目录、排版上下文、搜索
│        ├─ library/        书库、导入、章节确认
│        ├─ companion/      角色插画与真实事件映射
│        ├─ graph/          React Flow 画布 + 三种视图投影
│        ├─ inspector/      节点详情、证据、讨论
│        ├─ practice/       练习定义、作答、反馈、版本比较
│        └─ settings/
├─ packages/
│  ├─ core/                 domain/
│  ├─ shared/               zod 契约（HTTP + 工具入参）
│  ├─ db/                   schema/ migrations/ repos/
│  ├─ agent/                harness/ providers/ tools/ prompts/
│  ├─ mcp/
│  └─ server/               main.ts（独立可执行）
├─ fixtures/
└─ docs/
```

`packages/server/dist/main.js` 是一个普通 Node 入口。Electron 用 `process.execPath` + `ELECTRON_RUN_AS_NODE=1` 拉起它；测试直接 `node` 拉起它。同一份代码，两个宿主。

---

## 三、数据模型

### 3.1 正文（不可变）

```sql
CREATE TABLE book (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  source_path   TEXT,              -- 仅本机，不进导出
  source_sha256 TEXT NOT NULL,
  source_charset TEXT NOT NULL,
  char_count    INTEGER NOT NULL,
  imported_at   TEXT NOT NULL
);

-- 一本书一行，永不 UPDATE。重切章节不碰这张表。
CREATE TABLE content (
  book_id TEXT PRIMARY KEY REFERENCES book(id),
  text    TEXT NOT NULL
);

-- 全书单调递增，永不复用。id 就是"位置"的权威。
CREATE TABLE block (
  id       INTEGER PRIMARY KEY,
  book_id  TEXT NOT NULL REFERENCES book(id),
  offset   INTEGER NOT NULL,       -- 相对 content.text
  length   INTEGER NOT NULL,
  kind     TEXT NOT NULL,          -- paragraph | heading | blank
  UNIQUE (book_id, offset)
);

-- 章节只是区间。start_block/end_block 都含端点。
CREATE TABLE chapter (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL,
  ordinal     INTEGER NOT NULL,
  title       TEXT NOT NULL,
  start_block INTEGER NOT NULL,
  end_block   INTEGER NOT NULL,
  source      TEXT NOT NULL,       -- detected | user | merged
  confidence  REAL NOT NULL DEFAULT 1,
  UNIQUE (book_id, ordinal)
);

-- 重切历史只存区间快照，用于「恢复上次切分」
CREATE TABLE chapter_revision (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL,
  payload TEXT NOT NULL, created_at TEXT NOT NULL
);
```

**不变量**：`chapter` 区间必须连续覆盖 `block` 全集，不重叠、无空洞。导入和每次重切后跑一次 `assertChapterCoverage()`，失败则拒绝提交。

### 3.2 锚点与证据

```sql
CREATE TABLE evidence (
  id          TEXT PRIMARY KEY,
  book_id     TEXT NOT NULL,
  block_start INTEGER NOT NULL,
  block_end   INTEGER NOT NULL,
  char_start  INTEGER NOT NULL,    -- 相对 block_start 的文本
  char_end    INTEGER NOT NULL,
  quote       TEXT NOT NULL,       -- 模型给出的引文原文
  quote_hash  TEXT NOT NULL,
  prefix      TEXT, suffix TEXT,   -- 各 24 字上下文，用于漂移后重定位
  status      TEXT NOT NULL,       -- resolved | drifted | unresolved
  snapshot    TEXT,                -- 定位失败时保留的上下文
  located_by  TEXT NOT NULL,       -- harness_exact | harness_near | harness_fts | user
  created_at  TEXT NOT NULL
);
```

偏移只相对于 `block`，不相对于章节。这是重切安全的根源。

### 3.3 结构节点与关系

```sql
CREATE TABLE node (
  id              TEXT PRIMARY KEY,
  book_id         TEXT NOT NULL,
  run_id          TEXT,
  type            TEXT NOT NULL,      -- 受控注册表键
  title           TEXT NOT NULL,
  summary_md      TEXT NOT NULL DEFAULT '',
  attrs           TEXT NOT NULL DEFAULT '{}',
  origin          TEXT NOT NULL,      -- ai | user
  review          TEXT NOT NULL,      -- draft|discussing|confirmed|disputed|needs_reread
  children_hash   TEXT NOT NULL DEFAULT '',  -- 写入时对子节点算的哈希
  content_hash    TEXT NOT NULL,             -- 自身内容哈希
  schema_version  TEXT NOT NULL,      -- 节点类型定义版本
  incomplete      INTEGER NOT NULL DEFAULT 0, -- 取消时留下的半成品
  created_at TEXT, updated_at TEXT
);

CREATE TABLE edge (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL, run_id TEXT,
  type TEXT NOT NULL,                 -- contains|follows|causes|foreshadows|
                                      -- reinforces|pays_off|participates|contrasts|escalates
  from_node TEXT NOT NULL, to_node TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL, review TEXT NOT NULL,
  created_at TEXT
);

CREATE TABLE node_evidence (
  node_id TEXT, evidence_id TEXT,
  role TEXT NOT NULL,                 -- supports | contradicts | illustrates
  PRIMARY KEY (node_id, evidence_id)
);
CREATE TABLE edge_evidence (edge_id TEXT, evidence_id TEXT, role TEXT,
  PRIMARY KEY (edge_id, evidence_id));

CREATE INDEX idx_node_run ON node(run_id);
CREATE INDEX idx_edge_from ON edge(from_node);
CREATE INDEX idx_edge_to   ON edge(to_node);
```

图遍历用递归 CTE，深度上限 8，超出视为数据异常并报错而不是静默截断。

### 3.4 运行、镜头、审计

```sql
CREATE TABLE lens (
  id TEXT PRIMARY KEY, key TEXT NOT NULL, version INTEGER NOT NULL,
  name TEXT NOT NULL, spec TEXT NOT NULL, builtin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT, UNIQUE (key, version)
);

CREATE TABLE run (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL,
  lens_id TEXT NOT NULL, lens_version INTEGER NOT NULL,
  scope     TEXT NOT NULL,          -- {kind:'chapters', from:1, to:3} | {kind:'blocks', ...}
  model_ref TEXT NOT NULL,          -- {sourceId, model, params}
  status    TEXT NOT NULL,          -- queued|running|awaiting_scope|cancelled|failed|done
  stop_reason TEXT,                 -- budget|max_steps|no_tool|user|error
  token_in INTEGER, token_out INTEGER,
  started_at TEXT, ended_at TEXT, error TEXT
);

CREATE TABLE tool_call (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL, seq INTEGER NOT NULL,
  tool TEXT NOT NULL, args TEXT NOT NULL,
  result TEXT, ok INTEGER NOT NULL, error TEXT,
  duration_ms INTEGER, at TEXT NOT NULL,
  UNIQUE (run_id, seq)
);
```

`tool_call` 是 `HARNESS-005` 的载体。写入即落库，不攒批——用户随时能看，进程崩了也不丢。

### 3.5 讨论与用户结论

```sql
CREATE TABLE thread (
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL,
  target_kind TEXT NOT NULL,        -- node | edge | evidence | exercise
  target_id TEXT NOT NULL, created_at TEXT
);

CREATE TABLE message (
  id TEXT PRIMARY KEY, thread_id TEXT NOT NULL,
  role TEXT NOT NULL,               -- user | ai
  author_model TEXT,                -- ai 消息记录当时模型
  content TEXT NOT NULL, created_at TEXT
);

-- 用户结论与 AI 草稿分表，物理隔离，不可能被同一 UPDATE 覆盖
CREATE TABLE conclusion (
  id TEXT PRIMARY KEY, thread_id TEXT, book_id TEXT NOT NULL,
  target_kind TEXT NOT NULL, target_id TEXT NOT NULL,
  body_md TEXT NOT NULL, supersedes TEXT, created_at TEXT
);
```

`DEC-044` 的「分别保存」在这里是两张表加两条写入路径，不是一列 `author` 字段。

### 3.6 练习

```sql
CREATE TABLE exercise (
  id TEXT PRIMARY KEY, book_id TEXT,
  source_kind TEXT NOT NULL,        -- node|edge|scene_group|run|lens|method
  source_id   TEXT NOT NULL,
  title TEXT NOT NULL, spec TEXT NOT NULL,
  status TEXT NOT NULL,             -- draft|active|closed
  created_at TEXT
);

CREATE TABLE attempt (
  id TEXT PRIMARY KEY, exercise_id TEXT NOT NULL, round INTEGER NOT NULL,
  status TEXT NOT NULL,             -- editing|submitted|frozen
  autosave TEXT,                    -- 最近一次自动保存快照
  created_at TEXT, UNIQUE (exercise_id, round)
);

-- 一个 attempt 下可有多个产物（正文 + 结构），共享同一版本体系
CREATE TABLE artifact (
  id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL,
  kind TEXT NOT NULL,               -- prose | outline | scene_list | opening | beat_chain | custom
  content TEXT NOT NULL
);

-- 每次定稿存完整快照，不存 diff（PRAC-053）
CREATE TABLE artifact_version (
  id TEXT PRIMARY KEY, artifact_id TEXT NOT NULL,
  seq INTEGER NOT NULL, snapshot TEXT NOT NULL,
  frozen INTEGER NOT NULL DEFAULT 0, label TEXT, created_at TEXT
);

CREATE TABLE feedback (
  id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL,
  report TEXT NOT NULL,             -- 结构化，见 §五.4
  model_ref TEXT NOT NULL, created_at TEXT
);
```

实现补充（`007_practice.sql`）：`exercise` 多一列 `source_snapshot`（来源标签、证据、所属运行，来源被删后练习仍说得清从哪来）、不对 `book_id` / `source_id` 设外键；`attempt` 多 `autosaved_at`、`submitted_at`；`artifact` 多创建与更新时间；`feedback` 多 `status`（pending / ready / failed）、`error`、`ready_at`——提交时先落硬性条件，模型部分后台生成再合并；另有 `feedback_violation` 记防代写扫描丢弃的条目，只用于调提示词。

实现补充（`008_versions.sql`）：`artifact_version` 按上表建，另加两个触发器——版本行不可 UPDATE、产物有定稿版本后不可改 `content`；每次提交一版（`frozen = 0`），定稿一版（`frozen = 1`）。`attempt.status` 的 CHECK 不改，关闭记在新列 `closed_at`（接口上 `status = 'closed'`），另有 `base_version_id`（重写的初值来源）、`review` / `reviewed_at`（可选复盘）；`feedback.version_id` 指向它针对的提交版本；`exercise.closed_at` 记结束练习。

### 3.7 方法、视图状态、设置

```sql
CREATE TABLE method (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, claim_md TEXT NOT NULL,
  applies_when TEXT, not_when TEXT, explanation TEXT NOT NULL,
  origin TEXT NOT NULL,             -- user（AI 只能产生草稿，草稿在 draft 表）
  created_at TEXT
);
CREATE TABLE method_link (method_id TEXT, kind TEXT, ref_id TEXT,
  PRIMARY KEY (method_id, kind, ref_id));

-- 实现补充（009_methods.sql）：method 另有 source_kind/source_id/source_label、draft_id、updated_at、deleted_at，
-- origin 用 CHECK 限定为 'user'；method_link 另有 label、book_id、created_at；
-- method_draft 是 AI 建议唯一的写入处（status pending|ready|failed），与 method 物理分开

-- 只存视图状态，导出时默认剔除
CREATE TABLE view_state (
  key TEXT PRIMARY KEY,             -- `${viewKind}:${scopeKey}`
  payload TEXT NOT NULL, updated_at TEXT
);
```

---

## 四、关键算法

### 4.1 导入管线

```text
bytes
 → 编码判定：BOM ⇒ UTF-8/UTF-16；无 BOM 先试 UTF-8 严格解码；失败 ⇒ GB18030
 → 换行归一（CRLF/CR ⇒ LF），保留 U+3000
 → 行分类：空行 / 章节标题候选 / 正文
 → 折行合并：若某行不以 U+3000 或全角标点开头，且上一行不以句末标点结尾，
              视为软折行并入上一段（可在预览里关掉）
 → 建 block（记录 offset/length/kind），拼成单个 text
 → 章节切分：标题候选 ⇒ 边界；相邻同名标题合并；「卷」标题单独成 kind
 → 置信度：章节结构体检（标题格式、空章、超长章 > 20000 字），用于提示去哪个章节核对，不判定内容
 → 单事务落库：book / content / block / chapter
```

性能预算：4.4 M 字全流程 ≤ 8 s（含建索引）。插入 116 k 行 block 必须在单个事务里，逐行提交会慢两个数量级。

**预览与提交分离**：`POST /v1/books/inspect` 只解析不落库，返回章节列表与置信度；用户改完再 `POST /v1/books/commit`。`DEC-001` 的「预览、拆分、合并、重命名、确认」因此不依赖事务回滚。

### 4.2 引文定位（harness 权威）

输入：`quote`（模型输出）、可选 `nearBlock`。输出：`evidence` 行或 `unresolved`。

```text
1. 归一化：NBSP→空格、全角标点→半角、去零宽字符；保留映射表以便回填原始偏移
2. 精确：在 nearBlock±2 的 block 内 indexOf(quote)
     → 唯一命中 ⇒ resolved（located_by=harness_exact）
3. 邻域：nearBlock±5 内逐 block indexOf，要求唯一
     → resolved（harness_near）
4. 全书：FTS5 取 quote 前 24 字命中的 block（限 20 个），在候选内做归一化比对，
     要求唯一最佳且次优距离 > 8 字
     → resolved（harness_fts）
5. 全部失败 ⇒ status=unresolved，snapshot 存 nearBlock 上下文，located_by=harness_exact(失败)
```

**多候选并列一律判 unresolved**。宁可在界面显示「待定位」(`DEC-033`)，也不猜——猜错比空着更伤信任，且会让「证据先于结论」这个原则形同虚设。

漂移复核：每次打开含证据的视图，若 `block.offset/length` 或正文哈希变化，重跑第 2–4 步；成功则 `status=drifted` 并更新偏移，失败则 `unresolved`。历史 `snapshot` 永不删除（`DEC-034`）。

### 4.3 失效计算

```text
content_hash(node)  = sha1(type|title|summary|sorted(evidence.quote_hash)|attrs)
children_hash(node) = sha1(sorted([ (edge.type, content_hash(child), children_hash(child)) ]))
validity(node)      = children_hash(node) == 写入时记录值 ? fresh : potentially_stale
```

其中 `children_hash(child)` 取下层**自己记录的值**（不是当前重算值），所以失效只向上传播一层：孙节点变了只让子节点可能过期，用户确认子节点后父节点才出现提示。依赖只沿结构关系「包含」，叙事关系不算。

读取时算，不入库。上层被标「可能过期」后，用户可以选择「重新检查」（发起一次局部 run）或「确认仍有效」（把 `children_hash` 更新为当前值）。**任何自动重写都是被禁止的**——`DEC-024` 的「不静默改写」在代码里就是：没有一条路径会在读取时写 `node.summary_md`。

### 4.4 章节区间校验

```text
assertChapterCoverage(bookId):
  按 ordinal 取全部 chapter，检查 start_block/end_block 单调递增且首尾相接，
  且首章 start_block = 该书中最小 block.id，末章 end_block = 最大 block.id
```

导入后、每次重切后、每次恢复备份后各跑一次。失败即拒绝写入并回滚。

---

## 五、Agent harness

### 5.1 时序

```text
POST /v1/runs
  ├─ 校验范围与镜头 → 建 run(queued)
  ├─ 立即返回 runId（不阻塞请求）
  └─ harness 在独立异步上下文启动

harness:
  journal.open(runId)
  msgs = [system(静态) , user(镜头 spec + 书元信息)]
  loop step < 60:
    stream = provider.chat(msgs, tools, signal)      ← SSE 逐块转发
    if 无 tool_call ⇒ stop('no_tool')
    for call in tool_calls（串行，保证 id 与写入顺序稳定）:
      args = ToolSchema.parse(call.args) || ⇒ 回填校验错误给模型，不计入成功
      result = handler(args)                         ← 写操作在这里落库
      journal.append(tool_call)                      ← 先落库再转发
      msgs.push(tool_result)
    if budget 超限 ⇒ stop('budget')
  stop ⇒ 更新 run.status / stop_reason / 用量
```

**为什么串行执行工具**：并发写会让「节点 id 引用」变得不确定，模型可能引用一个尚未提交的上游节点。串行换来的确定性远比那点吞吐重要——单次分析最多几十个工具调用。

### 5.2 工具契约（v1）

| 工具 | 权限 | 说明 |
|---|---|---|
| `list_chapters` | read | 返回章节号、标题、字数、block 区间 |
| `read_blocks` | read | 按章或按 block 区间读取，返回 `[{id, chapter, text}]`，`maxChars` 默认 12000，超限截断并置 `truncated` |
| `search_book` | read | FTS5 检索，返回 block 与命中片段，`limit` ≤ 20 |
| `create_node` | write | `{type,title,summary,evidence:[{quote,nearBlock?}],attrs?}` |
| `create_edge` | write | `{from,to,type,note?,evidence?}` |
| `request_scope_expand` | write | `{reason, chapters:number[]}`，见 5.4 |
| `conclude` | — | `{summary}`，终止运行 |

**`create_node` 的证据闸门**：若镜头声明 `evidencePolicy: 'required'`，handler 先对每条 quote 跑 §4.2；任意一条 `unresolved` ⇒ **不建节点**，返回 `{ok:false, reason:'unresolved_evidence', index, tried:n}`。模型拿到失败原因后自行修正引文重试，连续 2 次失败则该节点被判 `rejected` 记入日志，运行继续。

这条闸门是 `AI-010`（重要判断必须带证据）与 `HARNESS-006`（只能通过工具写入）的合流点。删掉它，整个「证据先于结论」就退化成了提示词里的礼貌请求。

**类型闸门**：`type` 必须在该镜头 `nodeTypes` 白名单内；`edge.type` 同理。越界直接报错。这是 `LENS-085` 的实现。

### 5.3 提示词装配

固定顺序，为了吃满前缀缓存：

```text
[1] system：角色、禁止事项、工具使用规则        ← 全书全镜头共用，永不变
[2] user：镜头 spec 序列化                       ← 同镜头内共用
[3] user：书元信息（书名、总章数、本次范围）      ← 同书共用
[4] user：任务指令（"请先读第 1–3 章"）
[5..] 工具往返
```

明文禁止写进提示词的东西：整章全文预塞（必须让模型自己 `read_blocks`）、字数统计（由 harness 提供）、可用 block id 列表（由工具返回）。

### 5.4 范围扩大

`request_scope_expand` 被调用时：

1. `run.status = 'awaiting_scope'`，SSE 推一个 `scope_request` 事件；
2. 工具**不返回**，harness 挂起在该 step（用 Promise + 超时 30 min）；
3. 用户批准 ⇒ 内存里把新章节加入 `allowedBlocks`，工具返回 `{ok:true}`；拒绝 ⇒ 返回 `{ok:false, reason:'denied'}`，模型只能收窄范围或结束；
4. 超时或取消 ⇒ 同拒绝。

`HARNESS-011` 因此是硬约束：`read_blocks` 在 handler 里校验 block 是否落在 `allowedBlocks` 内，越界直接抛错，不靠模型自觉。

### 5.5 预算与中断

| 预算 | 默认 | 超限行为 |
|---|---|---|
| 步数 | 60 | `stop_reason=budget` |
| 读取字符 | 220 000（约 3 章 × 20 次重读余量） | 同上 |
| 输出 token | 180 000 | 同上 |

取消：`AbortController` 逐层下传，已在途的写操作**不撤销**——已建的节点保留并标 `incomplete`，用户可在界面续做（`HARNESS-007`）。

### 5.6 Provider 适配

内部统一事件：

```ts
type StreamEvent =
  | { t:'text';  delta:string }
  | { t:'tool';  id:string; name:string }
  | { t:'args';  id:string; delta:string }
  | { t:'usage'; input:number; output:number }
  | { t:'done';  finish:'stop'|'tool_calls'|'length' }
  | { t:'error'; code:string; message:string; retryable:boolean }
```

适配器把 OpenAI 兼容的 SSE 映射过来。重试策略：`429`/`5xx`/网络错误指数退避，最多 3 次，抖动 0–300 ms；`4xx`（除 429）不重试，直接失败并给出可读原因（`MODEL-002`）。

---

## 六、本地服务契约

统一前缀 `/v1`，全部 JSON，鉴权头 `X-Inkframe-Token`。

```text
GET  /v1/health                                  → { ok, version }
POST /v1/books/inspect        {path}             → { bookId, chapters[], chars, charset, warnings[] }
POST /v1/books/commit         {bookId, fixups}   → { ok, chapterCount }
GET  /v1/books                                    → 书库
GET  /v1/books/:id/chapters                      → [{ ordinal, title, chars, startBlock }]
GET  /v1/books/:id/blocks?from=&to=              → [{ id, text, kind }]
GET  /v1/books/:id/search?q=&limit=               → [{ blockId, chapter, excerpt }]
POST /v1/books/:id/chapters/reslice  {ops[]}      → { ok, chapterCount }

POST /v1/runs                  {bookId,lensId,scope,modelRef} → { runId }
GET  /v1/runs/:id                                → 运行状态与用量
GET  /v1/runs/:id/events      (SSE)              → text/tool/scope_request/usage/done
POST /v1/runs/:id/cancel
POST /v1/runs/:id/scope-decision {requestId, approve}

GET  /v1/nodes?runId=                            → 节点 + 关系（一次取全，单次分析规模小）
GET  /v1/nodes/:id                               → 详情 + 证据 + 有效性
PATCH /v1/nodes/:id            {title,summary,attrs,review}
POST /v1/nodes/:id/discuss     {message}  (SSE)
POST /v1/threads/:id/conclusions {bodyMd}

GET  /v1/exercises/draft?sourceKind=&sourceId=&nodeIds=  → 默认练习定义（不调用模型）
POST /v1/exercises             {sourceKind,sourceId,spec}
GET  /v1/exercises?status=     GET /v1/exercises/:id
POST /v1/exercises/:id/attempts                    → { attemptId, round }（非空内容 400 PREFILL_REJECTED）
POST /v1/attempts/:id/artifacts {kind,content}     // 防预填
POST /v1/attempts/:id/autosave  {content}
POST /v1/attempts/:id/submit                       → { feedbackId }（硬性条件同步，模型反馈后台）
GET  /v1/attempts/:id/feedback  POST /v1/attempts/:id/feedback/retry
POST /v1/attempts/:id/reopen                       // 已提交的一轮继续修改
POST /v1/attempts/:id/freeze   {content?}          // 定稿后只读
DELETE /v1/attempts/:id/autosave                   // 丢弃自动保存
PUT  /v1/attempts/:id/review   {body}              // 可选复盘
GET  /v1/attempts/:id/versions GET /v1/exercises/:id/versions GET /v1/versions/:id
GET  /v1/versions/:id/diff?against=                // 两侧可为版本 id 或 attempt:<id>
POST /v1/exercises/:id/rewrite {fromVersionId?}    // 新建一轮，服务端复制用户自己的版本
POST /v1/exercises/:id/close   GET /v1/practice/recovery

GET  /v1/methods?q=&sourceKind=&bookId=   GET /v1/methods/:id   GET /v1/methods/source-preview?kind=&id=
POST /v1/methods  PUT /v1/methods/:id  DELETE /v1/methods/:id   // 唯一写 method 的入口，缺必填项 400 METHOD_INCOMPLETE
POST /v1/methods/:id/links {kind,refId}  DELETE /v1/methods/:id/links/:kind/:refId  GET /v1/methods/linked?kind=&refId=
POST /v1/methods/suggest {source}                  // 只写 method_draft
GET  /v1/method-drafts  GET /v1/method-drafts/:id  DELETE /v1/method-drafts/:id

GET  /v1/view-state/:key        PUT /v1/view-state/:key

GET  /v1/workspace                                 → 工作区状态（ok | corrupt）与各目录
POST /v1/backup  GET /v1/backups                   // 单文件 zip，写在工作区之外
POST /v1/restore {backup, targetDir?}              // 只恢复到新的空目录，三项校验后才标记 restored
POST /v1/export  {format: json|md, bookId?}        // 白名单序列化
POST /v1/import  {path}                            // 只接受 export.json，重复 409 IMPORT_CONFLICT
GET  /v1/diagnostics  PUT /v1/diagnostics {enabled}  POST /v1/diagnostics/export
POST /v1/maintenance/clear-cache  POST /v1/maintenance/reindex
GET  /v1/records                                   → 最近工作、恢复点、可手动复测的练习
```

**约束**：所有 GET 都是纯读，不触发任何 AI 调用（`DEC-052`、`GRAPH-025`）。AI 只在 `POST /v1/runs`、`POST /v1/nodes/:id/discuss`、`POST /v1/attempts/:id/submit`（含 `feedback/retry`）、`POST /v1/methods/suggest` 这几个显式入口发生。

---

## 七、渲染层

### 7.1 工作台骨架

```text
┌──────────────────────────────────────────────────────────────┐
│ 52 顶栏：品牌 / 对象路径 / 陪伴与明暗 / 当前动作              │
├──56──┬──────────┬─────────────────────────┬──────────────────┤
│导航  │ 目录/索引 │ 阅读器 | 图谱 | 练习     │ 对象上下文        │
│图标  │ 可收起    │                         │ 排版/节点/证据     │
│      │           │                         │ 讨论/设置          │
│      ├───────────┴─────────────────────────┴──────────────────┤
│      │ 可收起运行坞：真实工具事件 / 预算 / 范围确认            │
├──────┴────────────────────────────────────────────────────────┤
│ 28 状态栏：本地保存 / 章节 / 搜索 / 主题                      │
└──────────────────────────────────────────────────────────────┘
```

新版导航与响应式见[交互契约](../design/INTERACTION_SPEC.md)。书库采用主列表 + 最近工作/陪伴摘要，不强行套三栏；阅读默认目录 210px、正文弹性、排版上下文 300–330px；分析检查器默认 290–344px。

现有实现使用 CSS Grid + `react-resizable-panels@2.1.9`。焦点模型：导航 → 索引 → 主区 → 上下文 → 底部，`F6` 循环，`Esc` 只关闭最上层浮层，每区一个 `tabindex=-1` 容器承接程序化焦点（`GRAPH-032`）。窄屏目录和上下文改抽屉，不压缩正文。

主题直接加载参考包的基础令牌和角色令牌。`data-companion`、`data-mode`、`data-ambience` 与减少动态偏好独立，默认 `mochi + light`。主题只写根元素语义属性，不触发 React 工作区重挂载；陪伴插画是独立组件，只订阅真实事件，不持有业务数据。

### 7.2 阅读器

- 以章为单位挂载，章内段落 `content-visibility: auto`；
- 高亮不写进正文，用绝对定位的 overlay 层按 `(blockId, charStart, charEnd)` 画，避免改 DOM 导致重排；
- 滚动恢复记录 `(chapterId, blockId, offsetInViewport)`；
- 排版设置（字号/行高/宽度/纸张色）存 `settings`，在右侧上下文或窄屏抽屉中 WYSIWYG 生效；阅读纸张色独立于陪伴与工作台主题。

**跳转协议**：`reader.goto(anchor)` → 返回 `undoToken`；`reader.back(undoToken)` 恢复章节、滚动、高亮与焦点。`GRAPH-024` 就是这一对。

### 7.3 图谱

```ts
interface GraphCanvas {
  layout(graph: SemanticGraph, kind: LayoutKind): Promise<Positions>
  render(graph: SemanticGraph, positions: Positions): ReactNode
}
```

- 语义层 `SemanticGraph` 只含节点/关系/证据，**不含坐标**；
- 投影层把节点按当前视图过滤成 `scene-flow` / `beat-chain` / `relation`；
- 布局在 worker（`elkjs` 分层 / `d3-force` 力导向），坐标写回 `view_state`；
- 画布渲染虚拟化：视口外节点不挂载（React Flow 的 `onlyRenderVisibleElements`）。

**结构树不走画布**。它是虚拟列表 + 折叠状态位图，因为 1213 章的树用画布画出来既慢又难读。

### 7.4 状态呈现

`GRAPH-035` 要求状态不只靠颜色。约定：

| 轴 | 视觉 |
|---|---|
| `origin=ai` | 空心方框 + 「AI」文字 |
| `origin=user` | 实心小圆 + 「我」文字 |
| `review=confirmed` | 勾形图标 + 文字「已确认」 |
| `review=disputed` | 空心三角 + 「有争议」 |
| `review=needs_reread` | 空心圆点 + 「待重读」 |
| `validity=potentially_stale` | 断链/刷新图标 + 「可能过期」 |

形状、文字与颜色共同表达，色弱可辨。角色主题可改变语义色和节点圆角，但不能改变三轴含义，也不能把三轴压成一个彩色徽章。

---

## 八、降级与可靠性

| 故障 | 行为 |
|---|---|
| 模型不可达 | 运行失败并给出可读原因；阅读、图谱、已存数据全部可用（`MODEL-006`、`DEC-017`） |
| 流中断 | run 标 `failed`，已提交节点保留并标 `incomplete`；可「继续」发起续跑 run |
| 引文定位失败 | 节点不建，工具返回失败原因，模型重试；最终未定位的证据在界面显示「待定位」 |
| core 进程崩溃 | Electron 检测到退出，主窗口进入「离线」态，提供重启；DB 事务保证不半写 |
| 数据库损坏 | 打不开或 `PRAGMA integrity_check` 失败时本地服务进入维护模式（只有工作区状态、备份列表、恢复到新目录），界面显示损坏说明与恢复入口，不动原文件 |
| 随机端口撞上 fetch 禁用端口 | 本地服务用 `listenLocal` 监听，分到 WHATWG Fetch 的 bad port（如 6000、10080）就换一个，否则渲染层会以 ERR_UNSAFE_PORT 拒绝所有请求 |
| 强杀后系统密钥丢失 | Windows 上保存 API Key 后等 `Local State` 里有主密钥才回复已保存；解不开时四处入口统一提示并在来源列表标出 |
| 并发修改冲突 | 节点 `updated_at` 乐观锁，冲突返回 409 并提示「该节点已被修改」 |

---

## 九、性能预算（作为验收硬指标）

| 场景 | 上限 |
|---|---|
| 导入 4.4 M 字（含建索引） | 8 s |
| 打开书到首章可读 | 300 ms |
| 章间切换 | 80 ms |
| 全文搜索首屏 | 150 ms |
| 200 节点图谱布局（worker） | 500 ms |
| 图谱交互帧率 | ≥ 50 fps |
| Agent 事件到 UI 呈现 | 100 ms |

任何一项超标，先修这一项再往下做。
