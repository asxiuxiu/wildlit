import type { AttemptRow, Repos, VersionRow } from '@inkframe/db';
import { getArtifactDef, parseArtifactContent } from '@inkframe/core';
import type { ArtifactContent, ArtifactKind, ArtifactVersion, ArtifactVersionDetail, Attempt, Comparison, ComparisonSide, RecoveryItem } from '@inkframe/shared';
import { HttpError, badRequest, notFound } from '../http';
import { assertWritable, currentContent, exerciseOfAttempt, getAttempt, kindOrThrow, parseContent } from './practice';

/**
 * S6：版本、冻结、重写、比较、结束练习、复盘、自动保存恢复。
 * 版本只增、存完整快照；冻结后这一轮只读；重写新建一轮，内容由服务端从用户自己的版本复制，不经过客户端（防预填仍只对空白轮生效）。
 * 全部 GET 纯读，不调用模型（G7）。
 */

function parseSnapshot(kind: ArtifactKind, raw: string): ArtifactContent {
  const parsed = parseArtifactContent(kind, JSON.parse(raw));
  if (!parsed.ok) throw new HttpError(500, 'INTERNAL', `版本内容损坏：${parsed.message}`);
  return parsed.content;
}

/** 同一轮里第几次提交：冻结快照单独叫「冻结」 */
function versionLabel(row: VersionRow, siblings: VersionRow[]): string {
  if (row.frozen) return '冻结';
  const index = siblings.filter((item) => !item.frozen && item.seq <= row.seq).length;
  return `提交 ${index}`;
}

function toVersion(repos: Repos, row: VersionRow, siblings?: VersionRow[]): ArtifactVersion {
  const all = siblings ?? repos.practice.listVersions({ attemptId: row.attemptId });
  return {
    id: row.id, attemptId: row.attemptId, round: row.round, seq: row.seq, kind: kindOrThrow(row.kind), frozen: row.frozen,
    label: versionLabel(row, all), createdAt: row.createdAt,
    feedbackStatus: row.frozen ? null : repos.practice.latestFeedbackForVersion(row.id)?.status ?? null,
  };
}

export function listExerciseVersions(repos: Repos, exerciseId: string): ArtifactVersion[] {
  if (!repos.practice.getExercise(exerciseId)) throw notFound('练习不存在');
  const rows = repos.practice.listVersions({ exerciseId });
  return rows.map((row) => toVersion(repos, row, rows.filter((item) => item.attemptId === row.attemptId)));
}

export function listAttemptVersions(repos: Repos, attemptId: string): ArtifactVersion[] {
  exerciseOfAttempt(repos, attemptId);
  const rows = repos.practice.listVersions({ attemptId });
  return rows.map((row) => toVersion(repos, row, rows));
}

function versionOrThrow(repos: Repos, id: string): VersionRow {
  const row = repos.practice.getVersion(id);
  if (!row) throw notFound('版本不存在');
  return row;
}

/** 回看旧版：完整内容，只读 */
export function getVersionDetail(repos: Repos, id: string): ArtifactVersionDetail {
  const row = versionOrThrow(repos, id);
  return { ...toVersion(repos, row), content: parseSnapshot(kindOrThrow(row.kind), row.snapshot) };
}

/** 已提交的一轮回到编辑：上一次提交的版本与反馈保留，之后再提交生成新版本 */
export function reopenAttempt(repos: Repos, attemptId: string): Attempt {
  const { attempt, exercise } = exerciseOfAttempt(repos, attemptId);
  assertWritable(attempt, exercise, true);
  if (attempt.status === 'submitted') repos.practice.reopen(attemptId);
  return getAttempt(repos, attemptId);
}

/**
 * 冻结：存一条 frozen 快照，此后这一轮只读（S6 §1）。
 * 编辑中的一轮带上界面里的最新内容（与提交一样不和自动保存赛跑）；已提交的一轮冻结最近一次提交的内容。
 */
export function freezeAttempt(repos: Repos, attemptId: string, content?: unknown): { versionId: string } {
  const { attempt, exercise, spec } = exerciseOfAttempt(repos, attemptId);
  assertWritable(attempt, exercise, true);
  const kind = kindOrThrow(spec.artifactKind);
  const final = attempt.status === 'editing' && content !== undefined ? parseContent(kind, content) : currentContent(repos, attempt, kind);
  if (getArtifactDef(kind).isEmpty(final)) throw badRequest('还没有写任何内容，不能冻结');
  let versionId = '';
  repos.db.transaction(() => {
    const artifact = repos.practice.getArtifact(attemptId) ?? repos.practice.insertArtifact(attemptId, kind, JSON.stringify(final));
    repos.practice.writeArtifact(attemptId, JSON.stringify(final));
    versionId = repos.practice.insertVersion(artifact.id, JSON.stringify(final), true, '冻结').id;
    repos.practice.markFrozen(attemptId);
  })();
  return { versionId };
}

/**
 * 重写 = 新建一轮（round + 1），内容从用户自己的某个版本复制作为初值；旧轮关闭、所有版本只读（S6 §1、§6）。
 * 省略 fromVersionId 时取最新一轮的当前内容。已有编辑中的一轮时拒绝，不覆盖它。
 */
