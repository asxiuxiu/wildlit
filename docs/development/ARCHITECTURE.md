# 象外 WILDLIT · 当前架构

[产品基线](../PRD.md) · [工程约定](CONVENTIONS.md) · [技术取舍](TECH_DECISIONS.md) · [调试与验证](../../DEV.md)

从一次聊天追到数据落盘，先看 [StudioPage](../../apps/renderer/src/studio/StudioPage.tsx)、[话题契约](../../packages/shared/src/schemas/topic.ts)、[路由](../../packages/server/src/routes/topics.ts)、[话题服务](../../packages/server/src/services/topics.ts)和[话题仓库](../../packages/db/src/repos/topicRepo.ts)。长期记忆与按模型能力调整提示仍是[后续设计](../ROADMAP.md)。

## 一、进程和依赖

```text
Electron 主进程 ── 启动本地 Node 服务，管理窗口、工作区与原生能力
    │ preload                    │
    ▼                            ▼
渲染层 ── 127.0.0.1 + 会话令牌 ── 本地 HTTP 路由 ── 服务、工具和供应商适配
                                 ├── core 纯计算
                                 └── db 仓库 ── SQLite
```

| 位置 | 负责什么 | 需要守住什么 |
| --- | --- | --- |
| [desktop](../../apps/desktop/src/) | 启停服务、握手、文件选择、工作区切换、更新、通过预加载暴露受限接口 | 服务重启后旧会话失效。原生接口核对调用者与目标 |
| [renderer](../../apps/renderer/src/) | React 视图、Zustand 导航、查询缓存、草稿和焦点 | 业务读取和提交走 [api.ts](../../apps/renderer/src/lib/api.ts)，不依赖数据库或领域实现 |
| [shared](../../packages/shared/src/) | Zod 契约、可共享的词表和材料约定 | 只依赖通用数据契约，不能带入 Node 专有实现 |
| [core](../../packages/core/src/) | 文本、位置、关系、可见范围、回想排序 | 输入输出可单测，不能读磁盘、网络或数据库 |
| [server](../../packages/server/src/) | 启动与鉴权、校验、请求编排、模型与联网、同步及备份 | 由本地程序决定允许读取和写入的范围。GET 不触发模型 |
| [db](../../packages/db/src/) | SQLite 驱动、仓库与迁移 | 用事务、外键和版本比较保护数据，禁止反向依赖上层 |

对外名称为象外 WILDLIT。包名、安装标识、原工作区路径、IPC 前缀、环境变量和文件格式仍沿用 InkFrame。独立预览版使用自己的标识与目录。

## 二、一轮对话的生命周期

1. **预览。** 输入框保留本机草稿。需要预览时，`POST /v1/topics/preview` 临时组装本轮，不写入话题，不调用模型。[上下文计算](../../packages/core/src/discussion/topic.ts)筛选分支、引用与排除范围，[回想服务](../../packages/server/src/services/topicRecall.ts)按本机权限补充旧话。手选的书中原文、自己的想法和出处标记分别处理。
2. **先保存用户原话。** `POST /v1/topics` 校验版本、轮次 ID、材料和引用循环。相同轮次重试不会写第二遍。「只记下」到这里即可结束。若手稿或来源已变，先让用户核对，不能用旧快照覆盖。
3. **再回答。** `POST /v1/topics/:id/model` 按任务分回复与整理。服务端核对来源和模型，从可见历史生成请求。[回应策略](../../packages/server/src/services/topicReply.ts)结合[对话状态](../../packages/server/src/services/conversation.ts)控制联想、倾听和更正。[专业引导](../../packages/server/src/services/creativeGuide.ts)处理明确的创作请求。[作者边界](../../packages/server/src/services/authorship.ts)将明确索要小说正文的回答限制为本地编辑问题。
4. **分开处理网络与记忆。** 新闻检索另有权限及[取材逻辑](../../packages/server/src/services/topicResearch.ts)。本机卡片提示用 `allowed`，跨话题发送旧话用 `recall`，两者不能互换。来源指针只表示发送过，没有授权效力。现版仅从明确选择的普通话题取原话，每轮最多新增两条，要求来源、协议、端点、模型与本机确认一致。完整限制见[积累与回想](../design/COLLECTION.md)。
5. **核对后保存。** 中止、输入变化、引用失效或回想范围改变会阻止过期结果写回。整理需要已保存的回答及同一模型，校验结构后再写板。回复成功、整理失败时可单独重试。普通随聊默认无需整理。

