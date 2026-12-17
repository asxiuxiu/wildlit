import { CommitRequestSchema, ReadPositionUpdateSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, notFound } from '../http';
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

  router.get('/v1/books/:id/index', (request) => {
    const bookId = request.params.id!;
    if (!ctx.repos.books.get(bookId)) throw notFound('这本书已移除，请返回书库。');
    return ctx.repos.reflections.bookIndex(bookId);
  });

  router.post('/v1/books/commit', (request) => {
    const parsed = CommitRequestSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('导入参数不合法', parsed.error.issues);
    return commitInspection(ctx, parsed.data.token, parsed.data.chapters);
  });

  // ?everywhere=1：已同步的书同时从其他设备删除；否则只从这台电脑删除，云端保留
  router.delete('/v1/books/:id', (request) => {
    const id = request.params.id!;
    if (request.url.searchParams.get('everywhere') === '1' && ctx.sync) {
      if (!ctx.repos.books.get(id)) return removeBook(ctx, id);
      return ctx.sync.removeEverywhere(id);
    }
    return removeBook(ctx, id);
  });

  router.get('/v1/books/:id/read-position', (request) =>
    getReadPosition(ctx, request.params.id!),
  );

  router.put('/v1/books/:id/read-position', (request) => {
    const parsed = ReadPositionUpdateSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('阅读位置不合法', parsed.error.issues);
    return saveReadPosition(ctx, request.params.id!, parsed.data);
  });
}
