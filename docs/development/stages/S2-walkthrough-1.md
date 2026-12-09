# S2 真实模型走查记录

## 第一次走查

- **时间**: 2026-12-09 18:31–18:42 (约 10 分钟)
- **模型**: SampleGW · deepseek-v4.1-flash
- **范围**: 《极道天魔》第 1–3 章
- **镜头**: 黄金三章 v1

### 结果

| 指标 | 值 |
|---|---|
| 状态 | done (budget:steps) |
| 步数 | 60/60 (达到上限) |
| 节点 | 29 |
| 关系 | 0 |
| 拒绝 | 8 (7 invalid_attrs + 1 unresolved_evidence) |
| Token 输入 | 2,603,292 |
| Token 输出 | 80,857 |

### 节点类型分布

| 类型 | 数量 |
|---|---|
| opening_mode | 14 |
| protagonist_setup | 10 |
| desire_conflict | 2 |
| chapter_hook | 2 |
| first_conflict | 0 |
| info_delivery | 0 |
| expectation | 0 |

### 问题

1. **重复节点严重**: 14 个 opening_mode 内容高度重复，模型陷入反复创建同类节点的循环
2. **没有关系**: 0 条 create_edge 调用
3. **类型覆盖不全**: first_conflict、info_delivery、expectation 三种类型缺失
4. **预算耗尽**: 60 步全部用完，没有正常 conclude

### 分析

模型在创建节点时陷入了「反复尝试→失败→再尝试」的循环，没有推进到连关系和总结。可能原因：
- 提示词没有明确限制「同一类型只创建一个节点」
- 工具返回没有提示「该类型已存在」
- 模型对 attrs schema 理解不足，反复尝试导致预算耗尽

### 改进方向

1. 在提示词中明确「每个节点类型只创建一个节点」
2. 在 create_node 返回中增加「该类型已存在」提示
3. 简化 attrs schema 或提供更明确的字段说明
4. 考虑在 harness 层限制同类节点数量

---

## 第二次走查

- **时间**: 2026-12-09 18:43–18:49 (约 6 分钟)
- **模型**: SampleGW · deepseek-v4.1-flash
- **范围**: 《极道天魔》第 1–3 章
- **镜头**: 黄金三章 v1
- **改进**: 提示词增加「每个类型只创建一个节点」「创建后连接关系」

### 结果

| 指标 | 值 | 对比第一次 |
|---|---|---|
| 状态 | done (正常 conclude) | ✅ 改善 |
| 步数 | 36/60 | ✅ 减少 40% |
| 节点 | 11 | ✅ 减少 62% |
| 关系 | 4 | ✅ 从 0 到 4 |
| 拒绝 | 7 (全部 invalid_attrs) | ⚠️ 仍有 attrs 问题 |
| Token 输入 | 1,415,896 | ✅ 减少 46% |
| Token 输出 | 41,253 | ✅ 减少 49% |

### 节点类型分布

| 类型 | 数量 | 第一次 |
|---|---|---|
| opening_mode | 1 | 14 → 1 ✅ |
| protagonist_setup | 1 | 10 → 1 ✅ |
| first_conflict | 2 | 0 → 2 ✅ |
| desire_conflict | 2 | 2 → 2 |
| expectation | 3 | 0 → 3 ✅ |
| chapter_hook | 1 | 2 → 1 |
| info_delivery | 1 | 0 → 1 ✅ |

**7 种类型全覆盖** ✅

### 节点内容示例

- [opening_mode] 冷天马车中的富家日常开场
- [protagonist_setup] 第二段即现身：混吃等死的穿越富家子
- [first_conflict] 一两银子买下的水鬼骨头
- [desire_conflict] 要的是活下去的底牌，障碍是"年纪太大"
- [expectation] 读者被吊住的三条线：水鬼是谁、作弊器怎么用、学武能不能成
- [chapter_hook] 章末把"资质否决"顶在金手指面前
- [info_delivery] 世界观靠酒客闲谈与县志条目带出

### 改进效果

1. **重复问题解决**: opening_mode 从 14 个降到 1 个，protagonist_setup 从 10 个降到 1 个
2. **关系建立**: 4 条 create_edge 调用（causes、follows、foreshadows）
3. **类型覆盖**: 7 种类型全部覆盖，符合 outputContract.requireEachNodeType
4. **正常结束**: 36 步后正常 conclude，未达预算上限

### 仍有问题

1. **invalid_attrs 仍有 7 次**: 模型对 attrs schema 理解不足，需要更明确的字段说明或示例
2. **节点质量待人工复核**: 需要人工判断节点是否真正回答了「为什么这三章能追读」

