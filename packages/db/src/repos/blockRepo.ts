import type { BlockDraft, BlockKind } from '@inkframe/core';
import { blockTextOf } from '@inkframe/core';
import type { Db } from '../driver';

export interface BlockRow {
  id: number;
  bookId: string;
  offset: number;
  length: number;
  kind: BlockKind;
}

interface RawBlockRow {
  id: number;
  book_id: string;
  offset: number;
  length: number;
  kind: BlockKind;
}

function toBlock(row: RawBlockRow): BlockRow {
  return {
    id: row.id,
    bookId: row.book_id,
    offset: row.offset,
    length: row.length,
    kind: row.kind,
  };
}

export class BlockRepo {
  constructor(private readonly db: Db) {}

  /** 显式指定第一批 id，调用方据此把解析阶段的 1..n 映射到库内 id。 */
  insertMany(bookId: string, blocks: BlockDraft[], text: string): number {
    const maxRow = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM block').get() as {
      maxId: number;
    };
    const baseId = maxRow.maxId + 1;

    const insertBlock = this.db.prepare(
      `INSERT INTO block (id, book_id, "offset", length, kind) VALUES (?, ?, ?, ?, ?)`,
    );
    const insertFts = this.db.prepare('INSERT INTO block_fts (rowid, text) VALUES (?, ?)');

    for (const block of blocks) {
      insertBlock.run(baseId + block.id - 1, bookId, block.offset, block.length, block.kind);
      insertFts.run(baseId + block.id - 1, blockTextOf(text, block));
    }
    return baseId;
  }

  ids(bookId: string): number[] {
    const rows = this.db
      .prepare('SELECT id FROM block WHERE book_id = ? ORDER BY id')
      .all(bookId) as Array<{ id: number }>;
    return rows.map((row) => row.id);
  }

  count(bookId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS n FROM block WHERE book_id = ?')
      .get(bookId) as { n: number };
    return row.n;
  }

  range(bookId: string, from: number, to: number, limit = 500): BlockRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, book_id, "offset", length, kind
         FROM block
         WHERE book_id = ? AND id >= ? AND id <= ?
         ORDER BY id
         LIMIT ?`,
      )
      .all(bookId, from, to, limit) as RawBlockRow[];
    return rows.map(toBlock);
  }

  atOffset(bookId: string, position: number): BlockRow | undefined {
    const row = this.db.prepare('SELECT id, book_id, "offset", length, kind FROM block WHERE book_id=? AND "offset"<=? ORDER BY "offset" DESC LIMIT 1').get(bookId, position) as RawBlockRow | undefined;
    return row && position < row.offset + row.length ? toBlock(row) : undefined;
  }

  byIds(ids: number[]): BlockRow[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.db
      .prepare(
        `SELECT id, book_id, "offset", length, kind FROM block WHERE id IN (${placeholders}) ORDER BY id`,
      )
      .all(...ids) as RawBlockRow[];
    return rows.map(toBlock);
  }

  offsets(bookId: string): Array<{ id: number; offset: number; length: number; kind: BlockKind }> {
    return this.db
      .prepare('SELECT id, "offset", length, kind FROM block WHERE book_id = ? ORDER BY id')
      .all(bookId) as Array<{ id: number; offset: number; length: number; kind: BlockKind }>;
  }

  deleteFts(range: { firstId: number; lastId: number }): void {
    this.db
      .prepare('DELETE FROM block_fts WHERE rowid BETWEEN ? AND ?')
      .run(range.firstId, range.lastId);
  }
}
