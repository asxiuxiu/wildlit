import type { SearchBookInput, SearchBookOutput } from '@inkframe/shared';
import type { ToolContext } from './context';

export function searchBook(ctx: ToolContext, input: SearchBookInput): SearchBookOutput {
  const limit = Math.min(input.limit ?? 10, 50);
  const hits = ctx.repos.search.search(ctx.bookId, input.query, limit);

  return {
    hits: hits.map((hit) => ({
      blockId: hit.blockId,
      chapter: hit.chapterOrdinal,
      excerpt: hit.excerpt,
      outOfScope: !ctx.allowedBlocks.has(hit.blockId),
    })),
  };
}
