import { randomUUID } from 'node:crypto';
import type { Db } from '../driver';

export type ExerciseRowStatus = 'draft' | 'active' | 'closed';
export type AttemptRowStatus = 'editing' | 'submitted' | 'frozen';
export type FeedbackRowStatus = 'pending' | 'ready' | 'failed';

export interface ExerciseRow {
  id: string;
  bookId: string | null;
  sourceKind: string;
  sourceId: string;
  title: string;
  spec: string;
  sourceSnapshot: string;
  status: ExerciseRowStatus;
  createdAt: string;
  closedAt: string | null;
}

export interface AttemptRow {
  id: string;
  exerciseId: string;
  round: number;
  status: AttemptRowStatus;
  autosave: string | null;
  autosavedAt: string | null;
  submittedAt: string | null;
  createdAt: string;
  closedAt: string | null;
  baseVersionId: string | null;
  review: string | null;
  reviewedAt: string | null;
}

export interface ArtifactRow {
  id: string;
  attemptId: string;
  kind: string;
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackRow {
  id: string;
  attemptId: string;
  report: string;
  modelRef: string;
  createdAt: string;
  status: FeedbackRowStatus;
  error: string | null;
  readyAt: string | null;
  versionId: string | null;
}

export interface VersionRow {
  id: string;
  artifactId: string;
  attemptId: string;
  round: number;
  kind: string;
  seq: number;
  snapshot: string;
  frozen: boolean;
  label: string;
  createdAt: string;
}

const newId = (prefix: string): string => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
const now = (): string => new Date().toISOString();

type Raw = Record<string, unknown>;

const toExercise = (row: Raw): ExerciseRow => ({
  id: row.id as string, bookId: row.book_id as string | null, sourceKind: row.source_kind as string, sourceId: row.source_id as string,
  title: row.title as string, spec: row.spec as string, sourceSnapshot: row.source_snapshot as string, status: row.status as ExerciseRowStatus, createdAt: row.created_at as string,
  closedAt: (row.closed_at as string | null) ?? null,
});
const toAttempt = (row: Raw): AttemptRow => ({
  id: row.id as string, exerciseId: row.exercise_id as string, round: row.round as number, status: row.status as AttemptRowStatus,
  autosave: row.autosave as string | null, autosavedAt: row.autosaved_at as string | null, submittedAt: row.submitted_at as string | null, createdAt: row.created_at as string,
  closedAt: (row.closed_at as string | null) ?? null, baseVersionId: (row.base_version_id as string | null) ?? null,
  review: (row.review as string | null) ?? null, reviewedAt: (row.reviewed_at as string | null) ?? null,
});
const toArtifact = (row: Raw): ArtifactRow => ({
  id: row.id as string, attemptId: row.attempt_id as string, kind: row.kind as string, content: row.content as string, createdAt: row.created_at as string, updatedAt: row.updated_at as string,
});
const toFeedback = (row: Raw): FeedbackRow => ({
  id: row.id as string, attemptId: row.attempt_id as string, report: row.report as string, modelRef: row.model_ref as string, createdAt: row.created_at as string,
  status: row.status as FeedbackRowStatus, error: row.error as string | null, readyAt: row.ready_at as string | null,
  versionId: (row.version_id as string | null) ?? null,
});
const toVersion = (row: Raw): VersionRow => ({
  id: row.id as string, artifactId: row.artifact_id as string, attemptId: row.attempt_id as string, round: row.round as number, kind: row.kind as string,
  seq: row.seq as number, snapshot: row.snapshot as string, frozen: row.frozen === 1, label: (row.label as string | null) ?? '', createdAt: row.created_at as string,
});

const VERSION_SELECT = 'SELECT v.*, af.attempt_id, af.kind, at.round FROM artifact_version v JOIN artifact af ON af.id = v.artifact_id JOIN attempt at ON at.id = af.attempt_id';

/**
 * 练习的表。artifact 只由用户的作答接口写入；feedback 由反馈生成写入，两条路径互不交叉（S5-6）。
 */
export class PracticeRepo {
  constructor(private readonly db: Db) {}

