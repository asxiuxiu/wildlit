import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { assembleDiscussionContext, blockTextOf, LensSpecSchema } from '@inkframe/core';
import { QUICK_PROMPTS, RUN_BUDGETS, type DiscussEvent, type DiscussRequest } from '@inkframe/shared';
import golden3 from '../../core/src/lens/builtins/golden3.json';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { commitInspection, inspectFile } from '../src/services/library';
import { runHarness } from '../src/agent/harness/run';
import { buildRunGraph } from '../src/services/graph';
import { contextInputFor, discussNode } from '../src/services/discussion';

/**
 * 真实模型跑测（@real-model）· S4 讨论与重新检查：本机配了 dev key 与真实书时运行。
 * 只断言可判定的事实：回复完成、引文标记被逐个定位或降级、讨论不改节点；回答好不好由人读报告。
 */
const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const model = findDevModel(defaultDataDir());
const ready = existsSync(CORPUS) && model !== null;

describe.skipIf(!ready)(`真实模型 · 讨论与重新检查（@real-model ${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, () => {
  const dir = ready ? mkdtempSync(join(tmpdir(), 'inkframe-real-discuss-')) : '';
  let close: (() => void) | null = null;
  afterAll(() => { close?.(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('第 1–3 章：围绕节点讨论三轮，再对一个节点重新检查', async () => {
    const boot = bootstrap(dir);
    close = boot.close;
    const repos = boot.ctx.repos;
    const inspected = inspectFile(boot.ctx, { path: CORPUS, charset: 'auto' });
    const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
    const lens = LensSpecSchema.parse(golden3);
    repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
    repos.sources.insert({ id: 'dev', name: model!.label, protocol: model!.protocol, baseUrl: model!.baseUrl, models: [] });
    repos.settings.putMany({ defaultModelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }) });
    const provider = { baseUrl: model!.baseUrl, apiKey: model!.apiKey, protocol: model!.protocol };
    const scope = { bookId, chapterFrom: 1, chapterTo: 3 };
    const lensId = repos.lens.getByKey(lens.key, lens.version)!.id;
    const run = repos.runs.insert({ bookId, lensId, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }) });
    await runHarness({ repos, runId: run.id, bookId, bookTitle: '极道天魔', lens, scope, model: { sourceId: 'dev', modelId: model!.modelId }, budget: RUN_BUDGETS.quick, provider });
    expect(repos.runs.get(run.id)!.status).toBe('done');
    const graph = buildRunGraph(repos, run.id)!;
    const opening = graph.nodes.find((node) => node.type === 'opening_mode')!;
    const expectation = graph.nodes.find((node) => node.type === 'expectation')!;
    const snapshot = () => JSON.stringify(repos.db.prepare('SELECT id, type, title, summary, attrs, review FROM node ORDER BY id').all());
    const before = snapshot();

    // 补一段原文：期待节点证据所在章的另一段（真实原文，用户「补证据」的典型做法）
    const text = repos.contents.getText(bookId)!;
    const anchor = graph.evidence[expectation.id]!.find((item) => item.anchor)!.anchor!;
    const near = repos.blocks.offsets(bookId).find((block) => block.id === anchor.blockId + 2)!;
    const pasted = blockTextOf(text, near).slice(0, 120);

    const rounds: Array<{ node: typeof opening; body: DiscussRequest; label: string }> = [
      { node: opening, label: '问判断依据', body: { message: QUICK_PROMPTS.basis.prefill, quick: 'basis' } },
      { node: opening, label: '提出异议', body: { message: '我不同意。我觉得开篇真正抓人的不是你说的这一点，而是主角当时的处境本身。你能用原文说服我吗？' } },
      { node: expectation, label: '指出证据不足并补原文', body: { message: `${QUICK_PROMPTS.insufficient.prefill}${pasted}`, quick: 'insufficient' } },
    ];
    const report: unknown[] = [];
    for (const round of rounds) {
      const events: DiscussEvent[] = [];
      const started = Date.now();
      await discussNode(repos, round.node.id, round.body, { signal: new AbortController().signal, emit: (event) => events.push(event), provider });
      const done = events.find((event) => event.t === 'done');
      const error = events.find((event) => event.t === 'error');
      const thread = repos.threads.listByTarget('node', round.node.id)[0]!;
      const history = repos.messages.listByThread(thread.id);
      const context = assembleDiscussionContext(contextInputFor(repos, round.node.id, history.filter((message) => message.role === 'user').slice(-1)));
      if (done?.t !== 'done') throw new Error(`没有完成：${error?.t === 'error' ? `${error.code} ${error.message}` : '无'}`);
      const refs = done.message.refs;
      report.push({ round: round.label, node: round.node.title, seconds: Math.round((Date.now() - started) / 100) / 10, chars: done.message.content.length, refs: `${refs.filter((ref) => ref.located).length}/${refs.length}`, evidenceRefs: refs.filter((ref) => ref.evidenceId).length, contextChars: context.stats.chars });
      console.log(`\n[real-discuss] ${round.label}｜${round.node.typeLabel}「${round.node.title}」\n  你：${round.body.message}\n  AI：${done.message.content}\n  引用：${refs.map((ref) => `${ref.located ? `第${ref.anchor!.chapterOrdinal}章§${ref.anchor!.paragraph}` : '未定位'}「${ref.quote.slice(0, 24)}」`).join('；') || '无'}`);
      expect(done.message.content.trim().length).toBeGreaterThan(20);
    }
    console.log(`\n[real-discuss] ${JSON.stringify(report, null, 2)}`);
    expect(snapshot(), '讨论改了节点').toBe(before);
    expect(repos.conclusions.listActive('node', opening.id)).toHaveLength(0);

    // 重新检查开篇方式节点：只回答这一个角度
    const recheck = repos.runs.insert({ bookId, lensId, lensVersion: lens.version, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 1 }), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }), targetNodeId: opening.id });
    const started = Date.now();
    await runHarness({ repos, runId: recheck.id, bookId, bookTitle: '极道天魔', lens, scope: { bookId, chapterFrom: 1, chapterTo: 1 }, model: { sourceId: 'dev', modelId: model!.modelId }, budget: RUN_BUDGETS.quick, provider });
    const finished = repos.runs.get(recheck.id)!;
    const rechecked = buildRunGraph(repos, recheck.id)!;
    const steps = repos.runEvents.listAfter(recheck.id, 0).filter((event) => event.t === 'step.start').length;
    console.log(`\n[real-recheck] ${JSON.stringify({ status: finished.status, seconds: Math.round((Date.now() - started) / 1000), steps, nodes: rechecked.nodes.map((node) => node.type), tokens: { in: finished.tokenIn, out: finished.tokenOut } })}`);
    console.log(`  旧：${opening.title}\n    ${opening.summary}`);
    for (const node of rechecked.nodes) console.log(`  新：${node.title}\n    ${node.summary}`);
    expect(finished.status, finished.error ?? '').toBe('done');
    expect(rechecked.nodes.every((node) => node.type === 'opening_mode')).toBe(true);
    expect(repos.nodes.get(opening.id), '旧节点被改动').toMatchObject({ title: opening.title, summary: opening.summary });
  }, 20 * 60_000);
});
