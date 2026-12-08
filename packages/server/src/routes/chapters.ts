import { ResliceRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { listChapters, resliceBook } from '../services/library';

export function registerChapterRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/books/:id/chapters', (request) => listChapters(ctx, request.params.id!));

  router.post('/v1/books/:id/reslice', (request) => {
    const parsed = ResliceRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('章节参数不合法', parsed.error.issues);
    return resliceBook(ctx, request.params.id!, parsed.data.chapters, parsed.data.reason);
  });
}
