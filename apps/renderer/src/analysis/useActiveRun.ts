import { useMemo } from 'react';
import { useUi } from '../store';
import { useBookRuns } from '../graph/data';

/** 当前分析的书与运行：视图里指定了就用指定的，否则用最近一次运行。 */
export function useActiveRun(): { bookId: string | null; runId: string | undefined; runsLoading: boolean } {
  const view = useUi((state) => state.view);
  const bookId = view.kind === 'analysis' ? view.bookId : null;
  const runs = useBookRuns(bookId ?? '');
  const latest = useMemo(() => [...(runs.data ?? [])].sort((a, b) => ((a.startedAt ?? '') < (b.startedAt ?? '') ? 1 : -1))[0]?.id, [runs.data]);
  const runId = view.kind === 'analysis' ? view.runId ?? latest : undefined;
  return { bookId, runId, runsLoading: runs.isLoading };
}
