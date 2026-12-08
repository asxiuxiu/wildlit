import type { Db } from '../driver';

/**
 * 正文仓储：只有 INSERT，没有 update / delete 方法（S0-2）。
 * 数据库层还有 content_no_update 触发器兜底。
 */
export class ContentRepo {
  constructor(private readonly db: Db) {}

  insert(bookId: string, text: string): void {
    this.db.prepare('INSERT INTO content (book_id, text) VALUES (?, ?)').run(bookId, text);
  }

  getText(bookId: string): string | undefined {
    const row = this.db.prepare('SELECT text FROM content WHERE book_id = ?').get(bookId) as
      | { text: string }
      | undefined;
    return row?.text;
  }
}
