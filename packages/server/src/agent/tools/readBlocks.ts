import type { ReadBlocksInput, ReadBlocksOutput } from '@inkframe/shared';
import { blockTextOf } from '@inkframe/core';
import type { ToolContext } from './context';
import { toolError } from './context';

/** 一次按章读取时，没给 to 默认读多少段 */
const DEFAULT_SPAN = 100;

/**
 * 读原文。范围检查不放松：整章不在允许范围内直接拒绝（OUT_OF_SCOPE）；
 * 一次读取跨出允许范围时只返回范围内的部分并标 truncated，越界原文绝不返回。
 */
export function readBlocks(ctx: ToolContext, input: ReadBlocksInput): ReadBlocksOutput {
  const text = ctx.repos.contents.getText(ctx.bookId);
  if (!text) throw new Error('正文缺失');
  const chapters = ctx.repos.chapters.list(ctx.bookId);

  let from: number;
  let to: number;
  let chapterOrdinal: number;

  if ('chapter' in input) {
    const chapter = chapters.find((c) => c.ordinal === input.chapter);
    if (!chapter) throw toolError('CHAPTER_NOT_FOUND', `第 ${input.chapter} 章不存在，本书共 ${chapters.length} 章`);
    if (!ctx.allowedChapters.has(chapter.ordinal)) throw toolError('OUT_OF_SCOPE', `第 ${input.chapter} 章不在允许范围内，请先申请扩大范围`);
    const paragraphs = chapter.endBlock - chapter.startBlock + 1;
    const start = Math.max(1, input.from ?? 1);
    if (start > paragraphs) {
      throw toolError('INVALID_BLOCK_RANGE', `第 ${chapter.ordinal} 章共 ${paragraphs} 段，from/to 是章内段号（1–${paragraphs}），不是段落 id`);
    }
    const end = Math.min(paragraphs, Math.max(start, input.to ?? start + DEFAULT_SPAN - 1));
    from = chapter.startBlock + start - 1;
    to = chapter.startBlock + end - 1;
    chapterOrdinal = chapter.ordinal;
  } else {
    from = Math.min(input.blockFrom, input.blockTo);
    to = Math.max(input.blockFrom, input.blockTo);
    const chapter = chapters.find((c) => c.startBlock <= from && c.endBlock >= from);
    if (!chapter) throw toolError('INVALID_BLOCK_RANGE', `段落 ${from} 不属于本书。按章读取请用 { chapter, from, to }，from/to 为章内段号`);
    if (!ctx.allowedBlocks.has(from)) throw toolError('OUT_OF_SCOPE', `段落 ${from} 所在的第 ${chapter.ordinal} 章不在允许范围内，请先申请扩大范围`);
    chapterOrdinal = chapter.ordinal;
  }

  const blocks = ctx.repos.blocks.range(ctx.bookId, from, to, 500);
  const result: Array<{ id: number; chapter: number; text: string }> = [];
  let totalChars = 0;
  let truncated = blocks.length > 0 && blocks[blocks.length - 1]!.id < to;
  const maxChars = input.maxChars ?? 12000;
  let current = chapters.find((c) => c.ordinal === chapterOrdinal)!;

  for (const block of blocks) {
    if (!ctx.allowedBlocks.has(block.id)) {
      truncated = true;
      break;
    }
    const blockText = blockTextOf(text, block);
    if (result.length > 0 && totalChars + blockText.length > maxChars) {
      truncated = true;
      break;
    }
    if (block.id > current.endBlock) current = chapters.find((c) => c.startBlock <= block.id && c.endBlock >= block.id) ?? current;
    result.push({ id: block.id, chapter: current.ordinal, text: blockText });
    totalChars += blockText.length;
  }

  const first = result[0];
  const last = result.at(-1);
  const lastChapter = last ? chapters.find((c) => c.ordinal === last.chapter) : undefined;
  return {
    blocks: result,
    truncated,
    chars: totalChars,
    ...(first && last && lastChapter ? {
      chapter: lastChapter.ordinal,
      from: first.chapter === lastChapter.ordinal ? first.id - lastChapter.startBlock + 1 : 1,
      to: last.id - lastChapter.startBlock + 1,
      paragraphs: lastChapter.endBlock - lastChapter.startBlock + 1,
      ...(last.id < lastChapter.endBlock ? { nextFrom: last.id - lastChapter.startBlock + 2 } : {}),
    } : {}),
  };
}
