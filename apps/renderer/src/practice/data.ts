import { create } from 'zustand';
import { useQuery } from '@tanstack/react-query';
import type { ArtifactContent, Attempt, FeedbackTarget } from '@inkframe/shared';
import { api, ApiError } from '../lib/api';
import { queryClient } from '../lib/queryClient';

export const exerciseKey = (id: string) => ['exercise', id] as const;
export const attemptKey = (id: string) => ['attempt', id] as const;
export const feedbackKey = (attemptId: string) => ['feedback', attemptId] as const;
export const versionsKey = (exerciseId: string) => ['versions', exerciseId] as const;
export const recoveryKey = ['practice-recovery'] as const;

export function useExercises(filter: { sourceKind?: string; sourceId?: string } = {}, enabled = true) {
  return useQuery({ queryKey: ['exercises', filter], queryFn: () => api.listExercises(filter), enabled, staleTime: 10_000 });
}

export function useExercise(id: string | undefined) {
  return useQuery({ queryKey: exerciseKey(id ?? ''), queryFn: () => api.getExercise(id!), enabled: id !== undefined, staleTime: 10_000 });
}

export function useAttempt(id: string | undefined) {
  return useQuery({ queryKey: attemptKey(id ?? ''), queryFn: () => api.getAttempt(id!), enabled: id !== undefined, staleTime: Infinity });
}

/** 模型部分在后台生成：pending 时每 1.5 秒取一次，出结果就停。带 versionId 时取针对那次提交的反馈 */
export function useFeedback(attemptId: string | undefined, enabled: boolean, versionId?: string) {
  return useQuery({
    queryKey: versionId ? [...feedbackKey(attemptId ?? ''), versionId] : feedbackKey(attemptId ?? ''),
    queryFn: () => (versionId ? api.getVersionFeedback(attemptId!, versionId) : api.getFeedback(attemptId!)),
    enabled: attemptId !== undefined && enabled,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 1500 : false),
    staleTime: 5_000,
  });
}

/** 版本只增、快照不可变：列表随提交/冻结失效，单个版本永久缓存 */
export function useVersions(exerciseId: string | undefined) {
  return useQuery({ queryKey: versionsKey(exerciseId ?? ''), queryFn: () => api.listVersions(exerciseId!), enabled: exerciseId !== undefined, staleTime: 10_000 });
}

export function useVersion(id: string | undefined) {
  return useQuery({ queryKey: ['version', id ?? ''], queryFn: () => api.getVersion(id!), enabled: id !== undefined, staleTime: Infinity });
}

export function useComparison(left: string | undefined, right: string | undefined) {
  return useQuery({
    queryKey: ['comparison', left ?? '', right ?? ''],
    queryFn: () => api.compareVersions(left!, right!),
    enabled: Boolean(left && right && left !== right),
    // 一侧是当前草稿时内容会变，切回来重新取；两侧都是版本时结果不变
    staleTime: left?.startsWith('attempt:') || right?.startsWith('attempt:') ? 0 : Infinity,
    placeholderData: (previous) => previous,
  });
}

/** 只在启动时扫描一次：之后编辑产生的自动保存不再弹提示 */
export function useRecovery() {
  return useQuery({ queryKey: recoveryKey, queryFn: api.listRecovery, staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false });
}

export function invalidatePractice(exerciseId?: string): void {
  void queryClient.invalidateQueries({ queryKey: ['exercises'] });
  if (exerciseId) {
    void queryClient.invalidateQueries({ queryKey: exerciseKey(exerciseId) });
    void queryClient.invalidateQueries({ queryKey: versionsKey(exerciseId) });
  }
}

/* ---------- 作答草稿与自动保存 ---------- */

export interface AttemptDraft {
  attemptId: string;
  content: ArtifactContent;
  dirty: boolean;
  saving: boolean;
  savedAt: string | null;
  error: string | null;
  /** 从本机备份恢复了比服务端更新的内容 */
  recovered: boolean;
}

/** 自动保存：3 秒防抖或失焦（S5 §3.1）。每次输入同时写本机备份，进程被杀也只丢最后一次按键之后的内容 */
export const AUTOSAVE_DELAY_MS = 3000;

