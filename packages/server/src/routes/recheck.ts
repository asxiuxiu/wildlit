import { RecheckRequestSchema, RunScopeSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { HttpError, badRequest, notFound } from '../http';
import type { Router } from '../router';
import { startRun } from '../agent/harness/run';
import { discussionModel } from '../services/discussion';
import { ackFresh, lensOfNode } from '../services/nodeEdit';

/** 失效提示的两个动作：重新检查发起局部运行；确认仍有效只更新下层快照 */
export function registerRecheckRoutes(router: Router, ctx: AppContext): void {
  router.post('/v1/nodes/:id/ack-fresh', (request) => {
    const node = ackFresh(ctx.repos, request.params.id!);
    return { ok: true, node };
  });

  router.post('/v1/nodes/:id/recheck', async (request) => {
    const node = ctx.repos.nodes.get(request.params.id!);
    if (!node) throw notFound('卡片不存在');
    const parsed = RecheckRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('重新检查的范围不合法', parsed.error.issues);
    const { chapterFrom, chapterTo, depth } = parsed.data;
    const lens = lensOfNode(ctx.repos, node);
    if (chapterTo < chapterFrom || chapterTo - chapterFrom + 1 > lens.maxChapters) throw badRequest(`范围需要是连续的 1–${lens.maxChapters} 章`);
    const run = ctx.repos.runs.get(node.runId)!;
    const selection = run.question ? RunScopeSchema.safeParse(JSON.parse(run.scope)).data?.selection : undefined;
    const keepSelection = selection && selection.chapter >= chapterFrom && selection.chapter <= chapterTo;
    const model = discussionModel(ctx.repos, run.modelRef);
    if (!model) throw new HttpError(400, 'NO_MODEL', '还没有可用的模型，先到「设置 · 模型来源」配置默认模型');
    try {
      const started = await startRun(ctx.repos, {
        bookId: node.bookId, lensKey: lens.key, lensVersion: lens.version,
        scope: { bookId: node.bookId, chapterFrom, chapterTo, ...(keepSelection ? { selection } : {}) },
        model, depth: depth ?? 'quick', targetNodeId: node.id, question: run.question ?? undefined,
      });
      return { runId: started.runId };
    } catch (error) {
      if (error instanceof Error && error.message === 'INVALID_SCOPE') throw badRequest('章节范围无效');
      throw error;
    }
  });
}
