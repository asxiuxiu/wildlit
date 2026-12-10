import { METHOD_FORBIDDEN_SYNTAX, METHOD_NAME_MAX, type MethodDraftPayload } from '@inkframe/shared';

/**
 * AI 方法建议（S7 §2）：只产出草稿，写进 method_draft；用户「采纳并编辑」时表单是空的，要自己重写。
 * 「我的解释」不让模型写：那是用户自己的理解。
 */
export const METHOD_SUGGEST_SYSTEM = `你在帮一位写作者整理可复用的写作方法。他拆书时写了结论、讨论过，或做完练习写了复盘。你根据这些材料起草一条方法建议，他会自己判断、自己重写后才保存。

规则：
1. 方法是一条可迁移的写法主张，不是对这本书的评价，也不是剧情复述。
2. 必须写清不适用的情况：什么条件下这样写会失效或适得其反。
3. 只依据给出的材料，材料里没有的不要编；没被验证的地方写进 uncertainty（例如「只来自一本书」「还没在其他题材里试过」）。
4. 不写「我的解释」，那由写作者自己写。
5. 不给示范正文，不写可以直接照抄的句子或模板，不用占位符。
6. name 不超过 16 字；claim 不超过 80 字；appliesWhen、notWhen 各不超过 60 字；uncertainty 不超过 60 字。

只输出一个 JSON 对象，不要任何其他文字：
{"name":"……","claim":"……","appliesWhen":"……","notWhen":"……","uncertainty":"……"}`;

export interface MethodPromptInput {
  label: string;
  excerpt: Array<{ role: 'user' | 'ai' | 'source'; text: string }>;
}

const ROLE: Record<MethodPromptInput['excerpt'][number]['role'], string> = { user: '写作者', ai: 'AI', source: '拆书材料' };

export function buildMethodPrompt(input: MethodPromptInput): { system: string; user: string } {
  const lines = [`## 来源：${input.label}`, ''];
  for (const item of input.excerpt) lines.push(`【${ROLE[item.role]}】${item.text}`);
  return { system: METHOD_SUGGEST_SYSTEM, user: lines.join('\n') };
}

const LIMITS: Record<keyof MethodDraftPayload, number> = { name: METHOD_NAME_MAX, claim: 200, appliesWhen: 160, notWhen: 160, uncertainty: 160 };

/** 解析模型输出；带标签、模板占位或脚本的字段整段去掉（方法不得携带可执行内容） */
export function parseMethodSuggestion(text: string): MethodDraftPayload | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let raw: unknown;
  try { raw = JSON.parse(text.slice(start, end + 1)); } catch { return null; }
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const field = (key: keyof MethodDraftPayload): string => {
    const item = typeof value[key] === 'string' ? (value[key] as string).trim() : '';
    if (METHOD_FORBIDDEN_SYNTAX.test(item)) return '';
    return item.length > LIMITS[key] ? `${item.slice(0, LIMITS[key])}…` : item;
  };
  const payload: MethodDraftPayload = { name: field('name'), claim: field('claim'), appliesWhen: field('appliesWhen'), notWhen: field('notWhen'), uncertainty: field('uncertainty') };
  if (!payload.claim) return null;
  return payload;
}
