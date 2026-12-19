import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { createScope } from '../src/agent/harness/scope';
import { readBlocks } from '../src/agent/tools/readBlocks';
import { listChapters } from '../src/agent/tools/listChapters';
import { createNode } from '../src/agent/tools/createNode';
import { answerToolDefinitions, parseToolInput } from '../src/agent/tools/definitions';
import { ANGLE_LIMIT, angleRule, buildFullPrompt, buildLensPrompt } from '../src/agent/harness/prompt';
import { LensSpecSchema } from '@inkframe/core';
import golden3 from '../../core/src/lens/builtins/golden3.json';
import scenes from '../../core/src/lens/builtins/scenes.json';
import ask from '../../core/src/lens/builtins/ask.json';
import { runHarness, startRun } from '../src/agent/harness/run';
import { buildRunGraph } from '../src/services/graph';
import type { ToolDefinition } from '../src/providers/chat';
import type { ToolContext } from '../src/agent/tools/context';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

function setup(chapterTo = 2): ToolContext {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-tools-'));
  const boot = bootstrap(dir);
  cleanups.push(() => { boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const inspected = inspectFile(boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  const repos = boot.ctx.repos;
  const lens = LensSpecSchema.parse(golden3);
  repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  const scope = { bookId, chapterFrom: 1, chapterTo };
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify(scope), modelRef: '{}' });
  const state = createScope(repos, scope);
  return { repos, runId: run.id, bookId, scope, allowedBlocks: state.allowedBlocks, allowedChapters: state.allowedChapters, readBlocks: new Set() };
}

const read = (ctx: ToolContext, raw: unknown) => {
  const parsed = parseToolInput('read_blocks', undefined, raw);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return readBlocks(ctx, parsed.input as never);
};

describe('read_blocks 容错（真实模型走查暴露的问题）', () => {
  it('list_chapters 给出每章段数', () => {
    const ctx = setup();
    const chapters = listChapters(ctx, {}).chapters;
    expect(chapters[0]!.paragraphs).toBeGreaterThan(0);
  });

  it('from 缺省或为 0 时从第 1 段读；混带 blockFrom 时按章读；返回续读起点', () => {
    const ctx = setup();
    const total = listChapters(ctx, {}).chapters[0]!.paragraphs;
    const a = read(ctx, { chapter: 1, from: 0, to: 5 });
    expect(a.blocks).toHaveLength(5);
    expect(a).toMatchObject({ chapter: 1, from: 1, to: 5, paragraphs: total, nextFrom: 6 });
    const b = read(ctx, { chapter: 1, blockFrom: 1, blockTo: 10 });
    expect(b.blocks[0]!.id).toBe(ctx.repos.chapters.list(ctx.bookId)[0]!.startBlock);
    const c = read(ctx, { chapter: 1 });
    expect(c.blocks).toHaveLength(Math.min(100, total));
  });

  it('from 超出本章时提示段号范围，不是段落 id', () => {
    const ctx = setup();
    expect(() => read(ctx, { chapter: 1, from: 120340, to: 120420 })).toThrow(/章内段号/);
  });

  it('按段落 id 读取跨出范围时只返回范围内部分；整章越界仍拒绝', () => {
    const ctx = setup(1);
    const chapter = ctx.repos.chapters.list(ctx.bookId)[0]!;
    const result = read(ctx, { blockFrom: chapter.endBlock - 2, blockTo: chapter.endBlock + 20 });
    expect(result.blocks.map((block) => block.id)).toEqual([chapter.endBlock - 2, chapter.endBlock - 1, chapter.endBlock]);
    expect(result.truncated).toBe(true);
    expect(() => read(ctx, { chapter: 2, from: 1, to: 5 })).toThrow(/不在允许范围内/);
    expect(() => read(ctx, { blockFrom: chapter.endBlock + 1, blockTo: chapter.endBlock + 5 })).toThrow(/不在允许范围内/);
    expect(() => read(ctx, { blockFrom: 999999, blockTo: 1000005 })).toThrow(/不属于本书/);
  });
});

describe('attrs 说明', () => {
  it('提示词列出每种类型的 attrs 字段与枚举值', () => {
    const prompt = buildLensPrompt(LensSpecSchema.parse(golden3));
    expect(prompt).toContain('first_conflict（首个冲突）');
    expect(prompt).toContain('attrs：{ opponent: string, trigger: string, escalation: string }');
    // 每个角度带「看什么」，关系带方向含义
    expect(prompt).toContain('看什么：第一个真正的冲突');
    expect(prompt).toContain('pays_off（兑现）：to 兑现 from');
    expect(prompt).toContain('"weak"|"medium"|"strong"');
    // 每个角度带要回答的问题，检查器展示同一句
    expect(prompt).toContain('回答：第一个冲突由谁触发，如何升级？');
  });

  it('快速与深入两档只在任务段不同，system 与镜头段共用', () => {
    const lensSpec = LensSpecSchema.parse(golden3);
    const ctx = { lens: lensSpec, bookTitle: '书', chapterFrom: 1, chapterTo: 3, totalChars: 1000 };
    const quick = buildFullPrompt({ ...ctx, depth: 'quick' });
    const deep = buildFullPrompt({ ...ctx, depth: 'deep' });
    expect(quick.system).toBe(deep.system);
    expect(quick.messages.slice(0, 2)).toEqual(deep.messages.slice(0, 2));
    expect(quick.messages[2]!.content).toContain('每个角度只建一个节点');
    expect(deep.messages[2]!.content).toContain(`每个角度 1–${ANGLE_LIMIT.deep} 个节点`);
    expect(deep.messages[2]!.content).toContain('request_scope_expand');
    expect(buildFullPrompt(ctx).messages[2]!.content).toBe(quick.messages[2]!.content);
  });

  it('invalid_attrs 的提示写明正确字段与模型给出的字段', () => {
    const ctx = setup();
    const result = createNode(ctx, { type: 'first_conflict', title: '冲突', summary: '这是一个足够长的摘要文本', evidence: [{ quote: '像有人在数着什么。　　第1章 的第3段。' }], attrs: { trigger: 'x', escalations: ['y'] } } as never);
    expect(result.ok).toBe(false);
    const hint = (result as { hint: string }).hint;
    expect(hint).toContain('{ opponent: string, trigger: string, escalation: string }');
    expect(hint).toContain('escalations');
  });
});

describe('参数错误说明', () => {
  it('证据太短时说明实际字数与改法；缺字段时直接点名', () => {
    const short = parseToolInput('create_node', undefined, { type: 'expectation', title: '期待', summary: '足够长的摘要文本内容', evidence: [{ quote: '太短的引文' }], attrs: {} });
    expect(short.ok).toBe(false);
    expect(!short.ok && short.error.message).toContain('evidence.0.quote 只有 5 字');
    const empty = parseToolInput('create_edge', '{}', {});
    expect(!empty.ok && empty.error.message).toContain('参数为空');
    const missing = parseToolInput('create_edge', '{"to":"n_1"}', {});
    expect(!missing.ok && missing.error.message).toContain('缺少必填字段 from');
    expect(parseToolInput('create_edge', '{"from":"n_1","to":"n_2","type":"causes","note":"理由"}', {}).ok).toBe(true);
  });
});

describe('create_edge 每对节点一条', () => {
  it('按镜头和方向校验语料关系，允许不连，拒绝跨运行、空解释和用例证代替具体解释', async () => {
    const { createEdge } = await import('../src/agent/tools/createEdge');
    const lens = (await import('../../core/src/lens/builtins/atmosphere.json')).default;
    const ctx = setup();
    const { repos, bookId, scope } = ctx;
    repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
    const outside = repos.nodes.insert({ runId: ctx.runId, bookId, type: 'opening_mode', title: '另一轮', summary: '另一轮的分析', attrs: '{}' });
    ctx.runId = repos.runs.insert({ bookId, lensId: repos.lens.getByKey(lens.key, lens.version)!.id, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: '{}' }).id;
    const add = (type: string, title: string) => repos.nodes.insert({ runId: ctx.runId, bookId, type, title, summary: '接待方式', attrs: '{}' }).id;
    const from = add('language_example', '给您留着');
    const to = add('atmosphere_mechanism', '话语暗示待遇');
    const note = '提前留房暗示客人受到优待';
    expect(createEdge(ctx, { from, to, type: 'causes', note }).ok).toBe(false);
    expect(createEdge(ctx, { from: outside.id, to, type: 'contrasts', note }).ok).toBe(false);
    expect(createEdge(ctx, { from: to, to: from, type: 'illustrates', note }).ok).toBe(false);
    expect(createEdge(ctx, { from, to, type: 'illustrates', note: '例证' }).ok).toBe(false);
    expect(parseToolInput('create_edge', JSON.stringify({ from, to, type: 'signals', note: ' ' }), {}).ok).toBe(false);
    expect(repos.edges.listByRun(ctx.runId)).toHaveLength(0);
    expect(createEdge(ctx, { from, to, type: 'signals', note }).ok).toBe(true);
    expect(createEdge(ctx, { from: add('language_example', '甲字号厢房'), to, type: 'illustrates', note: '用房号的顺序示范场所等级' }).ok).toBe(true);
  });
  it('同一对节点再连另一种关系或反方向时拒绝，并说明已有关系；完全相同的仍返回已有 id', async () => {
    const { createEdge } = await import('../src/agent/tools/createEdge');
    const ctx = setup();
    const a = ctx.repos.nodes.insert({ runId: ctx.runId, bookId: ctx.bookId, type: 'opening_mode', title: '甲', summary: '摘要摘要摘要摘要摘要', attrs: '{}' });
    const b = ctx.repos.nodes.insert({ runId: ctx.runId, bookId: ctx.bookId, type: 'expectation', title: '乙', summary: '摘要摘要摘要摘要摘要', attrs: '{}' });
    const first = createEdge(ctx, { from: a.id, to: b.id, type: 'causes', note: '甲导致乙' });
    expect(first.ok).toBe(true);
    expect(createEdge(ctx, { from: a.id, to: b.id, type: 'causes', note: '再来一次' })).toMatchObject({ ok: true, duplicate: true });
    const other = createEdge(ctx, { from: b.id, to: a.id, type: 'foreshadows', note: '反方向' });
    expect(other).toMatchObject({ ok: false, reason: 'pair_exists' });
    expect(ctx.repos.edges.listByRun(ctx.runId)).toHaveLength(1);
  });
});

describe('章纲与场景、自由提问', () => {
  it('场景按章按实际数量建，章纲按章一个；黄金三章的说法不变', () => {
    const lens = LensSpecSchema.parse(scenes);
    expect(angleRule(lens, 'quick')).toBe('章纲按章各一个；场景每章按原文实际数量建，通常 2–6 个');
    expect(angleRule(LensSpecSchema.parse(golden3), 'quick')).toBe('每个角度只建一个节点（章末钩子按章各一个）');
    const prompt = buildLensPrompt(lens);
    expect(prompt).toContain('scene（场景）');
    expect(prompt).toContain('transitions（切换）');
    expect(prompt).toContain('goal: string, obstacle: string, turn: string, result: string, aftermath: string');
  });

  it.each(['quick', 'deep'] as const)('自由提问 · %s 只答读者的问题，选段单独核对，不套用写作角度', depth => {
    const lens = LensSpecSchema.parse(ask);
    const question = '三会转是什么意思啊？';
    const selection = { chapter: 1, paragraph: 34, quote: '“三会传”\n有人点了这曲。' };
    const full = buildFullPrompt({ lens, bookTitle: '书', chapterFrom: 1, chapterTo: 1, totalChars: 100, depth, question, selection });
    expect(full.messages[0]!.content).toContain(JSON.stringify(question));
    expect(full.messages[0]!.content).toContain(JSON.stringify(selection.quote));
    expect(full.messages[0]!.content).toContain('第 34 段起');
    expect(full.system).toContain('若有错字或误读');
    expect(full.system).toContain('书外背景');
    expect(full.system).toContain('不能据此断定现实中不存在或由作者虚构');
    expect(answerToolDefinitions(depth).some(tool => tool.name === 'request_scope_expand')).toBe(depth === 'deep');
    expect(full.messages[2]!.content).toContain('只保存一份完整回答');
    expect(JSON.stringify(full)).not.toMatch(/结构图|create_edge|mechanism|attrs|角度|2–4 个|3–6 个/);
  });

  it('回答校验引文长度，模型多传的类型和旧属性不会写入回答', () => {
    const answer = { title: '声音的来源', summary: '这里没有交代它的具体形状。', attrs: { mechanism: '旧字段' }, type: 'scene' };
    const save = (quote: string) => parseToolInput('create_node', JSON.stringify({ ...answer, evidence: [{ quote }] }), {}, true);
    expect(save('太短').ok).toBe(false);
    const parsed = save('远处传来骨笼的轻响，一下，又一下。');
    expect(parsed).toMatchObject({ ok: true, input: { type: 'finding' } });
    expect(parsed.ok && (parsed.input as { attrs: unknown }).attrs).toEqual({});
  });

  it('自由提问拒绝空问题和章节范围外的选段', async () => {
    const ctx = setup();
    const spec = LensSpecSchema.parse(ask);
    ctx.repos.lens.insert({ key: spec.key, version: spec.version, name: spec.name, spec: JSON.stringify(spec), builtin: true });
    ctx.repos.sources.insert({ id: 'src_test', name: '测试', protocol: 'openai-chat', baseUrl: 'http://127.0.0.1:9', models: [] });
    const input = { bookId: ctx.bookId, lensKey: 'ask', lensVersion: spec.version, scope: ctx.scope, model: { sourceId: 'src_test', modelId: 'm' }, question: '  ' };
    await expect(startRun(ctx.repos, input)).rejects.toThrow('QUESTION_REQUIRED');
    const scope = { ...ctx.scope, selection: { chapter: 3, quote: '骨笼' } };
    await expect(startRun(ctx.repos, { ...input, scope, question: '这是什么？' })).rejects.toThrow('INVALID_SCOPE');
    const outside = { ...scope, selection: { chapter: 1, paragraph: 999999, quote: '骨笼' } };
    await expect(startRun(ctx.repos, { ...input, scope: outside, question: '这是什么？' })).rejects.toThrow('INVALID_SCOPE');
  });

  it.each([1, 2])('ask v%i 仅保存一次通过原文校验的回答，拒绝越权工具、重复回答和空结果', async version => {
    const { repos, bookId } = setup(1);
    const lens = LensSpecSchema.parse(version === 1
      ? { ...ask, version, relationTypes: ['causes'], outputContract: { minNodes: 2, requireEachNodeType: true } }
      : ask);
    const { id: lensId } = repos.lens.insert({ key: lens.key, version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
    const scope = { bookId, chapterFrom: 1, chapterTo: 1, selection: { chapter: 1, quote: '骨笼' } };
    const question = '骨笼指什么？';
    const run = repos.runs.insert({ bookId, lensId, lensVersion: version, scope: JSON.stringify(scope), modelRef: '{}', question });
    const answer = { name: 'create_node', input: { title: '是远处发出轻响的东西', ...(version === 1 ? { summary: '原文只提到声音，没有交代它究竟是什么。' } : {}), evidence: [{ quote: '像有人在数着什么。　　第1章 的第3段。' }] } };
    const finish = { name: 'conclude', input: { summary: '原文未交代。' } };
    const steps = [
      [finish, { name: 'search_book', input: { query: '骨笼' } }, answer],
      [{ name: 'read_blocks', input: { chapter: 1 } }],
      [{ name: 'create_node', input: { ...answer.input, evidence: [{ quote: '这是一段并不存在于原文里的解释。' }] } }],
      [answer, answer, { name: 'create_edge', input: {} }],
      [finish],
    ];
    let tools: ToolDefinition[] = [];
    await runHarness({
      repos, runId: run.id, bookId, bookTitle: '测试书', lens, scope, model: { sourceId: 'source', modelId: 'test' },
      provider: { baseUrl: 'http://127.0.0.1:9', protocol: 'openai-chat', apiKey: 'test' },
      budget: { maxSteps: 6, maxChars: 50_000, maxTokensOut: 100_000 },
      chat: async request => {
        tools = request.tools;
        const toolCalls = steps.shift()!.map((call, i) => ({ ...call, id: `call-${steps.length}-${i}` }));
        return { text: '', toolCalls, usage: { tokensIn: 1, tokensOut: 1 } };
      },
    });
    expect(repos.runs.get(run.id)).toMatchObject({ status: 'done', stopReason: null, question });
    expect(tools.map(tool => tool.name)).toEqual(['read_blocks', 'create_node', 'conclude']);
    expect(tools[1]!.inputSchema.required).toEqual(['title', 'evidence']);
    const graph = buildRunGraph(repos, run.id)!;
    expect(graph.nodes).toMatchObject([{ type: 'finding', typeQuestion: question, attrs: {}, summary: answer.input.summary ?? '' }]);
    expect(graph.edges).toEqual([]);
    expect(graph.evidence[graph.nodes[0]!.id]).toMatchObject([{ located: true, quote: answer.input.evidence[0]!.quote }]);
    const results = repos.toolCalls.listByRun(run.id).map(call => JSON.parse(call.result!));
    expect(results.map(result => result.reason ?? 'ok')).toEqual(['incomplete_output', 'UNKNOWN_TOOL', 'evidence_not_read', 'ok', 'unresolved_evidence', 'ok', 'already_answered', 'UNKNOWN_TOOL', 'ok']);
    expect(results[5].note).toContain('直接调用 conclude');
    expect(results[5].note).not.toContain('关系');
  });
});
