import type { Db } from '../driver';

export interface ReadPosition {
  chapterOrdinal: number;
  blockId: number;
  offsetInBlock: number;
  updatedAt: string;
}

export class PositionRepo {
  constructor(private readonly db: Db) {}

  get(bookId: string): ReadPosition | undefined {
    const row = this.db
      .prepare(
        `SELECT chapter_ordinal, block_id, offset_in_block, updated_at
         FROM read_position WHERE book_id = ?`,
      )
      .get(bookId) as
      | {
          chapter_ordinal: number;
          block_id: number;
          offset_in_block: number;
          updated_at: string;
        }
      | undefined;
    if (!row) return undefined;
    return {
      chapterOrdinal: row.chapter_ordinal,
      blockId: row.block_id,
      offsetInBlock: row.offset_in_block,
      updatedAt: row.updated_at,
    };
  }

  put(bookId: string, position: Omit<ReadPosition, 'updatedAt'>, at: string): void {
    this.db
      .prepare(
        `INSERT INTO read_position (book_id, chapter_ordinal, block_id, offset_in_block, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(book_id) DO UPDATE SET
           chapter_ordinal = excluded.chapter_ordinal,
           block_id = excluded.block_id,
           offset_in_block = excluded.offset_in_block,
           updated_at = excluded.updated_at`,
      )
      .run(bookId, position.chapterOrdinal, position.blockId, position.offsetInBlock, at);
  }
}
