import { useState } from 'react';
import type { ChapterRow } from '@inkframe/shared';
import { Modal } from '../components/Modal';
import { api } from '../lib/api';
import { queryClient } from '../lib/queryClient';

/** 范围扩大确认：阻塞、默认焦点在「拒绝」、Esc = 拒绝（S2 §2.4）。 */
export function ScopeRequestDialog({ runId, request, chapters }: { runId: string; request: { reason: string; chapters: number[]; addedChars: number }; chapters: ChapterRow[] }) {
  const [busy, setBusy] = useState(false);
  const decide = async (approved: boolean): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try { await api.decideRunScope(runId, approved); } catch { /* 已被超时或取消处理 */ }
    finally { void queryClient.invalidateQueries({ queryKey: ['run', runId] }); }
  };
  const max = Math.max(...request.chapters);
  return (
    <Modal title="需要读取更多原文" onClose={() => void decide(false)} initialFocus="[data-default]" width={480}>
      <div className="modal-body">
        <section><h4 className="modal-label">原因</h4><p>{request.reason}</p></section>
        <section>
          <h4 className="modal-label">将要读取</h4>
          <ul className="scope-list">
            {request.chapters.map((ordinal) => {
              const chapter = chapters.find((item) => item.ordinal === ordinal);
              return <li key={ordinal}><span>{chapter?.title ?? `第 ${ordinal} 章`}</span><span className="mono meta">{chapter ? `${chapter.chars.toLocaleString('zh-CN')} 字` : ''}</span></li>;
            })}
          </ul>
          <p className="meta">不会读取：第 {max + 1} 章及之后 · 追加 {request.addedChars.toLocaleString('zh-CN')} 字</p>
        </section>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" data-default onClick={() => void decide(false)} disabled={busy}>拒绝</button>
        <button type="button" className="btn btn-primary" onClick={() => void decide(true)} disabled={busy}>允许并继续</button>
      </div>
    </Modal>
  );
}
