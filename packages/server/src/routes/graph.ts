import { ViewStateSchema, type ViewStateResponse } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, HttpError, notFound } from '../http';
import type { Router } from '../router';
import { buildRunGraph } from '../services/graph';

const KEY_PATTERN = /^(tree|flow|table):(run:[^:]+|book:[^:]+:chapter:\d+)$/;

export function registerGraphRoutes(router: Router, ctx: AppContext): void {
  // 纯读：不触发任何 AI 调用（G7），不写节点（G6）
  router.get('/v1/runs/:id/graph', (request) => {
    const graph = buildRunGraph(ctx.repos, request.params.id!);
    if (!graph) throw notFound('运行不存在');
    return graph;
  });

  router.get('/v1/view-state/:key', (request): ViewStateResponse | null => {
    const key = request.params.key!;
    if (!KEY_PATTERN.test(key)) throw badRequest('视图状态键不合法');
    const row = ctx.repos.viewStates.get(key);
    if (!row) return null;
    return {
      key: row.key,
      positions: JSON.parse(row.positions) as ViewStateResponse['positions'],
      viewport: JSON.parse(row.viewport) as ViewStateResponse['viewport'],
      collapsed: JSON.parse(row.collapsed) as string[],
      filters: JSON.parse(row.filters) as Record<string, unknown>,
      updatedAt: row.updatedAt,
    };
  });

  router.put('/v1/view-state/:key', (request) => {
    const key = request.params.key!;
    if (!KEY_PATTERN.test(key)) throw badRequest('视图状态键不合法');
    const parsed = ViewStateSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('视图状态不合法', parsed.error.issues);
    const row = ctx.repos.viewStates.put({
      key,
      positions: JSON.stringify(parsed.data.positions),
      viewport: JSON.stringify(parsed.data.viewport),
      collapsed: JSON.stringify(parsed.data.collapsed),
      filters: JSON.stringify(parsed.data.filters),
    });
    return { ok: true, updatedAt: row.updatedAt };
  });

  // 重新定位在 S4 开放；本阶段只展示「待定位」与快照
  router.post('/v1/books/:id/evidence/:evidenceId/relocate', () => {
    throw new HttpError(405, 'NOT_YET_AVAILABLE', '重新定位将在 S4 开放，当前只显示快照');
  });
}
