# 象外 WILDLIT · 同步实现说明

用户流程、数据范围与权限见[同步设计](../design/SYNC.md)。这里记录修改代码时要保持的行为。同步代码在 [`packages/server/src/sync`](../../packages/server/src/sync/)，桌面入口在[同步设置](../../apps/renderer/src/settings/SyncPage.tsx)和[顶栏同步状态](../../apps/renderer/src/workbench/StatusBar.tsx)。

## 从本机到远端

1. [服务](../../packages/server/src/sync/service.ts)管理授权、仓库、口令和调度。设置或解锁成功会排队首轮同步。自动触发遇到正在执行的轮次会跳过，手动「立即同步」会等待后再发起。非同步路由的非 GET 请求会触发延迟调度。
2. [同步引擎](../../packages/server/src/sync/engine.ts)读取分支、密钥文件与书目，检查数据密钥指纹、`format` 和 `schema`。文件格式当前为 1，数据库版本取本机支持的迁移号。遇到更高版本时停止，已经处理的其他范围不随整轮回滚。
3. 先处理书目映射、删除和新书，再合并各 `book:<同步键>`，最后合并 `global`。若远端 blob SHA 未变且没有暂时未能写回的行，直接比较本机与基线。否则解密、合并，在各自事务里写回本机。整轮不跨网络持有数据库事务。
4. 普通推送用 Git Data API 创建 blob、树和提交，再非强制更新分支。空仓库先通过 Contents API 写 README。推送冲突会重新拉取并重新合并，含初次在内最多尝试 3 次。基线在提交成功或确认无需推送后保存。推送失败时本机可能已写入部分拉取结果。
5. 每 25 次常规同步推送检查一次历史。提交数超过 200 时，尝试以刚推送的树创建无父提交并强制更新分支。与其他写入并发时仍有覆盖风险。压缩失败只记诊断，不能用它保证旧数据彻底消失。

[同步状态表](../../packages/db/migrations/013_sync.sql)中的 `sync_kv` 存本机控制信息，`sync_book` 存书号映射、排除和冲突，`sync_scope` 存行哈希、远端 SHA 与版本号，`sync_log` 存同步记录。断开时保留设备 ID、偏好和日志，清掉账号、仓库、基线、映射与待删除队列。

## 快照与合并的约束

- [快照](../../packages/server/src/sync/snapshot.ts)显式列出 `TABLES`、列、主键、单书或全局过滤、JSON 转换和 `FOREIGN_KEYS`。书号替换依赖已知映射。仅在单书范围把段落 ID 按 `id − 本书最小 id + 1` 换成序号，认定的 JSON 键见 `BLOCK_KEYS`。新增引用要测试两端书号和段落起点都不同的情况。
- [合并](../../packages/server/src/sync/merge.ts)按主键和行哈希比较。普通冲突用 `TIME_FIELDS` 里最大的时间字符串，时间相同或缺失时用本机。`_chapters` 是一个整体。远端范围的 `rev` 低于基线时优先本机，不能据此推断被覆盖的远端修改都能恢复。
- 外键缺失优先从远端或本机找回父行。找不到时按规则删子行或将引用置空。写回先逆序删子行，再按父表优先插入或更新。`artifact_version` 不覆盖，`artifact.content` 单独尝试更新。写不进本机的行在基线哈希前标 `!`，下轮本机缺失不表示用户删除。
- 首次同步且本机已有书、合并会删本机行或覆盖本机改过的行、接收整书删除、解决分段冲突选择云端时，都会先做 `pre-sync` [工作区备份](../../packages/server/src/workspace/backup.ts)。普通拉取更新与每次手动删除都没有逐次备份保证。

## 话题、回想和本机影像

`topic.content` 是完整话题 JSON。两端并发改动时，[冲突处理](../../packages/server/src/sync/topicConflict.ts)优先保留构思稿，再按更新时间、版本和内容稳定选择当前版。先合并暂停、归档、轮次排除和单卡禁止，再将其他有差异的版本放入同一话题的 `syncConflicts`。副本按内容去重且不嵌套，重试推送不应反复增加副本或版本号。[管理话题](../../apps/renderer/src/studio/TopicSyncConflicts.tsx)提供只读对照，未自动合并轮次或分支。副本不参与模型上下文或索引。

