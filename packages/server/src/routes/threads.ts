import { CreateThreadRequestSchema, DiscussRequestSchema, ThreadTargetKindSchema, type DiscussEvent, type ThreadSummary } from '@inkframe/shared';
import type { ThreadRow } from '@inkframe/db';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import type { Router } from '../router';
import { discussNode, toThreadMessage } from '../services/discussion';

const toSummary = (row: ThreadRow): ThreadSummary => ({ id: row.id, bookId: row.bookId, targetKind: row.targetKind, targetId: row.targetId, createdAt: row.createdAt, messageCount: row.messageCount });

export function registerThreadRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/threads', (request) => {
    const kind = ThreadTargetKindSchema.safeParse(request.url.searchParams.get('targetKind'));
    const targetId = request.url.searchParams.get('targetId');
    if (!kind.success || !targetId) throw badRequest('需要 targetKind 与 targetId');
    return ctx.repos.threads.listByTarget(kind.data, targetId).map(toSummary);
  });

  router.post('/v1/threads', (request) => {
    const parsed = CreateThreadRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('讨论对象不合法', parsed.error.issues);
    if (parsed.data.targetKind !== 'node') throw badRequest('当前阶段只支持在卡片上讨论');
    const node = ctx.repos.nodes.get(parsed.data.targetId);
    if (!node) throw notFound('卡片不存在');
    return toSummary(ctx.repos.threads.ensure({ bookId: node.bookId, targetKind: 'node', targetId: node.id }));
  });

  router.get('/v1/threads/:id/messages', (request) => {
    if (!ctx.repos.threads.get(request.params.id!)) throw notFound('讨论不存在');
    return ctx.repos.messages.listByThread(request.params.id!).map(toThreadMessage);
  });

  /**
   * 讨论（SSE）：start → delta… → ref… → done，失败时 error。客户端断开即停止生成，已输出部分保留。
   * 这是 AI 的显式入口之一（ARCHITECTURE §六），只写 message 表。
   */
  router.post('/v1/nodes/:id/discuss', async (request) => {
    const nodeId = request.params.id!;
    if (!ctx.repos.nodes.get(nodeId)) throw notFound('卡片不存在');
    const parsed = DiscussRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('讨论内容不合法', parsed.error.issues);
    const { res } = request;
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    res.write(': connected\n\n');
    const emit = (event: DiscussEvent): void => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event.t}\ndata: ${JSON.stringify(event)}\n\n`);
    };
    try {
      await discussNode(ctx.repos, nodeId, parsed.data, { signal: controller.signal, emit });
    } catch (error) {
      emit({ t: 'error', code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) });
    }
    if (!res.writableEnded) res.end();
    return undefined;
  });
}
