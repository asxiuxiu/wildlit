import { AddEdgeRequestSchema, AddEvidenceRequestSchema, PatchNodeRequestSchema, RemoveEvidenceRequestSchema, RevertRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { addEdge, addEvidence, listRevisions, patchNode, relocateEvidence, removeEdge, removeEvidence, restoreEvidence, revertRevision } from '../services/nodeEdit';

function parse<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: unknown } } }, body: unknown, message: string): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw badRequest(message, parsed.error.issues);
  return parsed.data;
}

/** 节点编辑（S4 §四）：全部是用户显式发起的写操作，每次写 node_revision */
export function registerNodeEditRoutes(router: Router, ctx: AppContext): void {
  router.patch('/v1/nodes/:id', (request) => {
    const patch = parse(PatchNodeRequestSchema, request.body, '卡片修改不合法');
    const header = request.req.headers['if-unmodified-since'];
    const node = patchNode(ctx.repos, request.params.id!, patch, Array.isArray(header) ? header[0] : header);
    return { node };
  });

  router.get('/v1/nodes/:id/revisions', (request) => listRevisions(ctx.repos, request.params.id!));

  router.post('/v1/nodes/:id/revert', (request) => {
    const { revisionId } = parse(RevertRequestSchema, request.body, '回滚参数不合法');
    return { node: revertRevision(ctx.repos, request.params.id!, revisionId) };
  });

  router.post('/v1/nodes/:id/evidence', (request) => addEvidence(ctx.repos, request.params.id!, parse(AddEvidenceRequestSchema, request.body, '证据不合法')));

  router.delete('/v1/nodes/:id/evidence/:evidenceId', (request) => {
    const { reason } = parse(RemoveEvidenceRequestSchema, request.body, '移除理由不合法');
    return { node: removeEvidence(ctx.repos, request.params.id!, request.params.evidenceId!, reason) };
  });

  router.post('/v1/nodes/:id/evidence/:evidenceId/restore', (request) => ({ node: restoreEvidence(ctx.repos, request.params.id!, request.params.evidenceId!) }));

  router.post('/v1/evidence/:evidenceId/relocate', (request) => relocateEvidence(ctx.repos, request.params.evidenceId!));

  router.post('/v1/nodes/:id/edges', (request) => ({ node: addEdge(ctx.repos, request.params.id!, parse(AddEdgeRequestSchema, request.body, '关系不合法')) }));

  router.delete('/v1/nodes/:id/edges/:edgeId', (request) => ({ node: removeEdge(ctx.repos, request.params.id!, request.params.edgeId!) }));
}