`topic_erasure` 取两端并集，`purge=1` 优先于 0。删除标记优先于离线编辑。合并版本前，[`scrubTopic`](../../packages/core/src/discussion/topic.ts)按删除标记集合一次检查当前版和副本中的直接引用、回想和间接依赖。整话题删除会同时移除副本。完整 JSON 导出、工作区备份与恢复保留副本，Markdown 只含当前版，单书导出不含话题。[导入](../../packages/server/src/workspace/exporter.ts)校验副本与父话题的 ID，合并本机和文件的清理记录。若外来删除标记会改写本机已有内容，按导入冲突处理。

[话题删除接口](../../packages/server/src/routes/topics.ts)会调整本机 `settings.topicMemory`。同步写回在同一事务里清除已删话题的许可和关联反馈，收到新的冲突副本时也撤下该话题的 `allowed` 和 `recall`，避免忽略另一版里的改口。授权变动递增本机设置版本。[回想服务](../../packages/server/src/services/topicRecall.ts)按当前设备许可、接收方、原句版本及依赖重新筛选。`allowed` 只用于本机提示，跨话题发送还要有 `recall` 和匹配的接收方。同步过来的来源指针不能代替授权。

[参考板](../../packages/db/migrations/017_studio_reference.sql)和[本机影像](../../packages/db/migrations/018_media.sql)只随工作区备份，均依靠外键随话题删除。改动同步对象时还要分别核对[文字导出](../../packages/server/src/workspace/exporter.ts)、备份和恢复。未来[长期记忆](../design/LONG_TERM_MEMORY.md)的授权与派生索引不能直接加入话题正文。

## 兼容与连接

沿用 `inkframe-sync.json`、`IFS1` 文件头和 [`crypto.ts`](../../packages/server/src/sync/crypto.ts) 的上下文字符串。文件头后依次为 12 字节随机 nonce、密文、16 字节标签，附加认证数据为 `路径|密钥指纹`。口令经 NFKC 规范化后使用 scrypt，默认 N=2¹⁷、r=8、p=1。恢复码为 20 个随机字节的 Crockford Base32 表示，使用 HKDF-SHA256。两种包装各用独立的 16 字节盐。品牌调整不要改动既有密钥指纹、包装和恢复用途标识。

[网络层](../../packages/server/src/sync/transport.ts)对 HTTPS 目标读取 `HTTPS_PROXY` 或 `ALL_PROXY`，遵守 `NO_PROXY`，也识别小写变量，不读取系统图形界面代理设置。测试用 `INKFRAME_GITHUB_API` 和 `INKFRAME_GITHUB_WEB` 指向本地模拟服务，只使用合成数据和测试令牌。

## 回归与缺口

在仓库根目录运行以下用例。桌面用例前先构建。

```sh
pnpm exec vitest run packages/server/test/sync-unit.test.ts packages/server/test/sync.test.ts packages/server/test/sync-topic.test.ts
pnpm exec vitest run packages/server/test/studioReference.test.ts packages/server/test/media.test.ts packages/server/test/mediaBackup.test.ts packages/server/test/workspace.test.ts
pnpm build
pnpm exec playwright test e2e/sync.spec.ts e2e/sync-conflict.spec.ts
```

- 模拟服务覆盖口令和恢复码、合并、删书、推送竞态、设备授权轮询与两工作区同步。话题用例检查许可未随话题复制，以及离线修订未复活被清理的来源摘录。参考板和影像用例检查同步快照不含指定内容。
- Windows 的双临时库回归在改动前复现了离线续聊只留一版。改动后核对双方原话、排除、推送冲突重试、第三版汇合、删除与撤权、旧版无副本字段的兼容性，以及 JSON 和备份恢复。Electron 用例分别覆盖个人令牌向导、导入合成冲突记录后的键盘对照。真实 GitHub 仓库、浏览器设备授权全流程及真实权限错误仍需独立验证。
- 后续优先补同步删除后的媒体级联、跨版本全局引用定位、历史压缩竞态及万条对话规模测试。完整副本随长话题增长，记录全局文件大小、峰值内存和耗时，不记录原话或密钥。
