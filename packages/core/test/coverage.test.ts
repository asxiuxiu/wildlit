import { describe, expect, it } from 'vitest';
import {
  assertContiguous,
  assertCoverage,
  buildBlocks,
  checkCoverage,
  chapterIdFor,
  DomainError,
  detectChapters,
  mergeChapters,
  renameChapter,
  splitChapter,
  type Chapter,
} from '../src';

function sampleChapters(text: string): { chapters: Chapter[]; blockIds: number[] } {
  const built = buildBlocks(text);
  const detected = detectChapters(built.blocks, built.text);
  const chapters = detected.chapters.map((chapter) => ({
    id: chapterIdFor('book-1', chapter.ordinal),
    bookId: 'book-1',
    ordinal: chapter.ordinal,
    title: chapter.title,
    startBlock: chapter.startBlock,
    endBlock: chapter.endBlock,
    source: 'detected' as const,
    confidence: chapter.confidence,
  }));
  return { chapters, blockIds: built.blocks.map((block) => block.id) };
}

const sampleText = ['第1章 一', '', '　　血。'.repeat(1), '', '第2章 二', '', '　　血。', '', '第3章 三', '', '　　血。'].join(
  '\n',
);

describe('coverage', () => {
  it('正常区间通过', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    expect(checkCoverage(chapters, blockIds)).toEqual([]);
    expect(() => assertCoverage(chapters, blockIds)).not.toThrow();
  });

  it('空洞被检出', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const broken = chapters.map((c, i) =>
      i === 1 ? { ...c, startBlock: c.startBlock + 1 } : c,
    );
    const problems = checkCoverage(broken, blockIds);
    expect(problems.some((p) => p.code === 'GAP' || p.code === 'OVERLAP')).toBe(true);
  });

  it('重叠被检出', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const broken = chapters.map((c, i) =>
      i === 1 ? { ...c, startBlock: c.startBlock - 1 } : c,
    );
    expect(checkCoverage(broken, blockIds).some((p) => p.code === 'OVERLAP')).toBe(true);
  });

  it('序号不连续被检出', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const broken = chapters.map((c, i) => (i === 1 ? { ...c, ordinal: 5 } : c));
    expect(checkCoverage(broken, blockIds).some((p) => p.code === 'ORDINAL')).toBe(true);
  });

  it('引用不存在的段落被检出', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const broken = chapters.map((c, i) => (i === 1 ? { ...c, endBlock: 999999 } : c));
    expect(checkCoverage(broken, blockIds).some((p) => p.code === 'BOUNDS')).toBe(true);
  });

  it('反向区间被检出', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const broken = chapters.map((c, i) =>
      i === 1 ? { ...c, startBlock: c.endBlock + 5 } : c,
    );
    expect(checkCoverage(broken, blockIds).some((p) => p.code === 'RANGE')).toBe(true);
  });

  it('空章节列表被检出', () => {
    const { blockIds } = sampleChapters(sampleText);
    expect(checkCoverage([], blockIds)[0]!.code).toBe('EMPTY');
  });

  it('assertCoverage 抛 DomainError', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const broken = chapters.slice(0, 2);
    expect(() => assertCoverage(broken, blockIds)).toThrow(DomainError);
  });
});

describe('reslice', () => {
  it('拆分后章节数 +1，区间连续，正文不变', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const first = chapters[0]!;
    const splitAt = first.startBlock + 2;
    const next = splitChapter(chapters, 1, splitAt);
    expect(next).toHaveLength(chapters.length + 1);
    expect(next[0]!.endBlock).toBe(splitAt - 1);
    expect(next[1]!.startBlock).toBe(splitAt);
    expect(next[1]!.title).toContain('（续）');
    expect(() => assertCoverage(next, blockIds)).not.toThrow();
    expect(next.map((c) => c.ordinal)).toEqual(next.map((_, i) => i + 1));
  });

  it('拆分点必须在章内', () => {
    const { chapters } = sampleChapters(sampleText);
    expect(() => splitChapter(chapters, 1, chapters[0]!.startBlock)).toThrow(DomainError);
    expect(() => splitChapter(chapters, 1, chapters[1]!.endBlock + 1)).toThrow(DomainError);
  });

  it('合并相邻两章取第一章标题', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const next = mergeChapters(chapters, 1, 2);
    expect(next).toHaveLength(chapters.length - 1);
    expect(next[0]!.title).toBe(chapters[0]!.title);
    expect(next[0]!.endBlock).toBe(chapters[1]!.endBlock);
    expect(() => assertCoverage(next, blockIds)).not.toThrow();
  });

  it('不能合并不相邻的章', () => {
    const { chapters } = sampleChapters(sampleText);
    expect(() => mergeChapters(chapters, 1, 3)).toThrow(DomainError);
  });

  it('重命名只改标题', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const next = renameChapter(chapters, 2, '  新标题  ');
    expect(next[1]!.title).toBe('新标题');
    expect(next[1]!.startBlock).toBe(chapters[1]!.startBlock);
    expect(next[1]!.endBlock).toBe(chapters[1]!.endBlock);
    expect(() => assertCoverage(next, blockIds)).not.toThrow();
  });

  it('重命名空标题被拒绝', () => {
    const { chapters } = sampleChapters(sampleText);
    expect(() => renameChapter(chapters, 1, '   ')).toThrow(DomainError);
  });

  it('拆分再合并恢复原状', () => {
    const { chapters, blockIds } = sampleChapters(sampleText);
    const original = chapters.map((c) => ({ ...c }));
    const split = splitChapter(chapters, 1, chapters[0]!.startBlock + 2);
    const merged = mergeChapters(split, 1, 2);
    expect(merged).toHaveLength(original.length);
    expect(merged.map((c) => [c.startBlock, c.endBlock])).toEqual(
      original.map((c) => [c.startBlock, c.endBlock]),
    );
    expect(merged[0]!.title).toBe(original[0]!.title);
    expect(() => assertCoverage(merged, blockIds)).not.toThrow();
  });

  it('assertContiguous 捕获空洞', () => {
    const { chapters } = sampleChapters(sampleText);
    const broken = chapters.map((c, i) =>
      i === 1 ? { ...c, startBlock: c.startBlock + 1 } : c,
    );
    expect(() => assertContiguous(broken)).toThrow(DomainError);
  });
});
