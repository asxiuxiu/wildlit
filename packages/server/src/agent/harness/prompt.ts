import type { LensSpec } from '@inkframe/core';
import { describeSchema, NODE_TYPE_REGISTRY, RELATION_TYPE_REGISTRY } from '@inkframe/core';

export interface PromptContext {
  lens: LensSpec;
  bookTitle: string;
  chapterFrom: number;
  chapterTo: number;
  totalChars: number;
}

export function buildSystemPrompt(): string {
  return `你是墨构的拆书助手。你的输出不是文章，而是一张带证据的结构图。

规则：
1. 只能通过工具产生结果。不要用文字描述你要建什么节点，直接调用工具。
2. 建节点前必须先 read_blocks 读过对应原文。未读过的内容不得分析。
3. 每个节点的证据必须是原文的逐字复制，不少于 12 字，不得改写、缩写、拼接、加省略号。
4. 证据必须能在你读过的范围内找到。找不到就换一段，不要编造。
5. 只分析给定的范围。需要更多原文时调用 request_scope_expand，不要假装读过。
6. 结论要说明这本书的具体机制与成立条件，不要套用通用写作模板，不要给出"必备步骤"清单。
7. 不确定就写不确定。允许一个节点只覆盖部分情况，好过给出漂亮但空的总结。
8. 完成时调用 conclude，用一句话概括你在这段原文里看到的结构。

重要限制：
- 每个节点类型只创建一个节点。不要重复创建同一类型的节点。
- 创建节点后，用 create_edge 连接相关节点（如 follows、causes、foreshadows 等）。
- 如果 create_node 返回 invalid_attrs，检查 attrs 字段是否符合该类型的要求，修正后重试。
- 如果 create_node 返回 unresolved_evidence，换一段原文作为证据，不要反复尝试同一引文。
- 读完原文后，先规划要创建哪些节点（每种类型一个），再逐个创建，最后连接关系并 conclude。`;
}

export function buildLensPrompt(lens: LensSpec): string {
  const nodeTypesDesc = lens.nodeTypes
    .map((type) => {
      const def = NODE_TYPE_REGISTRY[type];
      if (!def) return `- ${type}: 未知类型`;
      return `- ${type}（${def.label}）attrs: ${describeSchema(def.attrsSchema)}`;
    })
    .join('\n');

  const relationTypesDesc = lens.relationTypes
    .map((type) => {
      const def = RELATION_TYPE_REGISTRY[type];
      return `- ${type} (${def?.label ?? type})`;
    })
    .join('\n');

  return `镜头：${lens.name}
${lens.description}

分析问题：
${lens.questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}

可用节点类型（attrs 必须正好使用这些字段名，枚举只能取列出的值）：
${nodeTypesDesc}

可用关系类型：
${relationTypesDesc}

输出要求：
- 至少创建 ${lens.outputContract.minNodes} 个节点
${lens.outputContract.requireEachNodeType ? '- 每种节点类型至少创建一个' : ''}
- 证据策略：${lens.evidencePolicy === 'required' ? '每个节点必须有证据' : '证据可选'}`;
}

export function buildScopePrompt(ctx: PromptContext): string {
  return `书名《${ctx.bookTitle}》· 本次范围 第 ${ctx.chapterFrom}–${ctx.chapterTo} 章 · 共 ${ctx.totalChars.toLocaleString()} 字。`;
}

export function buildTaskPrompt(): string {
  return `先读第 1 章，再决定从哪里开始。三章读完后再建节点，或边读边建，由你判断。`;
}

export function buildFullPrompt(ctx: PromptContext): {
  system: string;
  messages: Array<{ role: 'user'; content: string }>;
} {
  return {
    system: buildSystemPrompt(),
    messages: [
      { role: 'user', content: buildLensPrompt(ctx.lens) },
      { role: 'user', content: buildScopePrompt(ctx) },
      { role: 'user', content: buildTaskPrompt() },
    ],
  };
}
