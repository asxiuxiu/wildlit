import { useState } from 'react';
import type { ArtifactContent, Attempt, Exercise } from '@inkframe/shared';
import { api, ApiError } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi } from '../store';
import { attemptKey, feedbackKey, invalidatePractice, useAttemptDrafts } from './data';

export const errorText = (error: unknown): string => (error instanceof ApiError ? error.message : '操作失败，请重试');

/** 编辑中的一轮（未关闭）：存在时不能重写或新开一轮 */
export function editingAttempt(exercise: Exercise | undefined): Exercise['attempts'][number] | undefined {
  return exercise?.attempts.find((item) => item.status === 'editing');
}

/** 为什么不能新建一轮；能建时为 null */
export function newRoundBlocker(exercise: Exercise | undefined): string | null {
  if (!exercise) return '正在读取练习…';
  if (exercise.status === 'closed') return '练习已结束';
  const editing = editingAttempt(exercise);
  if (editing) return `第 ${editing.round} 轮还在编辑：先提交或定稿它`;
  return null;
}

/**
 * S6 的版本操作：重写、冻结、继续修改、结束练习、空白再练。
 * 成功后直接写入查询缓存再后台刷新，界面不等重新读取；失败只在对应区域提示，不改界面状态。
 */
export function usePracticeActions(exerciseId: string) {
  const setView = useUi((state) => state.setView);
  const showToast = useUi((state) => state.showToast);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async <T>(key: string, task: () => Promise<T>): Promise<T | undefined> => {
    if (busy) return undefined;
    setBusy(key);
    try {
      return await task();
    } catch (error) {
      showToast({ message: errorText(error) });
      return undefined;
    } finally {
      setBusy(null);
    }
  };

  const openAttempt = (attemptId: string): void => setView({ kind: 'practice', exerciseId, attemptId });

  return {
    busy,
    /** 基于某个版本（省略时取最新一轮）新建一轮；内容由服务端从你自己的版本复制 */
    rewrite: (fromVersionId?: string) => run('rewrite', async () => {
      const created = await api.rewriteExercise(exerciseId, fromVersionId);
      invalidatePractice(exerciseId);
      await queryClient.invalidateQueries({ queryKey: ['exercise', exerciseId] });
      openAttempt(created.attemptId);
      showToast({ message: `已开始第 ${created.round} 轮，内容来自你选的版本；之前的轮次保留为只读` });
    }),
    /** 空白再练一轮（复测）：从空白开始，不带任何内容 */
    blankRound: () => run('blank', async () => {
      const created = await api.createAttempt(exerciseId);
      invalidatePractice(exerciseId);
      await queryClient.invalidateQueries({ queryKey: ['exercise', exerciseId] });
      openAttempt(created.attemptId);
    }),
    freeze: (attempt: Attempt, content?: ArtifactContent) => run('freeze', async () => {
      await api.freezeAttempt(attempt.id, attempt.status === 'editing' ? content : undefined);
      useAttemptDrafts.getState().discard(attempt.id);
      queryClient.setQueryData<Attempt>(attemptKey(attempt.id), { ...attempt, ...(content && attempt.status === 'editing' ? { content } : {}), status: 'frozen', frozen: true, autosavedAt: null, versionCount: attempt.versionCount + 1 });
      void queryClient.invalidateQueries({ queryKey: attemptKey(attempt.id) });
      invalidatePractice(exerciseId);
      showToast({ message: `第 ${attempt.round} 轮已定稿：完整快照已保存，之后只读` });
    }),
    reopen: (attempt: Attempt) => run('reopen', async () => {
      const next = await api.reopenAttempt(attempt.id);
      useAttemptDrafts.getState().discard(attempt.id);
      queryClient.setQueryData<Attempt>(attemptKey(attempt.id), next);
      invalidatePractice(exerciseId);
    }),
    discardAutosave: (attemptId: string) => run('discard', async () => {
      const next = await api.discardAutosave(attemptId);
      useAttemptDrafts.getState().discard(attemptId);
      queryClient.setQueryData<Attempt>(attemptKey(attemptId), next);
      invalidatePractice(exerciseId);
      showToast({ message: '已丢弃自动保存，内容回到这一轮的起点' });
    }),
    close: () => run('close', async () => {
      const drafts = useAttemptDrafts.getState();
      for (const id of Object.keys(drafts.drafts)) await drafts.flush(id);
      await api.closeExercise(exerciseId);
      for (const key of [['exercise', exerciseId], ['attempt'], ['feedback']]) void queryClient.invalidateQueries({ queryKey: key });
      invalidatePractice(exerciseId);
      showToast({ message: '练习已结束：所有轮次与版本保留为只读' });
    }),
    refreshFeedback: (attemptId: string) => queryClient.invalidateQueries({ queryKey: feedbackKey(attemptId) }),
  };
}
