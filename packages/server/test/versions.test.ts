import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { ArtifactVersion, ArtifactVersionDetail, Attempt, Comparison, Exercise, ExerciseDraft, Feedback, OpeningContent, ProseContent, RecoveryItem } from '@inkframe/shared';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { locateInBook } from '../src/services/nodeEdit';
import { feedbackInFlight } from '../src/services/practice';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0)) await cleanup(); });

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

/** 没有模型：反馈只出硬性条件、模型部分标失败，版本体系不依赖模型 */
async function setup(artifactKind: 'opening' | 'prose' = 'opening') {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-s6-'));
  let server = await start(dir);
  cleanups.push(() => { server.stop(); rmSync(dir, { recursive: true, force: true }); });
  const repos = server.boot.ctx.repos;
  const inspected = inspectFile(server.boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const { bookId } = commitInspection(server.boot.ctx, inspected.token, inspected.chapters);
  const lens = { key: 'golden3', version: 1, name: '黄金三章', description: '', questions: [], scope: 'chapter-range', minChapters: 1, maxChapters: 5, nodeTypes: ['expectation'], relationTypes: ['follows'], evidencePolicy: 'required', outputContract: { minNodes: 1, requireEachNodeType: false }, exerciseHooks: { artifactKinds: ['opening', 'prose'], feedbackFocus: ['期待链'] } };
  repos.lens.insert({ key: lens.key, version: 1, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey('golden3', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 2 }), modelRef: JSON.stringify({ sourceId: 'none', modelId: 'none' }) });
  repos.runs.update(run.id, { status: 'done' });
  const node = repos.nodes.insert({ runId: run.id, bookId, type: 'expectation', title: '被数到的会是谁', summary: '计数形成期待，读者想知道最后会怎样。', attrs: JSON.stringify({ readerWantsToKnow: '计数', formedAt: '第 1 章', strength: 'strong' }) });
  const { located } = locateInBook(repos, bookId, '像有人在数着什么。　　第2章 的第6段。', {});
  repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
  const call = <T>(method: string, path: string, body?: unknown) => server.call<T>(method, path, body);
  const draft = (await call<ExerciseDraft>('GET', `/v1/exercises/draft?sourceKind=node&sourceId=${node.id}`)).data;
  const exerciseId = (await call<{ exerciseId: string }>('POST', '/v1/exercises', { sourceKind: 'node', sourceId: node.id, spec: { ...draft.spec, artifactKind, constraints: draft.constraintsByKind[artifactKind] } })).data.exerciseId;
  const attemptId = (await call<{ attemptId: string }>('POST', `/v1/exercises/${exerciseId}/attempts`, {})).data.attemptId;
  const restart = async (): Promise<void> => { server.stop(); server = await start(dir); };
  return { call, exerciseId, attemptId, restart, get repos() { return server.boot.ctx.repos; } };
}

const fields = (patch: Partial<OpeningContent['fields']>): OpeningContent => ({ fields: { opening: '', protagonist: '', desire: '', predicament: '', firstConflict: '', infoDelivery: '', expectation: '', hook: '', ...patch } });

async function submit(context: Awaited<ReturnType<typeof setup>>, attemptId: string, content: unknown): Promise<Feedback> {
  const { data } = await context.call<{ feedbackId: string }>('POST', `/v1/attempts/${attemptId}/submit`, { content });
  await feedbackInFlight(data.feedbackId);
  return (await context.call<Feedback>('GET', `/v1/attempts/${attemptId}/feedback`)).data;
}