  insertExercise(input: { bookId: string | null; sourceKind: string; sourceId: string; title: string; spec: string; sourceSnapshot: string }): ExerciseRow {
    const id = newId('ex');
    this.db.prepare('INSERT INTO exercise (id, book_id, source_kind, source_id, title, spec, source_snapshot, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.bookId, input.sourceKind, input.sourceId, input.title, input.spec, input.sourceSnapshot, 'active', now());
    return this.getExercise(id)!;
  }

  getExercise(id: string): ExerciseRow | undefined {
    const row = this.db.prepare('SELECT * FROM exercise WHERE id = ?').get(id) as Raw | undefined;
    return row ? toExercise(row) : undefined;
  }

  listExercises(filter: { status?: ExerciseRowStatus; sourceKind?: string; sourceId?: string; bookId?: string } = {}): ExerciseRow[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.status) { where.push('status = ?'); args.push(filter.status); }
    if (filter.sourceKind) { where.push('source_kind = ?'); args.push(filter.sourceKind); }
    if (filter.sourceId) { where.push('source_id = ?'); args.push(filter.sourceId); }
    if (filter.bookId) { where.push('book_id = ?'); args.push(filter.bookId); }
    const sql = `SELECT * FROM exercise ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, rowid DESC`;
    return (this.db.prepare(sql).all(...args) as Raw[]).map(toExercise);
  }

