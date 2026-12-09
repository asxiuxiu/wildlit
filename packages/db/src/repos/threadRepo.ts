import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export type ThreadTargetKind = 'node' | 'edge' | 'evidence' | 'exercise';

export interface ThreadRow {
  id: string;
  bookId: string;
  targetKind: ThreadTargetKind;
  targetId: string;
  createdAt: string;
  messageCount: number;
}

interface RawThreadRow {
  id: string;
  book_id: string;
  target_kind: ThreadTargetKind;
  target_id: string;
  created_at: string;
  message_count: number;
}

function toThread(row: RawThreadRow): ThreadRow {
  return { id: row.id, bookId: row.book_id, targetKind: row.target_kind, targetId: row.target_id, createdAt: row.created_at, messageCount: row.message_count };
}

const SELECT = 'SELECT t.*, (SELECT COUNT(*) FROM message m WHERE m.thread_id = t.id) AS message_count FROM thread t';

export class ThreadRepo {
  constructor(private readonly db: Db) {}

  /** 一个对象一条讨论线；已有就返回已有的 */
  ensure(input: { bookId: string; targetKind: ThreadTargetKind; targetId: string }): ThreadRow {
    const existing = this.listByTarget(input.targetKind, input.targetId)[0];
    if (existing) return existing;
    const id = `t_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    this.db.prepare('INSERT INTO thread (id, book_id, target_kind, target_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, input.bookId, input.targetKind, input.targetId, new Date().toISOString());
    return this.get(id)!;
  }

  get(id: string): ThreadRow | undefined {
    const row = this.db.prepare(`${SELECT} WHERE t.id = ?`).get(id) as RawThreadRow | undefined;
    return row ? toThread(row) : undefined;
  }

  listByTarget(targetKind: ThreadTargetKind, targetId: string): ThreadRow[] {
    const rows = this.db.prepare(`${SELECT} WHERE t.target_kind = ? AND t.target_id = ? ORDER BY t.created_at`).all(targetKind, targetId) as RawThreadRow[];
    return rows.map(toThread);
  }

  /** 每个对象的讨论消息数，用于图谱 */
  messageCounts(targetKind: ThreadTargetKind, targetIds: string[]): Map<string, number> {
    const result = new Map<string, number>();
    if (targetIds.length === 0) return result;
    const placeholders = targetIds.map(() => '?').join(',');
    const rows = this.db.prepare(
      `SELECT t.target_id AS id, COUNT(m.id) AS n FROM thread t LEFT JOIN message m ON m.thread_id = t.id
       WHERE t.target_kind = ? AND t.target_id IN (${placeholders}) GROUP BY t.target_id`,
    ).all(targetKind, ...targetIds) as Array<{ id: string; n: number }>;
    for (const row of rows) result.set(row.id, row.n);
    return result;
  }
}
