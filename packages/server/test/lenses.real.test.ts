import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { BUILTIN_LENSES, LensSpecSchema, type LensSpec } from '@inkframe/core';
import scenes from '../../core/src/lens/builtins/scenes.json';
import ask from '../../core/src/lens/builtins/ask.json';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { commitInspection, inspectFile } from '../src/services/library';
import { RUN_BUDGETS, RunDepthSchema, type RunSelection } from '@inkframe/shared';
import { runHarness } from '../src/agent/harness/run';
import { buildRunGraph } from '../src/services/graph';

/**
 * 真实模型跑测（@real-model）：文学细读、章纲与场景、自由提问。只断言可判定的结构事实（G12）：
 * 运行完成、类型齐全、按章计数不超上限、证据全部可定位；内容好坏由人看报告。
 */
const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const model = findDevModel(defaultDataDir());
const depth = RunDepthSchema.parse(process.env.INKFRAME_REAL_DEPTH ?? 'quick');
const ready = existsSync(CORPUS) && model !== null;

async function runLens(dir: string, lens: LensSpec, chapters: { from: number; to: number; selection?: RunSelection }, question?: string, path = CORPUS) {
  const boot = bootstrap(dir);
  const repos = boot.ctx.repos;
  const inspected = inspectFile(boot.ctx, { path, charset: 'auto' });
  const { bookId } = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: true });
  repos.sources.insert({ id: 'dev', name: model!.label, protocol: model!.protocol, baseUrl: model!.baseUrl, models: [] });
  const scope = { bookId, chapterFrom: chapters.from, chapterTo: chapters.to, ...(chapters.selection ? { selection: chapters.selection } : {}) };
  const run = repos.runs.insert({ bookId, depth, lensId: repos.lens.getByKey(lens.key, lens.version)!.id, lensVersion: lens.version, scope: JSON.stringify(scope), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }), ...(question ? { question } : {}) });
  const started = Date.now();
  await runHarness({
    repos, runId: run.id, bookId, bookTitle: '参考书', lens, scope,
    model: { sourceId: 'dev', modelId: model!.modelId },
    depth, budget: RUN_BUDGETS[depth],
    provider: { baseUrl: model!.baseUrl, apiKey: model!.apiKey, protocol: model!.protocol },
    onScopeExpandRequest: async () => false,
  });
  const finished = repos.runs.get(run.id)!;
  const graph = buildRunGraph(repos, run.id)!;
  const evidence = Object.values(graph.evidence).flat();
  console.log(`\n[real-model] ${lens.name}：${JSON.stringify({ depth, model: `${model!.presetKey} · ${model!.modelId}`, status: finished.status, stopReason: finished.stopReason, seconds: Math.round((Date.now() - started) / 1000), nodes: graph.nodes.length, edges: graph.edges.length, evidence: `${evidence.filter((item) => item.located).length}/${evidence.length}`, tokens: { in: finished.tokenIn, out: finished.tokenOut } })}`);
  for (const node of graph.nodes) console.log(`  · ${node.typeLabel}｜${node.title}\n    问：${node.typeQuestion ?? '—'}\n    attrs：${JSON.stringify(node.attrs)}`);
  return { boot, finished, graph, evidence };
}

