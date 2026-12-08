import { CommitRequestSchema, ReadPositionUpdateSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import {
  commitInspection,
  getReadPosition,
  listBooks,
  removeBook,
  saveReadPosition,
} from '../services/library';

export function registerBookRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/books', () => listBooks(ctx));

  router.post('/v1/books/commit', (request) => {
    const parsed = CommitRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('导入参数不合法', parsed.error.issues);
    return commitInspection(ctx, parsed.data.token, parsed.data.chapters);
  });

  router.delete('/v1/books/:id', (request) => removeBook(ctx, request.params.id!));

  router.get('/v1/books/:id/read-position', (request) =>
    getReadPosition(ctx, request.params.id!),
  );

  router.put('/v1/books/:id/read-position', (request) => {
    const parsed = ReadPositionUpdateSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('阅读位置不合法', parsed.error.issues);
    return saveReadPosition(ctx, request.params.id!, parsed.data);
  });
}
