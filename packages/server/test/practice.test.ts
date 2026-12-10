import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Repos } from '@inkframe/db';
import type { Attempt, Exercise, ExerciseDraft, Feedback, OpeningContent } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { locateInBook } from '../src/services/nodeEdit';
import { feedbackInFlight } from '../src/services/practice';
import { findGhostwriting } from '../src/agent/practice/feedbackGuard';
import { parseTarget } from '../src/agent/practice/feedbackPrompt';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); setSecretsBackend(null); });

/** 一段 ≥ 40 个汉字、可以直接粘贴的示范正文：必须被防代写扫描丢弃 */
const GHOSTWRITE = '可以改成：「雨下了整整一夜他在泥水里醒来手脚都被冻得发僵远处传来铁链拖地的声音一声接着一声越来越近他知道自己必须在天亮之前离开这里否则就再也走不了」';

const FEEDBACK_REPLY = JSON.stringify({
  structural: [
    { target: 'field:expectation', observation: '期待写在了章末，但开篇第一段没有为它埋下任何线索。', evidence: '「他醒来时嘴里全是铁锈味」', confidence: 'medium' },
    { target: 'field:meta.chapters', observation: '指向一个不存在的字段，应被丢弃。', confidence: 'low' },
    { target: 'field:hook', observation: GHOSTWRITE, confidence: 'high' },
    { observation: '没有位置的观察，应被丢弃。' },
  ],
  subjective: [{ target: '§1', observation: '开场的身体感受很直接。', note: '取决于读者是否喜欢慢热。' }],
  gaps: ['首个冲突还没写，无法判断升级是否成立'],
});

async function fakeModel() {
  const state = { reply: FEEDBACK_REPLY, bodies: [] as Array<{ messages: Array<{ role: string; content: string }>; stream?: boolean }>, delayMs: 0 };
  const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      state.bodies.push(JSON.parse(raw || '{}'));
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: state.reply } }], usage: { prompt_tokens: 900, completion_tokens: 300 } }));
      }, state.delayMs);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', () => done()));
  cleanups.push(() => new Promise<void>((done) => { server.closeAllConnections(); server.close(() => done()); }));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, state };
}

function start(dir: string) {
  const boot = bootstrap(dir);
  return new Promise<{ boot: typeof boot; call: <T>(method: string, path: string, body?: unknown) => Promise<{ status: number; data: T }>; stop: () => void }>((done) => boot.server.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${(boot.server.address() as AddressInfo).port}`;
    const call = async <T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> => {
      const response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': boot.ctx.token }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const text = await response.text();
      return { status: response.status, data: (text ? JSON.parse(text) : null) as T };
    };
    done({ boot, call, stop: () => { boot.server.closeAllConnections(); boot.close(); } });
  }));
}

async function setup(options: { withModel?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-s5-'));
  let server = await start(dir);
  cleanups.push(() => { server.stop(); rmSync(dir, { recursive: true, force: true }); });
  const model = await fakeModel();
  const secrets = createInMemoryBackend();
  await secrets.encryptApiKey('source', 'test-key');
  setSecretsBackend(secrets);
  const repos = server.boot.ctx.repos;
  const inspected = inspectFile(server.boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const { bookId } = commitInspection(server.boot.ctx, inspected.token, inspected.chapters);
  const lens = { key: 'golden3', version: 1, name: '黄金三章', description: '', questions: [], scope: 'chapter-range', minChapters: 1, maxChapters: 5, nodeTypes: ['opening_mode', 'expectation'], relationTypes: ['follows'], evidencePolicy: 'required', outputContract: { minNodes: 1, requireEachNodeType: false }, exerciseHooks: { artifactKinds: ['opening'], feedbackFocus: ['期待链', '章末钩子', '信息投放'] } };
  repos.lens.insert({ key: lens.key, version: 1, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  repos.sources.insert({ id: 'source', name: 'fake', protocol: 'openai-chat', baseUrl: model.baseUrl, models: [] });
  if (options.withModel !== false) repos.settings.putMany({ defaultModelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 2 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
  repos.runs.update(run.id, { status: 'done' });
  const quote = (chapter: number, paragraph: number) => `像有人在数着什么。　　第${chapter}章 的第${paragraph}段。`;
  const makeNode = (type: string, title: string, attrs: unknown, chapter: number, paragraph: number) => {
    const node = repos.nodes.insert({ runId: run.id, bookId, type, title, summary: `${title}的摘要，至少十个字。`, attrs: JSON.stringify(attrs) });
    const { located } = locateInBook(repos, bookId, quote(chapter, paragraph), {});
    repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
    return node;
  };
  const opening = makeNode('opening_mode', '失控切入', { mode: '危机切入', skipped: [] }, 1, 3);
  const expectation = makeNode('expectation', '被数到的会是谁', { readerWantsToKnow: '计数', formedAt: '第 1 章', strength: 'strong' }, 2, 6);
  const restart = async (): Promise<void> => { server.stop(); server = await start(dir); };
  return { get call() { return server.call; }, get repos(): Repos { return server.boot.ctx.repos; }, model, bookId, opening, expectation, restart };
}

type Context = Awaited<ReturnType<typeof setup>>;

function fingerprint(repos: Repos, tables: string[]): string {
  return createHash('sha1').update(JSON.stringify(tables.map((table) => repos.db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()))).digest('hex');
}

async function startExercise(context: Context, nodeId: string) {
  const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${nodeId}`)).data;
  const created = await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: nodeId, spec: draft.spec });
  expect(created.status).toBe(200);
  const attempt = await context.call<{ attemptId: string; round: number }>('POST', `/v1/exercises/${created.data.exerciseId}/attempts`, {});
  return { draft, exerciseId: created.data.exerciseId, attemptId: attempt.data.attemptId, round: attempt.data.round };
}

