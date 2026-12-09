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

(待执行)
