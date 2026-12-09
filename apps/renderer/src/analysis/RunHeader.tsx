import type { RunStatus } from '@inkframe/shared';

interface RunHeaderProps {
  status: RunStatus;
  paused: boolean;
  tokenIn: number;
  tokenOut: number;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void;
}

export function RunHeader({ status, paused, tokenIn, tokenOut, onPause, onResume, onCancel }: RunHeaderProps) {
  const statusText = {
    queued: '排队中',
    running: paused ? '已暂停' : '运行中',
    done: '已完成',
    failed: '失败',
    cancelled: '已取消',
    awaiting_scope: '等待确认',
  }[status];

  const statusIcon = {
    queued: '○',
    running: paused ? '⏸' : '●',
    done: '●',
    failed: '✕',
    cancelled: '◼',
    awaiting_scope: '⏸',
  }[status];

  return (
    <div className="run-header">
      <div className="run-status">
        <span className={`status-icon status-${status}`}>{statusIcon}</span>
        <span className="status-text">{statusText}</span>
      </div>

      <div className="run-budget">
        <span className="budget-item">token {((tokenIn + tokenOut) / 1000).toFixed(1)}k / 180k</span>
      </div>

      <div className="run-actions">
        {status === 'running' && !paused && (
          <button type="button" className="btn btn-sm" onClick={onPause}>
            暂停
          </button>
        )}
        {status === 'running' && paused && (
          <button type="button" className="btn btn-sm" onClick={onResume}>
            继续
          </button>
        )}
        {(status === 'running' || status === 'awaiting_scope') && (
          <button type="button" className="btn btn-sm btn-danger" onClick={onCancel}>
            取消
          </button>
        )}
      </div>
    </div>
  );
}
