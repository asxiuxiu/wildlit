import type { RequestScopeExpandInput, RequestScopeExpandOutput } from '@inkframe/shared';
import type { ToolContext } from './context';

export async function requestScopeExpand(
  ctx: ToolContext,
  input: RequestScopeExpandInput,
): Promise<RequestScopeExpandOutput> {
  if (!ctx.onScopeExpand) {
    return {
      ok: false,
      reason: 'scope_expand_not_supported',
    };
  }

  const approved = await ctx.onScopeExpand(input.chapters);

  if (!approved) {
    return {
      ok: false,
      reason: 'denied',
    };
  }

  return {
    ok: true,
    allowedChapters: Array.from(ctx.allowedChapters).sort((a, b) => a - b),
  };
}