it.skipIf(!model).each(['voice','motive','omission','exchange','payoff'])('短篇同段异读 · %s', async key => {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-real-story-'));
  const path = join(dir, '末班车.txt');
  writeFileSync(path, `父亲退休那天，母亲把他的白衬衫熨了两遍。他换上旧夹克，照常在五点一刻出了门。临走又退回来，把我搁在鞋柜上的两枚硬币拢进手心。
我跟到车站。站牌刚刷过漆，最底下一行的末班车时间改早了半个钟头。他站在那儿，用拇指抠着干透的白漆，直到几个提菜篮的人把他挤到我跟前。
“师傅，今天还去厂里吗？”卖报的女人问。
“今天我也得买票。”他说完哈哈地笑，又向后看了一眼。我在他后面，他把手挪开了。
车来了。年轻司机没等他投币就关了钱箱，喊了一声师傅。他仍把那两枚硬币摆在钱箱的盖上，一枚压着一枚。车一开，硬币滚到了座位底下。
第二天五点一刻，母亲照旧给他留着门。我把两枚硬币放在鞋柜上。等到天亮，那两枚硬币还在，都翻到了有数字的那一面。门却已经关上了。`, 'utf8');
  let close: (() => void) | undefined;
  try {
    const lens = BUILTIN_LENSES.find(item => item.key === key)!;
    const result = await runLens(dir, lens, { from: 1, to: 1 }, undefined, path);
    close = result.boot.close;
    expect(result.finished.status, result.finished.error ?? '').toBe('done');
    expect(result.graph.nodes.length).toBeGreaterThanOrEqual(lens.outputContract.minNodes);
    expect(result.graph.nodes.every(node => lens.nodeTypes.includes(node.type))).toBe(true);
    expect(result.graph.nodes.every(node => node.attrs.observation && node.attrs.alternative && node.attrs.inquiry)).toBe(true);
    expect(result.evidence.length).toBeGreaterThanOrEqual(result.graph.nodes.length);
    expect(result.evidence.every(item => item.located)).toBe(true);
  } finally {
    close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

describe.skipIf(!ready)(`真实模型 · 文学细读、章纲与场景、自由提问（@real-model ${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, () => {
  const dirs: string[] = [];
  const closers: Array<() => void> = [];
  afterAll(() => {
    for (const close of closers) close();
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });
  const tempDir = (): string => { const dir = mkdtempSync(join(tmpdir(), 'inkframe-real-lens-')); dirs.push(dir); return dir; };

  it('语料 · 词语、写法和证据，允许零条关系',async () => {
    const lens = BUILTIN_LENSES.find(item => item.key === 'atmosphere')!;
    const { boot, finished, graph, evidence } = await runLens(tempDir(),lens,{ from:1,to:1 });
    closers.push(boot.close);
    expect(finished.status).toBe('done');
    expect(graph.nodes.some(n => n.type === 'language_example' && n.attrs.term && n.attrs.context)).toBe(true);
    expect(graph.edges.every(e => lens.relationTypes.includes(e.type) && e.note?.trim())).toBe(true);
    expect(evidence.length).toBeGreaterThanOrEqual(graph.nodes.length);
    expect(evidence.every(item => item.located)).toBe(true);
  });

  it.each(['humanity', 'society', 'theme', 'voice'])('文学拆法 · %s', async key => {
    const lens = BUILTIN_LENSES.find(item => item.key === key)!;
    const { boot, finished, graph, evidence } = await runLens(tempDir(), lens, { from: 1, to: 1 });
    closers.push(boot.close);
    expect(finished.status, finished.error ?? '').toBe('done');
    for (const type of lens.nodeTypes) expect(graph.nodes.some(node => node.type === type && node.attrs.alternative && node.attrs.inquiry)).toBe(true);
    expect(evidence.length).toBeGreaterThanOrEqual(graph.nodes.length);
    expect(evidence.every(item => item.located)).toBe(true);
  });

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

  it.each([
    { question: '三会转是什么意思啊？', selection: { chapter: 1, paragraph: 34, quote: '三会传' } },
    { question: '主角在第一章里是怎样让读者对他产生好奇的？', selection: undefined },
  ])('自由提问 · 第 1 章 · $question', async ({ question, selection }) => {
    const lens = LensSpecSchema.parse(ask);
    const { boot, finished, graph, evidence } = await runLens(tempDir(), lens, { from: 1, to: 1, ...(selection ? { selection } : {}) }, question);
    closers.push(boot.close);
    expect(finished.status, finished.error ?? '').toBe('done');
    expect(graph.nodes).toHaveLength(1);
    expect(graph.edges).toHaveLength(0);
    expect(evidence.length).toBeGreaterThan(0);
    console.log('    回答：', graph.nodes[0]!.summary);
    expect(graph.nodes.every((node) => node.type === 'finding' && node.typeQuestion === question)).toBe(true);
    expect(evidence.every((item) => item.located), '有证据无法在原文定位').toBe(true);
  });
});
