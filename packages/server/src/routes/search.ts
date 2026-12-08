import type { AppContext } from '../context';
import type { Router } from '../router';
import { searchBook } from '../services/library';

export function registerSearchRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/books/:id/search', (request) => {
    const query = request.url.searchParams.get('q') ?? '';
    const limit = Number(request.url.searchParams.get('limit') ?? '20');
    return searchBook(ctx, request.params.id!, query, Number.isFinite(limit) ? limit : 20);
  });
}
