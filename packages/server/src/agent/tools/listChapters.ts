import type { ListChaptersInput, ListChaptersOutput } from '@inkframe/shared';
import { blockTextOf } from '@inkframe/core';
import type { ToolContext } from './context';

export function listChapters(ctx: ToolContext, _input: ListChaptersInput): ListChaptersOutput {
  const chapters = ctx.repos.chapters.list(ctx.bookId);
  const text = ctx.repos.contents.getText(ctx.bookId);
  if (!text) throw new Error('正文缺失');

  const blocks = ctx.repos.blocks.offsets(ctx.bookId);
  const charCounts = new Map<number, number>();

  for (const chapter of chapters) {
    let count = 0;
    for (const block of blocks) {
      if (block.id < chapter.startBlock || block.id > chapter.endBlock) continue;
      if (block.kind !== 'paragraph') continue;
      const blockText = blockTextOf(text, block);
      count += blockText.replace(/\s/g, '').length;
    }
    charCounts.set(chapter.ordinal, count);
  }

  return {
    chapters: chapters.map((chapter) => ({
      ordinal: chapter.ordinal,
      title: chapter.title,
      chars: charCounts.get(chapter.ordinal) ?? 0,
      paragraphs: chapter.endBlock - chapter.startBlock + 1,
    })),
  };
}
