import { z } from 'zod';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import type { Router } from '../router';
import { RunScopeSchema, RunBudgetSchema, RunDepthSchema, ModelRefSchema, type DeleteRunResponse } from '@inkframe/shared';
import { startRun, pauseRun, resumeRun, cancelRun, decideRunScope, getRunSnapshot, isRunInProcess } from '../agent/harness/run';
import { subscribeRunEvents } from '../agent/harness/events';

const TERMINAL = new Set(['done', 'failed', 'cancelled']);

const CreateRunRequestSchema = z.object({
  bookId: z.string(),
  lensKey: z.string(),
  lensVersion: z.number().int().positive(),
  scope: RunScopeSchema,
  model: ModelRefSchema,
  depth: RunDepthSchema.optional(),
  budget: RunBudgetSchema.optional(),
  /** 自由提问镜头必填：读者用自己的话提的问题 */
  question: z.string().trim().min(2).max(300).optional(),
});

export function registerRunRoutes(router: Router, ctx: AppContext): void {
  /** 重新检查运行的目标节点（及其所在运行，便于界面回到原节点） */
  const targetOf = (nodeId: string | null): { nodeId: string; runId: string; title: string; type: string } | null => {
    const node = nodeId ? ctx.repos.nodes.get(nodeId) : undefined;
    return node ? { nodeId: node.id, runId: node.runId, title: node.title, type: node.type } : null;
  };
  router.post('/v1/runs', async (request) => {
    const parsed = CreateRunRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('运行参数不合法', parsed.error.issues);
    const input = parsed.data;

    const book = ctx.repos.books.get(input.bookId);
    if (!book) throw notFound('找不到这本书');

    const lens = ctx.repos.lens.getByKey(input.lensKey, input.lensVersion);
    if (!lens) throw notFound('找不到这种拆法');

    const source = ctx.repos.sources.get(input.model.sourceId);
    if (!source) throw badRequest('模型来源不存在');
    if (input.scope.bookId !== input.bookId) throw badRequest('运行范围与书籍不一致');

    try {
      return await startRun(ctx.repos, input);
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_SCOPE') throw badRequest('章节范围无效');
      if (error instanceof Error && error.message === 'QUESTION_REQUIRED') throw badRequest('自由提问需要先写下你的问题');
      throw error;
    }
  });

  router.delete('/v1/runs/:id', (request): DeleteRunResponse => {
    const runId = request.params.id!;
    const run = ctx.repos.runs.get(runId);
    if (!run) throw notFound('分析记录不存在');
    if (!TERMINAL.has(run.status) || isRunInProcess(runId)) {
      throw badRequest('分析尚未结束，请等分析结束或取消后再删除。');
    }
    ctx.repos.runs.remove(runId);
    return { runId };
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
      depth: run.depth,
      question: run.question,
      target: targetOf(run.targetNodeId),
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

  /**
   * RunEvent 流（SSE）。先回放 run_event 中 seq > after 的事件，再转发实时事件；
   * 收到 run.end 或运行已结束且回放完毕时关闭。
   */
  router.get('/v1/runs/:id/events', (request) => {
    const runId = request.params.id!;
    const run = ctx.repos.runs.get(runId);
    if (!run) throw notFound('运行不存在');
    const after = Number(request.url.searchParams.get('after') ?? '0');
    let last = Number.isFinite(after) && after > 0 ? Math.floor(after) : 0;
    const { res, req } = request;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(': connected\n\n');

    let closed = false;
    const buffered: Array<{ seq: number; payload: string; t: string }> = [];
    let replaying = true;
    const close = (): void => {
      if (closed) return;
      closed = true;
      unsubscribe();
      clearInterval(heartbeat);
      clearInterval(poller);
      res.end();
    };
    const write = (seq: number, t: string, payload: string): void => {
      if (closed || seq <= last) return;
      last = seq;
      res.write(`id: ${seq}\nevent: ${t}\ndata: ${payload}\n\n`);
      if (t === 'run.end') close();
    };
    const unsubscribe = subscribeRunEvents(runId, (event) => {
      const payload = JSON.stringify(event);
      if (replaying) buffered.push({ seq: event.seq, t: event.t, payload });
      else write(event.seq, event.t, payload);
    });
    const heartbeat = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 15_000);
    // 其他进程（如 CLI）驱动的运行没有本进程事件，改为轮询 run_event 续传
    const poller = setInterval(() => {
      if (closed || replaying || isRunInProcess(runId)) return;
      for (const row of ctx.repos.runEvents.listAfter(runId, last)) write(row.seq, row.t, row.payload);
      if (!closed && TERMINAL.has(ctx.repos.runs.get(runId)?.status ?? '')) close();
    }, 400);
    req.on('close', close);

    for (const row of ctx.repos.runEvents.listAfter(runId, last)) write(row.seq, row.t, row.payload);
    replaying = false;
    for (const item of buffered) write(item.seq, item.t, item.payload);
    if (!closed && TERMINAL.has(ctx.repos.runs.get(runId)?.status ?? '')) close();
    return undefined;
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
      scope: RunScopeSchema.parse(JSON.parse(run.scope)),
      depth: run.depth,
      question: run.question,
      target: targetOf(run.targetNodeId),
      status: run.status,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
    }));
  });
}
