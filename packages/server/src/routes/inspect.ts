import { InspectRequestSchema } from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest } from '../http';
import type { Router } from '../router';
import { inspectBlocks, inspectFile } from '../services/library';

function parseId(value: string | null, name: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw badRequest(`${name} 不是合法数字`);
  return Math.trunc(parsed);
}

export function registerInspectRoutes(router: Router, ctx: AppContext): void {
  router.post('/v1/books/inspect', (request) => {
    const parsed = InspectRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      throw badRequest('解析参数不合法', parsed.error.issues);
    }
    return inspectFile(ctx, parsed.data);
  });

  router.get('/v1/inspect/:token/blocks', (request) => {
    const from = parseId(request.url.searchParams.get('from'), 'from');
    const to = parseId(request.url.searchParams.get('to'), 'to');
    const limit = Math.min(200, Math.max(1, parseId(request.url.searchParams.get('limit') ?? '200', 'limit')));
    if (to < from) throw badRequest('to 不能小于 from');
    return { blocks: inspectBlocks(ctx, request.params.token!, from, to, limit) };
  });
}
