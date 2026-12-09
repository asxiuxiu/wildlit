import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { RunStatus } from '@inkframe/shared';
import { RunHeader } from './RunHeader';
import { ToolCallList } from './ToolCallList';

interface RunPanelProps {
  runId: string;
}

interface RunData {
  status: RunStatus;
  paused: boolean;
  tokenIn: number;
  tokenOut: number;
  error: string | null;
  scopeRequest: { reason: string; chapters: number[]; addedChars: number } | null;
  toolCalls: Array<{
    id: string;
    seq: number;
    tool: string;
    args: unknown;
    result: unknown;
    ok: boolean;
    error: string | null;
    durationMs: number | null;
    at: string;
  }>;
}

export function RunPanel({ runId }: RunPanelProps) {
  const [run, setRun] = useState<RunData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const loadRun = async () => {
      try {
        const data = await api.getRun(runId);
        setRun(data);
      } catch (error) {
        console.error('加载运行失败', error);
      } finally {
        setLoading(false);
      }
    };

    loadRun();
    const interval = setInterval(loadRun, 2000);
    return () => clearInterval(interval);
  }, [runId]);

  const handlePause = async () => {
    await api.pauseRun(runId);
    const data = await api.getRun(runId);
    setRun(data);
  };

  const handleResume = async () => {
    await api.resumeRun(runId);
    const data = await api.getRun(runId);
    setRun(data);
  };

  const handleCancel = async () => {
    await api.cancelRun(runId);
    const data = await api.getRun(runId);
    setRun(data);
  };

  if (loading || !run) {
    return <div className="run-panel loading">加载中…</div>;
  }

  return (
    <div className="run-panel">
      <RunHeader
        status={run.status}
        paused={run.paused}
        tokenIn={run.tokenIn}
        tokenOut={run.tokenOut}
        onPause={handlePause}
        onResume={handleResume}
        onCancel={handleCancel}
      />
      {run.error && <div className="error-message" role="alert">{run.error}</div>}
      {run.scopeRequest && run.status === 'awaiting_scope' && (
        <div className="scope-request" role="dialog" aria-modal="true" aria-label="需要读取更多原文">
          <h3>需要读取更多原文</h3>
          <p>{run.scopeRequest.reason}</p>
          <p>将要读取：第 {run.scopeRequest.chapters.join('、')} 章 · {run.scopeRequest.addedChars} 字</p>
          <div className="dialog-actions">
            <button type="button" className="btn" autoFocus onClick={() => void api.decideRunScope(runId, false)}>拒绝</button>
            <button type="button" className="btn btn-primary" onClick={() => void api.decideRunScope(runId, true)}>允许并继续</button>
          </div>
        </div>
      )}
      <ToolCallList calls={run.toolCalls} />
    </div>
  );
}