[回想索引](../../packages/server/src/services/recallIndex.ts)按数据库连接保存在内存中，分批处理获准话题。[临时表与触发器](../../packages/db/src/repos/topicWatch.ts)记录当前连接的话题、来源和权限变动，其他连接提交后通过 `data_version` 作废缓存。先核对来源版本，再恢复带依赖的历史。预览指纹只能缩小范围。检查贯穿初答、复核、整理和写回。

## 三、数据归属

### 3.1 话题、分岔和构思

[016](../../packages/db/migrations/016_topics.sql) 的 `topic` 表按话题保存一份带版本的 JSON。轮次、材料、想法、关系、分支、分岔点、历史版本共用同一话题 ID。保存时比较 revision，成功后版本加一。删除标志 `topic_erasure` 防止旧客户端把删除内容作为新增写回。[019](../../packages/db/migrations/019_topic_directory.sql) 增加按时间与 ID 翻页的目录索引。并发编辑的其他版本以只读 `syncConflicts` 保留，不参与主动回想。

[展开构思](../../apps/renderer/src/studio/develop.ts)保留原话题，将用途从 `collect` 变为 `plan`，转移本地草稿失败时保留原稿。回到闲聊不逆转数据类型。小说、图像、视频和游戏共享素材及依赖。[板操作](../../packages/server/src/services/topicBoard.ts)处理采纳、撤销和复核。[灵感脉络](../../apps/renderer/src/studio/trailModel.ts)从保存的记录还原路径。不同媒介的展示顺序不改变因果关系。

旧版手稿与章纲、记录与材料仍使用 `writing_plan`、`reflection` 及各自的版本表。关联对象靠来源指针和版本核对，不能直接并入话题 JSON 或删除旧表。旧练习只保留历史数据与兼容路径，旧写入路由及反馈逻辑位于[历史测试目录](../../packages/server/test/legacy/)，不会在应用服务注册。

### 3.2 本机材料

[017](../../packages/db/migrations/017_studio_reference.sql) 的 `studio_reference` 保存参考板。[018](../../packages/db/migrations/018_media.sql) 的 `media_asset` 存生成结果及二进制文件。二者按话题关联并随其删除。聊天不会自动携带图片。预览、选帧、生成和文件取回见[影像服务](MEDIA.md)。

[模型试聊](../../packages/server/src/services/modelTrial.ts)只接受来源配置版本、已有模型和固定样例编号。`GET /v1/sources` 只读取本机结果，`POST /v1/model-trials` 最多发一次请求，结果保存在本机 `settings` 中，不保留回复或提示内容。

### 3.3 书籍和结构关系

正文、段落、章节区间分层保存。证据定位到段落与字符范围。拆书的节点和关系关联原运行，来源、审阅、有效性分别表示。结构关系由上层指向下层，包含链深度上限为 8，成环或越界报错。书中判断、读者结论和创作设定各自保留来处。坐标、缩放和折叠只影响视图。

## 四、阅读与证据

### 4.1 导入和重切

[预览](../../packages/server/src/routes/inspect.ts)解析 TXT，提交后由[书库服务](../../packages/server/src/services/library.ts)落库。重切改章节边界与元数据，保留正文和段落身份。[范围校验](../../packages/core/src/chapter/coverage.ts)要求序号连续，首尾覆盖全书，相邻章节无空洞、无重叠。