  insertAttempt(exerciseId: string, baseVersionId: string | null = null): AttemptRow {
    const id = newId('at');
    const last = this.db.prepare('SELECT MAX(round) AS round FROM attempt WHERE exercise_id = ?').get(exerciseId) as { round: number | null };
    this.db.prepare('INSERT INTO attempt (id, exercise_id, round, status, created_at, base_version_id) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, exerciseId, (last.round ?? 0) + 1, 'editing', now(), baseVersionId);
    return this.getAttempt(id)!;
  }

  /** 新一轮开始或练习结束：之前的轮次只读（S6 §1） */
  closeAttempts(exerciseId: string, exceptId?: string): void {
    this.db.prepare('UPDATE attempt SET closed_at = ? WHERE exercise_id = ? AND closed_at IS NULL AND id IS NOT ?').run(now(), exerciseId, exceptId ?? null);
  }

  closeExercise(exerciseId: string): void {
    this.db.prepare("UPDATE exercise SET status = 'closed', closed_at = ? WHERE id = ?").run(now(), exerciseId);
  }

  /** 已提交的一轮回到编辑：之前提交的版本与反馈保留 */
  reopen(attemptId: string): void {
    this.db.prepare("UPDATE attempt SET status = 'editing', autosave = NULL, autosaved_at = NULL WHERE id = ? AND status = 'submitted' AND closed_at IS NULL").run(attemptId);
  }

  markFrozen(attemptId: string): void {
    this.db.prepare("UPDATE attempt SET status = 'frozen', autosave = NULL, autosaved_at = NULL WHERE id = ?").run(attemptId);
  }

  discardAutosave(attemptId: string): void {
    this.db.prepare('UPDATE attempt SET autosave = NULL, autosaved_at = NULL WHERE id = ?').run(attemptId);
  }

  writeReview(attemptId: string, body: string | null): string {
    const at = now();
    this.db.prepare('UPDATE attempt SET review = ?, reviewed_at = ? WHERE id = ?').run(body, body === null ? null : at, attemptId);
    return at;
  }

  /** 启动时扫描：编辑中、有自动保存、未关闭（S6 §3） */
  listRecoverable(): Array<AttemptRow & { exerciseTitle: string; kind: string }> {
    const rows = this.db.prepare(`SELECT at.*, ex.title AS exercise_title, af.kind AS kind FROM attempt at
      JOIN exercise ex ON ex.id = at.exercise_id LEFT JOIN artifact af ON af.attempt_id = at.id
      WHERE at.status = 'editing' AND at.autosave IS NOT NULL AND at.closed_at IS NULL AND ex.status != 'closed'
      ORDER BY at.autosaved_at DESC`).all() as Raw[];
    return rows.map((row) => ({ ...toAttempt(row), exerciseTitle: row.exercise_title as string, kind: (row.kind as string | null) ?? '' }));
  }

  /** 版本只增：每次提交、冻结各一条完整快照；seq 在同一产物内递增 */
  insertVersion(artifactId: string, snapshot: string, frozen: boolean, label: string): VersionRow {
    const id = newId('av');
    const last = this.db.prepare('SELECT MAX(seq) AS seq FROM artifact_version WHERE artifact_id = ?').get(artifactId) as { seq: number | null };
    this.db.prepare('INSERT INTO artifact_version (id, artifact_id, seq, snapshot, frozen, label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, artifactId, (last.seq ?? 0) + 1, snapshot, frozen ? 1 : 0, label, now());
    return this.getVersion(id)!;
  }

  getVersion(id: string): VersionRow | undefined {
    const row = this.db.prepare(`${VERSION_SELECT} WHERE v.id = ?`).get(id) as Raw | undefined;
    return row ? toVersion(row) : undefined;
  }

  listVersions(filter: { attemptId?: string; exerciseId?: string }): VersionRow[] {
    if (filter.attemptId) return (this.db.prepare(`${VERSION_SELECT} WHERE af.attempt_id = ? ORDER BY v.seq`).all(filter.attemptId) as Raw[]).map(toVersion);
    return (this.db.prepare(`${VERSION_SELECT} WHERE at.exercise_id = ? ORDER BY at.round, v.seq`).all(filter.exerciseId ?? '') as Raw[]).map(toVersion);
  }

  latestFeedbackForVersion(versionId: string): FeedbackRow | undefined {
    const row = this.db.prepare('SELECT * FROM feedback WHERE version_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(versionId) as Raw | undefined;
    return row ? toFeedback(row) : undefined;
  }

  getAttempt(id: string): AttemptRow | undefined {
    const row = this.db.prepare('SELECT * FROM attempt WHERE id = ?').get(id) as Raw | undefined;
    return row ? toAttempt(row) : undefined;
  }

  listAttempts(exerciseId: string): AttemptRow[] {
    return (this.db.prepare('SELECT * FROM attempt WHERE exercise_id = ? ORDER BY round').all(exerciseId) as Raw[]).map(toAttempt);
  }

  autosave(attemptId: string, content: string): string {
    const at = now();
    this.db.prepare("UPDATE attempt SET autosave = ?, autosaved_at = ? WHERE id = ? AND status = 'editing' AND closed_at IS NULL").run(content, at, attemptId);
    return at;
  }

  markSubmitted(attemptId: string): void {
    this.db.prepare("UPDATE attempt SET status = 'submitted', submitted_at = ?, autosave = NULL, autosaved_at = NULL WHERE id = ?").run(now(), attemptId);
  }

  insertArtifact(attemptId: string, kind: string, content: string): ArtifactRow {
    const id = newId('af');
    const at = now();
    this.db.prepare('INSERT INTO artifact (id, attempt_id, kind, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, attemptId, kind, content, at, at);
    return this.getArtifact(attemptId)!;
  }

  getArtifact(attemptId: string): ArtifactRow | undefined {
    const row = this.db.prepare('SELECT * FROM artifact WHERE attempt_id = ? ORDER BY created_at LIMIT 1').get(attemptId) as Raw | undefined;
    return row ? toArtifact(row) : undefined;
  }

  /** 提交时把用户内容定稿进产物；只在 editing 状态由作答接口调用 */
  writeArtifact(attemptId: string, content: string): void {
    this.db.prepare('UPDATE artifact SET content = ?, updated_at = ? WHERE attempt_id = ?').run(content, now(), attemptId);
  }

  insertFeedback(input: { attemptId: string; versionId?: string | null; report: string; modelRef: string; status: FeedbackRowStatus; error?: string | null }): FeedbackRow {
    const id = newId('fb');
    this.db.prepare('INSERT INTO feedback (id, attempt_id, report, model_ref, created_at, status, error, version_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, input.attemptId, input.report, input.modelRef, now(), input.status, input.error ?? null, input.versionId ?? null);
    return this.getFeedback(id)!;
  }

  getFeedback(id: string): FeedbackRow | undefined {
    const row = this.db.prepare('SELECT * FROM feedback WHERE id = ?').get(id) as Raw | undefined;
    return row ? toFeedback(row) : undefined;
  }

  latestFeedback(attemptId: string): FeedbackRow | undefined {
    const row = this.db.prepare('SELECT * FROM feedback WHERE attempt_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(attemptId) as Raw | undefined;
    return row ? toFeedback(row) : undefined;
  }

  finishFeedback(id: string, input: { report: string; status: FeedbackRowStatus; error?: string | null; modelRef?: string }): void {
    this.db.prepare('UPDATE feedback SET report = ?, status = ?, error = ?, model_ref = COALESCE(?, model_ref), ready_at = ? WHERE id = ?')
      .run(input.report, input.status, input.error ?? null, input.modelRef ?? null, now(), id);
  }

  /** 服务重启时还在 pending 的反馈：生成已经中断，标为失败，可重试 */
  failPendingFeedback(error: string): number {
    return this.db.prepare("UPDATE feedback SET status = 'failed', error = ?, ready_at = ? WHERE status = 'pending'").run(error, now()).changes;
  }

  insertViolation(input: { feedbackId: string; kind: 'ghostwrite' | 'no_target'; section: string; excerpt: string }): void {
    this.db.prepare('INSERT INTO feedback_violation (id, feedback_id, kind, section, excerpt, at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(newId('fv'), input.feedbackId, input.kind, input.section, input.excerpt, now());
  }

  countViolations(feedbackId: string): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM feedback_violation WHERE feedback_id = ?').get(feedbackId) as { n: number }).n;
  }

  listViolations(feedbackId: string): Array<{ kind: string; section: string; excerpt: string }> {
    return this.db.prepare('SELECT kind, section, excerpt FROM feedback_violation WHERE feedback_id = ? ORDER BY at, rowid').all(feedbackId) as Array<{ kind: string; section: string; excerpt: string }>;
  }
}
