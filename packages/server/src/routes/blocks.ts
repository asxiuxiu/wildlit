import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { readBlocks } from '../services/library';

function parseId(value: string | null, name: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw badRequest(`${name} 不是合法数字`);
  return Math.trunc(parsed);
}

export function registerBlockRoutes(router: Router, ctx: AppContext): void {
  router.get('/v1/books/:id/blocks', (request) => {
    const from = parseId(request.url.searchParams.get('from') ?? '0', 'from');
    const to = parseId(request.url.searchParams.get('to') ?? String(Number.MAX_SAFE_INTEGER), 'to');
    const limit = Math.min(
      500,
      Math.max(1, parseId(request.url.searchParams.get('limit') ?? '500', 'limit')),
    );
    if (to < from) throw badRequest('to 不能小于 from');
    return readBlocks(ctx, request.params.id!, from, to, limit);
  });
}
