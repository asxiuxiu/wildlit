import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useUi } from '../store';
import { useBookRuns } from '../graph/data';
import { RUN_STATUS_LABEL, selectionPreview, shortDateTime } from '../graph/labels';

/** 最近工作里的分析记录：只列真实运行，没有就明说没有。 */
export function RecentRuns({ bookId }: { bookId: string }) {
  const runs = useBookRuns(bookId);
  const lenses = useQuery({ queryKey: ['lens-list'], queryFn: api.listLens, staleTime: 60_000 });
  const names = new Map((lenses.data ?? []).map((lens) => [lens.id, lens.name]));
  const list = [...(runs.data ?? [])].sort((a, b) => ((a.startedAt ?? '') < (b.startedAt ?? '') ? 1 : -1)).slice(0, 4);
  return (
    <div>
      {list.length === 0 ? <p className="meta">{runs.isLoading ? '加载中…' : runs.isError ?
        <>分析记录加载失败。<button type="button" className="btn-text" onClick={() => void runs.refetch()}>重试</button></> : '尚无分析记录。可以先分析开篇三章。'}</p> : (
        <ul className="recent-runs">
          {list.map((run) => (
            <li key={run.id}>
              <button type="button" className="recent-book" onClick={() => useUi.getState().setView({ kind: 'analysis', bookId, runId: run.id })}>
                <span>{run.question ? `问 · ${run.question}` : names.get(run.lensId) ?? '分析'}{run.scope.selection && ' ' + selectionPreview(run.scope.selection)} · {RUN_STATUS_LABEL[run.status]}</span>
                <span className="meta">{shortDateTime(run.startedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
