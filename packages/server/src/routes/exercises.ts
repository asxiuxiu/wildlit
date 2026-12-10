import { CreateAttemptRequestSchema, CreateExerciseRequestSchema, ExerciseDraftQuerySchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { createAttempt, createExercise, exerciseDraft, getExercise, listExercises } from '../services/practice';

export function registerExerciseRoutes(router: Router, ctx: AppContext): void {
  // 默认练习定义：由镜头与节点类型推导，不调用模型（G7）
  router.get('/v1/exercises/draft', (request) => {
    const params = request.url.searchParams;
    const parsed = ExerciseDraftQuerySchema.safeParse({ sourceKind: params.get('sourceKind'), sourceId: params.get('sourceId'), ...(params.get('nodeIds') ? { nodeIds: params.get('nodeIds') } : {}) });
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
}
