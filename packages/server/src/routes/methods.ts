import { AddMethodLinkRequestSchema, CreateMethodRequestSchema, MethodSourceKindSchema, PatchMethodRequestSchema, SuggestMethodRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { HttpError, badRequest } from '../http';
import type { Router } from '../router';
import { addLink, createMethod, deleteMethod, dismissDraft, getDraft, getMethod, linkedMethods, listDrafts, listMethods, removeLink, sourcePreview, suggestMethod, updateMethod } from '../services/methods';

/** 缺必填项与字段格式问题都给出逐项说明，界面据此标出缺的字段 */
function parseFields<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ path: Array<string | number>; message: string }> } } }, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const syntax = parsed.error.issues.filter((issue) => issue.message.includes('脚本'));
  if (syntax.length > 0) throw new HttpError(400, 'BAD_REQUEST', '方法里不能包含标签、模板占位或脚本', { fields: syntax.map((issue) => issue.path[0]) });
  throw badRequest('方法内容不合法', parsed.error.issues);
}

export function registerMethodRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/methods', (request) => {
    const params = request.url.searchParams;
    return listMethods(ctx.repos, { q: params.get('q'), sourceKind: params.get('sourceKind'), bookId: params.get('bookId') });
  });

  // 方法编辑器的来源说明：纯读，不调用模型
  router.get('/v1/methods/source-preview', (request) => {
    const params = request.url.searchParams;
    const kind = MethodSourceKindSchema.safeParse(params.get('kind'));
    if (!kind.success) throw badRequest('来源类型不合法');
    return sourcePreview(ctx.repos, { kind: kind.data, ...(params.get('id') ? { id: params.get('id')! } : {}) });
  });

  router.get('/v1/methods/linked', (request) => {
    const params = request.url.searchParams;
    return linkedMethods(ctx.repos, params.get('kind') ?? '', params.get('refId') ?? '');
  });

  // 用户保存：唯一写 method 表的入口
  router.post('/v1/methods', (request) => createMethod(ctx.repos, parseFields(CreateMethodRequestSchema, request.body)));

  // AI 建议：只写 method_draft（METH-006）
  router.post('/v1/methods/suggest', (request) => {
    const parsed = SuggestMethodRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('来源不合法', parsed.error.issues);
    return suggestMethod(ctx.repos, parsed.data.source);
  });

  router.get('/v1/methods/:id', (request) => getMethod(ctx.repos, request.params.id!));

  router.put('/v1/methods/:id', (request) => updateMethod(ctx.repos, request.params.id!, parseFields(PatchMethodRequestSchema, request.body)));

  router.delete('/v1/methods/:id', (request) => deleteMethod(ctx.repos, request.params.id!));

  router.post('/v1/methods/:id/links', (request) => {
    const parsed = AddMethodLinkRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('关联不合法', parsed.error.issues);
    return addLink(ctx.repos, request.params.id!, parsed.data.kind, parsed.data.refId);
  });

  router.delete('/v1/methods/:id/links/:kind/:refId', (request) => removeLink(ctx.repos, request.params.id!, request.params.kind!, request.params.refId!));

  router.get('/v1/method-drafts', (request) => listDrafts(ctx.repos, { sourceKind: request.url.searchParams.get('sourceKind'), sourceId: request.url.searchParams.get('sourceId') }));

  router.get('/v1/method-drafts/:id', (request) => getDraft(ctx.repos, request.params.id!));

  router.delete('/v1/method-drafts/:id', (request) => dismissDraft(ctx.repos, request.params.id!));
}
