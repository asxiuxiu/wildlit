import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';
import type { ThreadTargetKind } from './threadRepo';

export type ConclusionReview = 'discussing' | 'confirmed' | 'disputed' | 'needs_reread';

export interface ConclusionRow {
  id: string;
  bookId: string;
  threadId: string | null;
  targetKind: ThreadTargetKind;
  targetId: string;
  bodyMd: string;
  appliesWhen: string | null;
  notWhen: string | null;
  review: ConclusionReview;
  primary: boolean;
  supersedes: string | null;
  at: string;
  deletedAt: string | null;
}

interface RawConclusionRow {
  id: string;
  book_id: string;
  thread_id: string | null;
  target_kind: ThreadTargetKind;
  target_id: string;
  body_md: string;
  applies_when: string | null;
  not_when: string | null;
  review: ConclusionReview;
  primary_flag: number;
  supersedes: string | null;
  at: string;
  deleted_at: string | null;
}

function toConclusion(row: RawConclusionRow): ConclusionRow {
  return {
    id: row.id, bookId: row.book_id, threadId: row.thread_id, targetKind: row.target_kind, targetId: row.target_id,
    bodyMd: row.body_md, appliesWhen: row.applies_when, notWhen: row.not_when, review: row.review,
    primary: row.primary_flag === 1, supersedes: row.supersedes, at: row.at, deletedAt: row.deleted_at,
  };
}

/** 当前有效：没删除、也没被新版本取代 */
const ACTIVE = 'c.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM conclusion n WHERE n.supersedes = c.id)';

/**
 * 用户结论只由用户的显式操作写入（S4 §2.3）。AI 与讨论路径不引用这个仓储的写方法。
 */
export class ConclusionRepo {
  constructor(private readonly db: Db) {}

  insert(input: {
    bookId: string; threadId: string | null; targetKind: ThreadTargetKind; targetId: string;
    bodyMd: string; appliesWhen?: string | null; notWhen?: string | null; review: ConclusionReview;
    primary: boolean; supersedes?: string | null;
  }): ConclusionRow {
    const id = `c_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    this.db.prepare(
      `INSERT INTO conclusion (id, book_id, thread_id, target_kind, target_id, body_md, applies_when, not_when, review, primary_flag, supersedes, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, input.bookId, input.threadId, input.targetKind, input.targetId, input.bodyMd, input.appliesWhen ?? null, input.notWhen ?? null, input.review, input.primary ? 1 : 0, input.supersedes ?? null, new Date().toISOString());
    return this.get(id)!;
  }

  get(id: string): ConclusionRow | undefined {
    const row = this.db.prepare('SELECT * FROM conclusion WHERE id = ?').get(id) as RawConclusionRow | undefined;
    return row ? toConclusion(row) : undefined;
  }

  isActive(id: string): boolean {
    return this.db.prepare(`SELECT 1 FROM conclusion c WHERE c.id = ? AND ${ACTIVE}`).get(id) !== undefined;
  }

  listActive(targetKind: ThreadTargetKind, targetId: string): ConclusionRow[] {
    const rows = this.db.prepare(`SELECT * FROM conclusion c WHERE c.target_kind = ? AND c.target_id = ? AND ${ACTIVE} ORDER BY c.at, c.rowid`).all(targetKind, targetId) as RawConclusionRow[];
    return rows.map(toConclusion);
  }

  listActiveByTargets(targetKind: ThreadTargetKind, targetIds: string[]): ConclusionRow[] {
    if (targetIds.length === 0) return [];
    const placeholders = targetIds.map(() => '?').join(',');
    const rows = this.db.prepare(`SELECT * FROM conclusion c WHERE c.target_kind = ? AND c.target_id IN (${placeholders}) AND ${ACTIVE} ORDER BY c.at, c.rowid`).all(targetKind, ...targetIds) as RawConclusionRow[];
    return rows.map(toConclusion);
  }

  setReview(id: string, review: ConclusionReview): void {
    this.db.prepare('UPDATE conclusion SET review = ? WHERE id = ?').run(review, id);
  }

  setPrimaryFlag(id: string, primary: boolean): void {
    this.db.prepare('UPDATE conclusion SET primary_flag = ? WHERE id = ?').run(primary ? 1 : 0, id);
  }

  softDelete(id: string): void {
    this.db.prepare('UPDATE conclusion SET deleted_at = ?, primary_flag = 0 WHERE id = ?').run(new Date().toISOString(), id);
  }
}
