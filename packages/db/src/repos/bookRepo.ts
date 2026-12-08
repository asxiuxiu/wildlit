import type { Charset } from '@inkframe/core';
import type { Db } from '../driver';

export interface BookRow {
  id: string;
  title: string;
  sourcePath: string | null;
  sourceSha256: string;
  charset: Charset;
  charCount: number;
  importedAt: string;
  chapterCount: number;
  blockCount: number;
}

interface RawBookRow {
  id: string;
  title: string;
  source_path: string | null;
  source_sha256: string;
  source_charset: string;
  char_count: number;
  imported_at: string;
  chapter_count: number;
  block_count: number;
}

function toBook(row: RawBookRow): BookRow {
  return {
    id: row.id,
    title: row.title,
    sourcePath: row.source_path,
    sourceSha256: row.source_sha256,
    charset: row.source_charset as Charset,
    charCount: row.char_count,
    importedAt: row.imported_at,
    chapterCount: row.chapter_count,
    blockCount: row.block_count,
  };
}

const SELECT_BOOK = `
  SELECT b.*,
         (SELECT COUNT(*) FROM chapter c WHERE c.book_id = b.id) AS chapter_count,
         (SELECT COUNT(*) FROM block bl WHERE bl.book_id = b.id) AS block_count
  FROM book b
`;

export class BookRepo {
  constructor(private readonly db: Db) {}

  insert(book: {
    id: string;
    title: string;
    sourcePath: string | null;
    sourceSha256: string;
    charset: Charset;
    charCount: number;
    importedAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO book (id, title, source_path, source_sha256, source_charset, char_count, imported_at)
         VALUES (@id, @title, @sourcePath, @sourceSha256, @charset, @charCount, @importedAt)`,
      )
      .run(book);
  }

  list(): BookRow[] {
    const rows = this.db
      .prepare(`${SELECT_BOOK} ORDER BY b.imported_at DESC`)
      .all() as RawBookRow[];
    return rows.map(toBook);
  }

  get(id: string): BookRow | undefined {
    const row = this.db.prepare(`${SELECT_BOOK} WHERE b.id = ?`).get(id) as
      | RawBookRow
      | undefined;
    return row ? toBook(row) : undefined;
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM book WHERE id = ?').run(id).changes > 0;
  }
}
