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

(待执行)
