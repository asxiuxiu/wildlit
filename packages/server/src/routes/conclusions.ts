import { CreateConclusionRequestSchema, PatchConclusionRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
import type { Router } from '../router';
import { createConclusion, deleteConclusion, listConclusions, patchConclusion } from '../services/conclusions';

export function registerConclusionRoutes(router: Router, ctx: AppContext): void {
  router.post('/v1/threads/:id/conclusions', (request) => {
    const parsed = CreateConclusionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('结论不合法', parsed.error.issues);
    const conclusion = createConclusion(ctx.repos, request.params.id!, parsed.data);
    return { conclusionId: conclusion.id, conclusion };
  });

  router.get('/v1/nodes/:id/conclusions', (request) => {
    if (!ctx.repos.nodes.get(request.params.id!)) throw notFound('节点不存在');
    return listConclusions(ctx.repos, 'node', request.params.id!);
  });

  router.patch('/v1/conclusions/:id', (request) => {
    const parsed = PatchConclusionRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('结论修改不合法', parsed.error.issues);
    return patchConclusion(ctx.repos, request.params.id!, parsed.data);
  });

  // 软删除：行保留
  router.delete('/v1/conclusions/:id', (request) => deleteConclusion(ctx.repos, request.params.id!));
}