const fields = (patch: Partial<OpeningContent['fields']>): OpeningContent => ({ fields: { opening: '', protagonist: '', desire: '', predicament: '', firstConflict: '', infoDelivery: '', expectation: '', hook: '', ...patch } });

describe('S5 练习', () => {
  it('从节点推导默认练习：来源、证据、目标、产物、限制可见；读取不写库、不调用模型', async () => {
    const context = await setup();
    const tables = ['exercise', 'attempt', 'artifact', 'feedback', 'node', 'evidence'];
    const before = fingerprint(context.repos, tables);
    const { status, data } = await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${context.expectation.id}`);
    expect(status).toBe(200);
    expect(data.source.label).toBe('期待 · 被数到的会是谁');
    expect(data.source.detail).toMatch(/^证据 1 条 · 第2章 §\d+$/);
    expect(data.spec).toMatchObject({ artifactKind: 'opening', material: 'new', allowReference: true, feedbackFocus: ['期待链', '章末钩子', '信息投放'] });
    expect(data.spec.goal).toContain('被数到的会是谁');
    expect(data.spec.sourceEvidenceIds).toHaveLength(1);
    expect(data.artifactKinds).toEqual(['opening', 'prose', 'scene_list']);
    expect(data.supportedConstraints.opening).not.toContain('chapterCount');
    expect(fingerprint(context.repos, tables)).toBe(before);
    expect(context.model.state.bodies).toHaveLength(0);
  });

  it('防预填：新一轮或建产物时带非空内容 400 PREFILL_REJECTED；空白通过', async () => {
    const context = await setup();
    const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${context.opening.id}`)).data;
    const { exerciseId } = (await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: context.opening.id, spec: draft.spec })).data;
    const prefilled = await context.call<{ error: { code: string } }>('POST', `/v1/exercises/${exerciseId}/attempts`, { content: fields({ opening: 'AI 写好的开篇' }) });
    expect(prefilled.status).toBe(400);
    expect(prefilled.data.error.code).toBe('PREFILL_REJECTED');
    expect(context.repos.practice.listAttempts(exerciseId)).toHaveLength(0);
    const attempt = await context.call<{ attemptId: string; round: number }>('POST', `/v1/exercises/${exerciseId}/attempts`, { content: fields({}) });
    expect(attempt.data.round).toBe(1);
    const fresh = (await context.call<Attempt>('GET', `/v1/attempts/${attempt.data.attemptId}`)).data;
    expect(fresh.content).toEqual(fields({}));
    // 已有编辑中的一轮时不再新开，返回同一轮
    expect((await context.call<{ attemptId: string }>('POST', `/v1/exercises/${exerciseId}/attempts`, {})).data.attemptId).toBe(attempt.data.attemptId);
    // 直接往产物接口塞内容
    const stuffed = await context.call<{ error: { code: string } }>('POST', `/v1/attempts/${attempt.data.attemptId}/artifacts`, { kind: 'opening', content: fields({ hook: '他回头，门已经关上了。' }) });
    expect(stuffed.status).toBe(400);
    expect(stuffed.data.error.code).toBe('PREFILL_REJECTED');
    const prose = await context.call<{ error: { code: string } }>('POST', `/v1/attempts/${attempt.data.attemptId}/artifacts`, { kind: 'prose', content: { paragraphs: ['预写的一段'] } });
    expect(prose.status).toBe(400);
    // 未实现的产物类型
    const outline = await context.call<{ error: { code: string } }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: context.opening.id, spec: { ...draft.spec, artifactKind: 'outline' } });
    expect(outline.data.error.code).toBe('NOT_IMPLEMENTED');
  });

  it('自动保存：重启服务后从自动保存恢复；内容不合法 400', async () => {
    const context = await setup();
    const { attemptId } = await startExercise(context, context.expectation.id);
    const saved = await context.call<{ savedAt: string }>('POST', `/v1/attempts/${attemptId}/autosave`, { content: fields({ opening: '他醒来时嘴里全是铁锈味。' }) });
    expect(saved.status).toBe(200);
    expect((await context.call('POST', `/v1/attempts/${attemptId}/autosave`, { content: { fields: { opening: 1 } } })).status).toBe(400);
    await context.restart();
    const restored = (await context.call<Attempt>('GET', `/v1/attempts/${attemptId}`)).data;
    expect((restored.content as OpeningContent).fields.opening).toBe('他醒来时嘴里全是铁锈味。');
    expect(restored.autosavedAt).toBe(saved.data.savedAt);
    expect(restored.status).toBe('editing');
  });

  it('提交：硬性条件立即可见；模型反馈合并为三段，target 可定位；代写与无位置条目被丢弃并记录；反馈不改产物', async () => {
    const context = await setup();
    context.model.state.delayMs = 80;
    const { attemptId, exerciseId } = await startExercise(context, context.expectation.id);
    const content = fields({ opening: '他醒来时嘴里全是铁锈味。', protagonist: '泥水里的少年', expectation: '是谁在数数' });
    const { status, data } = await context.call<{ feedbackId: string }>('POST', `/v1/attempts/${attemptId}/submit`, { content });
    expect(status).toBe(200);
    const pending = (await context.call<Feedback>('GET', `/v1/attempts/${attemptId}/feedback`)).data;
    expect(pending).toMatchObject({ id: data.feedbackId, status: 'pending', report: { structural: [], subjective: [] } });
    const fieldsCheck = pending.report.hard.find((item) => item.id === 'fieldsComplete')!;
    expect(fieldsCheck).toMatchObject({ ok: false, required: '8/8', target: { kind: 'field', path: 'desire' } });
    expect(fieldsCheck.actual).toContain('3/8');
    const artifactBefore = fingerprint(context.repos, ['artifact']);

    const feedback = await settle(context, attemptId);
    expect(feedback.status).toBe('ready');
    expect(Object.keys(feedback.report).sort()).toEqual(['gaps', 'hard', 'structural', 'subjective']);
    expect(JSON.stringify(feedback)).not.toMatch(/score/);
    expect(feedback.report.structural).toHaveLength(1);
    expect(feedback.report.structural[0]).toMatchObject({ target: { kind: 'field', path: 'expectation' }, confidence: 'medium' });
    expect(feedback.report.subjective).toEqual([]);
    expect(feedback.report.gaps).toEqual(['首个冲突还没写，无法判断升级是否成立']);
    expect(feedback.dropped).toBe(4);
    const violations = context.repos.practice.listViolations(feedback.id);
    expect(violations.filter((item) => item.kind === 'ghostwrite')).toHaveLength(1);
    expect(violations.filter((item) => item.kind === 'no_target')).toHaveLength(3);
    expect(fingerprint(context.repos, ['artifact'])).toBe(artifactBefore);

    // 提示词带上了产物全文、练习定义、参考证据、硬性条件结果
    const prompt = context.model.state.bodies[0]!.messages.map((message) => message.content).join('\n');
    expect(prompt).toContain('[field:opening] 开篇第一段：他醒来时嘴里全是铁锈味。');
    expect(prompt).toContain('训练目标：');
    expect(prompt).toMatch(/第2章 §\d+「像有人在数着什么。/);
    expect(prompt).toContain('未满足 8 个字段都已填写');
    expect(prompt).toContain('不代写');

    // 提交后锁定
    const locked = await context.call<{ error: { code: string } }>('POST', `/v1/attempts/${attemptId}/autosave`, { content });
    expect(locked.status).toBe(409);
    expect(locked.data.error.code).toBe('ATTEMPT_LOCKED');
    const exercise = (await context.call<Exercise>('GET', `/v1/exercises/${exerciseId}`)).data;
    expect(exercise.attempts[0]).toMatchObject({ status: 'submitted', feedbackStatus: 'ready' });
    // 再练一轮：从空白开始
    const next = (await context.call<{ attemptId: string; round: number }>('POST', `/v1/exercises/${exerciseId}/attempts`, {})).data;
    expect(next.round).toBe(2);
    expect(((await context.call<Attempt>('GET', `/v1/attempts/${next.attemptId}`)).data.content as OpeningContent).fields.opening).toBe('');
  });

  it('正文产物：章节数、字数逐条给出实际值与要求值，段落定位', async () => {
    const context = await setup();
    const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${context.opening.id}`)).data;
    const spec = { ...draft.spec, artifactKind: 'prose', constraints: { chapterCount: 3, maxChars: 50, pov: '第三人称', forbidden: ['金手指'] } };
    const { exerciseId } = (await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: context.opening.id, spec })).data;
    const { attemptId } = (await context.call<{ attemptId: string }>('POST', `/v1/exercises/${exerciseId}/attempts`, {})).data;
    context.model.state.reply = JSON.stringify({ structural: [{ target: 'paragraph:2', observation: '第二章开头没有承接第一章末的问题。', confidence: 'low' }], subjective: [], gaps: [] });
    await context.call('POST', `/v1/attempts/${attemptId}/submit`, { content: { paragraphs: ['第一章 醒', '我在泥水里醒来，嘴里全是铁锈味，远处的骨笼里有东西在数数，一声接着一声，越来越近，越来越清楚，他想站起来却站不起来。', '第二章 雨', '他看见了金手指。'] } });
    const feedback = await settle(context, attemptId);
    const byId = Object.fromEntries(feedback.report.hard.map((item) => [item.id, item]));
    expect(byId.chapterCount).toMatchObject({ ok: false, actual: '2 章', target: { kind: 'paragraph', index: 2 } });
    expect(byId.maxChars).toMatchObject({ ok: false, required: '≤ 50 字' });
    expect(byId.pov).toMatchObject({ ok: false, target: { kind: 'paragraph', index: 1 } });
    expect(byId['forbidden.0']).toMatchObject({ ok: false, actual: '出现在 §4', target: { kind: 'paragraph', index: 3 } });
    expect(feedback.report.structural[0]!.target).toEqual({ kind: 'paragraph', index: 2 });
  });

  it('没有模型时硬性条件照常给出、模型部分标失败；设好模型后重试成功；格式不对也可重试', async () => {
    const context = await setup({ withModel: false });
    // 来源分析的模型来源被删掉，等同于没有可用模型
    context.repos.db.prepare('UPDATE run SET model_ref = ?').run(JSON.stringify({ sourceId: 'gone', modelId: 'x' }));
    const { attemptId } = await startExercise(context, context.opening.id);
    await context.call('POST', `/v1/attempts/${attemptId}/submit`, { content: fields({ opening: '他醒了。' }) });
    const failed = (await context.call<Feedback>('GET', `/v1/attempts/${attemptId}/feedback`)).data;
    expect(failed).toMatchObject({ status: 'failed', error: { code: 'NO_MODEL' } });
    expect(failed.report.hard.length).toBeGreaterThan(0);

    context.repos.settings.putMany({ defaultModelRef: JSON.stringify({ sourceId: 'source', modelId: 'fake-model' }) });
    context.model.state.reply = '我觉得整体还不错。';
    await context.call('POST', `/v1/attempts/${attemptId}/feedback/retry`);
    expect((await settle(context, attemptId))).toMatchObject({ status: 'failed', error: { code: 'BAD_RESPONSE' } });
    context.model.state.reply = FEEDBACK_REPLY;
    await context.call('POST', `/v1/attempts/${attemptId}/feedback/retry`);
    expect((await settle(context, attemptId)).status).toBe('ready');
  });

  it('从结论创建：目标带上结论；来源快照写进练习，来源结论删除后练习仍在', async () => {
    const context = await setup();
    const thread = context.repos.threads.ensure({ bookId: context.bookId, targetKind: 'node', targetId: context.opening.id });
    const conclusion = context.repos.conclusions.insert({ bookId: context.bookId, threadId: thread.id, targetKind: 'node', targetId: context.opening.id, bodyMd: '抓人的是失控，不是疼痛', review: 'confirmed', primary: true });
    const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=conclusion&sourceId=${conclusion.id}`)).data;
    expect(draft.spec.goal).toContain('抓人的是失控');
    expect(draft.source.label).toBe('我的结论 · 开篇方式 · 失控切入');
    const { exerciseId } = (await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'conclusion', sourceId: conclusion.id, spec: draft.spec })).data;
    context.repos.conclusions.softDelete(conclusion.id);
    const list = (await context.call<Exercise[]>('GET', '/v1/exercises?status=active')).data;
    expect(list.map((item) => item.id)).toContain(exerciseId);
    expect(list[0]!.source.label).toBe('我的结论 · 开篇方式 · 失控切入');
  });

  it('多选节点组成练习：必须同一次分析，来源列出全部节点', async () => {
    const context = await setup();
    const draft = (await context.call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${context.opening.id}&nodeIds=${context.expectation.id}`)).data;
    expect(draft.source.nodeIds).toEqual([context.opening.id, context.expectation.id]);
    expect(draft.spec.sourceNodeIds).toEqual([context.opening.id, context.expectation.id]);
    expect(draft.source.detail).toMatch(/^证据 2 条 · 第1章 §\d+ 第2章 §\d+$/);
    const created = await context.call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: context.opening.id, spec: draft.spec });
    expect((await context.call<Exercise>('GET', `/v1/exercises/${created.data.exerciseId}`)).data.source.nodeIds).toHaveLength(2);
  });
});

describe('防代写扫描', () => {
  const artifact = '他醒来时嘴里全是铁锈味。远处的骨笼里有东西在数数，一声接着一声，他想站起来，腿却不听使唤，泥水灌进了他的领口里面。';

  it('引号里 ≥ 40 个汉字且不是用户原文：判为代写', () => {
    expect(findGhostwriting(GHOSTWRITE, artifact)).not.toBeNull();
    expect(findGhostwriting('例如：雨下了整整一夜，他在泥水里醒来，手脚都被冻得发僵，远处传来铁链拖地的声音，一声接着一声，越来越近，他知道自己必须在天亮前离开。', artifact)).not.toBeNull();
  });

  it('引用用户自己的句子、或正常长度的评语：不判违规', () => {
    expect(findGhostwriting(`第一段「${artifact}」交代了太多动作。`, artifact)).toBeNull();
    expect(findGhostwriting('期待建立在章末，但第一段没有为它埋下任何线索，读者到结尾才知道要关心什么，前面的计数声因此显得像背景而不是悬念。', artifact)).toBeNull();
  });

  it('target 写法：field:x、paragraph:n、§n', () => {
    expect(parseTarget('field:hook')).toEqual({ kind: 'field', path: 'hook' });
    expect(parseTarget('paragraph:3')).toEqual({ kind: 'paragraph', index: 3 });
    expect(parseTarget('§4')).toEqual({ kind: 'paragraph', index: 3 });
    expect(parseTarget('第三段')).toBeNull();
  });
});

async function settle(context: Context, attemptId: string): Promise<Feedback> {
  const pending = (await context.call<Feedback>('GET', `/v1/attempts/${attemptId}/feedback`)).data;
  await feedbackInFlight(pending.id);
  return (await context.call<Feedback>('GET', `/v1/attempts/${attemptId}/feedback`)).data;
}
