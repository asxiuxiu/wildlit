# 象外设计索引

[愿景](../../VISION.md) · [愿景复查](../VISION_REVIEW.md) · [产品需求与验收](../PRD.md) · [从一句话开始](../UPGRADE.md) · [路线图](../ROADMAP.md)

评审时先看一个人能否安心说出还没有成形的念头，几天后能否找回原话、当时的取舍和没有走完的路。创作方向由这段谈话长出来，工作台不预先替用户分类。

## 现行体验与验收

| 关注的问题 | 设计与走查 |
|---|---|
| 打开应用先看到什么，怎样用键盘返回原处？ | [交互与视觉契约](INTERACTION_SPEC.md) |
| 只想聊聊或先记下，能带哪些材料，谁会收到？ | [对话与积累](COLLECTION.md)含回想、新闻、撤权和 A1–A10 |
| 两种解释都想留下，怎样分岔、复核和撤销？ | [构思与分支](PLANNING.md)含画布、版本和 P1–P8 |
| 同一段想象怎样变成提纲、画面、分镜和玩法？ | [跨媒介创作](CREATION.md)与[影像服务](../development/MEDIA.md) |
| 拆书结论如何回到具体原文？ | [拆书提示词](ANALYSIS_PROMPTING.md)与[各拆法的人工评审样例](lens-rubrics/) |
| 什么会离开本机，换设备后有哪些差别？ | [同步设计](SYNC.md)与[同步实现说明](../development/SYNC_HANDOFF.md) |

## 后续设计与评测

- [统一路线图](../ROADMAP.md)安排对话、记忆与模型协作的开发次序。[中文合成题](../development/CONVERSATION_SAMPLES.md)和[首轮回放](../development/CONVERSATION_BASELINE.md)区分找错材料、发错材料和回答误读。
- [长期记忆](LONG_TERM_MEMORY.md)讨论一次授权现有和未来对话、个别排除与长期检索。仍在设计，现版需逐话题授权。
- [对话与模型方案](MODEL_ADAPTATION.md)讨论由模型自主接话、用户配置和跨模型分工。对照[对话评审记录](../development/CONVERSATION_EVAL.md)，避免按少量样例调出固定答法。
- [工程与资料总览](../README.md)汇总后续开发、验证和维护入口。
