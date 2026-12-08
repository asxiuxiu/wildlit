export type ChapterSource = 'detected' | 'user' | 'merged';

/**
 * 章节只是 block 区间（含端点）。正文永远不挂在 chapter 上。
 */
export interface Chapter {
  id: string;
  bookId: string;
  ordinal: number;
  title: string;
  startBlock: number;
  endBlock: number;
  source: ChapterSource;
  confidence: number;
  volume?: string;
}

/** 章 id 由 (bookId, ordinal) 决定；重切时整体重编，不承载外部引用。 */
export function chapterIdFor(bookId: string, ordinal: number): string {
  return `${bookId}:${ordinal}`;
}
