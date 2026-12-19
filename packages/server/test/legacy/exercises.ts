import { CreateAttemptRequestSchema, CreateExerciseRequestSchema, ExerciseDraftQuerySchema, RewriteRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../../src/context';
import { badRequest } from '../../src/http';
import type { Router } from '../../src/router';
import { createAttempt, createExercise, exerciseDraft, getExercise, listExercises } from './practice';
import { closeExercise, listExerciseVersions, listRecovery, rewriteExercise } from './practiceVersions';

export function registerExerciseRoutes(router: Router, ctx: AppContext): void {
  // 默认练习定义：由镜头与节点类型推导，不调用模型（G7）
  router.get('/v1/exercises/draft', (request) => {
    const params = request.url.searchParams;
    const parsed = ExerciseDraftQuerySchema.safeParse({ sourceKind: params.get('sourceKind'), sourceId: params.get('sourceId'), ...(params.get('reflectionId') ? { reflectionId: params.get('reflectionId') } : {}), ...(params.get('nodeIds') ? { nodeIds: params.get('nodeIds') } : {}) });
    if (!parsed.success) throw badRequest('需要 sourceKind 与 sourceId', parsed.error.issues);
    return exerciseDraft(ctx.repos, parsed.data);
  });

  router.get('/v1/exercises', (request) => {
    const params = request.url.searchParams;
    return listExercises(ctx.repos, { status: params.get('status'), sourceKind: params.get('sourceKind'), sourceId: params.get('sourceId'), bookId: params.get('bookId') });
  });

  router.post('/v1/exercises', (request) => {
    const parsed = CreateExerciseRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('练习定义不合法', parsed.error.issues);
    return createExercise(ctx.repos, parsed.data);
  });

  router.get('/v1/exercises/:id', (request) => getExercise(ctx.repos, request.params.id!));

  router.post('/v1/exercises/:id/attempts', (request) => {
    const parsed = CreateAttemptRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) throw badRequest('作答请求不合法', parsed.error.issues);
    return createAttempt(ctx.repos, request.params.id!, parsed.data.content);
  });

  // 重写：新建一轮，内容由服务端从用户自己的版本复制
  router.post('/v1/exercises/:id/rewrite', (request) => {
    const parsed = RewriteRequestSchema.safeParse(request.body ?? {});
    if (!parsed.success) throw badRequest('重写请求不合法', parsed.error.issues);
    return rewriteExercise(ctx.repos, request.params.id!, parsed.data.fromVersionId);
  });

  router.post('/v1/exercises/:id/close', (request) => closeExercise(ctx.repos, request.params.id!));

  router.get('/v1/exercises/:id/versions', (request) => listExerciseVersions(ctx.repos, request.params.id!));

  // 启动时扫描未提交的自动保存
  router.get('/v1/practice/recovery', () => listRecovery(ctx.repos));
}
