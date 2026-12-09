import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export type NodeStatus = 'ai_draft' | 'user_confirmed' | 'needs_reread' | 'disputed' | 'stale';
export type NodeOrigin = 'ai' | 'user';
export type NodeReview = 'draft' | 'discussing' | 'needs_reread' | 'disputed' | 'confirmed';

export interface NodeRow {
  id: string;
  runId: string;
  bookId: string;
  type: string;
  title: string;
  summary: string;
  attrs: string;
  /** 旧列，仅为兼容保留；三轴见 origin / review / childrenHash */
  status: NodeStatus;
  origin: NodeOrigin;
  review: NodeReview;
  childrenHash: string;
  /** 记录 childrenHash 时各下层节点的哈希：{ childId: linkHash } */
  childrenSeen: Record<string, string>;
  reviewedByUser: boolean;
  incomplete: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface NodeContentPatch {
  type?: string;
  title?: string;
  summary?: string;
  attrs?: string;
  review?: NodeReview;
}

interface RawNodeRow {
  id: string;
  run_id: string;
  book_id: string;
  type: string;
  title: string;
  summary: string;
  attrs: string;
  status: NodeStatus;
  origin: NodeOrigin;
  review: NodeReview;
  children_hash: string;
  children_seen: string;
  reviewed_by_user: number;
  incomplete: number;
  created_at: string;
  updated_at: string | null;
}

function parseSeen(raw: string | null | undefined): Record<string, string> {
  try {
    const value = JSON.parse(raw ?? '{}') as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, string> : {};
  } catch {
    return {};
  }
}

function toNode(row: RawNodeRow): NodeRow {
  return {
    id: row.id,
    runId: row.run_id,
    bookId: row.book_id,
    type: row.type,
    title: row.title,
    summary: row.summary,
    attrs: row.attrs,
    status: row.status,
    origin: row.origin,
    review: row.review,
    childrenHash: row.children_hash,
    childrenSeen: parseSeen(row.children_seen),
    reviewedByUser: row.reviewed_by_user === 1,
    incomplete: row.incomplete === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? row.created_at,
  };
}

export class NodeRepo {
  constructor(private readonly db: Db) {}

  insert(input: {
    runId: string;
    bookId: string;
    type: string;
    title: string;
    summary: string;
    attrs: string;
    status?: NodeStatus;
    origin?: NodeOrigin;
    review?: NodeReview;
    childrenHash?: string;
    incomplete?: boolean;
  }): NodeRow {
    const id = `n_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO node (id, run_id, book_id, type, title, summary, attrs, status, origin, review, children_hash, incomplete, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.runId,
        input.bookId,
        input.type,
        input.title,
        input.summary,
        input.attrs,
        input.status ?? 'ai_draft',
        input.origin ?? 'ai',
        input.review ?? 'draft',
        input.childrenHash ?? '',
        input.incomplete ? 1 : 0,
        now,
        now,
      );
    return this.get(id)!;
  }

  get(id: string): NodeRow | undefined {
    const row = this.db.prepare('SELECT * FROM node WHERE id = ?').get(id) as RawNodeRow | undefined;
    return row ? toNode(row) : undefined;
  }

  listByRun(runId: string): NodeRow[] {
    const rows = this.db
      .prepare('SELECT * FROM node WHERE run_id = ? ORDER BY created_at')
      .all(runId) as RawNodeRow[];
    return rows.map(toNode);
  }

  listByBook(bookId: string): NodeRow[] {
    const rows = this.db
      .prepare('SELECT * FROM node WHERE book_id = ? ORDER BY created_at')
      .all(bookId) as RawNodeRow[];
    return rows.map(toNode);
  }

  updateStatus(id: string, status: NodeStatus): NodeRow | undefined {
    this.db.prepare('UPDATE node SET status = ? WHERE id = ?').run(status, id);
    return this.get(id);
  }

  /**
   * 用户编辑：只写传入的字段，并推进 updated_at（乐观锁的版本号）。
   * 新的 updated_at 一定晚于旧值，同一毫秒内连续两次编辑也能区分。
   */
  updateContent(id: string, patch: NodeContentPatch, options: { reviewedByUser?: boolean } = {}): NodeRow | undefined {
    const current = this.get(id);
    if (!current) return undefined;
    const sets: string[] = [];
    const values: unknown[] = [];
    const columns: Array<[keyof NodeContentPatch, string]> = [['type', 'type'], ['title', 'title'], ['summary', 'summary'], ['attrs', 'attrs'], ['review', 'review']];
    for (const [key, column] of columns) {
      if (patch[key] === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(patch[key]);
    }
    if (options.reviewedByUser) sets.push('reviewed_by_user = 1');
    let next = new Date().toISOString();
    if (next <= current.updatedAt) next = new Date(new Date(current.updatedAt).getTime() + 1).toISOString();
    sets.push('updated_at = ?');
    values.push(next);
    this.db.prepare(`UPDATE node SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
    return this.get(id);
  }

  /** 记录下层快照（确认仍有效、用户改包含关系时）；不动内容，不推进 updated_at */
  setChildren(id: string, childrenHash: string, seen: Record<string, string>): void {
    this.db.prepare('UPDATE node SET children_hash = ?, children_seen = ? WHERE id = ?').run(childrenHash, JSON.stringify(seen), id);
  }

  markIncomplete(runId: string): void {
    this.db.prepare('UPDATE node SET incomplete = 1 WHERE run_id = ?').run(runId);
  }
}
