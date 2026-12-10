import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useUi } from '../store';
import { invalidateMethods, useLinkedMethods, useMethods } from './data';

/**
 * 结论卡片上的「关联到已有方法」：把这条结论（连同节点与书）挂到一个已保存的方法下。
 * 跨书关联就从这里发生（METH-003）；已关联的方法以小字列出，点了进方法详情。
 */
export function LinkMethodButton({ conclusionId, testId }: { conclusionId: string; testId?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const linked = useLinkedMethods('conclusion', conclusionId);
  const methods = useMethods({});
  const setView = useUi((state) => state.setView);
  const showToast = useUi((state) => state.showToast);
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent): void => { if (!anchor.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);
  const linkedIds = new Set((linked.data ?? []).map((method) => method.id));
  const candidates = (methods.data ?? []).filter((method) => !linkedIds.has(method.id) && (!q.trim() || method.name.includes(q.trim()) || method.claim.includes(q.trim())));
  const link = async (methodId: string, name: string): Promise<void> => {
    setBusy(methodId);
    try {
      await api.addMethodLink(methodId, 'conclusion', conclusionId);
      invalidateMethods(methodId);
      setOpen(false);
      showToast({ message: `已关联到方法「${name}」`, action: { label: '查看', run: () => setView({ kind: 'method', methodId }) } });
    } catch (error) {
      showToast({ message: error instanceof ApiError ? error.message : '关联失败，请重试' });
    } finally {
      setBusy(null);
    }
  };
  return (
    <span className="menu-anchor" ref={anchor}>
      {(methods.data?.length ?? 0) > 0 ? <button type="button" className="btn-text" aria-expanded={open} onClick={() => setOpen(!open)} data-testid={testId}>关联到已有方法</button> : null}
      {(linked.data ?? []).map((method) => (
        <button key={method.id} type="button" className="linked-method" onClick={() => setView({ kind: 'method', methodId: method.id })} title="已关联的方法">◆ {method.name}</button>
      ))}
      {open ? (
        <div className="menu-popover" role="dialog" aria-label="选择方法" onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } }}>
          <input className="input" autoFocus value={q} placeholder="找一个方法" onChange={(event) => setQ(event.target.value)} />
          {candidates.length === 0 ? <p className="meta">没有可关联的方法。</p> : null}
          {candidates.slice(0, 8).map((method) => (
            <button key={method.id} type="button" className="menu-item" disabled={busy !== null} onClick={() => void link(method.id, method.name)} data-testid={`link-to-${method.id}`}>
              <span>{method.name}</span><span className="meta">{method.bookCount} 本书 · {method.caseCount} 个案例</span>
            </button>
          ))}
        </div>
      ) : null}
    </span>
  );
}
