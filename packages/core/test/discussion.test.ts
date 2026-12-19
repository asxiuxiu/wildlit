import { describe, expect, it } from 'vitest';
import { assembleDiscussionContext, DISCUSSION_CONTEXT_LIMIT, extractQuotes, type DiscussionContextInput } from '../src';

const base = (): DiscussionContextInput => ({
  node: { typeLabel: '开篇方式', question: '开篇第一段用什么把读者按进故事里？', title: '疼痛切入', summary: '第一句就是疼。', attrs: { mode: '危机切入', skipped: ['环境'] } },
  evidence: [{ label: '第 1 章 §1', quote: '嘴里全是铁锈味。' }, { label: '第 1 章 §3', quote: '他想抬手，手臂却没有反应。' }],
  chapters: [{ title: '第1章 夜行', paragraphs: [{ label: '§1', text: '嘴里全是铁锈味。' }, { label: '§2', text: '夜色很深。' }] }],
  history: [{ role: 'user', content: '我觉得是失控，不是疼痛。' }],
});

const long = (char: string, length: number): string => char.repeat(length);

describe('讨论上下文装配', () => {
  it('没有单独选段的旧提问也按原问题继续，忽略旧版写作属性', () => {
    const input = base();
    input.reading = { question: '「三会转」是什么意思？' };
    input.node = { typeLabel: '发现', question: null, title: '原文写的是「三会传」', summary: '这是客人点的曲子。', attrs: { mechanism: '按旧模板分析写法' } };
    input.history = [{ role: 'user', content: '现实里也有吗？' }];
    const context = assembleDiscussionContext(input);
    expect(context.messages[0]!.content).toContain('【原问题】「三会转」是什么意思？');
    expect(context.messages[1]).toEqual({ role: 'assistant', content: '原文写的是「三会传」\n这是客人点的曲子。' });
    expect(context.messages[0]!.content).not.toContain('【读者选段');
    expect(JSON.stringify(context)).not.toContain('按旧模板分析写法');
    expect(context.system).not.toContain('三会转');
    expect(context.system).toContain('一般背景知识');
    expect(context.system).toContain('背景知识和推测不能标成原文');
    expect(context.system).toContain('不替读者写结论');
    expect(context.messages.slice(2)).toEqual(input.history);
  });

  it('选段和追问都很长时保留引文、问题和完整追问，在材料预算内标明选段截短', () => {
    const input = base();
    input.reading = { question: '为什么？', selection: { chapter: 1, quote: long('选', 2000) } };
    input.history = [{ role: 'user', content: long('追', 2000) }];
    const context = assembleDiscussionContext(input);
    expect(context.messages[0]!.content).toContain('【读者选段 · 第 1 章】选');
    expect(context.messages[0]!.content).toContain('（选段已截短）');
    expect(context.messages.reduce((sum, message) => sum + message.content.length, 0)).toBeLessThanOrEqual(DISCUSSION_CONTEXT_LIMIT);
    expect(context.stats.chars).toBeLessThanOrEqual(DISCUSSION_CONTEXT_LIMIT);
    expect(context.stats.evidence.kept).toBe(2);
    expect(context.messages.slice(2)).toEqual(input.history);
  });

  it('材料齐全时全部带上：节点、证据、章节原文、消息', () => {
    const context = assembleDiscussionContext(base());
    expect(context.system).toContain('标题：疼痛切入');
    expect(context.system).toContain('「他想抬手，手臂却没有反应。」');
    expect(context.system).toContain('§2 夜色很深。');
    expect(context.messages).toEqual([{ role: 'user', content: '我觉得是失控，不是疼痛。' }]);
    expect(context.stats.evidence).toEqual({ kept: 2, total: 2 });
  });

  it('超长时先丢旧消息，再丢章节原文，最后才动证据', () => {
    const input = base();
    input.evidence = [{ label: '第 1 章 §1', quote: long('证', 900) }, { label: '第 1 章 §3', quote: long('据', 900) }];
    input.chapters = [{ title: '第1章', paragraphs: [{ label: '§1', text: long('章', 1100) }, { label: '§2', text: long('节', 1100) }] }];
    input.history = [
      { role: 'user', content: long('旧', 1000) }, { role: 'ai', content: long('答', 1000) },
      { role: 'user', content: '最新的问题' },
    ];
    const context = assembleDiscussionContext(input);
    expect(context.stats.chars).toBeLessThanOrEqual(DISCUSSION_CONTEXT_LIMIT);
    expect(context.stats.evidence).toEqual({ kept: 2, total: 2 });
    expect(context.stats.paragraphs.kept).toBe(1);
    expect(context.stats.messages.kept).toBe(1);
    expect(context.messages.at(-1)?.content).toBe('最新的问题');

    input.evidence.push({ label: '第 2 章 §9', quote: long('多', 1500) });
    const tight = assembleDiscussionContext(input);
    expect(tight.stats.chars).toBeLessThanOrEqual(DISCUSSION_CONTEXT_LIMIT);
    expect(tight.stats.paragraphs.kept).toBe(0);
    expect(tight.stats.evidence.kept).toBe(3);
  });

  it('4000 字边界：正好放得下的保留，多一个字就丢', () => {
    const input = base();
    input.chapters = [];
    input.history = [{ role: 'user', content: '问' }];
    const fixed = assembleDiscussionContext({ ...input, evidence: [] }).stats.chars;
    const prefix = '1. 第 1 章 §1：「」'.length;
    const fit = DISCUSSION_CONTEXT_LIMIT - fixed - prefix;
    expect(assembleDiscussionContext({ ...input, evidence: [{ label: '第 1 章 §1', quote: long('甲', fit) }] }).stats).toMatchObject({ chars: DISCUSSION_CONTEXT_LIMIT, evidence: { kept: 1 } });
    expect(assembleDiscussionContext({ ...input, evidence: [{ label: '第 1 章 §1', quote: long('甲', fit + 1) }] }).stats.evidence.kept).toBe(0);
  });

  it('最多带最近 6 条消息，角色交替且以用户开头', () => {
    const input = base();
    input.history = Array.from({ length: 9 }, (_, index) => ({ role: index % 2 === 0 ? 'user' as const : 'ai' as const, content: `第${index}条` }));
    const context = assembleDiscussionContext(input);
    expect(context.stats.messages.kept).toBe(6);
    expect(context.messages[0]?.role).toBe('user');
    expect(context.messages.at(-1)?.content).toBe('第8条');
    for (let i = 1; i < context.messages.length; i += 1) expect(context.messages[i]!.role).not.toBe(context.messages[i - 1]!.role);
  });
});

describe('讨论引文标记', () => {
  it('取出 [[ ]] 里的引文，忽略未闭合的', () => {
    expect(extractQuotes('原文写 [[他想抬手。]] 又写 [[手臂没有反应。]]，还有 [[没闭合').map((item) => item.quote)).toEqual(['他想抬手。', '手臂没有反应。']);
  });
});