### 4.2 引文定位与漂移复核

模型给出原文引句，程序限定已读范围后[定位](../../packages/core/src/anchor/locate.ts)。近邻提示只能缩小查找范围。依次尝试原文、拼接与归一化匹配，遇到多处候选不猜位置。[图谱读取](../../packages/server/src/services/graph.ts)比较已存偏移和引文，失配只提示待定位，显式重新定位才写入。阅读时跳回证据不覆盖原阅读进度。

### 4.3 哪一层需要复核

[失效计算](../../packages/core/src/node/staleness.ts)比较直接下层的内容和下层自己保存的子节点快照。孙节点变化先提醒子节点。确认子节点后，新的快照才可能提醒父节点。普通叙事关系不参与。读取不重写结论。创作中人物设定变化引发的复核由话题板处理，两种关系的规则分别测试。

## 五、拆书运行

[执行循环](../../packages/server/src/agent/harness/run.ts)按拆法、阅读范围和预算调用工具，记录事件、用量及停止原因。扩大范围要经过范围决策。节点与关系的引文、来源和字段由程序核对。事件流用于显示进度，模型返回文本不能直接写表。详见[拆书质量规范](../design/ANALYSIS_PROMPTING.md)。

## 六、本地服务与外部请求

从[路由注册表](../../packages/server/src/app.ts)查实际接口。[拆书任务](../../packages/server/src/routes/runs.ts)、[书中讨论](../../packages/server/src/routes/threads.ts)、[话题](../../packages/server/src/routes/topics.ts)与[影像](../../packages/server/src/routes/media.ts)各自有显式入口。文本协议在 [providers](../../packages/server/src/providers/) 封装。图片与视频可使用独立服务或 HTTP MCP 工具。换协议不能扩大授权。服务地址、密钥存放与本机调试见 [DEV.md](../../DEV.md#本机模型配置)。

## 七、工作台

[导航和工作台](../../apps/renderer/src/workbench/)负责返回与入口，[studio](../../apps/renderer/src/studio/)负责连续对话、构思稿、脉络和影像。最近对话从 [019 目录索引](../../packages/db/migrations/019_topic_directory.sql) 取元数据，按更新时间和 ID 倒序翻页，每页默认 40 项。新对话不等待目录，打开旧话题时用 `GET /v1/topics/:id` 取详情。单个话题的修改仍读写整份内容。

[目录与手工取材](../../packages/server/src/routes/topics.ts)分别走 `POST /v1/topic-directory` 和 `POST /v1/topic-excerpts`。搜索词放在请求体里，和预览、核对来源一样不触发自动同步。找旧话每页最多 20 条摘录，游标可以从长话题中间继续。主动搜全文时本机按批查找，换词或关闭窗口可停止后续批次。检索范围、热查询和超长话题的测量边界见[规模复测](CONVERSATION_INDEX.md)。

## 八、故障和恢复

- **流中断。** 进程退出后未完成的拆书运行会在下次启动时标为失败，已写节点保留。对话保留用户发言，重试前核对当前版本。停止等待影像不保证供应商停止计费。
- **升级。** [启动服务](../../packages/server/src/main.ts)检查完整性和[迁移计划](../../packages/db/src/migrate.ts)。已有工作区升级前备份，备份失败不继续迁移。损坏或版本过新的库进入维护路径。保留所有顺序迁移，新库也要执行。
- **取回。** [工作区备份](../../packages/server/src/workspace/backup.ts)包含资料、参考板和生成文件，剔除本机配置，另按白名单保存部分偏好。[业务导出](../../packages/server/src/workspace/exporter.ts)与[同步快照](../../packages/server/src/sync/snapshot.ts)各有白名单，均不带参考板、影像文件和本机回想授权。可见的历史答复可能已经包含提到的旧话。同步冲突与恢复风险见[实现说明](SYNC_HANDOFF.md)。
