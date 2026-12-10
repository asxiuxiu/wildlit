import { AutosaveRequestSchema, CompareRefSchema, CreateArtifactRequestSchema, FreezeAttemptRequestSchema, ReviewRequestSchema, SubmitAttemptRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { autosaveAttempt, createArtifact, getAttempt, getFeedback, retryFeedback, submitAttempt } from '../services/practice';
import { compareVersions, discardAutosave, freezeAttempt, getVersionDetail, listAttemptVersions, reopenAttempt, writeReview } from '../services/practiceVersions';

export function registerAttemptRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/attempts/:id', (request) => getAttempt(ctx.repos, request.params.id!));

  // 防预填：只接受空白产物（S5 §2.3）
  router.post('/v1/attempts/:id/artifacts', (request) => {
    const parsed = CreateArtifactRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('产物不合法', parsed.error.issues);
    return createArtifact(ctx.repos, request.params.id!, parsed.data.kind, parsed.data.content);
  });

  router.post('/v1/attempts/:id/autosave', (request) => {
    const parsed = AutosaveRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('自动保存内容不合法', parsed.error.issues);
    return autosaveAttempt(ctx.repos, request.params.id!, parsed.data.content);
  });

  // 提交是 AI 的显式入口之一：机器校验同步完成，模型反馈后台生成
  router.post('/v1/attempts/:id/submit', (request) => {
    const parsed = SubmitAttemptRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) throw badRequest('提交内容不合法', parsed.error.issues);
    return submitAttempt(ctx.repos, request.params.id!, parsed.data.content);
  });

  router.get('/v1/attempts/:id/feedback', (request) => getFeedback(ctx.repos, request.params.id!, request.url.searchParams.get('versionId')));

  router.post('/v1/attempts/:id/feedback/retry', (request) => retryFeedback(ctx.repos, request.params.id!));

  router.delete('/v1/attempts/:id/autosave', (request) => discardAutosave(ctx.repos, request.params.id!));

  router.post('/v1/attempts/:id/reopen', (request) => reopenAttempt(ctx.repos, request.params.id!));

  router.post('/v1/attempts/:id/freeze', (request) => {
    const parsed = FreezeAttemptRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) throw badRequest('冻结请求不合法', parsed.error.issues);
    return freezeAttempt(ctx.repos, request.params.id!, parsed.data.content);
  });

  router.put('/v1/attempts/:id/review', (request) => {
    const parsed = ReviewRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('复盘不合法', parsed.error.issues);
    return writeReview(ctx.repos, request.params.id!, parsed.data.body);
  });

  router.get('/v1/attempts/:id/versions', (request) => listAttemptVersions(ctx.repos, request.params.id!));

  router.get('/v1/versions/:id', (request) => getVersionDetail(ctx.repos, request.params.id!));

  // 比较：:id 与 against 都可以是版本 id 或 `attempt:<id>`（这一轮当前的内容）
  router.get('/v1/versions/:id/diff', (request) => {
    const against = CompareRefSchema.safeParse(request.url.searchParams.get('against'));
    if (!against.success) throw badRequest('需要 against');
    return compareVersions(ctx.repos, request.params.id!, against.data);
  });
}
