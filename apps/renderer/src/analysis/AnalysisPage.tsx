import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useUi } from '../store';
import { RunPanel } from './RunPanel';
import { ResultStream } from './ResultStream';
import { StartRunDialog } from './StartRunDialog';

interface AnalysisPageProps {
  bookId: string;
  runId?: string;
}

export function AnalysisPage({ bookId, runId }: AnalysisPageProps) {
  const [book, setBook] = useState<{ title: string } | null>(null);
  const [showStartDialog, setShowStartDialog] = useState(!runId);
  const [currentRunId, setCurrentRunId] = useState(runId);
  const setView = useUi((state) => state.setView);
  const [history, setHistory] = useState<Array<{ id: string; status: string; startedAt: string | null }>>([]);
  useEffect(() => {
    api.listBooks().then((books) => {
      const found = books.find((b) => b.id === bookId);
      if (found) setBook({ title: found.title });
    });
  }, [bookId]);

  useEffect(() => {
    void api.listBookRuns(bookId).then(setHistory);
  }, [bookId, currentRunId]);

  const handleRunStarted = (newRunId: string) => {
    setCurrentRunId(newRunId);
    setShowStartDialog(false);
  };

  const handleBackToReader = () => {
    setView({ kind: 'reader', bookId });
  };

  return (
    <div className="analysis-page">
      <header className="analysis-header">
        <button type="button" className="btn btn-sm" onClick={handleBackToReader}>
          ← 返回阅读
        </button>
        <h1>{book?.title ?? '加载中…'} · 拆书分析</h1>
        {!showStartDialog && (
          <button type="button" className="btn btn-sm btn-primary" onClick={() => setShowStartDialog(true)}>
            新建分析
          </button>
        )}
        {history.length > 0 && (
          <select className="select" aria-label="历史分析" value={currentRunId ?? ''} onChange={(event) => { setCurrentRunId(event.target.value); setShowStartDialog(false); }}>
            <option value="">选择历史分析</option>
            {history.map((run) => <option key={run.id} value={run.id}>{new Date(run.startedAt ?? '').toLocaleString('zh-CN')} · {run.status}</option>)}
          </select>
        )}
      </header>

      {showStartDialog ? (
        <StartRunDialog bookId={bookId} onStarted={handleRunStarted} onCancel={() => setShowStartDialog(false)} />
      ) : currentRunId ? (
        <div className="analysis-content">
          <ResultStream runId={currentRunId} />
          <RunPanel runId={currentRunId} />
        </div>
      ) : (
        <div className="analysis-empty">
          <p>还没有运行记录</p>
          <button type="button" className="btn btn-primary" onClick={() => setShowStartDialog(true)}>
            开始第一次分析
          </button>
        </div>
      )}
    </div>
  );
}
