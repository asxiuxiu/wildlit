import type { Chapter, ChapterSource } from '@inkframe/core';
import type { Db } from '../driver';

export interface ChapterRow {
  id: string;
  bookId: string;
  ordinal: number;
  title: string;
  startBlock: number;
  endBlock: number;
  source: ChapterSource;
  confidence: number;
  volume: string;
}

interface RawChapterRow {
  id: string;
  book_id: string;
  ordinal: number;
  title: string;
  start_block: number;
  end_block: number;
  source: string;
  confidence: number;
  volume: string;
}

function toChapter(row: RawChapterRow): ChapterRow {
  return {
    id: row.id,
    bookId: row.book_id,
    ordinal: row.ordinal,
    title: row.title,
    startBlock: row.start_block,
    endBlock: row.end_block,
    source: row.source as ChapterSource,
    confidence: row.confidence,
    volume: row.volume,
  };
}

export class ChapterRepo {
  constructor(private readonly db: Db) {}

  insertMany(chapters: Chapter[]): void {
    const insert = this.db.prepare(
      `INSERT INTO chapter (id, book_id, ordinal, title, start_block, end_block, source, confidence, volume)
       VALUES (@id, @bookId, @ordinal, @title, @startBlock, @endBlock, @source, @confidence, @volume)`,
    );
    for (const chapter of chapters) {
      insert.run({
        id: chapter.id,
        bookId: chapter.bookId,
        ordinal: chapter.ordinal,
        title: chapter.title,
        startBlock: chapter.startBlock,
        endBlock: chapter.endBlock,
        source: chapter.source,
        confidence: chapter.confidence,
        volume: chapter.volume ?? '',
      });
    }
  }

  list(bookId: string): ChapterRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, book_id, ordinal, title, start_block, end_block, source, confidence, volume
         FROM chapter WHERE book_id = ? ORDER BY ordinal`,
      )
      .all(bookId) as RawChapterRow[];
    return rows.map(toChapter);
  }

  count(bookId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM chapter WHERE book_id = ?')
      .get(bookId) as { n: number };
    return row.n;
  }

  /** 重切：整体替换区间。必须在事务里调用。 */
  replaceAll(bookId: string, chapters: Chapter[]): void {
    this.db.prepare('DELETE FROM chapter WHERE book_id = ?').run(bookId);
    this.insertMany(chapters);
  }

  saveRevision(bookId: string, payload: unknown, reason: string, at: string): void {
    this.db
      .prepare(
        'INSERT INTO chapter_revision (id, book_id, payload, created_at) VALUES (?, ?, ?, ?)',
      )
      .run(
        `${bookId}:${at}:${Math.random().toString(36).slice(2, 8)}`,
        bookId,
        JSON.stringify({ reason, chapters: payload, at }),
        at,
      );
  }
}
