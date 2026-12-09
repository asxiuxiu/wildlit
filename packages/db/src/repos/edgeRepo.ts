import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface EdgeRow {
  id: string;
  runId: string;
  bookId: string;
  fromNode: string;
  toNode: string;
  type: string;
  note: string;
  origin: 'ai' | 'user';
  review: 'draft' | 'discussing' | 'needs_reread' | 'disputed' | 'confirmed';
  createdAt: string;
  /** 用户删除关系时记录，行保留以便回滚 */
  removedAt: string | null;
}

interface RawEdgeRow {
  id: string;
  run_id: string;
  book_id: string;
  from_node: string;
  to_node: string;
  type: string;
  note: string;
  origin: EdgeRow['origin'];
  review: EdgeRow['review'];
  created_at: string;
  removed_at: string | null;
}

function toEdge(row: RawEdgeRow): EdgeRow {
  return {
    id: row.id,
    runId: row.run_id,
    bookId: row.book_id,
    fromNode: row.from_node,
    toNode: row.to_node,
    type: row.type,
    note: row.note,
    origin: row.origin,
    review: row.review,
    createdAt: row.created_at,
    removedAt: row.removed_at ?? null,
  };
}

export class EdgeRepo {
  constructor(private readonly db: Db) {}

  insert(input: {
    runId: string;
    bookId: string;
    fromNode: string;
    toNode: string;
    type: string;
    note: string;
    origin?: EdgeRow['origin'];
    review?: EdgeRow['review'];
  }): EdgeRow {
    const id = `e_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO edge (id, run_id, book_id, from_node, to_node, type, note, origin, review, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.runId, input.bookId, input.fromNode, input.toNode, input.type, input.note, input.origin ?? 'ai', input.review ?? 'draft', now);
    return this.get(id)!;
  }

  remove(id: string): void {
    this.db.prepare('UPDATE edge SET removed_at = ? WHERE id = ? AND removed_at IS NULL').run(new Date().toISOString(), id);
  }

  restore(id: string, note?: string): void {
    if (note === undefined) this.db.prepare('UPDATE edge SET removed_at = NULL WHERE id = ?').run(id);
    else this.db.prepare('UPDATE edge SET removed_at = NULL, note = ? WHERE id = ?').run(note, id);
  }

  get(id: string): EdgeRow | undefined {
    const row = this.db.prepare('SELECT * FROM edge WHERE id = ?').get(id) as RawEdgeRow | undefined;
    return row ? toEdge(row) : undefined;
  }

  findDuplicate(fromNode: string, toNode: string, type: string): EdgeRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM edge WHERE from_node = ? AND to_node = ? AND type = ?')
      .get(fromNode, toNode, type) as RawEdgeRow | undefined;
    return row ? toEdge(row) : undefined;
  }

  /** 两个节点之间（任一方向、任一类型）已有的关系 */
  findBetween(a: string, b: string): EdgeRow | undefined {
    const row = this.db
      .prepare('SELECT * FROM edge WHERE ((from_node = ? AND to_node = ?) OR (from_node = ? AND to_node = ?)) AND removed_at IS NULL LIMIT 1')
      .get(a, b, b, a) as RawEdgeRow | undefined;
    return row ? toEdge(row) : undefined;
  }

  listByRun(runId: string): EdgeRow[] {
    const rows = this.db
      .prepare('SELECT * FROM edge WHERE run_id = ? AND removed_at IS NULL ORDER BY created_at')
      .all(runId) as RawEdgeRow[];
    return rows.map(toEdge);
  }

  listByBook(bookId: string): EdgeRow[] {
    const rows = this.db
      .prepare('SELECT * FROM edge WHERE book_id = ? AND removed_at IS NULL ORDER BY created_at')
      .all(bookId) as RawEdgeRow[];
    return rows.map(toEdge);
  }
}
