import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Exercise, ExerciseDraft, Method, MethodDetail, MethodDraft, MethodSourcePreview } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { locateInBook } from '../src/services/nodeEdit';
import { draftInFlight } from '../src/services/methods';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); setSecretsBackend(null); });

const SUGGESTION = JSON.stringify({ name: '失控开场', claim: '开篇先让主角连自己都控制不了，比给一个具体威胁更快建立代入。', appliesWhen: '主角初始弱于环境', notWhen: '主角开局即强势且目标明确', uncertainty: '只来自一本书的第 1 章' });

async function fakeModel() {
  const state = { reply: SUGGESTION, calls: 0 };
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      state.calls += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: state.reply } }], usage: { prompt_tokens: 500, completion_tokens: 100 } }));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  cleanups.push(() => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, state };
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-s7-'));
  const boot = bootstrap(dir);
  await new Promise<void>((done) => boot.server.listen(0, '127.0.0.1', () => done()));
  cleanups.push(() => { boot.server.closeAllConnections(); boot.close(); rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(boot.server.address() as AddressInfo).port}`;
  const call = async <T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> => {
    const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': boot.ctx.token }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await response.text();
    return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
  };
  const repos = boot.ctx.repos;
  const model = await fakeModel();
  const secrets = createInMemoryBackend();
  await secrets.encryptApiKey('source', 'test-key');
  setSecretsBackend(secrets);
  repos.sources.insert({ id: 'source', name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, models: [] });
  repos.settings.putMany({ defaultModelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  const lens = { key: 'golden3', version: 1, name: '黄金三章', description: '', questions: [], scope: 'chapter-range', minChapters: 1, maxChapters: 5, nodeTypes: ['opening_mode'], relationTypes: ['follows'], evidencePolicy: 'required', outputContract: { minNodes: 1, requireEachNodeType: false }, exerciseHooks: { artifactKinds: ['opening'], feedbackFocus: ['开篇方式', '信息投放'] } };
  repos.lens.insert({ key: lens.key, version: 1, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  /** 一本书 + 一次分析 + 一个开篇方式节点 + 一条用户结论 */
  const book = (fixture: string) => {
    const inspected = inspectFile(boot.ctx, { path: resolve(__dirname, `../../../fixtures/synthetic/${fixture}`), charset: 'auto' });
    const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
    const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 2 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
    repos.runs.update(run.id, { status: 'done' });
    const node = repos.nodes.insert({ runId: run.id, bookId, type: 'opening_mode', title: '以失控切入', summary: '主角醒来就动不了，读者先关心他能不能动。', attrs: JSON.stringify({ mode: '危机切入', skipped: [] }) });
    const { located } = locateInBook(repos, bookId, '像有人在数着什么。　　第1章 的第3段。', {});
    if (located) repos.evidence.insert({ nodeId: node.id, ...located, status: 'resolved' });
    const thread = repos.threads.ensure({ bookId, targetKind: 'node', targetId: node.id });
    repos.messages.insert({ threadId: thread.id, role: 'user', content: '为什么先写身体？' });
    repos.messages.insert({ threadId: thread.id, role: 'ai', content: '身体失控比具体威胁更快让读者代入。' });
    const conclusion = repos.conclusions.insert({ bookId, threadId: thread.id, targetKind: 'node', targetId: node.id, bodyMd: '开篇先失控，再给目标', appliesWhen: '主角弱于环境', notWhen: '主角开局强势', review: 'confirmed', primary: true });
    return { bookId, runId: run.id, nodeId: node.id, threadId: thread.id, conclusionId: conclusion.id };
  };
  return { call, repos, model, book };
}

const fields = { name: '失控开场', claim: '开篇把主角放进连自己都控制不了的处境', appliesWhen: '主角初始弱于环境', notWhen: '主角开局即强势且目标明确', explanation: '读者先关心他能不能动，才会关心他想干什么' };

describe('S7 方法库', () => {
  it('验收 1：从练习复盘保存方法，进方法库并带来源链（练习、节点、书）', async () => {
    const context = await setup();
    const first = context.book('utf8-5ch.txt');
    const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${first.nodeId}`)).data;
    const exerciseId = (await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: first.nodeId, spec: draft.spec })).data.exerciseId;
    const attemptId = (await context.call<{ attemptId: string }>('POST', `/v1/exercises/${exerciseId}/attempts`, {})).data.attemptId;
    await context.call('PUT', `/v1/attempts/${attemptId}/review`, { body: '失控要先于目标出现' });
    const preview = (await context.call<MethodSourcePreview>('GET', `/v1/methods/source-preview?kind=review&id=${attemptId}`)).data;
    expect(preview.label).toContain('第 1 轮复盘');
    expect(preview.excerpt.some((item) => item.role === 'user' && item.text.includes('失控要先于目标出现'))).toBe(true);
    // 复盘是自由文字，不作表单初值
    expect(preview.userText).toBeNull();
    const saved = await context.call<MethodDetail>('POST', '/v1/methods', { ...fields, source: { kind: 'review', id: attemptId } });
    expect(saved.status).toBe(200);
    expect(saved.data).toMatchObject({ origin: 'user', source: { kind: 'review', id: attemptId }, bookCount: 1, exerciseCount: 1 });
    expect(saved.data.cases[0]!.links.map((link) => link.kind).sort()).toEqual(['exercise', 'node']);
    const list = (await context.call<Method[]>('GET', '/v1/methods')).data;
    expect(list.map((item) => item.id)).toEqual([saved.data.id]);
  });

  it('验收 2：缺「不适用条件」保存被拒并指出缺项；带脚本或模板语法也拒绝', async () => {
    const context = await setup();
    const missing = await context.call<{ error: { code: string; message: string; detail: { missing: string[] } } }>('POST', '/v1/methods', { ...fields, notWhen: '  ', explanation: '', source: { kind: 'manual' } });
    expect(missing.status).toBe(400);
    expect(missing.data.error.code).toBe('METHOD_INCOMPLETE');
    expect(missing.data.error.detail.missing).toEqual(['notWhen', 'explanation']);
    expect(missing.data.error.message).toBe('还缺：不适用条件、我的解释');
    for (const bad of ['<script>alert(1)</script>', '用 {{主角}} 替换', '${process.env}']) {
      const rejected = await context.call<{ error: { message: string } }>('POST', '/v1/methods', { ...fields, claim: bad, source: { kind: 'manual' } });
      expect(rejected.status).toBe(400);
      expect(rejected.data.error.message).toContain('脚本');
    }
    expect(context.repos.db.prepare('SELECT COUNT(*) FROM method').pluck().get()).toBe(0);
  });

  it('验收 3：让 AI 建议——只在草稿区，方法表不变；采纳时只记来源，不复制内容', async () => {
    const context = await setup();
    const first = context.book('utf8-5ch.txt');
    const { data } = await context.call<{ draftId: string }>('POST', '/v1/methods/suggest', { source: { kind: 'thread', id: first.threadId } });
    await draftInFlight(data.draftId);
    const draft = (await context.call<MethodDraft>('GET', `/v1/method-drafts/${data.draftId}`)).data;
    expect(draft).toMatchObject({ status: 'ready', payload: { name: '失控开场', notWhen: '主角开局即强势且目标明确' }, source: { kind: 'thread', id: first.threadId } });
    expect(context.model.state.calls).toBe(1);
    expect(context.repos.db.prepare('SELECT COUNT(*) FROM method').pluck().get()).toBe(0);
    expect((await context.call<Method[]>('GET', '/v1/methods')).data).toEqual([]);
    // 读取不调用模型
    await context.call('GET', '/v1/method-drafts');
    await context.call('GET', `/v1/methods/source-preview?kind=thread&id=${first.threadId}`);
    expect(context.model.state.calls).toBe(1);
    // 采纳：用户自己写的内容进库，草稿只作为来源关系
    const saved = (await context.call<MethodDetail>('POST', '/v1/methods', { ...fields, name: '我自己的名字', source: { kind: 'thread', id: first.threadId }, draftId: data.draftId })).data;
    expect(saved.name).toBe('我自己的名字');
    expect(context.repos.db.prepare('SELECT draft_id FROM method WHERE id = ?').pluck().get(saved.id)).toBe(data.draftId);
    // 模型输出带模板语法的字段被去掉
    context.model.state.reply = JSON.stringify({ name: '{{名字}}', claim: '有效主张', appliesWhen: '', notWhen: '<b>x</b>', uncertainty: '' });
    const second = (await context.call<{ draftId: string }>('POST', '/v1/methods/suggest', { source: { kind: 'conclusion', id: first.conclusionId } })).data.draftId;
    await draftInFlight(second);
    expect((await context.call<MethodDraft>('GET', `/v1/method-drafts/${second}`)).data.payload).toMatchObject({ name: '', notWhen: '', claim: '有效主张' });
  });

  it('验收 4：从方法发起练习——预填目标与反馈关注，仍需确认才创建；创建后成为方法的案例', async () => {
    const context = await setup();
    const first = context.book('utf8-5ch.txt');
    const method = (await context.call<MethodDetail>('POST', '/v1/methods', { ...fields, source: { kind: 'conclusion', id: first.conclusionId } })).data;
    expect(method.analysisHint).toMatchObject({ bookId: first.bookId, lensKey: 'golden3', lensVersion: 1, chapterFrom: 1, chapterTo: 1 });
    const before = context.repos.db.prepare('SELECT COUNT(*) FROM exercise').pluck().get();
    const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=method&sourceId=${method.id}`)).data;
    expect(draft.spec.goal).toContain('失控开场');
    expect(draft.spec.goal).toContain('主角开局即强势且目标明确');
    expect(draft.spec.feedbackFocus).toEqual(expect.arrayContaining(['开篇方式']));
    expect(draft.source.label).toBe('方法 · 失控开场');
    expect(context.repos.db.prepare('SELECT COUNT(*) FROM exercise').pluck().get()).toBe(before);
    const created = (await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'method', sourceId: method.id, spec: draft.spec })).data;
    const exercise = (await context.call<Exercise>('GET', `/v1/exercises/${created.exerciseId}`)).data;
    expect(exercise).toMatchObject({ sourceKind: 'method', sourceId: method.id, bookId: first.bookId });
    expect((await context.call<MethodDetail>('GET', `/v1/methods/${method.id}`)).data.exerciseCount).toBe(1);
  });

  it('验收 5：跨书关联——同一方法下出现两本书的案例，按书分组、不排序好坏', async () => {
    const context = await setup();
    const first = context.book('utf8-5ch.txt');
    const second = context.book('gb18030-5ch.txt');
    const method = (await context.call<MethodDetail>('POST', '/v1/methods', { ...fields, source: { kind: 'conclusion', id: first.conclusionId } })).data;
    const linked = (await context.call<MethodDetail>('POST', `/v1/methods/${method.id}/links`, { kind: 'conclusion', refId: second.conclusionId })).data;
    expect(linked.bookCount).toBe(2);
    expect(linked.cases.map((group) => group.bookId)).toEqual([first.bookId, second.bookId]);
    expect(linked.cases.every((group) => group.links.some((link) => link.kind === 'conclusion') && group.links.some((link) => link.kind === 'node'))).toBe(true);
    expect(JSON.stringify(linked)).not.toMatch(/score|rank|更好/);
    expect((await context.call<Method[]>('GET', `/v1/methods?bookId=${second.bookId}`)).data).toHaveLength(1);
    expect((await context.call<Method[]>('GET', `/v1/methods/linked?kind=conclusion&refId=${second.conclusionId}`)).data[0]!.id).toBe(method.id);
    const removed = (await context.call<MethodDetail>('DELETE', `/v1/methods/${method.id}/links/conclusion/${second.conclusionId}`)).data;
    expect(removed.cases.find((group) => group.bookId === second.bookId)!.links.map((link) => link.kind)).toEqual(['node']);
  });
});
