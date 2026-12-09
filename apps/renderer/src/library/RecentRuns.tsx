import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useUi } from '../store';
import { useBookRuns } from '../graph/data';
import { RUN_STATUS_LABEL, shortDateTime } from '../graph/labels';

/** 最近工作里的分析记录：只列真实运行，没有就明说没有。 */
export function RecentRuns({ bookId }: { bookId: string }) {
  const runs = useBookRuns(bookId);
  const lenses = useQuery({ queryKey: ['lens-list'], queryFn: api.listLens, staleTime: 60_000 });
  const names = new Map((lenses.data ?? []).map((lens) => [lens.id, lens.name]));
  const list = [...(runs.data ?? [])].sort((a, b) => ((a.startedAt ?? '') < (b.startedAt ?? '') ? 1 : -1)).slice(0, 4);
  return (
    <div className="empty-record">
      <span>分析记录</span>
      {list.length === 0 ? <p>{runs.isLoading ? '…' : '尚无分析记录。'}</p> : (
        <ul className="recent-runs">
          {list.map((run) => (
            <li key={run.id}>
              <button type="button" className="recent-book" onClick={() => useUi.getState().setView({ kind: 'analysis', bookId, runId: run.id })}>
                <span>{names.get(run.lensId) ?? '分析'} · {RUN_STATUS_LABEL[run.status]}</span>
                <span className="meta">{shortDateTime(run.startedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