describe('S6 版本、重写与比较', () => {
  it('提交即存完整快照；继续修改后再提交生成第二个版本，反馈各自挂在版本上', async () => {
    const context = await setup();
    const first = await submit(context, context.attemptId, fields({ opening: '他醒来时嘴里全是铁锈味。', expectation: '读者想知道他能否脱身' }));
    expect(first.versionId).toBeTruthy();
    const reopened = await context.call<Attempt>('POST', `/v1/attempts/${context.attemptId}/reopen`);
    expect(reopened.data).toMatchObject({ status: 'editing', versionCount: 1 });
    await context.call('POST', `/v1/attempts/${context.attemptId}/autosave`, { content: fields({ opening: '他醒来时嘴里全是铁锈味。', expectation: '读者想知道他为什么不敢用那把刀' }) });
    // 编辑中时，旧反馈仍针对第一次提交
    expect((await context.call<Feedback>('GET', `/v1/attempts/${context.attemptId}/feedback`)).data.versionId).toBe(first.versionId);
    const second = await submit(context, context.attemptId, fields({ opening: '他醒来时嘴里全是铁锈味。', expectation: '读者想知道他为什么不敢用那把刀' }));
    expect(second.versionId).not.toBe(first.versionId);
    const versions = (await context.call<ArtifactVersion[]>('GET', `/v1/attempts/${context.attemptId}/versions`)).data;
    expect(versions.map((version) => version.label)).toEqual(['提交 1', '提交 2']);
    const old = (await context.call<ArtifactVersionDetail>('GET', `/v1/versions/${versions[0]!.id}`)).data;
    expect((old.content as OpeningContent).fields.expectation).toBe('读者想知道他能否脱身');
    // 快照是完整内容，不是 diff；写入后不可改（数据库触发器）
    expect(JSON.parse(context.repos.db.prepare('SELECT snapshot FROM artifact_version WHERE id = ?').pluck().get(versions[0]!.id) as string)).toEqual(old.content);
    expect(() => context.repos.db.prepare("UPDATE artifact_version SET snapshot = '{}' WHERE id = ?").run(versions[0]!.id)).toThrow(/immutable/);
    expect((await context.call<Feedback>('GET', `/v1/attempts/${context.attemptId}/feedback?versionId=${versions[0]!.id}`)).data.id).toBe(first.id);
  });

  it('验收 1、3、5：重写生成第 2 轮、第 1 轮完整保留只读；冻结后再编辑被拦截并提示新建一轮', async () => {
    const context = await setup();
    await submit(context, context.attemptId, fields({ opening: '第一轮开篇', firstConflict: '狱卒搜身' }));
    const frozen = await context.call<{ versionId: string }>('POST', `/v1/attempts/${context.attemptId}/freeze`);
    expect(frozen.status).toBe(200);
    for (const [method, path, body] of [
      ['POST', `/v1/attempts/${context.attemptId}/autosave`, { content: fields({ opening: '改' }) }],
      ['POST', `/v1/attempts/${context.attemptId}/submit`, { content: fields({ opening: '改' }) }],
      ['POST', `/v1/attempts/${context.attemptId}/reopen`, undefined],
      ['POST', `/v1/attempts/${context.attemptId}/freeze`, undefined],
    ] as const) {
      const blocked = await context.call<{ error: { code: string; message: string } }>(method, path, body);
      expect(blocked.status).toBe(409);
      expect(blocked.data.error.code).toBe('ATTEMPT_FROZEN');
      expect(blocked.data.error.message).toContain('新建一轮');
    }
    // 冻结后产物在库里也改不了
    expect(() => context.repos.db.prepare("UPDATE artifact SET content = '{}' WHERE attempt_id = ?").run(context.attemptId)).toThrow(/frozen/);

    // 只能基于本练习自己的版本
    expect((await context.call('POST', `/v1/exercises/${context.exerciseId}/rewrite`, { fromVersionId: 'av_none' })).status).toBe(404);
    const rewrite = await context.call<{ attemptId: string; round: number }>('POST', `/v1/exercises/${context.exerciseId}/rewrite`, { fromVersionId: frozen.data.versionId });
    expect(rewrite.data.round).toBe(2);
    expect(rewrite.data.attemptId).not.toBe(context.attemptId);
    const second = (await context.call<Attempt>('GET', `/v1/attempts/${rewrite.data.attemptId}`)).data;
    expect(second).toMatchObject({ status: 'editing', baseVersionId: frozen.data.versionId });
    expect((second.content as OpeningContent).fields.firstConflict).toBe('狱卒搜身');
    const first = (await context.call<Attempt>('GET', `/v1/attempts/${context.attemptId}`)).data;
    expect(first).toMatchObject({ status: 'closed', frozen: true });
    expect((first.content as OpeningContent).fields.opening).toBe('第一轮开篇');
    // 已有编辑中的一轮时不能再重写，不覆盖它
    const again = await context.call<{ error: { code: string } }>('POST', `/v1/exercises/${context.exerciseId}/rewrite`, {});
    expect(again.data.error.code).toBe('ATTEMPT_EDITING');
  });

  it('验收 2、6：开篇按字段比较方向正确；冻结快照与当前草稿不同', async () => {
    const context = await setup();
    await submit(context, context.attemptId, fields({ opening: '开篇', expectation: '读者想知道他能否脱身', firstConflict: '狱卒搜身' }));
    const frozen = (await context.call<{ versionId: string }>('POST', `/v1/attempts/${context.attemptId}/freeze`)).data.versionId;
    const next = (await context.call<{ attemptId: string }>('POST', `/v1/exercises/${context.exerciseId}/rewrite`, {})).data.attemptId;
    await context.call('POST', `/v1/attempts/${next}/autosave`, { content: fields({ opening: '开篇', expectation: '读者想知道他为什么不敢用那把刀', hook: '刀柄上刻着他的名字' }) });
    const diff = (await context.call<Comparison>('GET', `/v1/versions/${frozen}/diff?against=${encodeURIComponent(`attempt:${next}`)}`)).data;
    expect(diff.left).toMatchObject({ round: 1, frozen: true, live: false, label: '第 1 轮 · 定稿' });
    expect(diff.right).toMatchObject({ round: 2, live: true, label: '第 2 轮 · 当前草稿' });
    const byKey = Object.fromEntries(diff.items.map((item) => [item.key, item]));
    expect(byKey.expectation).toMatchObject({ status: 'modified', left: '读者想知道他能否脱身', right: '读者想知道他为什么不敢用那把刀' });
    expect(byKey.firstConflict).toMatchObject({ status: 'removed', left: '狱卒搜身', right: '' });
    expect(byKey.hook).toMatchObject({ status: 'added' });
    expect(byKey.opening!.status).toBe('same');
    expect(diff.counts).toMatchObject({ modified: 1, removed: 1, added: 1 });
    // 反向比较：增删对调
    const reverse = (await context.call<Comparison>('GET', `/v1/versions/${encodeURIComponent(`attempt:${next}`)}/diff?against=${frozen}`)).data;
    expect(reverse.items.find((item) => item.key === 'firstConflict')!.status).toBe('added');
  });

  it('正文按段落比较：不变的段对齐，插入一段不会把后面的段都判为改', async () => {
    const context = await setup('prose');
    await submit(context, context.attemptId, { paragraphs: ['第1章 夜', '他醒了。', '远处有人数数。', '他没有动。'] });
    const v1 = (await context.call<ArtifactVersion[]>('GET', `/v1/attempts/${context.attemptId}/versions`)).data[0]!.id;
    await context.call('POST', `/v1/attempts/${context.attemptId}/reopen`);
    await submit(context, context.attemptId, { paragraphs: ['第1章 夜', '他醒了，嘴里全是铁锈味。', '雨停了。', '远处有人数数。'] } satisfies ProseContent);
    const v2 = (await context.call<ArtifactVersion[]>('GET', `/v1/attempts/${context.attemptId}/versions`)).data[1]!.id;
    const diff = (await context.call<Comparison>('GET', `/v1/versions/${v1}/diff?against=${v2}`)).data;
    expect(diff.items.map((item) => [item.label, item.status])).toEqual([
      ['§1', 'same'],
      ['§2', 'modified'],
      ['§3', 'added'],
      ['§3 → §4', 'same'],
      ['§4', 'removed'],
    ]);
  });

  it('验收 4：自动保存在重启后恢复；启动扫描列出未提交的自动保存；丢弃即清空', async () => {
    const context = await setup();
    await context.call('POST', `/v1/attempts/${context.attemptId}/autosave`, { content: fields({ opening: '没提交的开篇' }) });
    await context.restart();
    const recovery = (await context.call<RecoveryItem[]>('GET', '/v1/practice/recovery')).data;
    expect(recovery).toEqual([expect.objectContaining({ attemptId: context.attemptId, exerciseId: context.exerciseId, round: 1, kind: 'opening' })]);
    expect(((await context.call<Attempt>('GET', `/v1/attempts/${context.attemptId}`)).data.content as OpeningContent).fields.opening).toBe('没提交的开篇');
    const discarded = (await context.call<Attempt>('DELETE', `/v1/attempts/${context.attemptId}/autosave`)).data;
    expect((discarded.content as OpeningContent).fields.opening).toBe('');
    expect(discarded.autosavedAt).toBeNull();
    expect((await context.call<RecoveryItem[]>('GET', '/v1/practice/recovery')).data).toEqual([]);
  });

  it('结束练习：所有轮次只读、不再出现在恢复扫描；复盘可选，任何状态都能写', async () => {
    const context = await setup();
    await context.call('POST', `/v1/attempts/${context.attemptId}/autosave`, { content: fields({ opening: '写到一半' }) });
    expect((await context.call<{ reviewedAt: string }>('PUT', `/v1/attempts/${context.attemptId}/review`, { body: '期待要先埋线索' })).data.reviewedAt).toBeTruthy();
    expect((await context.call('POST', `/v1/exercises/${context.exerciseId}/close`)).status).toBe(200);
    const exercise = (await context.call<Exercise>('GET', `/v1/exercises/${context.exerciseId}`)).data;
    expect(exercise).toMatchObject({ status: 'closed' });
    expect(exercise.closedAt).toBeTruthy();
    expect(exercise.attempts[0]).toMatchObject({ status: 'closed', review: '期待要先埋线索' });
    expect((await context.call<{ error: { code: string } }>('POST', `/v1/attempts/${context.attemptId}/autosave`, { content: fields({ opening: '再写' }) })).data.error.code).toBe('EXERCISE_CLOSED');
    expect((await context.call<{ error: { code: string } }>('POST', `/v1/exercises/${context.exerciseId}/rewrite`, {})).data.error.code).toBe('EXERCISE_CLOSED');
    expect((await context.call<RecoveryItem[]>('GET', '/v1/practice/recovery')).data).toEqual([]);
    expect((await context.call<{ reviewedAt: string }>('PUT', `/v1/attempts/${context.attemptId}/review`, { body: '结束后补的复盘' })).status).toBe(200);
  });
});
