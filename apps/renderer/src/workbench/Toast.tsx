import { useEffect, useState } from 'react';
import { useUi } from '../store';

/** 轻量结果提示（交互契约 §六）：只承载轻量结果；带撤销时在 ttl 内可点，不抢焦点 */
export function ToastHost() {
  const toast = useUi((state) => state.toast);
  const dismiss = useUi((state) => state.dismissToast);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => dismiss(toast.id), toast.ttlMs);
    return () => window.clearTimeout(timer);
  }, [toast, dismiss]);
  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite" data-testid="toast" key={toast.id} style={{ ['--toast-ttl' as string]: `${toast.ttlMs}ms` }}>
      <span className="toast-text">{toast.message}</span>
      {toast.action ? (
        <button type="button" className="toast-action" disabled={busy} onClick={async () => {
          setBusy(true);
          try { await toast.action!.run(); } finally { setBusy(false); dismiss(toast.id); }
        }} data-testid="toast-action">{toast.action.label}</button>
      ) : null}
      <button type="button" className="toast-close" aria-label="关闭提示" onClick={() => dismiss(toast.id)}>×</button>
      {toast.action ? <span className="toast-timer" aria-hidden="true" /> : null}
    </div>
  );
}
