# 象外资料索引

## 从这里开始

先读[《象外 · 为什么做这件事》](../VISION.md)。它是长期不变的产品依据。[愿景复查](VISION_REVIEW.md)记录我们哪里已偏、哪些仍未知、下一步如何验证。复查结论可以被新的证据推翻。

愿景决定为什么做，需求定义当前要守住什么，设计和路线图说明准备怎么做，实测记录只说明当时发生了什么。若它们冲突，回到愿景改下面的方案，保留原始记录。

## 接着看实测

读[棋摊和蜂群](development/WILDLIT_CONVERSATIONS_V2.md#c-e)和[读后总评](development/WILDLIT_CONVERSATIONS_V2.md#review)。再看[下一次做什么](ROADMAP.md#下次从这里继续)。前者保留模拟聊天者接出新想法的那几句，后者把判断转成可以验证的问题。

## 已可使用

- [从一句话开始](UPGRADE.md)用一把干伞走一遍阅读、闲聊、分岔、留稿与导出。
- [产品基线与验收](PRD.md)说明工作台的用途、作者边界、数据范围和验收条件。
- [设计索引](design/README.md)按场景查找交互、积累、构思、影像、拆书和同步细节。

## 需要验证的设计

| 问题 | 阅读入口 |
| --- | --- |
| 用了几年，象外还能想起一段看似无关的旧话吗？ | [长期记忆](design/LONG_TERM_MEMORY.md)讨论一次授权、少数排除、检索、撤回和万级库实验 |
| 换模型、按任务组合或请多个助手协作时，怎样保留同一条思路？ | [对话与模型方案](design/MODEL_ADAPTATION.md)说明哪些可切换、如何核对授权与成本 |
| 一个人怎样评测中文对话？ | [样本来源与隐私](development/CONVERSATION_SAMPLES.md)、[12 组固定输入](development/CONVERSATION_CASES.md)和[复跑命令与首轮结果](development/CONVERSATION_BASELINE.md) |
| 本轮改动有没有用？ | [发送范围和五万话题复测](development/CONVERSATION_INDEX.md) · [七组真实模型盲评](development/CONVERSATION_COMPARE.md) |
| 下次最值得改什么，做到什么程度算有用？ | [对话与记忆统一路线图](ROADMAP.md)说明对照实验、结果判读与后续优先级 |

## 实测与工程

- [实测方法和复跑命令](development/CONVERSATION_EVAL.md)串起两轮[初次试聊](development/FREE_CHAT_2026-12-19.md)与[改进实验](development/WILDLIT_CONVERSATIONS_V2.md)，另含阅读到视频及游戏的桌面案例。体验材料为合成输入，回答来自真实文本模型。
- [架构导览](development/ARCHITECTURE.md)从一条消息追到本地存储。[技术取舍](development/TECH_DECISIONS.md)记录证据、检索、分层与历史性能数据。[工程约定](development/CONVENTIONS.md)列出不能破坏的边界。
- [影像服务](development/MEDIA.md)说明配置、协议与本机数据。[同步设计](design/SYNC.md)和[实现说明](development/SYNC_HANDOFF.md)说明共享范围与故障处理。
- [本地开发](../DEV.md)涵盖安装、模型、真实测试与打包。[仓库指南](../AGENTS.md)列出改动与验证顺序。
