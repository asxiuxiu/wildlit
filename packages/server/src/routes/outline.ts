import { stableHash } from '@inkframe/core';
import { OutlineStageSchema, type BookOutline, type ChapterOutlineEntry, type ModelRef } from '@inkframe/shared';
import { z } from 'zod';
import { subscribeRunEvents } from '../agent/harness/events';
import { cancelRun, decideRunScope, startRun } from '../agent/harness/run';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import { streamChat } from '../providers/stream';
import type { Router } from '../router';
import { discussionModel } from '../services/discussion';
import { decryptApiKey } from '../secrets';

type Job = NonNullable<BookOutline['progress']>;
const BATCH = 5;

export function registerOutlineRoutes(router: Router, { repos }: AppContext): void {
  const jobs = new Map<string, Job>();
  const requireBook = (bookId: string): void => { if (!repos.books.get(bookId)) throw notFound('找不到这本书'); };
  const rangeSchema = z.object({ from: z.coerce.number().int().positive(), to: z.coerce.number().int().positive() });
  const stageInput = (bookId: string, from: number, to: number) => {
    requireBook(bookId);
    if (from > to || to - from >= 25) throw badRequest('一次阶段复盘最多涵盖 25 章。');
    const range = repos.outlines.list(bookId).filter((item) => item.ordinal >= from && item.ordinal <= to);
    const source = range.flatMap(({ ordinal, card }) => card ? [{ ordinal, title: card.title, id: card.id, role: card.role, beats: card.beats, endState: card.endState }] : []);
    return { source, hash: stableHash(JSON.stringify(source)) };
  };

  async function next(bookId: string, model: ModelRef, job: Job): Promise<void> {
    try {
      if (job.state !== 'running') { job.state = 'stopped'; return; }
      const entries = repos.outlines.list(bookId);
      const first = entries.findIndex((entry) => !entry.card);
      if (first === -1) { job.state = 'complete'; return; }
      const batch: ChapterOutlineEntry[] = [];
      for (const entry of entries.slice(first, first + BATCH)) {
        if (entry.card) break;
        batch.push(entry);
      }
      const chapterFrom = batch[0]!.ordinal;
      const chapterTo = batch.at(-1)!.ordinal;
      const started = await startRun(repos, { bookId, lensKey: 'outline', lensVersion: 1, scope: { bookId, chapterFrom, chapterTo }, model });
      job.runId = started.runId;
      const unsubscribe = subscribeRunEvents(started.runId, (event) => {
        if (event.t === 'run.end') {
          unsubscribe();
          setImmediate(() => {
            if (job.state !== 'running') { job.state = 'stopped'; return; }
            const missing = repos.outlines.list(bookId).some((entry) => entry.ordinal >= chapterFrom && entry.ordinal <= chapterTo && !entry.card);
            if (event.status !== 'done' || missing) {
              job.state = 'failed';
              job.message = event.error?.message ?? `第 ${chapterFrom}–${chapterTo} 章还有缺失章纲。继续时会从第一个缺口开始。`;
              return;
            }
            void next(bookId, model, job);
          });
        } else if (event.t === 'scope.request') {
          setImmediate(() => { if (repos.runs.get(started.runId)?.status === 'awaiting_scope') decideRunScope(repos, started.runId, false); });
        } else if (job.state === 'stopping') {
          cancelRun(repos, started.runId);
        }
      });
    } catch (error) {
      job.state = 'failed';
      job.message = error instanceof Error ? error.message : '章纲任务没有启动。';
    }
  }

  router.get('/v1/books/:id/outline', (request): BookOutline => {
    const id = request.params.id!;
    requireBook(id);
    return { entries: repos.outlines.list(id), progress: jobs.get(id) ?? null };
  });

  router.post('/v1/books/:id/outline', (request) => {
    const id = request.params.id!;
    requireBook(id);
    const current = jobs.get(id);
    if (current?.state === 'running' || current?.state === 'stopping') return current;
    if (!repos.lens.getByKey('outline', 1)) throw badRequest('请先加载内置拆法。');
    const model = discussionModel(repos, undefined);
    if (!model) throw badRequest('请先设置默认模型。');
    const job: Job = { state: 'running', runId: null };
    jobs.set(id, job);
    void next(id, model, job);
    return job;
  });

  router.post('/v1/books/:id/outline/stop', (request) => {
    const job = jobs.get(request.params.id!);
    if (!job || job.state !== 'running') throw badRequest('当前没有运行中的全书任务。');
    job.state = 'stopping';
    const run = job.runId ? repos.runs.get(job.runId) : undefined;
    if (run?.status === 'running' || run?.status === 'awaiting_scope') cancelRun(repos, run.id);
    return job;
  });

  router.get('/v1/books/:id/outline/stage', (request) => {
    const id = request.params.id!;
    const { from, to } = rangeSchema.parse(Object.fromEntries(request.url.searchParams));
    const input = stageInput(id, from, to);
    const saved = repos.outlines.stage(id, from, to);
    return saved ? { analysis: saved.analysis, stale: saved.sourceHash !== input.hash } : null;
  });

  router.post('/v1/books/:id/outline/stage', async (request) => {
    const id = request.params.id!;
    const { from, to } = rangeSchema.parse(request.body);
    const input = stageInput(id, from, to);
    if (input.source.length < 2) throw badRequest('至少需要两份章纲才能复盘这一段。');
    const model = discussionModel(repos, undefined);
    if (!model) throw badRequest('请先设置默认模型。');
    const source = repos.sources.get(model.sourceId)!;
    let text: string;
    try {
      text = (await streamChat({
        model: model.modelId, protocol: source.protocol, baseUrl: source.baseUrl, apiKey: await decryptApiKey(source.id), headers: source.headers,
        system: '你在复盘网文的局部剧情阶段。仅根据给出的章纲，找出目标和压力的变化、高潮前的蓄力、承诺的兑现与余波。章节缺失或证据不足时写进 openQuestions。只输出 JSON：title、summary、turningPoints（每条包含 kind、finding、chapters）、openQuestions。kind 只能是 推进、加压、高潮、兑现、余波。每个判断都要列出支撑它的章序号。',
        messages: [{ role: 'user', content: JSON.stringify({ from, to, coveredChapters: input.source }) }],
        maxTokens: 4500, signal: AbortSignal.timeout(90_000),
      }, () => undefined)).text;
    } catch (error) { throw badRequest(error instanceof Error ? error.message : '阶段复盘失败。'); }
    let parsed: unknown;
    try { parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
    catch { throw badRequest('模型没有返回可读取的阶段复盘。'); }
    const result = OutlineStageSchema.safeParse(parsed);
    const covered = new Set(input.source.map((entry) => entry.ordinal));
    if (!result.success || result.data.turningPoints.some((item) => item.chapters.some((chapter) => !covered.has(chapter)))) {
      throw badRequest('阶段复盘缺少有效的章节依据，请重试。');
    }
    if (stageInput(id, from, to).hash !== input.hash) throw badRequest('章纲在复盘过程中有改动，请重新发起。');
    repos.outlines.saveStage(id, from, to, input.hash, result.data);
    return { analysis: result.data, stale: false };
  });
}
