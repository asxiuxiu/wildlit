import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { LensSpec } from '@inkframe/core';
import { toSceneFlow, toTable, toTree, treeNodeIds, type RunEvent, type RunGraphResponse, type ViewStateResponse } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { runHarness } from '../src/agent/harness/run';
import type { ChatRequest } from '../src/providers/chat';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); });

const lens: LensSpec = {
  key: 'test', version: 1, name: '测试', description: '测试镜头', questions: ['开篇如何发生？'],
  scope: 'chapter-range', minChapters: 1, maxChapters: 5,
  nodeTypes: ['opening_mode', 'protagonist_setup'], relationTypes: ['reinforces'], evidencePolicy: 'required',
  outputContract: { minNodes: 2, requireEachNodeType: true },
};

async function setup(spec = lens) {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-graph-'));
  const boot = bootstrap(dir);
  await new Promise<void>((done) => boot.server.listen(0, '127.0.0.1', () => done()));
  const base = `http://127.0.0.1:${(boot.server.address() as AddressInfo).port}`;
  cleanups.push(() => { boot.server.closeAllConnections(); boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const inspected = inspectFile(boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  const repos = boot.ctx.repos;
  repos.lens.insert({ key: spec.key, version: spec.version, name: spec.name, spec: JSON.stringify(spec), builtin: false });
  repos.sources.insert({ id: 'source', name: 'test', protocol: 'anthropic-chat', baseUrl: 'https://example.com', models: [] });
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey(spec.key, spec.version)!.id, lensVersion: spec.version, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 1 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'm' }) });
  const get = async <T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> => {
    const response = await fetch(`${base}${path}`, { ...init, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': boot.ctx.token } });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  };
  return { boot, repos, bookId, runId: run.id, base, get };
}

/** 脚本化回放：读 → 建两个节点（含一次假引文）→ 连边 → conclude */
async function play(context: Awaited<ReturnType<typeof setup>>, gate?: Promise<void>): Promise<void> {
  const ids: string[] = [];
  let round = 0;
  await runHarness({
    repos: context.repos, runId: context.runId, bookId: context.bookId, bookTitle: '测试书', lens,
    scope: { bookId: context.bookId, chapterFrom: 1, chapterTo: 1 }, model: { sourceId: 'source', modelId: 'm' },
    budget: { maxSteps: 20, maxChars: 50_000, maxTokensOut: 100_000 },
    provider: { baseUrl: 'https://example.com', apiKey: 'k', protocol: 'anthropic-chat' },
    chat: async (request: ChatRequest) => {
      for (const message of request.messages) {
        if (typeof message.content === 'string') continue;
        for (const part of message.content) {
          if (part.type !== 'tool_result') continue;
          const result = JSON.parse(part.content) as { nodeId?: string };
          if (result.nodeId && !ids.includes(result.nodeId)) ids.push(result.nodeId);
        }
      }
      round += 1;
      if (round === 2 && gate) await gate;
      const script = [
        { name: 'read_blocks', input: { chapter: 1, from: 1, to: 40 } },
        { name: 'create_node', input: { type: 'opening_mode', title: '错误证据', summary: '这个节点的证据在原文中不存在', evidence: [{ quote: '这是完全不存在的引文，不能创建节点' }], attrs: { mode: '危机切入', skipped: [] } } },
        { name: 'create_node', input: { type: 'opening_mode', title: '夜行切入', summary: '通过夜色与身体感知直接进入故事情境', evidence: [{ quote: '像有人在数着什么。　　第1章 的第3段。', nearBlock: 10 }, { quote: '像有人在数着什么。　　第1章 的第1段。', nearBlock: 10 }], attrs: { mode: '危机切入', skipped: ['环境'] } } },
        { name: 'create_node', input: { type: 'protagonist_setup', title: '主角醒来', summary: '主角在带有铁锈味的身体感受中醒来', evidence: [{ quote: '像有人在数着什么。　　第1章 的第5段。', nearBlock: 12 }], attrs: { appearsAt: '开篇', readerKnows: ['已醒来'], unknown: ['身份'] } } },
        { name: 'create_edge', input: { from: ids[0] ?? '', to: ids[1] ?? '', type: 'reinforces', note: '开篇感知强化主角建立', evidence: [] } },
        { name: 'conclude', input: { summary: '以身体感知进入故事。' } },
      ];
      return { text: '', toolCalls: [{ id: `call-${round}`, ...script[round - 1]! }], usage: { tokensIn: 10, tokensOut: 5 } };
    },
  });
}

async function readSse(base: string, token: string, runId: string, after = 0): Promise<RunEvent[]> {
  const response = await fetch(`${base}/v1/runs/${runId}/events?after=${after}`, { headers: { 'X-Inkframe-Token': token } });
  expect(response.headers.get('content-type')).toContain('text/event-stream');
  const text = await response.text();
  return text.split('\n').filter((line) => line.startsWith('data: ')).map((line) => JSON.parse(line.slice(6)) as RunEvent);
}

describe('图谱接口', () => {
  it('拒绝删除未结束的分析，结束后只清理本次图谱和关联讨论', async () => {
    const context = await setup();
    const { get, repos, bookId, runId } = context;
    const path = `/v1/runs/${runId}`;
    const remove = () => get(path, { method: 'DELETE' });
    expect((await remove()).status).toBe(400);
    await play(context);
    const node = repos.nodes.listByRun(runId)[0]!;
    const thread = repos.threads.ensure({ bookId, targetKind: 'node', targetId: node.id });
    const { lensId, lensVersion, scope, modelRef } = repos.runs.get(runId)!;
    const other = repos.runs.insert({ bookId, lensId, lensVersion, scope, modelRef });
    expect(await remove()).toEqual({ status: 200, data: { runId } });
    expect(repos.threads.get(thread.id)).toBeUndefined();
    expect(repos.nodes.listByRun(runId)).toEqual([]);
    expect(repos.runs.listByBook(bookId)).toEqual([other]);
    expect((await get(path)).status).toBe(404);
    expect((await remove()).status).toBe(404);
  });

  it('GET graph：三轴、证据锚点、段号，三投影节点集合一致', async () => {
    const context = await setup();
    await play(context);
    const { status, data } = await context.get<RunGraphResponse>(`/v1/runs/${context.runId}/graph`);
    expect(status).toBe(200);
    expect(data.nodes).toHaveLength(2);
    expect(data.edges).toHaveLength(1);
    const opening = data.nodes.find((node) => node.type === 'opening_mode')!;
    expect(opening).toMatchObject({ origin: 'ai', review: 'draft', validity: 'fresh', typeLabel: '开篇方式', chapterOrdinal: 1 });
    expect(opening.typeQuestion).toBe('开篇第一段用什么把读者按进故事里？');
    expect(opening.createdBy?.tool).toBe('create_node');
    const evidence = data.evidence[opening.id]!;
    expect(evidence).toHaveLength(2);
    // 多证据按原文顺序：第 1 段在第 3 段前
    expect(evidence.map((item) => item.anchor!.paragraph)).toEqual([...evidence.map((item) => item.anchor!.paragraph)].sort((a, b) => a - b));
    expect(evidence.every((item) => item.located && item.mismatchReason === null)).toBe(true);
    const chapters = context.repos.chapters.list(context.bookId);
    const tree = treeNodeIds(toTree(data, chapters, '书')).sort();
    expect(toTable(data).map((row) => row.id).sort()).toEqual(tree);
    expect(toSceneFlow(data).nodes.map((node) => node.id).sort()).toEqual(tree);
    expect(data.edges[0]!.typeLabel).toBe('强化');
    // 建节点成功后附带进度事实：各类型数量与尚缺类型
    const created = context.repos.toolCalls.listByRun(context.runId).filter((call) => call.tool === 'create_node' && call.ok).map((call) => JSON.parse(call.result!) as { progress: { missing: string[] }; note: string });
    expect(created[0]!.progress.missing).toEqual(['protagonist_setup']);
    expect(created[1]!.progress.missing).toEqual([]);
    expect(created[1]!.note).toContain('只在原文能说明直接关系时连线');
    expect(created[1]!.note).toContain('满足输出要求即可 conclude');
  });

  it('允许独立发现时，进度反馈不会把可选角度标成缺项或催促连线', async () => {
    const spec = { ...lens, relationTypes: [], outputContract: { minNodes: 1, requireEachNodeType: false } };
    const { bookId, repos, runId } = await setup(spec);
    const calls = [
      { id: 'read', name: 'read_blocks', input: { chapter: 1 } },
      { id: 'save', name: 'create_node', input: {
        type: 'opening_mode', title: '从身体感受切入', summary: '醒来的第一刻他只知道嘴里的铁锈味。',
        attrs: { mode: '危机切入', skipped: [] }, evidence: [{ quote: '像有人在数着什么。　　第1章 的第3段。' }],
      } },
      { id: 'finish', name: 'conclude', input: { summary: '从身体感受切入。' } },
    ];
    await runHarness({
      repos, runId, bookId, bookTitle: '测试书', lens: spec,
      scope: { bookId, chapterFrom: 1, chapterTo: 1 }, model: { sourceId: 'source', modelId: 'm' },
      budget: { maxSteps: 3, maxChars: 50_000, maxTokensOut: 100_000 },
      provider: { baseUrl: 'http://127.0.0.1:9', apiKey: 'test', protocol: 'anthropic-chat' },
      chat: async () => ({ text: '', toolCalls: calls, usage: { tokensIn: 10, tokensOut: 5 } }),
    });
    expect(repos.runs.get(runId)).toMatchObject({ status: 'done', stopReason: null });
    const stored = repos.toolCalls.listByRun(runId).find(call => call.tool === 'create_node')!;
    const feedback = JSON.parse(stored.result!);
    expect(feedback.progress.missing).toEqual([]);
    expect(feedback.note).not.toMatch(/尚缺|连线|关系/);
    expect(feedback.note).toContain('conclude');
  });

  it('SSE 回放：事件先落库，node 数在 run.end 时与图一致；after 续传不重不漏', async () => {
    const context = await setup();
    await play(context);
    const events = await readSse(context.base, context.boot.ctx.token, context.runId);
    expect(events[0]).toMatchObject({ t: 'run.start', depth: 'quick' });
    expect(events.at(-1)!.t).toBe('run.end');
    const seqs = events.map((event) => event.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const createdNodes = events.filter((event) => event.t === 'tool.end' && event.created?.kind === 'node');
    const graph = (await context.get<RunGraphResponse>(`/v1/runs/${context.runId}/graph`)).data;
    expect(createdNodes.map((event) => event.t === 'tool.end' && event.created!.id).sort()).toEqual(graph.nodes.map((node) => node.id).sort());
    const failed = events.find((event) => event.t === 'tool.end' && !event.ok);
    expect(failed).toBeDefined();
    const withAnchor = createdNodes.find((event) => event.t === 'tool.end' && event.evidence?.length === 2);
    expect(withAnchor && withAnchor.t === 'tool.end' && withAnchor.evidence![0]!.anchor?.chapterOrdinal).toBe(1);
    const cut = seqs[6]!;
    const resumed = await readSse(context.base, context.boot.ctx.token, context.runId, cut);
    expect(resumed.map((event) => event.seq)).toEqual(seqs.filter((seq) => seq > cut));
  });

  it('SSE 实时：运行中连接先收回放再收新事件', async () => {
    const context = await setup();
    let release!: () => void;
    const gate = new Promise<void>((done) => { release = done; });
    const running = play(context, gate);
    await new Promise((done) => setTimeout(done, 50));
    const stream = readSse(context.base, context.boot.ctx.token, context.runId);
    await new Promise((done) => setTimeout(done, 50));
    release();
    await running;
    const events = await stream;
    expect(events[0]!.t).toBe('run.start');
    expect(events.at(-1)!.t).toBe('run.end');
    expect(new Set(events.map((event) => event.seq)).size).toBe(events.length);
  });

  it('运行深度：不传时取运行记录；接口回传深度，非法值拒绝', async () => {
    const context = await setup();
    context.repos.db.prepare("UPDATE run SET depth = 'deep' WHERE id = ?").run(context.runId);
    await play(context);
    const events = await readSse(context.base, context.boot.ctx.token, context.runId);
    expect(events[0]).toMatchObject({ t: 'run.start', depth: 'deep' });
    expect((await context.get<{ depth: string }>(`/v1/runs/${context.runId}`)).data.depth).toBe('deep');
    expect((await context.get<Array<{ depth: string }>>(`/v1/books/${context.bookId}/runs`)).data[0]!.depth).toBe('deep');
    const bad = await context.get('/v1/runs', { method: 'POST', body: JSON.stringify({ bookId: context.bookId, lensKey: 'test', lensVersion: 1, scope: { bookId: context.bookId, chapterFrom: 1, chapterTo: 1 }, model: { sourceId: 'source', modelId: 'm' }, depth: 'thorough' }) });
    expect(bad.status).toBe(400);
    expect(context.repos.runs.insert({ bookId: context.bookId, lensId: context.repos.lens.getByKey('test', 1)!.id, lensVersion: 1, scope: '{}', modelRef: '{}' }).depth).toBe('quick');
  });

  it('证据失配：显示待定位，不给锚点；读取不改记录，用户发起重新定位后恢复', async () => {
    const context = await setup();
    await play(context);
    const node = context.repos.nodes.listByRun(context.runId).find((item) => item.type === 'protagonist_setup')!;
    const evidence = context.repos.evidence.listByNode(node.id)[0]!;
    context.repos.db.prepare('UPDATE evidence SET char_start = char_start + 3 WHERE id = ?').run(evidence.id);
    const graph = (await context.get<RunGraphResponse>(`/v1/runs/${context.runId}/graph`)).data;
    const item = graph.evidence[node.id]![0]!;
    expect(item).toMatchObject({ located: false, anchor: null, mismatchReason: 'text_mismatch' });
    expect(graph.nodes.find((n) => n.id === node.id)!.chapterOrdinal).toBeNull();
    expect(context.repos.evidence.get(evidence.id)!.charStart).toBe(evidence.charStart + 3);
    const relocate = await context.get<{ status: string; anchor?: { blockId: number } }>(`/v1/evidence/${evidence.id}/relocate`, { method: 'POST' });
    expect(relocate.status).toBe(200);
    expect(relocate.data).toMatchObject({ status: 'resolved', anchor: { blockId: evidence.blockId } });
    expect(context.repos.evidence.get(evidence.id)!.charStart).toBe(evidence.charStart);
    const after = (await context.get<RunGraphResponse>(`/v1/runs/${context.runId}/graph`)).data;
    expect(after.evidence[node.id]![0]).toMatchObject({ located: true, mismatchReason: null });
    expect(context.repos.revisions.listByNode(node.id).map((row) => row.op)).toEqual(['evidence.relocate']);
  });

  it('有效性由记录的 children_hash 计算，读取不写库', async () => {
    const context = await setup();
    await play(context);
    const node = context.repos.nodes.listByRun(context.runId)[0]!;
    context.repos.db.prepare("UPDATE node SET children_hash = 'stale' WHERE id = ?").run(node.id);
    const graph = (await context.get<RunGraphResponse>(`/v1/runs/${context.runId}/graph`)).data;
    expect(graph.nodes.find((item) => item.id === node.id)!.validity).toBe('potentially_stale');
    expect(context.repos.nodes.get(node.id)!.childrenHash).toBe('stale');
  });

  it('view_state 读写往返，键不合法时拒绝', async () => {
    const context = await setup();
    const key = `flow:run:${context.runId}`;
    expect((await context.get(`/v1/view-state/${encodeURIComponent(key)}`)).data).toBeNull();
    const body = { positions: { n_1: [10, 20] }, viewport: { zoom: 0.8, panX: -5, panY: 12 }, collapsed: ['chapter:2'], filters: { types: ['expectation'] } };
    expect((await context.get(`/v1/view-state/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(body) })).status).toBe(200);
    const read = await context.get<ViewStateResponse>(`/v1/view-state/${encodeURIComponent(key)}`);
    expect(read.data).toMatchObject({ key, ...body });
    expect((await context.get('/v1/view-state/bad-key')).status).toBe(400);
    expect((await context.get(`/v1/view-state/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ positions: {} }) })).status).toBe(400);
  });
});

describe('启动清理', () => {
  it('长时间无活动的「运行中」标为失败并保留节点，近期有活动的不动', async () => {
    const { failInterruptedRuns } = await import('../src/agent/harness/run');
    const context = await setup();
    await play(context);
    context.repos.db.prepare("UPDATE run SET status = 'running', ended_at = NULL WHERE id = ?").run(context.runId);
    expect(failInterruptedRuns(context.repos)).toBe(0);
    expect(context.repos.runs.get(context.runId)!.status).toBe('running');
    context.repos.db.prepare("UPDATE tool_call SET at = '2020-01-01T00:00:00.000Z' WHERE run_id = ?").run(context.runId);
    context.repos.db.prepare("UPDATE run_event SET at = '2020-01-01T00:00:00.000Z' WHERE run_id = ?").run(context.runId);
    context.repos.db.prepare("UPDATE run SET started_at = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(context.runId);
    expect(failInterruptedRuns(context.repos)).toBe(1);
    expect(context.repos.runs.get(context.runId)!.status).toBe('failed');
    expect(context.repos.nodes.listByRun(context.runId).every((node) => node.incomplete)).toBe(true);
  });
});
