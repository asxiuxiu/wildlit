import type { ReadBlocksInput, ReadBlocksOutput } from '@inkframe/shared';
import { blockTextOf } from '@inkframe/core';
import type { ToolContext } from './context';
import { toolError } from './context';

export function readBlocks(ctx: ToolContext, input: ReadBlocksInput): ReadBlocksOutput {
  const text = ctx.repos.contents.getText(ctx.bookId);
  if (!text) throw new Error('正文缺失');

  let from: number;
  let to: number;
  let chapterOrdinal: number;

  if ('chapter' in input) {
    const chapter = ctx.repos.chapters.list(ctx.bookId).find((c) => c.ordinal === input.chapter);
    if (!chapter) throw toolError('CHAPTER_NOT_FOUND', `第 ${input.chapter} 章不存在`);
    if (!ctx.allowedChapters.has(chapter.ordinal)) throw toolError('OUT_OF_SCOPE', `第 ${input.chapter} 章不在允许范围内，请先申请扩大范围`);
    from = chapter.startBlock + input.from - 1;
    to = Math.min(chapter.endBlock, chapter.startBlock + input.to - 1);
    if (input.from > chapter.endBlock - chapter.startBlock + 1) throw toolError('INVALID_BLOCK_RANGE', '起始段落超出本章范围');
    chapterOrdinal = chapter.ordinal;
  } else {
    from = input.blockFrom;
    to = input.blockTo;
    const chapter = ctx.repos.chapters.list(ctx.bookId).find((c) => c.startBlock <= from && c.endBlock >= from);
    chapterOrdinal = chapter?.ordinal ?? 0;
  }

  const blocks = ctx.repos.blocks.range(ctx.bookId, from, to, 500);
  const result: Array<{ id: number; chapter: number; text: string }> = [];
  let totalChars = 0;
  let truncated = false;
  const maxChars = input.maxChars ?? 12000;

  for (const block of blocks) {
    if (!ctx.allowedBlocks.has(block.id)) {
      throw toolError('OUT_OF_SCOPE', `Block ${block.id} 不在允许范围内，请先申请扩大范围`);
    }
    const blockText = blockTextOf(text, block);
    if (totalChars + blockText.length > maxChars) {
      truncated = true;
      break;
    }
    result.push({
      id: block.id,
      chapter: chapterOrdinal,
      text: blockText,
    });
    totalChars += blockText.length;
  }

  return {
    blocks: result,
    truncated,
    chars: totalChars,
  };
}
