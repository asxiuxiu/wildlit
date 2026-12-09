import { z } from 'zod';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import type { Router } from '../router';
import { RunScopeSchema, RunBudgetSchema, ModelRefSchema } from '@inkframe/shared';
import { startRun, pauseRun, resumeRun, cancelRun, decideRunScope, getRunSnapshot } from '../agent/harness/run';

const CreateRunRequestSchema = z.object({
  bookId: z.string(),
  lensKey: z.string(),
  lensVersion: z.number().int().positive(),
  scope: RunScopeSchema,
  model: ModelRefSchema,
  budget: RunBudgetSchema.optional(),
});

export function registerRunRoutes(router: Router, ctx: AppContext): void {
  router.post('/v1/runs', async (request) => {
    const parsed = CreateRunRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('运行参数不合法', parsed.error.issues);
    const input = parsed.data;

    const book = ctx.repos.books.get(input.bookId);
    if (!book) throw notFound('找不到这本书');

    const lens = ctx.repos.lens.getByKey(input.lensKey, input.lensVersion);
    if (!lens) throw notFound('找不到这个镜头');

    const source = ctx.repos.sources.get(input.model.sourceId);
    if (!source) throw badRequest('模型来源不存在');
    if (input.scope.bookId !== input.bookId) throw badRequest('运行范围与书籍不一致');

    try {
      return await startRun(ctx.repos, input);
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_SCOPE') throw badRequest('章节范围无效');
      throw error;
    }
  });

  router.get('/v1/runs/:id', (request) => {
    const runId = request.params.id!;
    const run = ctx.repos.runs.get(runId);
    if (!run) throw notFound('运行不存在');

    const nodes = ctx.repos.nodes.listByRun(runId);
    const edges = ctx.repos.edges.listByRun(runId);
    const toolCalls = ctx.repos.toolCalls.listByRun(runId);

    return {
      id: run.id,
      bookId: run.bookId,
      lensId: run.lensId,
      lensVersion: run.lensVersion,
      scope: JSON.parse(run.scope),
      modelRef: JSON.parse(run.modelRef),
      status: run.status,
      paused: run.paused,
      stopReason: run.stopReason,
      ...getRunSnapshot(ctx.repos, runId),
      tokenIn: run.tokenIn,
      tokenOut: run.tokenOut,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      error: run.error,
      nodes: nodes.map((node) => ({
        id: node.id,
        type: node.type,
        title: node.title,
        summary: node.summary,
        attrs: JSON.parse(node.attrs),
        status: node.status,
        incomplete: node.incomplete,
        createdAt: node.createdAt,
      })),
      edges: edges.map((edge) => ({
        id: edge.id,
        fromNode: edge.fromNode,
        toNode: edge.toNode,
        type: edge.type,
        note: edge.note,
        createdAt: edge.createdAt,
      })),
      toolCalls: toolCalls.map((call) => ({
        id: call.id,
        seq: call.seq,
        tool: call.tool,
        args: JSON.parse(call.args),
        result: call.result ? JSON.parse(call.result) : null,
        ok: call.ok,
        error: call.error,
        durationMs: call.durationMs,
        at: call.at,
      })),
    };
  });

  router.post('/v1/runs/:id/pause', (request) => {
    const runId = request.params.id!;
    const run = ctx.repos.runs.get(runId);
    if (!run) throw notFound('运行不存在');
    if (run.status !== 'running') throw badRequest('只能暂停正在运行的任务');

    pauseRun(ctx.repos, runId);
    return { ok: true };
  });

  router.post('/v1/runs/:id/resume', (request) => {
    const runId = request.params.id!;
    const run = ctx.repos.runs.get(runId);
    if (!run) throw notFound('运行不存在');
    if (run.status !== 'running') throw badRequest('只能继续正在运行的任务');

    resumeRun(ctx.repos, runId);
    return { ok: true };
  });

  router.post('/v1/runs/:id/cancel', (request) => {
    const runId = request.params.id!;
    const run = ctx.repos.runs.get(runId);
    if (!run) throw notFound('运行不存在');
    if (run.status !== 'running' && run.status !== 'awaiting_scope') {
      throw badRequest('只能取消正在运行的任务');
    }

    cancelRun(ctx.repos, runId);
    return { ok: true };
  });

  router.post('/v1/runs/:id/scope-decision', (request) => {
    const runId = request.params.id!;
    const parsed = z.object({ approved: z.boolean() }).safeParse(request.body);
    if (!parsed.success) throw badRequest('范围决定不合法');
    try {
      decideRunScope(ctx.repos, runId, parsed.data.approved);
    } catch (error) {
      if (error instanceof Error && (error.message === 'NO_SCOPE_REQUEST' || error.message === 'RUN_NOT_ACTIVE')) {
        throw badRequest('当前没有等待确认的范围申请');
      }
      throw error;
    }
    return { ok: true };
  });

  router.get('/v1/books/:id/runs', (request) => {
    const bookId = request.params.id!;
    const runs = ctx.repos.runs.listByBook(bookId);
    return runs.map((run) => ({
      id: run.id,
      lensId: run.lensId,
      lensVersion: run.lensVersion,
      status: run.status,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
    }));
  });
}
