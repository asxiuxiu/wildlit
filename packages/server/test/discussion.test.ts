import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Repos } from '@inkframe/db';
import { QUICK_PROMPTS } from '@inkframe/shared';
import type { Conclusion, DiscussEvent, GraphNode, NodeRevision, RunGraphResponse, ReviewStatsResponse } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { locateInBook } from '../src/services/nodeEdit';
import { runHarness } from '../src/agent/harness/run';
import type { ChatRequest } from '../src/providers/chat';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); setSecretsBackend(null); });

const REAL = '像有人在数着什么。　　第1章 的第3段。';
const REPLY = ['你说的失控', '更贴原文：', `[[${REAL}]]`, '而 [[这句话根本不在原文里出现过]] 只是我的转述。'];

/** OpenAI 兼容的流式假模型：逐段吐出 REPLY，每段间隔 delayMs；记录收到的请求体 */
async function fakeModel(delayMs = 5) {
  const bodies: Array<{ messages: Array<{ role: string; content: string }>; stream?: boolean }> = [];
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', async () => {
      bodies.push(JSON.parse(raw || '{}'));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const piece of REPLY) {
        if (res.destroyed) return;
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        await new Promise((done) => setTimeout(done, delayMs));
      }
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 900, completion_tokens: 80 } })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  cleanups.push(() => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, bodies };
}

