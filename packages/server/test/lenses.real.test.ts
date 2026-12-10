import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LensSpecSchema, type LensSpec } from '@inkframe/core';
import scenes from '../../core/src/lens/builtins/scenes.json';
import ask from '../../core/src/lens/builtins/ask.json';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { commitInspection, inspectFile } from '../src/services/library';
import { RUN_BUDGETS } from '@inkframe/shared';
import { runHarness } from '../src/agent/harness/run';
import { buildRunGraph } from '../src/services/graph';

/**
 * 真实模型跑测（@real-model）：章纲与场景、自由提问两个内置拆法。只断言可判定的结构事实（G13）：
 * 运行完成、类型齐全、按章计数不超上限、证据全部可定位；内容好坏由人看报告。
 */
const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const model = findDevModel(defaultDataDir());
const ready = existsSync(CORPUS) && model !== null;

async function runLens(dir: string, lens: LensSpec, chapters: { from: number; to: number }, question?: string) {
  const boot = bootstrap(dir);
  const repos = boot.ctx.repos;
  const inspected = inspectFile(boot.ctx, { path: CORPUS, charset: 'auto' });
  const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  repos.sources.insert({ id: 'dev', name: model!.label, protocol: model!.protocol, baseUrl: model!.baseUrl, models: [] });
  const scope = { bookId, chapterFrom: chapters.from, chapterTo: chapters.to };
  const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey(lens.key, lens.version)!.id, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }), ...(question ? { question } : {}) });
  const started = Date.now();
  await runHarness({
    repos, runId: run.id, bookId, bookTitle: '参考书', lens, scope,
    model: { sourceId: 'dev', modelId: model!.modelId },
    budget: RUN_BUDGETS.quick,
    provider: { baseUrl: model!.baseUrl, apiKey: model!.apiKey, protocol: model!.protocol },
    onScopeExpandRequest: async () => false,
  });
  const finished = repos.runs.get(run.id)!;
  const graph = buildRunGraph(repos, run.id)!;
  const evidence = Object.values(graph.evidence).flat();
  console.log(`\n[real-model] ${lens.name}：${JSON.stringify({ model: `${model!.presetKey} · ${model!.modelId}`, status: finished.status, stopReason: finished.stopReason, seconds: Math.round((Date.now() - started) / 1000), nodes: graph.nodes.length, edges: graph.edges.length, evidence: `${evidence.filter((item) => item.located).length}/${evidence.length}`, tokens: { in: finished.tokenIn, out: finished.tokenOut } })}`);
  for (const node of graph.nodes) console.log(`  · ${node.typeLabel}｜${node.title}\n    问：${node.typeQuestion ?? '—'}\n    attrs：${JSON.stringify(node.attrs)}`);
  return { boot, finished, graph, evidence };
}

describe.skipIf(!ready)(`真实模型 · 章纲与场景、自由提问（@real-model ${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, () => {
  const dirs: string[] = [];
  const closers: Array<() => void> = [];
  afterAll(() => {
    for (const close of closers) close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  const tempDir = (): string => { const dir = mkdtempSync(join(tmpdir(), 'inkframe-real-lens-')); dirs.push(dir); return dir; };

  it('章纲与场景 · 第 1–2 章：每章一张章纲，场景按章不超上限，证据全部可定位', async () => {
    const lens = LensSpecSchema.parse(scenes);
    const { boot, finished, graph, evidence } = await runLens(tempDir(), lens, { from: 1, to: 2 });
    closers.push(boot.close);
    expect(finished.status, finished.error ?? '').toBe('done');
    const outlines = graph.nodes.filter((node) => node.type === 'chapter_outline');
    const sceneNodes = graph.nodes.filter((node) => node.type === 'scene');
    expect(new Set(outlines.map((node) => node.attrs.chapter)).size, '章纲应按章各一张').toBe(outlines.length);
    expect(sceneNodes.length, '应至少拆出两场戏').toBeGreaterThanOrEqual(2);
    for (const chapter of [1, 2]) expect(sceneNodes.filter((node) => node.attrs.chapter === chapter).length).toBeLessThanOrEqual(7);
    expect(evidence.every((item) => item.located), '有证据无法在原文定位').toBe(true);
  });

  it('自由提问 · 第 1 章：回答读者的问题，检查器显示这个问题', async () => {
    const lens = LensSpecSchema.parse(ask);
    const question = '主角在第一章里是怎样让读者对他产生好奇的？';
    const { boot, finished, graph, evidence } = await runLens(tempDir(), lens, { from: 1, to: 1 }, question);
    closers.push(boot.close);
    expect(finished.status, finished.error ?? '').toBe('done');
    expect(graph.nodes.length).toBeGreaterThanOrEqual(2);
    expect(graph.nodes.every((node) => node.type === 'finding' && node.typeQuestion === question)).toBe(true);
    expect(evidence.every((item) => item.located), '有证据无法在原文定位').toBe(true);
  });
});
