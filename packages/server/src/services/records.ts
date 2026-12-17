import type { Repos } from '@inkframe/db';
import type { RecentWork, RecordsResponse, RecoveryPoint } from '@inkframe/shared';

/**
 * 记录：最近工作、恢复点、可手动复测的练习。只读真实数据，不推送、不打卡（SET-002、SET-003）。
 */

const STATUS: Record<string, string> = { done: '已完成', cancelled: '已取消', failed: '失败', running: '运行中', queued: '排队中', awaiting_scope: '等待确认范围' };

type Raw = Record<string, unknown>;

export function getRecords(repos: Repos, limit = 30): RecordsResponse {
  const db = repos.db;
  const recent: RecentWork[] = [];
  const runs = db.prepare(`SELECT r.id, r.book_id, r.status, r.scope, COALESCE(r.ended_at, r.started_at) AS at, b.title AS book, l.name AS lens,
      (SELECT COUNT(*) FROM node n WHERE n.run_id = r.id) AS nodes
    FROM run r JOIN book b ON b.id = r.book_id LEFT JOIN lens l ON l.id = r.lens_id ORDER BY at DESC LIMIT ?`).all(limit) as Raw[];
  for (const run of runs) {
    const scope = JSON.parse(String(run.scope)) as { chapterFrom?: number; chapterTo?: number };
    recent.push({
      kind: 'run', id: String(run.id), title: `${String(run.lens ?? '分析')} · ${String(run.book)}`,
      detail: `第 ${scope.chapterFrom ?? '?'}–${scope.chapterTo ?? '?'} 章 · ${STATUS[String(run.status)] ?? String(run.status)} · ${Number(run.nodes)} 张卡片`,
      at: String(run.at ?? ''), bookId: String(run.book_id), runId: String(run.id), exerciseId: null, attemptId: null, methodId: null,
    });
  }
  const attempts = db.prepare(`SELECT a.id, a.exercise_id, a.round, a.status, a.closed_at, COALESCE(a.autosaved_at, a.submitted_at, a.created_at) AS at, e.title, e.book_id,
      (SELECT COUNT(*) FROM artifact_version v JOIN artifact f ON f.id = v.artifact_id WHERE f.attempt_id = a.id) AS versions
    FROM attempt a JOIN exercise e ON e.id = a.exercise_id ORDER BY at DESC LIMIT ?`).all(limit) as Raw[];
  for (const attempt of attempts) {
    const state = attempt.closed_at ? '已关闭' : attempt.status === 'editing' ? '作答中' : attempt.status === 'frozen' ? '已定稿' : '已提交';
    recent.push({
      kind: 'attempt', id: String(attempt.id), title: `练习 · ${String(attempt.title)}`, detail: `第 ${Number(attempt.round)} 轮 · ${state} · ${Number(attempt.versions)} 个版本`,
      at: String(attempt.at), bookId: (attempt.book_id as string | null) ?? null, runId: null, exerciseId: String(attempt.exercise_id), attemptId: String(attempt.id), methodId: null,
    });
  }
  const methods = db.prepare('SELECT id, name, updated_at FROM method WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT ?').all(limit) as Raw[];
  for (const method of methods) {
    recent.push({ kind: 'method', id: String(method.id), title: `方法 · ${String(method.name)}`, detail: '用户方法', at: String(method.updated_at), bookId: null, runId: null, exerciseId: null, attemptId: null, methodId: String(method.id) });
  }
  const reflections = db.prepare(`SELECT id, revision, json_extract(content, '$.title') title, updated_at FROM reflection ORDER BY updated_at DESC LIMIT ?`).all(limit) as Raw[];
  for (const item of reflections) recent.push({ kind: 'reflection', id: String(item.id), title: '积累 · ' + String(item.title), detail: '第 ' + Number(item.revision) + ' 版', at: String(item.updated_at), bookId: null, runId: null, exerciseId: null, attemptId: null, methodId: null });
  for (const plan of repos.plans.list().slice(0, limit)) recent.push({ kind: 'plan', id: plan.id, title: '构思 · ' + plan.title, detail: '第 ' + plan.revision + ' 版', at: plan.updatedAt, bookId: null, runId: null, exerciseId: null, attemptId: null, methodId: null });
  const reading = db.prepare('SELECT p.book_id, p.chapter_ordinal, p.updated_at, b.title FROM read_position p JOIN book b ON b.id = p.book_id ORDER BY p.updated_at DESC LIMIT ?').all(limit) as Raw[];
  for (const item of reading) {
    recent.push({ kind: 'reading', id: String(item.book_id), title: `阅读 · ${String(item.title)}`, detail: `读到第 ${Number(item.chapter_ordinal)} 章`, at: String(item.updated_at), bookId: String(item.book_id), runId: null, exerciseId: null, attemptId: null, methodId: null });
  }
  recent.sort((a, b) => b.at.localeCompare(a.at));

  const recovery: RecoveryPoint[] = [];
  for (const row of repos.practice.listRecoverable()) {
    recovery.push({ kind: 'autosave', id: row.id, title: `练习草稿 · ${row.exerciseTitle}`, detail: `第 ${row.round} 轮 · 自动保存，未提交`, at: row.autosavedAt ?? row.createdAt, bookId: null, runId: null, exerciseId: row.exerciseId, attemptId: row.id });
  }
  const partial = db.prepare(`SELECT r.id, r.book_id, r.status, COALESCE(r.ended_at, r.started_at) AS at, b.title, (SELECT COUNT(*) FROM node n WHERE n.run_id = r.id) AS nodes
    FROM run r JOIN book b ON b.id = r.book_id WHERE r.status IN ('cancelled', 'failed') ORDER BY at DESC LIMIT 10`).all() as Raw[];
  for (const run of partial) {
    if (Number(run.nodes) === 0) continue;
    recovery.push({ kind: 'partial_run', id: String(run.id), title: `分析运行 · ${String(run.title)}`, detail: `${STATUS[String(run.status)]} · 保留 ${Number(run.nodes)} 张已写好的卡片`, at: String(run.at ?? ''), bookId: String(run.book_id), runId: String(run.id), exerciseId: null, attemptId: null });
  }

  const retestable = (db.prepare(`SELECT e.id, e.title, COUNT(a.id) AS rounds, MAX(COALESCE(a.submitted_at, a.created_at)) AS last_at FROM exercise e JOIN attempt a ON a.exercise_id = e.id
    WHERE e.status != 'closed' GROUP BY e.id
    HAVING SUM(CASE WHEN a.status = 'editing' AND a.closed_at IS NULL THEN 1 ELSE 0 END) = 0
    ORDER BY last_at DESC LIMIT 20`).all() as Raw[]).map((row) => ({ exerciseId: String(row.id), title: String(row.title), rounds: Number(row.rounds), lastAt: String(row.last_at) }));

  return { recent: recent.slice(0, limit), recovery, retestable };
}
