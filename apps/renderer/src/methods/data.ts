import { useQuery } from '@tanstack/react-query';
import type { MethodDraft, MethodSourceRef } from '@inkframe/shared';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';
import { useUi, type View } from '../store';

export interface MethodFilter { q?: string; sourceKind?: string; bookId?: string }

export function useMethods(filter: MethodFilter = {}) {
  return useQuery({ queryKey: ['methods', filter], queryFn: () => api.listMethods(filter), staleTime: 10_000, placeholderData: (previous) => previous });
}

export function useMethod(id: string | undefined) {
  return useQuery({ queryKey: ['method', id ?? ''], queryFn: () => api.getMethod(id!), enabled: id !== undefined, staleTime: 10_000 });
}

/** AI 建议在后台生成：有 pending 时每 1.5 秒取一次 */
export function useMethodDrafts(filter: { sourceKind?: string; sourceId?: string } = {}, enabled = true) {
  return useQuery({
    queryKey: ['method-drafts', filter],
    queryFn: () => api.listMethodDrafts(filter),
    enabled,
    staleTime: 5_000,
    refetchInterval: (query) => ((query.state.data as MethodDraft[] | undefined)?.some((draft) => draft.status === 'pending') ? 1500 : false),
  });
}

export function useSourcePreview(source: MethodSourceRef | undefined) {
  return useQuery({ queryKey: ['method-source', source?.kind ?? '', source?.id ?? ''], queryFn: () => api.methodSourcePreview(source!), enabled: source !== undefined, staleTime: 30_000 });
}

export function useLinkedMethods(kind: string, refId: string) {
  return useQuery({ queryKey: ['methods-linked', kind, refId], queryFn: () => api.linkedMethods(kind, refId), staleTime: 10_000 });
}

export function invalidateMethods(methodId?: string): void {
  void queryClient.invalidateQueries({ queryKey: ['methods'] });
  void queryClient.invalidateQueries({ queryKey: ['methods-linked'] });
  void queryClient.invalidateQueries({ queryKey: ['method-drafts'] });
  if (methodId) void queryClient.invalidateQueries({ queryKey: ['method', methodId] });
}

/** 打开方法编辑器；取消回到发起的地方（分析现场由图谱状态保留） */
export function openMethodEditor(target: { source?: MethodSourceRef; methodId?: string; draftId?: string }): void {
  const { view, setView } = useUi.getState();
  const back: View = view.kind === 'method-edit' ? view.back ?? { kind: 'method' } : view;
  setView({ kind: 'method-edit', ...target, back });
}