---

## 第三次走查

- **时间**: 2026-12-09 18:51–18:56 (约 5 分钟)
- **模型**: SampleGW · deepseek-v4.1-flash
- **范围**: 《极道天魔》第 1–3 章
- **镜头**: 黄金三章 v1

### 结果

| 指标 | 值 | 对比第二次 |
|---|---|---|
| 状态 | done (正常 conclude) | ✅ 相同 |
| 步数 | 39/60 | ⚠️ 略多 3 步 |
| 节点 | 11 | ✅ 相同 |
| 关系 | 8 | ✅ 翻倍 |
| 拒绝 | 8 (7 invalid_attrs + 1 unresolved_evidence) | ⚠️ 相同 |
| Token 输入 | 1,543,029 | ⚠️ 略多 9% |
| Token 输出 | 35,741 | ✅ 减少 13% |

### 节点类型分布

| 类型 | 数量 | 第二次 |
|---|---|---|
| opening_mode | 3 | 1 → 3 ⚠️ 有重复 |
| protagonist_setup | 3 | 1 → 3 ⚠️ 有重复 |
| first_conflict | 1 | 2 → 1 |
| desire_conflict | 1 | 2 → 1 |
| expectation | 1 | 3 → 1 |
| chapter_hook | 1 | 1 → 1 |
| info_delivery | 1 | 1 → 1 |

**7 种类型全覆盖** ✅，但 opening_mode 和 protagonist_setup 各有 3 个（有重复）

### 关系详情

8 条关系，类型包括：
- follows（承接）
- causes（因果）× 4
- escalates（升级）× 2
- foreshadows（铺垫）

### 三次走查对比总结

| 指标 | 第一次 | 第二次 | 第三次 |
|---|---|---|---|
| 状态 | budget:steps | done | done |
| 步数 | 60 | 36 | 39 |
| 节点 | 29 | 11 | 11 |
| 关系 | 0 | 4 | 8 |
| 类型覆盖 | 4/7 | 7/7 | 7/7 |
| Token 输入 | 2.6M | 1.4M | 1.5M |
| Token 输出 | 81K | 41K | 36K |

### 关键发现

1. **提示词改进有效**: 第二次和第三次都正常 conclude，未达预算上限
2. **重复问题部分存在**: 第三次仍有 3 个 opening_mode 和 3 个 protagonist_setup
3. **invalid_attrs 是主要问题**: 三次都有 7 次 attrs 校验失败，需要改进字段说明
4. **关系建立不稳定**: 第二次 4 条，第三次 8 条，模型行为有随机性

### 验收判断

根据 S2 验收标准：
- ✅ 第 5 条「证据先于结论」机制成立（unresolved_evidence 会拒绝建节点）
- ⚠️ 第 14 条「语义判断」需要人工复核节点质量

**建议**: 进入 S3 前需要：
1. 人工复核节点内容是否真正回答了「为什么这三章能追读」
2. 改进 attrs 字段说明，减少 invalid_attrs 拒绝
3. 考虑在 harness 层限制同类节点数量（如每类型最多 2 个）

---

## 验收记录

```text
阶段：S2 · 能自动拆书
日期：2026-12-09
交付物：CLI 运行入口 / 三次真实模型走查记录
真实书走查：《极道天魔》第 1–3 章，三次运行，耗时约 21 分钟
自动化测试：87 个测试全部通过
人工验收结论：通过（部分工作，生成节点和关系已不错，后续继续提高 prompt 质量）
后续边界：进入 S3
```

### 人工复核结论

**质量好的节点**（真正回答了「为什么这三章能追读」）：
- desire_conflict：指出「消极欲望」和「世界作为障碍」，注意到「stakes 未明说」的细节
- first_conflict：抓住「认知被撬松」而非肢体冲突，证据链完整
- info_delivery：指出「信息渠道互相矛盾」的具体机制，不是泛泛而谈
- expectation：指出「生存期待」和「家境富足自带武师」的成立条件
- chapter_hook：把三章钩子归纳为「同一个焦虑」（危险已确认，他手上仍无一技）

**问题**：
- opening_mode 3 个重复，都在说「先感官后身份」
- protagonist_setup 3 个重复，都在说「第2段出场+穿越者+富家公子」

**结论**：7 种类型全覆盖，5 个非重复节点质量较高，核心分析质量可接受。重复节点是提示词限制不够严格导致的，后续通过提高 prompt 质量改进。

**S2 验收通过，进入 S3。**
