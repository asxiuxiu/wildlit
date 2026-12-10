import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export interface MethodRow {
  id: string;
  name: string;
  claim: string;
  appliesWhen: string;
  notWhen: string;
  explanation: string;
  origin: 'user';
  sourceKind: string;
  sourceId: string | null;
  sourceLabel: string;
  draftId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MethodLinkRow {
  methodId: string;
  kind: 'conclusion' | 'exercise' | 'node' | 'book';
  refId: string;
  label: string;
  bookId: string | null;
  createdAt: string;
}

export interface MethodDraftRow {
  id: string;
  bookId: string | null;
  sourceKind: string;
  sourceId: string | null;
  sourceLabel: string;
  payload: string;
  status: 'pending' | 'ready' | 'failed';
  error: string | null;
  modelRef: string;
  createdAt: string;
}

export interface MethodFieldsInput { name: string; claim: string; appliesWhen: string; notWhen: string; explanation: string }

type Raw = Record<string, unknown>;
const newId = (prefix: string): string => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const now = (): string => new Date().toISOString();

const toMethod = (row: Raw): MethodRow => ({
  id: row.id as string, name: row.name as string, claim: row.claim_md as string, appliesWhen: (row.applies_when as string | null) ?? '',
  notWhen: row.not_when as string, explanation: row.explanation as string, origin: 'user', sourceKind: row.source_kind as string,
  sourceId: row.source_id as string | null, sourceLabel: row.source_label as string, draftId: row.draft_id as string | null,
  createdAt: row.created_at as string, updatedAt: row.updated_at as string,
});
const toLink = (row: Raw): MethodLinkRow => ({
  methodId: row.method_id as string, kind: row.kind as MethodLinkRow['kind'], refId: row.ref_id as string, label: row.label as string,
  bookId: row.book_id as string | null, createdAt: row.created_at as string,
});
const toDraft = (row: Raw): MethodDraftRow => ({
  id: row.id as string, bookId: row.book_id as string | null, sourceKind: row.source_kind as string, sourceId: row.source_id as string | null,
  sourceLabel: row.source_label as string, payload: row.payload as string, status: row.status as MethodDraftRow['status'], error: row.error as string | null,
  modelRef: row.model_ref as string, createdAt: row.created_at as string,
});

/**
 * 方法与 AI 草稿。insertMethod / updateMethod 只由用户的保存接口调用；
 * 方法建议的生成路径只拿到草稿的写方法，从不调用它们（METH-006）。
 */
export class MethodRepo {
  constructor(private readonly db: Db) {}

  insertMethod(input: MethodFieldsInput & { sourceKind: string; sourceId: string | null; sourceLabel: string; draftId: string | null }): MethodRow {
    const id = newId('me');
    const at = now();
    this.db.prepare(`INSERT INTO method (id, name, claim_md, applies_when, not_when, explanation, origin, source_kind, source_id, source_label, draft_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?)`)
      .run(id, input.name, input.claim, input.appliesWhen || null, input.notWhen, input.explanation, input.sourceKind, input.sourceId, input.sourceLabel, input.draftId, at, at);
    return this.getMethod(id)!;
  }

  updateMethod(id: string, input: MethodFieldsInput): void {
    this.db.prepare('UPDATE method SET name = ?, claim_md = ?, applies_when = ?, not_when = ?, explanation = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL')
      .run(input.name, input.claim, input.appliesWhen || null, input.notWhen, input.explanation, now(), id);
  }

  deleteMethod(id: string): void {
    this.db.prepare('UPDATE method SET deleted_at = ? WHERE id = ?').run(now(), id);
  }

  getMethod(id: string): MethodRow | undefined {
    const row = this.db.prepare('SELECT * FROM method WHERE id = ? AND deleted_at IS NULL').get(id) as Raw | undefined;
    return row ? toMethod(row) : undefined;
  }

  listMethods(): MethodRow[] {
    return (this.db.prepare('SELECT * FROM method WHERE deleted_at IS NULL ORDER BY updated_at DESC, rowid DESC').all() as Raw[]).map(toMethod);
  }

  addLink(input: Omit<MethodLinkRow, 'createdAt'>): void {
    this.db.prepare('INSERT OR IGNORE INTO method_link (method_id, kind, ref_id, label, book_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(input.methodId, input.kind, input.refId, input.label, input.bookId, now());
  }

  removeLink(methodId: string, kind: string, refId: string): void {
    this.db.prepare('DELETE FROM method_link WHERE method_id = ? AND kind = ? AND ref_id = ?').run(methodId, kind, refId);
  }

  listLinks(methodId: string): MethodLinkRow[] {
    return (this.db.prepare('SELECT * FROM method_link WHERE method_id = ? ORDER BY created_at, rowid').all(methodId) as Raw[]).map(toLink);
  }

  /** 某个结论、练习或节点已经关联到哪些方法 */
  methodsLinkedTo(kind: string, refId: string): string[] {
    return (this.db.prepare('SELECT l.method_id FROM method_link l JOIN method m ON m.id = l.method_id WHERE l.kind = ? AND l.ref_id = ? AND m.deleted_at IS NULL').all(kind, refId) as Array<{ method_id: string }>).map((row) => row.method_id);
  }

  insertDraft(input: { bookId: string | null; sourceKind: string; sourceId: string | null; sourceLabel: string; modelRef: string; status: MethodDraftRow['status']; error?: string | null }): MethodDraftRow {
    const id = newId('md');
    this.db.prepare('INSERT INTO method_draft (id, book_id, source_kind, source_id, source_label, payload, status, error, model_ref, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.bookId, input.sourceKind, input.sourceId, input.sourceLabel, 'null', input.status, input.error ?? null, input.modelRef, now());
    return this.getDraft(id)!;
  }

  finishDraft(id: string, input: { payload: string | null; status: 'ready' | 'failed'; error?: string | null }): void {
    this.db.prepare('UPDATE method_draft SET payload = COALESCE(?, payload), status = ?, error = ? WHERE id = ?').run(input.payload, input.status, input.error ?? null, id);
  }

  getDraft(id: string): MethodDraftRow | undefined {
    const row = this.db.prepare('SELECT * FROM method_draft WHERE id = ? AND dismissed_at IS NULL').get(id) as Raw | undefined;
    return row ? toDraft(row) : undefined;
  }

  listDrafts(filter: { sourceKind?: string; sourceId?: string } = {}): MethodDraftRow[] {
    if (filter.sourceKind && filter.sourceId) {
      return (this.db.prepare('SELECT * FROM method_draft WHERE dismissed_at IS NULL AND source_kind = ? AND source_id = ? ORDER BY created_at DESC, rowid DESC').all(filter.sourceKind, filter.sourceId) as Raw[]).map(toDraft);
    }
    return (this.db.prepare('SELECT * FROM method_draft WHERE dismissed_at IS NULL ORDER BY created_at DESC, rowid DESC').all() as Raw[]).map(toDraft);
  }

  dismissDraft(id: string): void {
    this.db.prepare('UPDATE method_draft SET dismissed_at = ? WHERE id = ?').run(now(), id);
  }

  /** 服务重启时还在 pending 的建议：生成已经中断 */
  failPendingDrafts(error: string): void {
    this.db.prepare("UPDATE method_draft SET status = 'failed', error = ? WHERE status = 'pending'").run(error);
  }
}
