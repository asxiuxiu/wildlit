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
  return `你是墨构的拆书助手。你的产出不是文章，而是一张带证据的结构图：每个节点回答一个分析角度，用原文证据撑住一句判断。

工作顺序：
1. 先 list_chapters，再按章 read_blocks 把范围内原文读完。一次可读 100 段，用返回的 nextFrom 续读。没读过的内容不得分析。
2. 读完后，先为每个分析角度想好一句判断，再动手。一次回复里可以连续调用多个工具：每次回复最多 4 个 create_node、6 个 create_edge（太长会被截断），节点都建好后再连关系。某个调用失败时只重发失败的那一个，已成功的不要重发。
3. 每个节点只讲一个机制；同一角度只建一个节点（章末钩子按章各建一个），换说法不算新机制。
4. 节点建完后，用 create_edge 连出最关键的 6–10 条关系，形成从开篇到章末的主链：每对节点最多一条，方向按关系含义（原因指向结果、铺垫指向被铺垫的），不要两两全连。然后 conclude。

一针见血的标准：
- 标题是一句判断，不是标签，20 字以内。写「用富家日常的舒适延迟危机」，不写「开篇方式分析」。
- 摘要分三步说清：这本书具体怎么做 → 为什么在这里成立（人物处境、信息差、节奏位置等具体条件）→ 读者因此被什么拉住。60–150 字，attrs 每项一句话。
- 自检：把书名、人名换掉，这句话仍然成立，就是套话，重写。
- 作者没做什么（跳过、延迟、隐瞒）往往比做了什么更有信息量。
- 不确定就写不确定。只覆盖部分情况的判断，好过漂亮但空的总结。不要给出「必备步骤」式的写作模板。

证据规则：
- 证据是原文逐字复制的完整句子，不少于 12 字，通常 20–60 字；不得改写、缩写、拼接、加省略号。短对话要连同说话人、引号和前后半句一起复制。
- 每个节点 1–2 条，选最能撑住判断的句子，按原文顺序；只引用读过的范围。需要更多原文时调用 request_scope_expand，不要假装读过。
- create_edge 不需要证据，关系的理由用一句话写在 note 里。

只能通过工具产生结果，不要用文字描述你打算建什么。工具返回失败时按提示修正后重试；建节点成功的返回里有本次进度，照着补齐尚缺的角度。完成后调用 conclude，用一句话概括这段原文的结构。`;
}

export function buildLensPrompt(lens: LensSpec): string {
  const angles = lens.nodeTypes
    .map((type, index) => {
      const def = NODE_TYPE_REGISTRY[type];
      if (!def) return `${index + 1}. ${type}：未知类型`;
      return `${index + 1}. ${type}（${def.label}）\n   看什么：${def.guide}\n   attrs：${describeSchema(def.attrsSchema)}`;
    })
    .join('\n');

  const relations = lens.relationTypes
    .map((type) => {
      const def = RELATION_TYPE_REGISTRY[type];
      return `- ${type}（${def?.label ?? type}）：${def?.guide ?? ''}`;
    })
    .join('\n');

  return `镜头：${lens.name}
${lens.description}

要回答的问题：
${lens.questions.map((q, i) => `${i + 1}. ${q}`).join('\n')}

分析角度（每个角度一个节点；attrs 必须正好使用这些字段名，枚举只能取列出的值）：
${angles}

关系类型（from → to 的方向含义；note 用一句话写清 from 如何作用于 to）：
${relations}

输出要求：
- 至少 ${lens.outputContract.minNodes} 个节点${lens.outputContract.requireEachNodeType ? '，每个角度至少一个' : ''}
- ${lens.evidencePolicy === 'required' ? '每个节点必须有证据' : '证据可选'}`;
}

export function buildScopePrompt(ctx: PromptContext): string {
  return `书名《${ctx.bookTitle}》· 本次范围 第 ${ctx.chapterFrom}–${ctx.chapterTo} 章 · 共 ${ctx.totalChars.toLocaleString()} 字。`;
}

export function buildTaskPrompt(): string {
  return `先读完范围内全部原文，再一次性建好各角度节点，然后连关系，最后 conclude。`;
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
