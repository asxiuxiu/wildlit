import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LensSpecSchema } from '@inkframe/core';
import golden3 from '../../core/src/lens/builtins/golden3.json';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { commitInspection, inspectFile } from '../src/services/library';
import { DEFAULT_RUN_BUDGET, runHarness } from '../src/agent/harness/run';
import { buildRunGraph } from '../src/services/graph';

/**
 * 真实模型跑测（@real-model）：本机配了 dev key 与真实书时运行，否则跳过。
 * 只断言可判定的结构事实（G13）：运行完成、角度覆盖、同角度不重复、证据可定位、步数在预算内。
 * 分析判断对不对由人看报告，不在这里打分。
 */
const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const model = findDevModel(defaultDataDir());
const ready = existsSync(CORPUS) && model !== null;
const CHAPTERS = { from: Number(process.env.INKFRAME_REAL_FROM ?? 1), to: Number(process.env.INKFRAME_REAL_TO ?? 3) };

describe.skipIf(!ready)(`真实模型 · 黄金三章（@real-model ${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, () => {
  const dir = ready ? mkdtempSync(join(tmpdir(), 'inkframe-real-model-')) : '';
  let close: (() => void) | null = null;
  afterAll(() => {
    close?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it(`第 ${CHAPTERS.from}–${CHAPTERS.to} 章：完成、七个角度齐全、证据全部可定位`, async () => {
    const boot = bootstrap(dir);
    close = boot.close;
    const repos = boot.ctx.repos;
    const inspected = inspectFile(boot.ctx, { path: CORPUS, charset: 'auto' });
    const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
    const lens = LensSpecSchema.parse(golden3);
    repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
    repos.sources.insert({ id: 'dev', name: model!.label, protocol: model!.protocol, baseUrl: model!.baseUrl, models: [] });
    const scope = { bookId, chapterFrom: CHAPTERS.from, chapterTo: CHAPTERS.to };
    const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey(lens.key, lens.version)!.id, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }) });

    const started = Date.now();
    await runHarness({
      repos, runId: run.id, bookId, bookTitle: '极道天魔', lens, scope,
      model: { sourceId: 'dev', modelId: model!.modelId },
      budget: DEFAULT_RUN_BUDGET,
      provider: { baseUrl: model!.baseUrl, apiKey: model!.apiKey, protocol: model!.protocol },
      onScopeExpandRequest: async () => false,
    });
    const seconds = Math.round((Date.now() - started) / 1000);

    const finished = repos.runs.get(run.id)!;
    const calls = repos.toolCalls.listByRun(run.id);
    // 步数 = 模型轮次（预算口径），一轮里可以有多个工具调用
    const steps = repos.runEvents.listAfter(run.id, 0).filter((event) => event.t === 'step.start').length;
    const graph = buildRunGraph(repos, run.id)!;
    const byType = new Map<string, number>();
    for (const node of graph.nodes) {
      const key = node.type === 'chapter_hook' ? `chapter_hook:${String(node.attrs.chapter)}` : node.type;
      byType.set(key, (byType.get(key) ?? 0) + 1);
    }
    const evidence = Object.values(graph.evidence).flat();
    const failures = calls.filter((call) => !call.ok).map((call) => `${call.tool}: ${(call.error ?? '').slice(0, 80)}`);
    const report = {
      model: `${model!.presetKey} · ${model!.modelId}`,
      status: finished.status,
      stopReason: finished.stopReason,
      seconds,
      steps,
      toolCalls: calls.length,
      failed: failures.length,
      nodes: graph.nodes.length,
      edges: graph.edges.length,
      types: Object.fromEntries(byType),
      evidence: `${evidence.filter((item) => item.located).length}/${evidence.length}`,
      tokens: { in: finished.tokenIn, out: finished.tokenOut },
    };
    console.log(`\n[real-model] ${JSON.stringify(report, null, 2)}`);
    console.log('[real-model] 节点：');
    for (const node of graph.nodes) console.log(`  · ${node.typeLabel}｜${node.title}\n    ${node.summary}`);
    console.log('[real-model] 关系：');
    const titles = new Map(graph.nodes.map((node) => [node.id, node.title]));
    for (const edge of graph.edges) console.log(`  · ${titles.get(edge.from)} -${edge.typeLabel}→ ${titles.get(edge.to)}`);
    if (failures.length > 0) console.log(`[real-model] 失败的调用：\n  ${failures.join('\n  ')}`);

    expect(finished.status, finished.error ?? '').toBe('done');
    expect(finished.stopReason ?? '', '不应因预算耗尽停止').not.toMatch(/^budget/);
    for (const type of lens.nodeTypes) expect(graph.nodes.some((node) => node.type === type), `缺少角度 ${type}`).toBe(true);
    for (const [key, count] of byType) expect(count, `${key} 重复 ${count} 个`).toBeLessThanOrEqual(2);
    expect(evidence.every((item) => item.located), '有证据无法在原文定位').toBe(true);
    expect(steps, '模型轮次过多').toBeLessThanOrEqual(40);
  }, 15 * 60_000);
});
