# INKFRAME APP 页面参考图库 · 实施指南

## 规模

- 32 个页面，覆盖 S0–S8 核心闭环和 P1/P2 已规划能力。
- 每页独立 Light / Dark，共 64 张 1440×900 高保真 SVG。
- 统一使用墨团陪伴风格；其他角色通过 companion tokens 替换语义变量。
- screens.manifest.json 记录每页需求 ID、布局、交互和组件拆解。

## 快速使用

1. 打开 INKFRAME_APP_SCREEN_ATLAS.html。
2. 按阶段筛选页面，切换 Light / Dark。
3. 下载当前 SVG，或复制实施提示交给编码 AI。
4. 同时阅读 manifest、交互规格和语义令牌。

## 页面清单

- S0-01 · 书库与继续分析 · DEC-001 / DEC-005
- S0-02 · TXT 导入与章节确认 · DEC-001 / DEC-003 / DEC-004
- S0-03 · 按章阅读与独立排版 · DEC-002 / DEC-003
- S1-04 · 模型来源与连接测试 · MODEL-001 / MODEL-002 / MODEL-003 / MODEL-005 / MODEL-006 / MODEL-007
- S1-05 · 供应商预设与自定义来源 · MODEL-001 / MODEL-002 / MODEL-008 / MODEL-009 / MODEL-010
- S2-06 · 分析范围与发送确认 · DEC-010 / DEC-011 / DEC-012 / DEC-013 / DEC-016 / MODEL-004 / AI-004 / AI-005
- S2-07 · Agent 实时拆书工作台 · HARNESS-001 / HARNESS-002 / HARNESS-003 / HARNESS-004 / HARNESS-005 / HARNESS-007 / RUN-001 / RUN-002 / RUN-003 / RUN-004 / RUN-005 / RUN-006
- S2-08 · 扩大范围阻塞确认 · HARNESS-011 / RUN-007
- S3-09 · 场景流程图谱与节点检查器 · GRAPH-002 / GRAPH-008 / GRAPH-010 / GRAPH-011 / GRAPH-012 / GRAPH-015 / GRAPH-017 / DEC-046
- S3-10 · 结构树与列表批量检查 · GRAPH-001 / GRAPH-006 / GRAPH-008 / GRAPH-013 / GRAPH-016
- S3-11 · 证据跳转原文与焦点返回 · GRAPH-020 / GRAPH-021 / GRAPH-024 / GRAPH-025 / DEC-032
- S3-12 · 证据失配与重新定位 · DEC-033 / DEC-034 / GRAPH-026
- S4-13 · 节点上下文讨论 · DEC-040 / DEC-041 / DEC-044 / DEC-045
- S4-14 · 用户结论、候选解释与失效 · DEC-024 / DEC-042 / DEC-043 / DEC-046 / DEC-047
- S5-15 · 练习定义与来源确认 · PRAC-001 / PRAC-002 / PRAC-030 / PRAC-031 / PRAC-034
- S5-16 · 结构化开篇练习 · 空白作答 · PRAC-011 / PRAC-032 / PRAC-033 / PRAC-045 / PRAC-052
- S5-17 · 练习反馈与具体定位 · PRAC-060 / PRAC-061 / PRAC-062 / PRAC-063 / PRAC-064 / PRAC-065 / PRAC-066 / PRAC-067 / PRAC-068
- S6-18 · 重写与双版本比较 · PRAC-053 / PRAC-054 / PRAC-070 / PRAC-071 / PRAC-072
- S6-19 · 冻结快照与异常恢复 · PRAC-053 / PRAC-071 / PRAC-073 / PRAC-074
- S7-20 · 方法库与来源筛选 · METH-001 / METH-002 / METH-003 / SET-001
- S7-21 · 方法详情与 AI 建议草稿 · METH-002 / METH-003 / METH-004 / METH-006
- S8-22 · 记录、历史与恢复点 · SET-001 / SET-003 / SET-008 / PRAC-073
- S8-23 · 工作区备份与隔离恢复 · SET-004 / SET-005
- S8-24 · 导出与隐私检查 · SET-005 / SET-006 / SET-007
- P1-25 · 爽点链与期待证据 · LENS-020 / LENS-021 / LENS-022 / LENS-023 / LENS-024 / GRAPH-003 / PRAC-013 / PRAC-046
- P1-26 · 人物关系与剧情时间线 · LENS-030 / LENS-031 / LENS-032 / LENS-033 / GRAPH-004 / GRAPH-005
- P1-27 · 镜头库与自定义镜头版本 · LENS-080 / LENS-081 / LENS-082 / LENS-083 / LENS-084 / LENS-085 / LENS-086 / LENS-087
- P1-28 · 长篇聚合与局部失效 · DEC-020 / DEC-021 / DEC-022 / DEC-023 / DEC-024 / DEC-025 / DEC-026 / LENS-004
- P1-29 · MCP 工具与外部权限 · HARNESS-008 / HARNESS-009 / HARNESS-010
- P1-30 · 自定义练习模板 · PRAC-080 / PRAC-081 / PRAC-082 / PRAC-083 / PRAC-084
- P2-31 · 跨书方法比较 · METH-003 / METH-005 / LENS-016
- P2-32 · 情绪节奏与成长记录 · GRAPH-007 / SET-002 / SET-003

## 实施原则

- 图片只定义视觉和页面结构，不能替代 PRD 与交互契约。
- 图谱必须是真实、可寻址数据对象；不能用参考 SVG 作为正式图谱。
- 证据已定位才允许准确跳转；待定位只显示快照与重新定位。
- 运行轨迹显示真实工具事件，不能用参考图假数据冒充进度。
- AI 草稿、用户结论和练习产物分离；空白练习页不得预填 AI 答案。
- 明暗模式切换不能重置运行、选中节点、图谱视口或练习草稿。
- 按开发阶段实现，不要求一次生成 32 个页面的空壳。
