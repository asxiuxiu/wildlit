# 同步功能开发交接

- **日期**：2026-12-11
- **设计**：`docs/design/SYNC.md`（方案、仓库布局、加密、合并规则、接口、代码结构都以它为准）
- **决定**：每个用户用自己的 GitHub 私有仓库做云端存储。文件先 gzip 再 AES-256-GCM 加密。墨构不运营服务器。

## 一、已完成

| 提交 | 内容 |
|---|---|
| 升级保护 | 有待执行迁移时先做 `pre-migrate-vN` 备份，备份失败不迁移；数据版本过新进入维护页（`WORKSPACE_TOO_NEW`）；`013_sync.sql` |
| 契约 | `packages/shared/src/schemas/sync.ts`、`SYNC_*` 错误码 |
| 服务端 | `packages/server/src/sync/`（crypto、transport、github、snapshot、merge、store、engine、service）、`routes/sync.ts`、`DELETE /v1/books/:id?everywhere=1` |
| 界面 | 设置 · 同步（向导 + 管理）、状态栏同步指示、删书时「只从这台电脑删除 / 从所有设备删除」、桌面应用 `openExternal`（只放行 `https://github.com/`） |

测试：`packages/server/test/sync-unit.test.ts`（加密、合并每条规则、外键修复）、`sync.test.ts`（假 GitHub + 两个工作区：首次上传、第二台加入、同一 TXT 合并、同时修改、推送竞态、两种删除与删除后编辑、改口令与换密钥、云端版本过高、仓库变公开、授权失效、历史压缩、设备授权、断开）、`e2e/sync.spec.ts`（界面向导到已同步）。`pnpm test`、`pnpm test:e2e`、`pnpm typecheck`、`pnpm lint` 通过。

## 二、实现上的取舍（与设计文档的差异）

- 「跟随系统」代理只读 `HTTPS_PROXY` / `ALL_PROXY` / `NO_PROXY` 环境变量，不读 Windows 系统代理设置。需要的话可以由桌面应用用 `session.resolveProxy` 解析后通过环境变量传给本地服务。
- 章节表作为一个整体合并（两边都改了章节时按「没有时间字段，用本机」处理）。
- 本机写不进去的行（唯一约束冲突、定稿版本不可改）只在云端保留，基线里记 `!`，不会被误判为本机删除后从云端删掉。
- 「从云端删除」一本本机还在的书：本机保留，但不再同步（`sync_book.excluded=1` 且保留 `book_id`）。
- 换数据密钥时，本来就解不开的云端文件原样保留。
- `run.model_ref` 原样同步（含本机来源 id），其他设备上只用于显示模型名。

## 三、还没做

- 真 GitHub 联调：目前只在假 GitHub 上验证过。拿到 GitHub App 后用一个真私有仓库跑一遍两台设备流程（设备授权、新建仓库、空仓库初始化、推送竞态的 422 文案）。
- 设备授权在界面上的 e2e（服务端测试已覆盖轮询流程）。

## 四、调研过程中确认的事实与坑

**跨设备标识**（见 SYNC.md 第六节，实现在 `sync/snapshot.ts`）：
- `book.id` 每台设备导入时 `randomUUID()`；`chapter.id` 是 `${bookId}:${ordinal}`；`chapter_revision.id` 也以 bookId 开头。序列化时所有字符串里的本机 book id 换成 `bk_<同步键>`。
- `block.id` 是全库自增整数，同一本书连续。整数列与 JSON 里的 `blockId/startBlock/endBlock/block_id/start_block/end_block` 换成书内序号。
- `lens.id` 每台设备随机生成，按 `(key, version)` 唯一；写回时本机没有就按云端带的定义补上。
- 不可 UPDATE 的表（触发器）：`content`、`artifact_version`；`artifact` 定稿后 content 不可改。写回时 artifact 的 content 单独更新，失败记为只在云端保留。
- `ON DELETE CASCADE` 很多，写回只用 `INSERT … ON CONFLICT DO UPDATE`。

**GitHub**：
- GitHub App 用户令牌默认 8 小时过期，刷新需要 client secret，桌面应用不能内置。注册 App 时要勾选关闭令牌过期（SYNC.md 第十三节）。
- 空仓库不能用 Git Data API 建 blob（409），先用 Contents API 写 README 初始化。
- 单文件上限 100MB，仓库建议 1GB 以内；带认证的 REST 每小时 5000 次。
- 公开小说的 SHA-256 可以反查，所以仓库目录名用随机同步键。

## 五、产品方待办

1. 注册 GitHub App 并把 Client ID 与 slug 填进 `packages/server/src/sync/github.ts` 的 `GITHUB_APP`（步骤见 SYNC.md 第十三节）。没有它只能用个人访问令牌，功能完整但引导体验差。
2. 确认默认是否上传原文（现在默认上传、加密）。
