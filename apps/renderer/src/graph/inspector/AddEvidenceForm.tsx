import { useState } from 'react';
import type { EvidenceRole, GraphNode } from '@inkframe/shared';
import { api } from '../../lib/api';
import { errorText, refreshNode } from '../edit';

const ROLES: Array<{ key: EvidenceRole; label: string }> = [
  { key: 'supports', label: '支持' },
  { key: 'contradicts', label: '反对' },
  { key: 'illustrates', label: '例证' },
];

/** 手动添加证据（DEC-035）：粘贴原文，由服务端在书里唯一定位；找不到或多处命中都不保存，不猜位置 */
export function AddEvidenceForm({ node }: { node: GraphNode }) {
  const [open, setOpen] = useState(false);
  const [quote, setQuote] = useState('');
  const [role, setRole] = useState<EvidenceRole>('supports');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return <button type="button" className="btn btn-sm add-evidence-open" onClick={() => setOpen(true)} data-testid="add-evidence-open">+ 添加证据</button>;
  const submit = async (): Promise<void> => {
    if (quote.trim().length < 6 || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.addEvidence(node.id, { quote: quote.trim(), role, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      refreshNode(node.runId, result.node);
      setQuote('');
      setReason('');
      setOpen(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="add-evidence" data-testid="add-evidence" onSubmit={(event) => { event.preventDefault(); void submit(); }} onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); setOpen(false); } }}>
      <label className="form-field">
        <span>原文 <span className="meta">从阅读器逐字复制，至少 6 字</span></span>
        <textarea className="textarea" rows={3} value={quote} onChange={(event) => setQuote(event.target.value)} autoFocus data-testid="add-evidence-quote" />
      </label>
      <div className="segmented" role="radiogroup" aria-label="证据作用">
        {ROLES.map((item) => <button key={item.key} type="button" role="radio" aria-checked={role === item.key} className="segment" onClick={() => setRole(item.key)}>{item.label}</button>)}
      </div>
      <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="理由（可选）" maxLength={200} aria-label="添加理由" />
      {error ? <p className="field-error" role="alert" data-testid="add-evidence-error">{error}</p> : null}
      <div className="editor-actions">
        <button type="button" className="btn btn-sm" onClick={() => setOpen(false)} disabled={busy}>取消</button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || quote.trim().length < 6} data-testid="add-evidence-submit">{busy ? '正在定位…' : '定位并添加'}</button>
      </div>
    </form>
  );
}
