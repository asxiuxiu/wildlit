import type { ConclusionRow, Repos } from '@inkframe/db';
import type { Conclusion, CreateConclusionRequest, PatchConclusionRequest } from '@inkframe/shared';
import { notFound } from '../http';

/**
 * 用户结论：只由用户的显式操作写入（S4 §三），与 AI 草稿、讨论消息分表。
 * 一个对象可挂多条，主结论只是一个 primary 位，切换不删任何一条（DEC-047）。
 */

export function toConclusion(row: ConclusionRow): Conclusion {
  return {
    id: row.id, bookId: row.bookId, threadId: row.threadId, targetKind: row.targetKind, targetId: row.targetId,
    bodyMd: row.bodyMd, appliesWhen: row.appliesWhen, notWhen: row.notWhen, review: row.review,
    primary: row.primary, supersedes: row.supersedes, at: row.at,
  };
}

export function listConclusions(repos: Repos, targetKind: ConclusionRow['targetKind'], targetId: string): Conclusion[] {
  return repos.conclusions.listActive(targetKind, targetId).map(toConclusion);
}

export function createConclusion(repos: Repos, threadId: string, input: CreateConclusionRequest): Conclusion {
  const thread = repos.threads.get(threadId);
  if (!thread) throw notFound('讨论不存在');
  let created: ConclusionRow | undefined;
  repos.db.transaction(() => {
    const first = repos.conclusions.listActive(thread.targetKind, thread.targetId).length === 0;
    created = repos.conclusions.insert({
      bookId: thread.bookId, threadId, targetKind: thread.targetKind, targetId: thread.targetId,
      bodyMd: input.bodyMd, appliesWhen: input.appliesWhen || null, notWhen: input.notWhen || null,
      review: input.review, primary: first,
    });
  })();
  return toConclusion(created!);
}

function makePrimary(repos: Repos, row: ConclusionRow): void {
  for (const other of repos.conclusions.listActive(row.targetKind, row.targetId)) {
    if (other.id !== row.id && other.primary) repos.conclusions.setPrimaryFlag(other.id, false);
  }
  repos.conclusions.setPrimaryFlag(row.id, true);
}

/**
 * 改正文（含适用条件）时新起一行并指向旧行，旧行保留；改状态、主候选只改当前行。
 */
export function patchConclusion(repos: Repos, id: string, input: PatchConclusionRequest): Conclusion {
  const current = repos.conclusions.get(id);
  if (!current || current.deletedAt || !repos.conclusions.isActive(id)) throw notFound('结论不存在或已被新版本取代');
  let row = current;
  repos.db.transaction(() => {
    const bodyMd = input.bodyMd ?? current.bodyMd;
    const appliesWhen = input.appliesWhen === undefined ? current.appliesWhen : input.appliesWhen || null;
    const notWhen = input.notWhen === undefined ? current.notWhen : input.notWhen || null;
    if (bodyMd !== current.bodyMd || appliesWhen !== current.appliesWhen || notWhen !== current.notWhen) {
      repos.conclusions.setPrimaryFlag(current.id, false);
      row = repos.conclusions.insert({
        bookId: current.bookId, threadId: current.threadId, targetKind: current.targetKind, targetId: current.targetId,
        bodyMd, appliesWhen, notWhen, review: input.review ?? current.review, primary: current.primary, supersedes: current.id,
      });
    } else if (input.review && input.review !== current.review) {
      repos.conclusions.setReview(current.id, input.review);
    }
    if (input.primaryFlag === true) makePrimary(repos, repos.conclusions.get(row.id)!);
    if (input.primaryFlag === false) repos.conclusions.setPrimaryFlag(row.id, false);
  })();
  return toConclusion(repos.conclusions.get(row.id)!);
}

/** 软删除，行保留；删的是主结论时，最近的一条候选升为主结论 */
export function deleteConclusion(repos: Repos, id: string): { ok: true; promoted: string | null } {
  const current = repos.conclusions.get(id);
  if (!current || current.deletedAt) throw notFound('结论不存在');
  let promoted: string | null = null;
  repos.db.transaction(() => {
    repos.conclusions.softDelete(id);
    if (current.primary) {
      const next = repos.conclusions.listActive(current.targetKind, current.targetId).at(-1);
      if (next) {
        repos.conclusions.setPrimaryFlag(next.id, true);
        promoted = next.id;
      }
    }
  })();
  return { ok: true, promoted };
}