export function rewriteExercise(repos: Repos, exerciseId: string, fromVersionId?: string): { attemptId: string; round: number } {
  const exercise = repos.practice.getExercise(exerciseId);
  if (!exercise) throw notFound('练习不存在');
  if (exercise.status === 'closed') throw new HttpError(409, 'EXERCISE_CLOSED', '这个练习已结束，只能查看');
  const kind = kindOrThrow((JSON.parse(exercise.spec) as { artifactKind: string }).artifactKind);
  const attempts = repos.practice.listAttempts(exerciseId);
  const editing = attempts.find((item) => item.status === 'editing' && !item.closedAt);
  if (editing) throw new HttpError(409, 'ATTEMPT_EDITING', `第 ${editing.round} 轮还在编辑：先提交或冻结它，再开始新一轮`);
  let base: { content: ArtifactContent; versionId: string | null };
  if (fromVersionId) {
    const version = versionOrThrow(repos, fromVersionId);
    if (!attempts.some((item) => item.id === version.attemptId)) throw badRequest('只能基于这个练习自己的版本重写');
    base = { content: parseSnapshot(kind, version.snapshot), versionId: version.id };
  } else {
    const last = attempts.at(-1);
    if (!last) throw badRequest('还没有可以重写的内容');
    const latestVersion = repos.practice.listVersions({ attemptId: last.id }).at(-1);
    base = latestVersion ? { content: parseSnapshot(kind, latestVersion.snapshot), versionId: latestVersion.id } : { content: currentContent(repos, last, kind), versionId: null };
  }
  let created: AttemptRow | undefined;
  repos.db.transaction(() => {
    created = repos.practice.insertAttempt(exerciseId, base.versionId);
    repos.practice.insertArtifact(created.id, kind, JSON.stringify(base.content));
    repos.practice.closeAttempts(exerciseId, created.id);
  })();
  return { attemptId: created!.id, round: created!.round };
}

/** 结束练习（PRAC-070）：所有轮次只读，自动保存的内容保留可查看 */
export function closeExercise(repos: Repos, exerciseId: string): { ok: true } {
  const exercise = repos.practice.getExercise(exerciseId);
  if (!exercise) throw notFound('练习不存在');
  if (exercise.status === 'closed') return { ok: true };
  repos.db.transaction(() => {
    repos.practice.closeExercise(exerciseId);
    repos.practice.closeAttempts(exerciseId);
  })();
  return { ok: true };
}

/** 可选复盘：任何状态都能写，不阻断提交与重写（PRAC-074） */
export function writeReview(repos: Repos, attemptId: string, body: string): { reviewedAt: string | null } {
  exerciseOfAttempt(repos, attemptId);
  const text = body.trim();
  const at = repos.practice.writeReview(attemptId, text ? text : null);
  return { reviewedAt: text ? at : null };
}

/** 丢弃自动保存：清空 attempt.autosave，内容回到这一轮的初值或上一次提交（S6 §3） */
export function discardAutosave(repos: Repos, attemptId: string): Attempt {
  const { attempt, exercise } = exerciseOfAttempt(repos, attemptId);
  assertWritable(attempt, exercise);
  repos.practice.discardAutosave(attemptId);
  return getAttempt(repos, attemptId);
}

export function listRecovery(repos: Repos): RecoveryItem[] {
  return repos.practice.listRecoverable().flatMap((row) => {
    const kind = (() => { try { return kindOrThrow(row.kind); } catch { return null; } })();
    if (!kind || !row.autosavedAt) return [];
    return [{ attemptId: row.id, exerciseId: row.exerciseId, exerciseTitle: row.exerciseTitle, round: row.round, kind, autosavedAt: row.autosavedAt }];
  });
}

interface ResolvedSide { side: ComparisonSide; content: ArtifactContent; exerciseId: string; kind: ArtifactKind }

/** 比较的一侧：版本 id，或 `attempt:<id>`（这一轮当前的内容） */
function resolveSide(repos: Repos, ref: string): ResolvedSide {
  if (ref.startsWith('attempt:')) {
    const { attempt, spec } = exerciseOfAttempt(repos, ref.slice('attempt:'.length));
    const kind = kindOrThrow(spec.artifactKind);
    return {
      side: { ref, label: `第 ${attempt.round} 轮 · ${attempt.status === 'editing' && !attempt.closedAt ? '当前草稿' : '当前内容'}`, round: attempt.round, frozen: attempt.status === 'frozen', live: true },
      content: currentContent(repos, attempt, kind), exerciseId: attempt.exerciseId, kind,
    };
  }
  const row = versionOrThrow(repos, ref);
  const kind = kindOrThrow(row.kind);
  const version = toVersion(repos, row);
  const exerciseId = repos.practice.getAttempt(row.attemptId)!.exerciseId;
  return { side: { ref, label: `第 ${row.round} 轮 · ${version.label}`, round: row.round, frozen: row.frozen, live: false }, content: parseSnapshot(kind, row.snapshot), exerciseId, kind };
}

/** 两版比较（S6 §2）：结构产物按字段路径，正文按段落；方向是 left → right */
export function compareVersions(repos: Repos, leftRef: string, rightRef: string): Comparison {
  const left = resolveSide(repos, leftRef);
  const right = resolveSide(repos, rightRef);
  if (left.exerciseId !== right.exerciseId) throw badRequest('只能比较同一个练习的版本');
  const items = getArtifactDef(left.kind).compare(left.content, right.content);
  const counts = { same: 0, modified: 0, removed: 0, added: 0 };
  for (const item of items) counts[item.status] += 1;
  return { kind: left.kind, left: left.side, right: right.side, items, counts };
}