const backupKey = (attemptId: string): string => `inkframe:attempt:${attemptId}`;
const timers = new Map<string, number>();

function readBackup(attemptId: string): { content: ArtifactContent; at: string } | null {
  try {
    const raw = window.localStorage.getItem(backupKey(attemptId));
    return raw ? JSON.parse(raw) as { content: ArtifactContent; at: string } : null;
  } catch {
    return null;
  }
}

interface DraftState {
  drafts: Record<string, AttemptDraft>;
  load: (attempt: Attempt) => void;
  edit: (attemptId: string, content: ArtifactContent) => void;
  flush: (attemptId: string) => Promise<void>;
  discard: (attemptId: string) => void;
}

export const useAttemptDrafts = create<DraftState>((set, get) => {
  const patch = (attemptId: string, next: Partial<AttemptDraft>): void => set((state) => {
    const current = state.drafts[attemptId];
    return current ? { drafts: { ...state.drafts, [attemptId]: { ...current, ...next } } } : {};
  });
  const schedule = (attemptId: string, delay = AUTOSAVE_DELAY_MS): void => {
    window.clearTimeout(timers.get(attemptId));
    timers.set(attemptId, window.setTimeout(() => void get().flush(attemptId), delay));
  };
  return {
    drafts: {},
    load: (attempt) => {
      if (get().drafts[attempt.id]) return;
      const backup = attempt.status === 'editing' ? readBackup(attempt.id) : null;
      const newer = backup && backup.at > (attempt.autosavedAt ?? '') && JSON.stringify(backup.content) !== JSON.stringify(attempt.content);
      if (attempt.status !== 'editing') window.localStorage.removeItem(backupKey(attempt.id));
      set((state) => ({
        drafts: {
          ...state.drafts,
          [attempt.id]: { attemptId: attempt.id, content: newer ? backup.content : attempt.content, dirty: Boolean(newer), saving: false, savedAt: attempt.autosavedAt, error: null, recovered: Boolean(newer) },
        },
      }));
      if (newer) schedule(attempt.id, 200);
    },
    edit: (attemptId, content) => {
      patch(attemptId, { content, dirty: true, error: null });
      try { window.localStorage.setItem(backupKey(attemptId), JSON.stringify({ content, at: new Date().toISOString() })); } catch { /* 本机存储满时只靠服务端自动保存 */ }
      schedule(attemptId);
    },
    flush: async (attemptId) => {
      window.clearTimeout(timers.get(attemptId));
      timers.delete(attemptId);
      const draft = get().drafts[attemptId];
      if (!draft || !draft.dirty || draft.saving) return;
      const content = draft.content;
      patch(attemptId, { saving: true });
      try {
        const { savedAt } = await api.autosave(attemptId, content);
        const still = get().drafts[attemptId]?.content === content;
        patch(attemptId, { saving: false, savedAt, dirty: !still, error: null });
        if (still) window.localStorage.removeItem(backupKey(attemptId));
        else schedule(attemptId);
      } catch (error) {
        patch(attemptId, { saving: false, error: error instanceof ApiError ? error.message : '保存失败' });
      }
    },
    discard: (attemptId) => {
      window.clearTimeout(timers.get(attemptId));
      timers.delete(attemptId);
      window.localStorage.removeItem(backupKey(attemptId));
      set((state) => {
        const drafts = { ...state.drafts };
        delete drafts[attemptId];
        return { drafts };
      });
    },
  };
});

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    for (const attemptId of Object.keys(useAttemptDrafts.getState().drafts)) void useAttemptDrafts.getState().flush(attemptId);
  });
}

/* ---------- 反馈定位 ---------- */

interface FocusState {
  target: FeedbackTarget | null;
  seq: number;
  focus: (target: FeedbackTarget) => void;
}

/** 点反馈「定位」：作答区按 target 滚到字段或段落、聚焦并短暂高亮 */
export const usePracticeFocus = create<FocusState>((set) => ({
  target: null,
  seq: 0,
  focus: (target) => set((state) => ({ target, seq: state.seq + 1 })),
}));

export const targetKey = (target: FeedbackTarget): string => (target.kind === 'field' ? `field:${target.path}` : `paragraph:${target.index}`);