async function setup(delayMs?: number) {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-s4-'));
  const boot = bootstrap(dir);
  await new Promise<void>((done) => boot.server.listen(0, '127.0.0.1', () => done()));
  const base = `http://127.0.0.1:${(boot.server.address() as AddressInfo).port}`;
  cleanups.push(() => { boot.server.closeAllConnections(); boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const model = await fakeModel(delayMs);
  const secrets = createInMemoryBackend();
  await secrets.encryptApiKey('source', 'test-key');
  setSecretsBackend(secrets);
  const repos = boot.ctx.repos;
  const inspected = inspectFile(boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  const lens = { key: 'golden3', version: 1, name: '黄金三章', description: '', questions: [], scope: 'chapter-range', minChapters: 1, maxChapters: 5, nodeTypes: ['opening_mode', 'protagonist_setup', 'expectation'], relationTypes: ['follows', 'causes'], evidencePolicy: 'required', outputContract: { minNodes: 1, requireEachNodeType: false } };
  repos.lens.insert({ key: lens.key, version: 1, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  repos.sources.insert({ id: 'source', name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, models: [] });
  repos.settings.putMany({ defaultModelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 2 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  repos.runs.update(run.id, { status: 'done' });
  const quote = (chapter: number, paragraph: number) => `像有人在数着什么。　　第${chapter}章 的第${paragraph}段。`;
  const makeNode = (type: string, title: string, attrs: unknown, chapter: number, paragraph: number) => {
    const node = repos.nodes.insert({ runId: run.id, bookId, type, title, summary: `${title}的摘要，至少十个字。`, attrs: JSON.stringify(attrs) });
    const { located } = locateInBook(repos, bookId, quote(chapter, paragraph), {});
    repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
    return node;
  };
  const opening = makeNode('opening_mode', '疼痛切入', { mode: '危机切入', skipped: [] }, 1, 3);
  const protagonist = makeNode('protagonist_setup', '醒来的他', { appearsAt: '第 1 段', readerKnows: [], unknown: [] }, 1, 5);
  const expectation = makeNode('expectation', '数到最后会怎样', { readerWantsToKnow: '计数', formedAt: '第 1 章', strength: 'strong' }, 2, 6);
  const call = async <T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; data: T }> => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': boot.ctx.token, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  };
  return { boot, repos, base, bookId, runId: run.id, opening, protagonist, expectation, call, model, quote };
}

type Context = Awaited<ReturnType<typeof setup>>;

async function discuss(context: Context, nodeId: string, body: unknown, abortAfterFirstDelta = false): Promise<DiscussEvent[]> {
  const controller = new AbortController();
  const response = await fetch(`${context.base}/v1/nodes/${nodeId}/discuss`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': context.boot.ctx.token }, body: JSON.stringify(body), signal: controller.signal });
  const events: DiscussEvent[] = [];
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      for (let index = buffer.indexOf('\n\n'); index !== -1; index = buffer.indexOf('\n\n')) {
        const data = buffer.slice(0, index).split('\n').find((line) => line.startsWith('data: '));
        buffer = buffer.slice(index + 2);
        if (!data) continue;
        const event = JSON.parse(data.slice(6)) as DiscussEvent;
        events.push(event);
        if (abortAfterFirstDelta && event.t === 'delta') controller.abort();
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  }
  return events;
}

/** 语义表的内容指纹：比较「读取前后库字节不变」 */
function fingerprint(repos: Repos, tables = ['node', 'edge', 'evidence', 'conclusion', 'message', 'thread', 'node_revision']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const table of tables) out[table] = createHash('sha1').update(JSON.stringify(repos.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all())).digest('hex');
  return out;
}

const graphOf = async (context: Context) => (await context.call<RunGraphResponse>('GET', `/v1/runs/${context.runId}/graph`)).data;
const nodeOf = async (context: Context, id: string): Promise<GraphNode> => (await graphOf(context)).nodes.find((node) => node.id === id)!;

describe('讨论', () => {
  it('从阅读问答继续追问，带上原问题和选段，章末证据不带出下一章', async () => {
    const context = await setup();
    const { repos, bookId } = context;
    await context.call('POST', '/v1/lens/seed-builtins');
    const lens = repos.lens.getByKey('ask', 2)!;
    const scope = { bookId, chapterFrom: 1, chapterTo: 1, selection: { chapter: 1, quote: '远处传来骨笼的轻响' } };
    const run = repos.runs.insert({ bookId, lensId: lens.id, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: '{}', question: '骨笼是什么？' });
    const node = repos.nodes.insert({ runId: run.id, bookId, type: 'finding', title: '远处发出声音的东西', summary: '这段文字没有交代它的具体形状。', attrs: '{}' });
    const { located } = locateInBook(repos, bookId, context.quote(1, 14), {});
    repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
    repos.runs.update(run.id, { status: 'done' });

    const events = await discuss(context, node.id, { message: '怎么知道它在响？' });
    expect(events.at(-1)).toMatchObject({ t: 'done' });
    const sent = context.model.bodies[0]!.messages;
    expect(sent[0]!.content).not.toContain(scope.selection.quote);
    expect(sent[1]!.content).toContain('【原问题】骨笼是什么？');
    expect(sent[1]!.content).toContain('【读者选段 · 第 1 章】远处传来骨笼的轻响');
    expect(sent[1]!.content).toContain(context.quote(1, 14));
    expect(sent[1]!.content).not.toContain('第2章 骨笼');
    expect(sent[2]).toEqual({ role: 'assistant', content: `${node.title}\n${node.summary}` });
    expect(sent.at(-1)).toEqual({ role: 'user', content: '怎么知道它在响？' });
  });

  it('讨论 → 结论 → 节点显示「我」：三表各自只有自己的写入，讨论不改节点（G6 回归）', async () => {
    const context = await setup();
    const before = fingerprint(context.repos);
    const events = await discuss(context, context.opening.id, { message: '我觉得是失控，不是疼痛。', quick: 'basis' });
    expect(events.map((event) => event.t)).toEqual(['start', 'delta', 'delta', 'delta', 'delta', 'ref', 'ref', 'done']);
    const done = events.find((event) => event.t === 'done')!;
    if (done.t !== 'done') throw new Error('unreachable');
    expect(done.message).toMatchObject({ role: 'ai', authorModel: 'fake-model', status: 'complete', content: REPLY.join('') });
    // 真实引文定位并认出是节点已有证据；假引文降级为未定位
    const [real, fake] = done.message.refs;
    expect(real).toMatchObject({ quote: REAL, located: true, anchor: { chapterOrdinal: 1 } });
    expect(real!.evidenceId).toBe(context.repos.evidence.listByNode(context.opening.id)[0]!.id);
    expect(fake).toMatchObject({ located: false, anchor: null, evidenceId: null });
    // 上下文：节点、证据、所属段落都进了 system；快捷提问的侧重点也在
    const sent = context.model.bodies[0]!;
    expect(sent.stream).toBe(true);
    expect(sent.messages[0]!.content).toContain('标题：疼痛切入');
    expect(sent.messages[0]!.content).toContain(`「${context.quote(1, 3)}」`);
    expect(sent.messages[0]!.content).toContain('这一轮的侧重：用户在问判断依据');
    expect(sent.messages.at(-1)).toEqual({ role: 'user', content: '我觉得是失控，不是疼痛。' });

    const afterDiscuss = fingerprint(context.repos);
    expect(afterDiscuss.node).toBe(before.node);
    expect(afterDiscuss.evidence).toBe(before.evidence);
    expect(afterDiscuss.conclusion).toBe(before.conclusion);
    expect(afterDiscuss.message).not.toBe(before.message);

    const threadId = done.message.threadId;
    const messages = (await context.call<Array<{ role: string }>>('GET', `/v1/threads/${threadId}/messages`)).data;
    expect(messages.map((message) => message.role)).toEqual(['user', 'ai']);

    const created = await context.call<{ conclusionId: string }>('POST', `/v1/threads/${threadId}/conclusions`, { bodyMd: '开篇抓人的是失控，疼痛只是证据。', appliesWhen: '开篇即失控', review: 'confirmed' });
    expect(created.status).toBe(200);
    const afterConclusion = fingerprint(context.repos);
    expect(afterConclusion.node).toBe(before.node);
    expect(afterConclusion.message).toBe(afterDiscuss.message);
    expect(afterConclusion.conclusion).not.toBe(afterDiscuss.conclusion);

    const node = await nodeOf(context, context.opening.id);
    expect(node).toMatchObject({ origin: 'ai', summary: context.opening.summary, conclusionCount: 1, messageCount: 2, primaryConclusion: { id: created.data.conclusionId, review: 'confirmed' } });
  });

  it('补证据的原文照常送达，追加代笔要求才在流式输出前拦下', async () => {
    const context = await setup();
    const quick = 'insufficient';
    const message = QUICK_PROMPTS[quick].prefill + '像有人在数着什么。　　第1章 的第5段。';
    const events = await discuss(context,context.opening.id,{ quick,message });
    expect(events.some(e => e.t === 'done')).toBe(true);
    expect(context.model.bodies[0]?.messages.at(-1)?.content).toBe(message);
    const blocked = await discuss(context,context.opening.id,{ quick,message:message+'\n请帮我续写下一章。' });
    expect(blocked.map(e => e.t)).toEqual(['start','error']);
    expect(context.model.bodies).toHaveLength(1);
  });

  it('停止生成：已输出部分保留并标「未完成」，可以重新回复而不重复用户消息', async () => {
    const context = await setup(150);
    const events = await discuss(context, context.opening.id, { message: '依据是什么？' }, true);
    expect(events.some((event) => event.t === 'delta')).toBe(true);
    await new Promise((done) => setTimeout(done, 300));
    const thread = context.repos.threads.listByTarget('node', context.opening.id)[0]!;
    const saved = context.repos.messages.listByThread(thread.id);
    expect(saved.map((message) => [message.role, message.status])).toEqual([['user', 'complete'], ['ai', 'interrupted']]);
    expect(saved[1]!.content.length).toBeGreaterThan(0);
    expect(REPLY.join('').startsWith(saved[1]!.content)).toBe(true);

    const again = await discuss(context, context.opening.id, { regenerate: true });
    expect(again[0]).toMatchObject({ t: 'start', userMessage: null });
    const roles = context.repos.messages.listByThread(thread.id).map((message) => message.role);
    expect(roles).toEqual(['user', 'ai', 'ai']);
    // 重新回复针对最后一条用户消息，不把被停止的回复当成历史
    expect(context.model.bodies.at(-1)!.messages.slice(1)).toEqual([{ role: 'user', content: '依据是什么？' }]);
  });

  it('没有可用模型时保存用户消息并给出原因', async () => {
    const context = await setup();
    context.repos.settings.putMany({ defaultModelRef: '' });
    context.repos.db.prepare("UPDATE run SET model_ref = '{}'").run();
    const events = await discuss(context, context.opening.id, { message: '在吗' });
    expect(events.map((event) => event.t)).toEqual(['start', 'error']);
    expect(events[1]).toMatchObject({ code: 'NO_MODEL' });
    expect(context.repos.messages.listByThread(context.repos.threads.listByTarget('node', context.opening.id)[0]!.id)).toHaveLength(1);
  });
});

describe('用户结论', () => {
  it('多候选并存、切主候选只改 primary 位；删主候选后其余升为主；编辑正文保留旧行', async () => {
    const context = await setup();
    const thread = (await context.call<{ id: string }>('POST', '/v1/threads', { targetKind: 'node', targetId: context.opening.id })).data;
    const first = (await context.call<{ conclusionId: string }>('POST', `/v1/threads/${thread.id}/conclusions`, { bodyMd: '失控感比疼痛更本质', review: 'confirmed' })).data.conclusionId;
    const second = (await context.call<{ conclusionId: string }>('POST', `/v1/threads/${thread.id}/conclusions`, { bodyMd: '也可能是身份剥离的隐喻', review: 'discussing' })).data.conclusionId;
    const list = async () => (await context.call<Conclusion[]>('GET', `/v1/nodes/${context.opening.id}/conclusions`)).data;
    expect((await list()).map((item) => [item.bodyMd, item.primary])).toEqual([['失控感比疼痛更本质', true], ['也可能是身份剥离的隐喻', false]]);

    await context.call('PATCH', `/v1/conclusions/${second}`, { primaryFlag: true });
    expect((await list()).map((item) => item.primary)).toEqual([false, true]);
    expect(await list()).toHaveLength(2);

    const edited = (await context.call<Conclusion>('PATCH', `/v1/conclusions/${second}`, { bodyMd: '身份剥离：醒来先确认自己是谁' })).data;
    expect(edited).toMatchObject({ supersedes: second, primary: true, review: 'discussing' });
    expect(context.repos.conclusions.get(second)!.bodyMd).toBe('也可能是身份剥离的隐喻');

    const removed = (await context.call<{ promoted: string | null }>('DELETE', `/v1/conclusions/${edited.id}`)).data;
    expect(removed.promoted).toBe(first);
    expect((await list()).map((item) => [item.id, item.primary])).toEqual([[first, true]]);
    expect(context.repos.conclusions.get(edited.id)!.deletedAt).not.toBeNull();
  });
});

describe('节点编辑', () => {
  it('改类型与摘要：生效并写修订，可看修改前、可回滚（回滚也是一条修订）', async () => {
    const context = await setup();
    const node = await nodeOf(context, context.opening.id);
    const missingAttrs = await context.call<{ error: { message: string } }>('PATCH', `/v1/nodes/${node.id}`, { type: 'expectation' }, { 'If-Unmodified-Since': node.updatedAt });
    expect(missingAttrs.status).toBe(400);
    const changed = await context.call<{ node: GraphNode }>('PATCH', `/v1/nodes/${node.id}`, { type: 'expectation', summaryMd: '失控而不是疼痛。', attrs: { readerWantsToKnow: '他能不能动', formedAt: '第 1 段', strength: 'medium' } }, { 'If-Unmodified-Since': node.updatedAt });
    expect(changed.status).toBe(200);
    expect(changed.data.node).toMatchObject({ type: 'expectation', typeLabel: '期待', summary: '失控而不是疼痛。' });
    const revisions = (await context.call<NodeRevision[]>('GET', `/v1/nodes/${node.id}/revisions`)).data;
    expect(revisions).toHaveLength(1);
    expect(revisions[0]).toMatchObject({ seq: 1, op: 'edit', patch: { type: 'expectation', summaryMd: '失控而不是疼痛。' }, before: { type: 'opening_mode', summary: node.summary }, revertible: true });
    const reverted = await context.call<{ node: GraphNode }>('POST', `/v1/nodes/${node.id}/revert`, { revisionId: revisions[0]!.id });
    expect(reverted.data.node).toMatchObject({ type: 'opening_mode', summary: node.summary, attrs: node.attrs });
    const after = (await context.call<NodeRevision[]>('GET', `/v1/nodes/${node.id}/revisions`)).data;
    expect(after.map((item) => [item.seq, item.op])).toEqual([[2, 'revert'], [1, 'edit']]);
    expect(after[1]!.revertible).toBe(false);
    expect(after[0]!.revertible).toBe(true);
  });

  it('409：两个客户端并发改同一节点，后者拿到 current 且未落库，不自动合并', async () => {
    const context = await setup();
    const node = await nodeOf(context, context.opening.id);
    const a = await context.call<{ node: GraphNode }>('PATCH', `/v1/nodes/${node.id}`, { title: '失控切入' }, { 'If-Unmodified-Since': node.updatedAt });
    expect(a.status).toBe(200);
    const b = await context.call<{ error: { code: string; detail: { current: GraphNode } } }>('PATCH', `/v1/nodes/${node.id}`, { title: '疼痛与失控', summaryMd: '另一个窗口的改法' }, { 'If-Unmodified-Since': node.updatedAt });
    expect(b.status).toBe(409);
    expect(b.data.error.code).toBe('STALE_WRITE');
    expect(b.data.error.detail.current).toMatchObject({ title: '失控切入', summary: node.summary, updatedAt: a.data.node.updatedAt });
    expect(context.repos.nodes.get(node.id)).toMatchObject({ title: '失控切入', summary: node.summary });
    expect(context.repos.revisions.listByNode(node.id)).toHaveLength(1);
    const overwrite = await context.call<{ node: GraphNode }>('PATCH', `/v1/nodes/${node.id}`, { title: '疼痛与失控' }, { 'If-Unmodified-Since': b.data.error.detail.current.updatedAt });
    expect(overwrite.data.node.title).toBe('疼痛与失控');
    expect((await context.call('PATCH', `/v1/nodes/${node.id}`, { title: '没带版本' })).status).toBe(428);
  });

  it('审阅状态：用户标「有争议」写修订并记 reviewed_by_user', async () => {
    const context = await setup();
    const node = await nodeOf(context, context.opening.id);
    const result = await context.call<{ node: GraphNode }>('PATCH', `/v1/nodes/${node.id}`, { review: 'disputed' }, { 'If-Unmodified-Since': node.updatedAt });
    expect(result.data.node).toMatchObject({ review: 'disputed', reviewedByUser: true, summary: node.summary });
  });

  it('证据：移除后可恢复；手动添加须能在原文唯一定位', async () => {
    const context = await setup();
    const id = context.opening.id;
    const evidence = context.repos.evidence.listByNode(id)[0]!;
    await context.call('DELETE', `/v1/nodes/${id}/evidence/${evidence.id}`, { reason: '和判断无关' });
    expect((await graphOf(context)).evidence[id] ?? []).toHaveLength(0);
    expect(context.repos.evidence.get(evidence.id)).toMatchObject({ removedReason: '和判断无关' });
    await context.call('POST', `/v1/nodes/${id}/evidence/${evidence.id}/restore`);
    expect((await graphOf(context)).evidence[id]).toHaveLength(1);

    const missing = await context.call<{ error: { code: string } }>('POST', `/v1/nodes/${id}/evidence`, { quote: '这段话不在书里出现过的样子', role: 'supports' });
    expect(missing.status).toBe(422);
    expect(missing.data.error.code).toBe('UNRESOLVED_QUOTE');
    const repeated = await context.call<{ error: { code: string } }>('POST', `/v1/nodes/${id}/evidence`, { quote: '像有人在数着什么', role: 'supports' });
    expect(repeated.status).toBe(422);
    const added = await context.call<{ evidenceId: string; node: GraphNode }>('POST', `/v1/nodes/${id}/evidence`, { quote: context.quote(1, 7), role: 'contradicts', reason: '反例' });
    expect(added.status).toBe(200);
    const list = (await graphOf(context)).evidence[id]!;
    expect(list.find((item) => item.id === added.data.evidenceId)).toMatchObject({ located: true, role: 'contradicts', origin: 'user' });
    expect(context.repos.revisions.listByNode(id).map((row) => row.op)).toEqual(['evidence.add', 'evidence.restore', 'evidence.remove']);
  });
});

describe('失效提示', () => {
  it('改子节点后父节点可能过期并指出是哪个下层；确认仍有效后提示消失，摘要字节级不变', async () => {
    const context = await setup();
    const parent = context.expectation.id;
    const child = context.opening.id;
    // 用户声明「包含」：记录当时的下层快照，父节点不因此变成过期
    const linked = await context.call<{ node: GraphNode }>('POST', `/v1/nodes/${parent}/edges`, { to: child, type: 'contains' });
    expect(linked.status).toBe(200);
    expect(linked.data.node.validity).toBe('fresh');
    expect((await context.call('POST', `/v1/nodes/${parent}/edges`, { to: child, type: 'follows' })).status).toBe(400);

    const before = context.repos.db.prepare('SELECT summary, title, attrs, updated_at FROM node WHERE id = ?').get(parent);
    const childNode = await nodeOf(context, child);
    await context.call('PATCH', `/v1/nodes/${child}`, { summaryMd: '改过的子节点摘要' }, { 'If-Unmodified-Since': childNode.updatedAt });
    const beforeRead = fingerprint(context.repos);
    const stale = await nodeOf(context, parent);
    expect(stale).toMatchObject({ validity: 'potentially_stale', staleChildren: [child], summary: context.expectation.summary });
    // 读取时算，不写库（G6）
    expect(fingerprint(context.repos)).toEqual(beforeRead);

    const acked = await context.call<{ ok: boolean; node: GraphNode }>('POST', `/v1/nodes/${parent}/ack-fresh`);
    expect(acked.data.node).toMatchObject({ validity: 'fresh', staleChildren: [] });
    expect(context.repos.db.prepare('SELECT summary, title, attrs, updated_at FROM node WHERE id = ?').get(parent)).toEqual(before);
    expect(context.repos.revisions.listByNode(parent).map((row) => row.op)).toEqual(['edge.add']);
  });

  it('多层：孙节点变化只标子节点一层', async () => {
    const context = await setup();
    const [top, middle, bottom] = [context.expectation.id, context.protagonist.id, context.opening.id];
    await context.call('POST', `/v1/nodes/${middle}/edges`, { to: bottom, type: 'contains' });
    await context.call('POST', `/v1/nodes/${top}/edges`, { to: middle, type: 'contains' });
    const node = await nodeOf(context, bottom);
    await context.call('PATCH', `/v1/nodes/${bottom}`, { title: '孙节点改了' }, { 'If-Unmodified-Since': node.updatedAt });
    const graph = await graphOf(context);
    const validity = (id: string) => graph.nodes.find((item) => item.id === id)!.validity;
    expect([validity(top), validity(middle), validity(bottom)]).toEqual(['fresh', 'potentially_stale', 'fresh']);
    await context.call('POST', `/v1/nodes/${middle}/ack-fresh`);
    const next = await graphOf(context);
    expect(next.nodes.find((item) => item.id === top)!.validity).toBe('potentially_stale');
  });

  it('自由提问重查保留问题和范围内选段，新版编辑不显示旧写法字段', async () => {
    const context = await setup();
    const { repos, bookId } = context;
    await context.call('POST', '/v1/lens/seed-builtins');
    const lens = repos.lens.getByKey('ask', 2)!;
    const types = await context.call('GET', '/v1/lens/ask/2/types');
    expect(types.data).toMatchObject({ nodeTypes: [{ type: 'finding', fields: [] }] });
    const scope = { bookId, chapterFrom: 1, chapterTo: 1, selection: { chapter: 1, quote: '骨笼' } };
    const question = '这个词是什么意思？';
    const run = repos.runs.insert({ bookId, lensId: lens.id, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: '{}', question });
    const node = repos.nodes.insert({ runId: run.id, bookId, type: 'finding', title: '骨笼是声响的来源', summary: '原文没有进一步解释它的形状。', attrs: '{}' });
    repos.runs.update(run.id, { status: 'done' });
    const started = await context.call<{ runId: string }>('POST', `/v1/nodes/${node.id}/recheck`, { chapterFrom: 1, chapterTo: 1 });
    expect(started.status).toBe(200);
    const recheck = repos.runs.get(started.data.runId)!;
    expect(recheck).toMatchObject({ targetNodeId: node.id, question });
    expect(JSON.parse(recheck.scope)).toEqual(scope);
    await context.call('POST', `/v1/runs/${recheck.id}/cancel`);
  });

  it('重新检查：以节点为目标发起局部运行，范围受镜头上限约束', async () => {
    const context = await setup();
    const tooWide = await context.call('POST', `/v1/nodes/${context.opening.id}/recheck`, { chapterFrom: 1, chapterTo: 6 });
    expect(tooWide.status).toBe(400);
    const started = await context.call<{ runId: string }>('POST', `/v1/nodes/${context.opening.id}/recheck`, { chapterFrom: 1, chapterTo: 2 });
    expect(started.status).toBe(200);
    const run = context.repos.runs.get(started.data.runId)!;
    expect(run).toMatchObject({ targetNodeId: context.opening.id, lensId: context.repos.lens.getByKey('golden3', 1)!.id });
    const detail = (await context.call<{ target: { nodeId: string; runId: string; title: string } }>('GET', `/v1/runs/${run.id}`)).data;
    expect(detail.target).toEqual({ nodeId: context.opening.id, runId: context.runId, title: '疼痛切入', type: 'opening_mode' });
    await context.call('POST', `/v1/runs/${run.id}/cancel`);
  });
});

describe('审阅统计', () => {
  it('按角度、深度、模型分组；只计 AI 节点；读取前后库字节不变', async () => {
    const context = await setup();
    const { repos } = context;
    const deepRun = repos.runs.insert({ bookId: context.bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: '{}', modelRef: JSON.stringify({ sourceId: 'source', modelId: 'other-model' }), depth: 'deep' });
    repos.nodes.insert({ runId: deepRun.id, bookId: context.bookId, type: 'opening_mode', title: '深入', summary: '', attrs: '{}', review: 'confirmed' });
    repos.nodes.insert({ runId: deepRun.id, bookId: context.bookId, type: 'opening_mode', title: '我建的', summary: '', attrs: '{}', origin: 'user', review: 'confirmed' });
    for (const [id, review] of [[context.opening.id, 'disputed'], [context.protagonist.id, 'needs_reread']] as const) {
      const node = await nodeOf(context, id);
      await context.call('PATCH', `/v1/nodes/${id}`, { review, ...(id === context.opening.id ? { title: '改过的标题' } : {}) }, { 'If-Unmodified-Since': node.updatedAt });
    }
    const before = fingerprint(repos);
    const all = (await context.call<ReviewStatsResponse>('GET', '/v1/lens/golden3/1/review-stats')).data.rows;
    const find = (type: string, depth: string) => all.find((row) => row.nodeType === type && row.depth === depth);
    expect(find('opening_mode', 'quick')).toEqual({ nodeType: 'opening_mode', depth: 'quick', modelId: 'fake-model', counts: { draft: 0, discussing: 0, needs_reread: 0, disputed: 1, confirmed: 0 }, edited: 1 });
    expect(find('opening_mode', 'deep')).toMatchObject({ modelId: 'other-model', counts: { confirmed: 1 }, edited: 0 });
    expect(find('protagonist_setup', 'quick')).toMatchObject({ counts: { needs_reread: 1 }, edited: 0 });
    expect(find('expectation', 'quick')).toMatchObject({ counts: { draft: 1 } });
    const deepOnly = (await context.call<ReviewStatsResponse>('GET', '/v1/lens/golden3/1/review-stats?depth=deep')).data.rows;
    expect(deepOnly.map((row) => row.depth)).toEqual(['deep']);
    const byModel = (await context.call<ReviewStatsResponse>('GET', '/v1/lens/golden3/1/review-stats?modelId=fake-model')).data.rows;
    expect(byModel.every((row) => row.modelId === 'fake-model')).toBe(true);
    expect(fingerprint(repos)).toEqual(before);
  });
});

describe('重新检查运行', () => {
  it('提示词只要求目标角度，建一个节点即可 conclude；旧节点不被改动', async () => {
    const context = await setup();
    const { repos } = context;
    const lensRow = repos.lens.getByKey('golden3', 1)!;
    const run = repos.runs.insert({ bookId: context.bookId, lensId: lensRow.id, lensVersion: 1, scope: JSON.stringify({ bookId: context.bookId, chapterFrom: 1, chapterTo: 1 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'm' }), targetNodeId: context.opening.id });
    const before = repos.db.prepare('SELECT * FROM node WHERE id = ?').get(context.opening.id);
    const prompts: string[] = [];
    let round = 0;
    await runHarness({
      repos, runId: run.id, bookId: context.bookId, bookTitle: '测试书', lens: JSON.parse(lensRow.spec),
      scope: { bookId: context.bookId, chapterFrom: 1, chapterTo: 1 }, model: { sourceId: 'source', modelId: 'm' },
      budget: { maxSteps: 10, maxChars: 50_000, maxTokensOut: 100_000 },
      provider: { baseUrl: 'https://example.com', apiKey: 'k', protocol: 'anthropic-chat' },
      chat: async (request: ChatRequest) => {
        if (round === 0) prompts.push(...request.messages.map((message) => typeof message.content === 'string' ? message.content : ''));
        round += 1;
        const script = [
          { name: 'read_blocks', input: { chapter: 1, from: 1, to: 40 } },
          { name: 'create_node', input: { type: 'opening_mode', title: '失控先于疼痛', summary: '醒来先发现身体不听使唤，疼痛只是后果。', evidence: [{ quote: context.quote(1, 3) }], attrs: { mode: '危机切入', skipped: [] } } },
          { name: 'conclude', input: { summary: '与旧节点不同：重心在失控。' } },
        ];
        return { text: '', toolCalls: [{ id: `c${round}`, ...script[round - 1]! }], usage: { tokensIn: 1, tokensOut: 1 } };
      },
    });
    expect(repos.runs.get(run.id)!.status).toBe('done');
    const task = prompts.at(-1)!;
    expect(task).toContain('本次是重新检查');
    expect(task).toContain('标题：疼痛切入');
    expect(prompts[0]).not.toContain('protagonist_setup');
    expect(repos.nodes.listByRun(run.id).map((node) => node.type)).toEqual(['opening_mode']);
    expect(repos.db.prepare('SELECT * FROM node WHERE id = ?').get(context.opening.id)).toEqual(before);
  });
});
