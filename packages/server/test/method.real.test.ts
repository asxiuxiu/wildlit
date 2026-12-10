import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { blockTextOf, LensSpecSchema } from '@inkframe/core';
import { METHOD_FORBIDDEN_SYNTAX } from '@inkframe/shared';
import golden3 from '../../core/src/lens/builtins/golden3.json';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';
import { commitInspection, inspectFile } from '../src/services/library';
import { locateInBook } from '../src/services/nodeEdit';
import { draftInFlight, getDraft, suggestMethod } from '../src/services/methods';

/**
 * 真实模型跑测（@real-model）· S7 AI 方法建议：本机配了 dev key 与真实书时运行。
 * 来源分两种：用户结论（带适用 / 不适用）与一段讨论。只断言可判定的事实：
 * 草稿生成、方法表不变、字段齐全且不带模板语法；建议好不好由人读报告。
 */
const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const model = findDevModel(defaultDataDir());
const ready = existsSync(CORPUS) && model !== null;

describe.skipIf(!ready)(`真实模型 · 方法建议（@real-model ${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, () => {
  const dir = ready ? mkdtempSync(join(tmpdir(), 'inkframe-real-method-')) : '';
  let close: (() => void) | null = null;
  afterAll(() => { close?.(); setSecretsBackend(null); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('从结论与讨论各请一次建议：只进草稿区，带不适用条件与不确定性', async () => {
    const boot = bootstrap(dir);
    close = boot.close;
    const repos = boot.ctx.repos;
    const secrets = createInMemoryBackend();
    await secrets.encryptApiKey('dev', model!.apiKey);
    setSecretsBackend(secrets);
    const inspected = inspectFile(boot.ctx, { path: CORPUS, charset: 'auto' });
    const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
    const lens = LensSpecSchema.parse(golden3);
    repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
    repos.sources.insert({ id: 'dev', name: model!.label, protocol: model!.protocol, baseUrl: model!.baseUrl, models: [] });
    repos.settings.putMany({ defaultModelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }) });
    const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey(lens.key, lens.version)!.id, lensVersion: lens.version, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 3 }), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }) });
    repos.runs.update(run.id, { status: 'done' });

    const chapter = repos.chapters.list(bookId)[0]!;
    const text = repos.contents.getText(bookId)!;
    const candidates = repos.blocks.offsets(bookId).filter((item) => item.id > chapter.startBlock && item.id <= chapter.endBlock && blockTextOf(text, item).trim().length > 40);
    let located: ReturnType<typeof locateInBook>['located'] = null;
    for (const item of candidates) {
      located = locateInBook(repos, bookId, blockTextOf(text, item).trim().slice(0, 60), {}).located;
      if (located) break;
    }
    expect(located).toBeTruthy();
    const node = repos.nodes.insert({ runId: run.id, bookId, type: 'expectation', title: '怪事从酒客嘴里渗出', summary: '酒楼里的闲谈把水鬼的传闻带进来，读者想知道传闻是不是真的、会不会落到主角身上。', attrs: JSON.stringify({ readerWantsToKnow: '传闻是真是假', formedAt: '第 1 章', strength: 'medium' }) });
    repos.evidence.insert({ nodeId: node.id, ...located!, status: 'resolved' });
    const thread = repos.threads.ensure({ bookId, targetKind: 'node', targetId: node.id });
    repos.messages.insert({ threadId: thread.id, role: 'user', content: '为什么怪事要从酒客嘴里说出来，而不是让主角直接撞见？' });
    repos.messages.insert({ threadId: thread.id, role: 'ai', content: '闲谈让传闻先于事件出现：读者先听到「据说」，期待就建立在「会不会是真的」上；主角撞见时，这个期待才兑现。' });
    repos.messages.insert({ threadId: thread.id, role: 'user', content: '那如果主角本身就是知情人呢？' });
    const conclusion = repos.conclusions.insert({ bookId, threadId: thread.id, targetKind: 'node', targetId: node.id, bodyMd: '让传闻先于事件出现：先由旁人说出怪事，读者的期待就建立在「会不会是真的」上。', appliesWhen: '主角对怪事一无所知', notWhen: '主角本身就是知情人', review: 'confirmed', primary: true });

    for (const source of [{ kind: 'conclusion' as const, id: conclusion.id }, { kind: 'thread' as const, id: thread.id }]) {
      const started = Date.now();
      const { draftId } = suggestMethod(repos, source);
      await draftInFlight(draftId);
      const draft = getDraft(repos, draftId);
      console.log(`\n===== 方法建议 · ${source.kind} · ${model!.presetKey} · ${model!.modelId} · ${((Date.now() - started) / 1000).toFixed(1)} s · ${draft.status}${draft.error ? ` ${draft.error.code} ${draft.error.message}` : ''} =====\n${JSON.stringify(draft.payload, null, 2)}`);
      expect(draft.status).toBe('ready');
      expect(draft.payload!.claim).toBeTruthy();
      expect(draft.payload!.notWhen).toBeTruthy();
      for (const value of Object.values(draft.payload!)) expect(METHOD_FORBIDDEN_SYNTAX.test(value)).toBe(false);
    }
    expect(repos.db.prepare('SELECT COUNT(*) FROM method').pluck().get()).toBe(0);
  });
});
