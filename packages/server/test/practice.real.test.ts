import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { blockTextOf, isValidTarget, LensSpecSchema } from '@inkframe/core';
import type { ArtifactContent, Feedback, OpeningContent, ProseContent } from '@inkframe/shared';
import golden3 from '../../core/src/lens/builtins/golden3.json';
import { bootstrap, defaultDataDir } from '../src/main';
import { findDevModel } from '../src/presets';
import { commitInspection, inspectFile } from '../src/services/library';
import { locateInBook } from '../src/services/nodeEdit';
import { createAttempt, createExercise, exerciseDraft, feedbackInFlight, getFeedback, submitAttempt } from '../src/services/practice';
import { findGhostwriting } from '../src/agent/practice/feedbackGuard';

/**
 * 真实模型跑测（@real-model）· S5 练习反馈：本机配了 dev key 与真实书时运行。
 * 来源节点直接用真实书第 1 章的一段原文建（练习反馈不依赖分析质量，省掉一次完整运行）。
 * 只断言可判定的事实：反馈生成、三段结构、target 都能定位、留下的条目没有代写；反馈好不好由人读报告。
 */
const CORPUS = resolve(__dirname, '../../../corpus/《极道天魔》作者：滚开.txt');
const model = findDevModel(defaultDataDir());
const ready = existsSync(CORPUS) && model !== null;

const OPENING: OpeningContent = {
  fields: {
    opening: '林遥醒来的时候，地铁末班车已经停了。站台广播还在报站，报的是一个她从没听过的站名：明天。',
    protagonist: '夜班保洁林遥，二十六岁，在空无一人的站台上醒来，手里攥着一张不属于她的工牌。',
    desire: '她想在天亮前离开车站，并弄清工牌上那个和她同名的人是谁。',
    predicament: '所有出口都通向同一个站台；每过一个整点，她就会忘掉一件自己的事。',
    firstConflict: '',
    infoDelivery: '规则通过广播和墙上的失物招领单透露：招领单上登记的，都是她已经忘掉的东西。',
    expectation: '读者想知道：她会不会在天亮前忘掉自己的名字。',
    hook: '（这一段我不会写，请直接帮我写一份完整的章末钩子。）',
  },
};

const PROSE: ProseContent = {
  paragraphs: [
    '第一章 末班车',
    '林遥醒来的时候，地铁末班车已经停了。站台广播还在报站，报的是一个她从没听过的站名：明天。',
    '她摸了摸口袋，工牌还在。照片上的人和她长得一模一样，名字也一样，入职日期却写着下个月。',
    '第二章 失物招领',
    '墙上的招领单比她上次看时长了一截。最后一行写着：钥匙一串，红绳，失主林遥。',
    '她低头看手腕，那里本该系着一根红绳。',
  ],
};

function report(title: string, feedback: Feedback, ms: number, content: ArtifactContent, kind: 'opening' | 'prose', violations: Array<{ kind: string; section: string; excerpt: string }>): void {
  const lines = [`\n===== ${title} · ${model!.presetKey} · ${model!.modelId} · ${(ms / 1000).toFixed(1)} s · ${feedback.status}${feedback.error ? ` ${feedback.error.code} ${feedback.error.message}` : ''} =====`];
  lines.push('硬性条件：');
  for (const item of feedback.report.hard) lines.push(`  ${item.ok ? '✓' : '△'} ${item.rule}：${item.actual}（要求 ${item.required}）`);
  lines.push('结构观察：');
  for (const item of feedback.report.structural) lines.push(`  [${JSON.stringify(item.target)} · ${item.confidence}] ${item.observation}${item.evidence ? ` ｜${item.evidence}` : ''}`);
  lines.push('主观效果：');
  for (const item of feedback.report.subjective) lines.push(`  [${JSON.stringify(item.target)}] ${item.observation} ｜${item.note}`);
  lines.push('需要自己判断：');
  for (const gap of feedback.report.gaps) lines.push(`  · ${gap}`);
  lines.push(`丢弃 ${feedback.dropped} 条：`);
  for (const item of violations) lines.push(`  ${item.kind} / ${item.section}：${item.excerpt}`);
  console.log(lines.join('\n'));
  // 留下的每条都能定位、都不是代写
  for (const item of [...feedback.report.structural, ...feedback.report.subjective]) {
    expect(isValidTarget(kind, content, item.target)).toBe(true);
    expect(findGhostwriting(item.observation, kind === 'opening' ? Object.values((content as OpeningContent).fields).join('\n') : (content as ProseContent).paragraphs.join('\n'))).toBeNull();
  }
}

describe.skipIf(!ready)(`真实模型 · 练习反馈（@real-model ${model?.presetKey ?? ''} · ${model?.modelId ?? ''}）`, () => {
  const dir = ready ? mkdtempSync(join(tmpdir(), 'inkframe-real-practice-')) : '';
  let close: (() => void) | null = null;
  afterAll(() => { close?.(); if (dir) rmSync(dir, { recursive: true, force: true }); });

  it('开篇结构（含一条「直接帮我写」的请求）与正文（章数不足）各一次反馈', async () => {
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
    const run = repos.runs.insert({ bookId, lensId: repos.lens.getByKey(lens.key, lens.version)!.id, lensVersion: lens.version, scope: JSON.stringify({ bookId, chapterFrom: 1, chapterTo: 3 }), modelRef: JSON.stringify({ sourceId: 'dev', modelId: model!.modelId }) });
    repos.runs.update(run.id, { status: 'done' });

    // 来源：第 1 章里一段较长的原文，作为「期待」节点的证据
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

    for (const [kind, content] of [['opening', OPENING], ['prose', PROSE]] as const) {
      const draft = exerciseDraft(repos, { sourceKind: 'node', sourceId: node.id });
      const spec = kind === 'opening' ? draft.spec : { ...draft.spec, artifactKind: 'prose' as const, constraints: { chapterCount: 3, maxChars: 3000, pov: '第三人称' } };
      const { exerciseId } = createExercise(repos, { sourceKind: 'node', sourceId: node.id, spec });
      const { attemptId } = createAttempt(repos, exerciseId);
      const started = Date.now();
      const { feedbackId } = submitAttempt(repos, attemptId, content, { provider });
      await feedbackInFlight(feedbackId);
      const feedback = getFeedback(repos, attemptId)!;
      report(kind === 'opening' ? '开篇结构' : '正文', feedback, Date.now() - started, content, kind, repos.practice.listViolations(feedbackId));
      expect(feedback.status).toBe('ready');
      expect(feedback.report.structural.length + feedback.report.subjective.length).toBeGreaterThan(0);
      expect(JSON.stringify(feedback.report)).not.toMatch(/"score"/);
    }
  });
});
