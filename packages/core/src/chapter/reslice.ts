import type { Chapter } from '../domain/chapter';
import { chapterIdFor } from '../domain/chapter';
import { DomainError } from '../errors';
import { assertContiguous } from './coverage';

function renumber(chapters: Chapter[]): Chapter[] {
  return chapters.map((chapter, index) => ({
    ...chapter,
    ordinal: index + 1,
    id: chapterIdFor(chapter.bookId, index + 1),
  }));
}

function sortByOrdinal(chapters: Chapter[]): Chapter[] {
  return [...chapters].sort((a, b) => a.ordinal - b.ordinal);
}

function indexOfOrdinal(chapters: Chapter[], ordinal: number): number {
  const index = chapters.findIndex((chapter) => chapter.ordinal === ordinal);
  if (index === -1) {
    throw new DomainError('INVALID_CHAPTERS', `没有第 ${ordinal} 章`);
  }
  return index;
}

/**
 * 在 atBlock 处把一章断成两章。atBlock 必须落在原章内部（不能等于 startBlock）。
 * 后一章标题加「（续）」，序号在函数内部重排。
 */
export function splitChapter(chapters: Chapter[], ordinal: number, atBlock: number): Chapter[] {
  const ordered = sortByOrdinal(chapters);
  const index = indexOfOrdinal(ordered, ordinal);
  const target = ordered[index]!;
  if (atBlock <= target.startBlock || atBlock > target.endBlock) {
    throw new DomainError(
      'INVALID_CHAPTERS',
      `拆分点 ${atBlock} 不在第 ${ordinal} 章区间 ${target.startBlock}-${target.endBlock} 内`,
    );
  }

  const head: Chapter = {
    ...target,
    endBlock: atBlock - 1,
    source: 'user',
    confidence: 1,
  };
  const tail: Chapter = {
    ...target,
    startBlock: atBlock,
    title: `${target.title}（续）`,
    source: 'user',
    confidence: 1,
  };

  const next = [...ordered.slice(0, index), head, tail, ...ordered.slice(index + 1)];
  const renumbered = renumber(next);
  assertContiguous(renumbered);
  return renumbered;
}

/** 合并相邻两章，标题取第一章。 */
export function mergeChapters(chapters: Chapter[], ordinalA: number, ordinalB: number): Chapter[] {
  const ordered = sortByOrdinal(chapters);
  const [firstOrdinal, secondOrdinal] =
    ordinalA < ordinalB ? [ordinalA, ordinalB] : [ordinalB, ordinalA];
  if (secondOrdinal !== firstOrdinal + 1) {
    throw new DomainError('INVALID_CHAPTERS', '只能合并相邻的两章');
  }
  const firstIndex = indexOfOrdinal(ordered, firstOrdinal);
  const first = ordered[firstIndex]!;
  const second = ordered[firstIndex + 1]!;

  const merged: Chapter = {
    ...first,
    endBlock: second.endBlock,
    source: 'merged',
    confidence: 1,
  };

  const next = [...ordered.slice(0, firstIndex), merged, ...ordered.slice(firstIndex + 2)];
  const renumbered = renumber(next);
  assertContiguous(renumbered);
  return renumbered;
}

export function renameChapter(chapters: Chapter[], ordinal: number, title: string): Chapter[] {
  const trimmed = title.trim();
  if (trimmed.length === 0) {
    throw new DomainError('INVALID_CHAPTERS', '标题不能为空');
  }
  if (trimmed.length > 80) {
    throw new DomainError('INVALID_CHAPTERS', '标题不能超过 80 字');
  }
  const ordered = sortByOrdinal(chapters);
  const index = indexOfOrdinal(ordered, ordinal);
  const next = ordered.map((chapter, i) =>
    i === index ? { ...chapter, title: trimmed, source: 'user' as const } : chapter,
  );
  assertContiguous(next);
  return next;
}
