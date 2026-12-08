import type { Chapter } from '../domain/chapter';
import { DomainError } from '../errors';

export type CoverageProblemCode =
  | 'EMPTY'
  | 'ORDINAL'
  | 'GAP'
  | 'OVERLAP'
  | 'RANGE'
  | 'BOUNDS';

export interface CoverageProblem {
  code: CoverageProblemCode;
  ordinal?: number;
  message: string;
}

export interface CoverageInput {
  ordinal: number;
  startBlock: number;
  endBlock: number;
}

/**
 * 校验章节区间是否恰好铺满 block 全集：
 * 按 ordinal 严格递增，首章从最小 block 开始，末章到最大 block 结束，中间无空洞、无重叠。
 */
export function checkCoverage(
  chapters: CoverageInput[],
  blockIds: readonly number[],
): CoverageProblem[] {
  const problems: CoverageProblem[] = [];
  if (blocksEmpty(blockIds)) {
    problems.push({ code: 'EMPTY', message: '书中没有段落' });
    return problems;
  }
  if (chapters.length === 0) {
    problems.push({ code: 'EMPTY', message: '没有章节区间' });
    return problems;
  }

  const indexOfBlock = new Map<number, number>();
  for (let i = 0; i < blockIds.length; i += 1) indexOfBlock.set(blockIds[i]!, i);

  const ordered = [...chapters].sort((a, b) => a.ordinal - b.ordinal);
  let cursor = 0;

  for (let i = 0; i < ordered.length; i += 1) {
    const chapter = ordered[i]!;
    if (chapter.ordinal !== i + 1) {
      problems.push({
        code: 'ORDINAL',
        ordinal: chapter.ordinal,
        message: `序号不连续：第 ${i + 1} 位却是 ordinal=${chapter.ordinal}`,
      });
    }
    if (chapter.startBlock > chapter.endBlock) {
      problems.push({
        code: 'RANGE',
        ordinal: chapter.ordinal,
        message: `区间反向：${chapter.startBlock} > ${chapter.endBlock}`,
      });
      continue;
    }

    const startIndex = indexOfBlock.get(chapter.startBlock);
    const endIndex = indexOfBlock.get(chapter.endBlock);
    if (startIndex === undefined || endIndex === undefined) {
      problems.push({
        code: 'BOUNDS',
        ordinal: chapter.ordinal,
        message: `引用了不存在的段落 ${chapter.startBlock}-${chapter.endBlock}`,
      });
      continue;
    }

    if (startIndex > cursor) {
      problems.push({
        code: 'GAP',
        ordinal: chapter.ordinal,
        message: `第 ${chapter.ordinal} 章之前漏掉 ${startIndex - cursor} 个段落`,
      });
    } else if (startIndex < cursor) {
      problems.push({
        code: 'OVERLAP',
        ordinal: chapter.ordinal,
        message: `第 ${chapter.ordinal} 章与上一章重叠 ${cursor - startIndex} 个段落`,
      });
    }

    if (endIndex < startIndex) {
      problems.push({
        code: 'RANGE',
        ordinal: chapter.ordinal,
        message: `区间越界：${chapter.startBlock}-${chapter.endBlock}`,
      });
      continue;
    }

    cursor = Math.max(cursor, endIndex + 1);
  }

  if (cursor < blockIds.length) {
    problems.push({
      code: 'GAP',
      message: `末章之后漏掉 ${blockIds.length - cursor} 个段落`,
    });
  } else if (cursor > blockIds.length) {
    problems.push({
      code: 'BOUNDS',
      message: '章节区间超出正文范围',
    });
  }

  return problems;
}

function blocksEmpty(blockIds: readonly number[]): boolean {
  return blockIds.length === 0;
}

export function assertCoverage(
  chapters: CoverageInput[],
  blockIds: readonly number[],
): void {
  const problems = checkCoverage(chapters, blockIds);
  if (problems.length > 0) {
    throw new DomainError('CHAPTER_COVERAGE', problems.map((p) => p.message).join('；'), problems);
  }
}

/**
 * 不依赖 block 表的轻量校验：只验序号连续、区间首尾相接、方向正确。
 * 纯函数 reslice 用它做自检。
 */
export function assertContiguous(chapters: Chapter[]): void {
  if (chapters.length === 0) {
    throw new DomainError('CHAPTER_COVERAGE', '没有章节');
  }
  const ordered = [...chapters].sort((a, b) => a.ordinal - b.ordinal);
  for (let i = 0; i < ordered.length; i += 1) {
    const chapter = ordered[i]!;
    if (chapter.ordinal !== i + 1) {
      throw new DomainError('CHAPTER_COVERAGE', `序号不连续：${chapter.ordinal}`);
    }
    if (chapter.startBlock > chapter.endBlock) {
      throw new DomainError(
        'CHAPTER_COVERAGE',
        `第 ${chapter.ordinal} 章区间反向：${chapter.startBlock}-${chapter.endBlock}`,
      );
    }
    if (i > 0) {
      const prev = ordered[i - 1]!;
      if (chapter.startBlock !== prev.endBlock + 1) {
        throw new DomainError(
          'CHAPTER_COVERAGE',
          `第 ${chapter.ordinal} 章与上一章不相接：${prev.endBlock} → ${chapter.startBlock}`,
        );
      }
    }
  }
}
