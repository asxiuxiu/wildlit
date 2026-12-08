import type { BlockDraft } from '../domain/block';
import { blockTextOf } from '../domain/block';
import { DomainError } from '../errors';
import { matchHeading } from '../text/heading';

export interface ChapterDraft {
  ordinal: number;
  title: string;
  chars: number;
  confidence: number;
  reasons: string[];
  startBlock: number;
  endBlock: number;
  volume?: string;
}

export interface DetectWarning {
  code: 'NO_CHAPTERS' | 'DUPLICATE_TITLE' | 'SUSPICIOUS_HEADING';
  message: string;
}

export interface DetectResult {
  chapters: ChapterDraft[];
  warnings: DetectWarning[];
}

const LOW_CONFIDENCE = 0.7;
const MAX_CHAPTER_CHARS = 20000;
const MIN_CHAPTER_CHARS = 500;

function nonSpaceLength(text: string): number {
  let count = 0;
  for (const char of text) {
    if (!/\s/.test(char)) count += 1;
  }
  return count;
}

interface HeadingInfo {
  blockIndex: number;
  title: string;
  loose: boolean;
  kind: 'chapter' | 'volume' | 'special';
}

/**
 * 章节切分：标题行是边界，章节只是 block 区间。
 * 首章从全书第一个 block 开始（前言/简介归属首章），末章到最后一个 block。
 */
export function detectChapters(blocks: BlockDraft[], text: string): DetectResult {
  if (blocks.length === 0) {
    throw new DomainError('EMPTY_CONTENT', '正文为空');
  }

  const blockTexts = blocks.map((block) => blockTextOf(text, block));
  const headings: HeadingInfo[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    if (blocks[i]!.kind !== 'heading') continue;
    const match = matchHeading(blockTexts[i]!);
    if (!match) continue;
    headings.push({
      blockIndex: i,
      title: match.title,
      loose: match.loose,
      kind: match.kind,
    });
  }

  const chapterHeadings = headings.filter((h) => h.kind !== 'volume');
  const volumeHeadings = headings.filter((h) => h.kind === 'volume');

  if (chapterHeadings.length === 0) {
    const chapterChars = blocks.reduce(
      (sum, block, index) =>
        block.kind === 'paragraph' ? sum + nonSpaceLength(blockTexts[index]!) : sum,
      0,
    );
    return {
      chapters: [
        {
          ordinal: 1,
          title: '全文',
          chars: chapterChars,
          confidence: 0.5,
          reasons: ['没有识别到章节标题'],
          startBlock: blocks[0]!.id,
          endBlock: blocks[blocks.length - 1]!.id,
        },
      ],
      warnings: [
        {
          code: 'NO_CHAPTERS',
          message: '没有识别到章节，将整本作为一章导入',
        },
      ],
    };
  }

  const isVolumeBlock = (index: number): boolean =>
    volumeHeadings.some((heading) => heading.blockIndex === index);

  const chapters: ChapterDraft[] = [];
  const warnings: DetectWarning[] = [];
  let previousEnd = -1;
  let previousTitle = '';

  for (let i = 0; i < chapterHeadings.length; i += 1) {
    const heading = chapterHeadings[i]!;
    const nextHeading = chapterHeadings[i + 1];
    const start = i === 0 ? 0 : previousEnd + 1;
    let end = nextHeading ? nextHeading.blockIndex - 1 : blocks.length - 1;

    // 下一章标题前的卷标、空行归属下一章，避免章节末尾挂着「第一卷」
    const isLastChapter = nextHeading === undefined;
    while (!isLastChapter && end > start) {
      const at = blocks[end]!;
      if (at.kind === 'blank' || isVolumeBlock(end)) {
        end -= 1;
      } else {
        break;
      }
    }
    if (end < start) end = start;

    let chars = 0;
    for (let index = start; index <= end; index += 1) {
      if (blocks[index]!.kind !== 'paragraph') continue;
      chars += nonSpaceLength(blockTexts[index]!);
    }

    const reasons: string[] = [];
    let confidence = 1;
    const title = heading.title;
    if (title.trim() === '') {
      confidence -= 0.3;
      reasons.push('标题为空');
    }
    if (title.length > 40) {
      confidence -= 0.2;
      reasons.push('标题过长');
    }
    if (title === previousTitle) {
      confidence -= 0.3;
      reasons.push('与上一章同名');
      warnings.push({
        code: 'DUPLICATE_TITLE',
        message: `第 ${i + 1} 章与上一章同名：${title}`,
      });
    }
    if (chars === 0) {
      confidence -= 0.4;
      reasons.push('章节为空');
    } else if (chars < MIN_CHAPTER_CHARS) {
      confidence -= 0.3;
      reasons.push(`字数少于 ${MIN_CHAPTER_CHARS}`);
    }
    if (chars > MAX_CHAPTER_CHARS) {
      confidence -= 0.3;
      reasons.push(`字数超过 ${MAX_CHAPTER_CHARS}`);
    }
    if (heading.loose) {
      confidence -= 0.1;
      reasons.push('标题与编号之间没有分隔符');
    }

    let volume: string | undefined;
    for (const candidate of volumeHeadings) {
      if (candidate.blockIndex <= heading.blockIndex) volume = candidate.title;
      else break;
    }

    chapters.push({
      ordinal: i + 1,
      title,
      chars,
      confidence: Math.max(0.05, Math.round(confidence * 100) / 100),
      reasons,
      startBlock: blocks[start]!.id,
      endBlock: blocks[end]!.id,
      ...(volume ? { volume } : {}),
    });

    previousTitle = title;
    previousEnd = end;
  }

  return { chapters, warnings };
}

export function isLowConfidence(chapter: { confidence: number }): boolean {
  return chapter.confidence < LOW_CONFIDENCE;
}
