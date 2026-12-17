import { useCallback, useEffect, useRef } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ViewState, ViewStateResponse } from '@inkframe/shared';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';

const ACTIVE = new Set(['queued', 'running', 'awaiting_scope']);

export function useBook(bookId: string) {
  const books = useQuery({ queryKey: ['books'], queryFn: api.listBooks });
  return books.data?.find((book) => book.id === bookId) ?? null;
}

export function useChapters(bookId: string) {
  return useQuery({ queryKey: ['chapters', bookId], queryFn: () => api.listChapters(bookId), staleTime: 30_000 });
}

export function useBookRuns(bookId: string) {
  return useQuery({
    queryKey: ['runs', bookId],
    queryFn: () => api.listBookRuns(bookId),
    staleTime: 0, enabled: !!bookId,
    refetchInterval: (query) => (query.state.data?.some((run) => ACTIVE.has(run.status)) ? 4000 : false),
  });
}

export function useRunDetail(runId: string | undefined) {
  return useQuery({
    queryKey: ['run', runId],
    queryFn: () => api.getRun(runId!),
    enabled: runId !== undefined,
    placeholderData: runId ? keepPreviousData : undefined,
    // 暂停、范围确认没有独立事件，运行中低频轮询状态
    refetchInterval: (query) => (query.state.data && ACTIVE.has(query.state.data.status) ? 2500 : false),
  });
}

export function useRunGraph(runId: string | undefined) {
  return useQuery({
    queryKey: ['graph', runId],
    queryFn: () => api.getRunGraph(runId!),
    enabled: runId !== undefined,
    staleTime: 30_000,
  });
}

export function isActiveStatus(status: string | undefined): boolean {
  return status !== undefined && ACTIVE.has(status);
}

const EMPTY: ViewState = { positions: {}, viewport: { zoom: 1, panX: 0, panY: 0 }, collapsed: [], filters: {} };

/**
 * 视图状态：读库命中即直接用，不再计算；写入合并后防抖 PUT。
 * loaded=false 期间不要据此做布局决策。
 */
export function useViewState(key: string | null) {
  const query = useQuery({
    queryKey: ['view-state', key],
    queryFn: () => api.getViewState(key!),
    enabled: key !== null,
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });
  const timer = useRef<number | undefined>(undefined);
  const pendingKey = useRef<string | null>(null);

  const flush = useCallback(() => {
    const target = pendingKey.current;
    if (!target) return;
    pendingKey.current = null;
    window.clearTimeout(timer.current);
    const data = queryClient.getQueryData<ViewStateResponse | null>(['view-state', target]);
    if (!data) return;
    const { positions, viewport, collapsed, filters } = data;
    void api.putViewState(target, { positions, viewport, collapsed, filters }).catch(() => undefined);
  }, []);

  const save = useCallback((patch: Partial<ViewState>) => {
    if (!key) return;
    queryClient.setQueryData<ViewStateResponse | null>(['view-state', key], (current) => ({
      ...EMPTY,
      key,
      updatedAt: new Date().toISOString(),
      ...(current ?? {}),
      ...patch,
    }));
    if (pendingKey.current && pendingKey.current !== key) flush();
    pendingKey.current = key;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 400);
  }, [key, flush]);

  useEffect(() => flush, [flush, key]);

  return { state: query.data ?? null, loaded: query.isSuccess, save, flush };
}

export function useLensList() {
  return useQuery({ queryKey: ['lens'], queryFn: async () => { await api.seedBuiltinLens(); return api.listLens(); }, staleTime: 60_000 });
}

/** 运行所用镜头的类型定义（属性字段、关系类型），编辑节点用 */
export function useRunLensTypes(lensId: string | undefined) {
  const lenses = useLensList();
  const lens = lenses.data?.find((item) => item.id === lensId);
  const types = useQuery({
    queryKey: ['lens-types', lens?.key, lens?.version],
    queryFn: () => api.getLensTypes(lens!.key, lens!.version),
    enabled: lens !== undefined,
    staleTime: Infinity,
  });
  return { lens: lens ?? null, types: types.data ?? null };
}
