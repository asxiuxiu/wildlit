import { useState } from 'react';
import type { GraphEvidence } from '@inkframe/shared';
import { Modal } from '../../components/Modal';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import { useUi } from '../../store';
import { errorText } from '../edit';
import { MISMATCH_LABEL } from '../labels';

/**
 * 证据失配：展示保存的原始引文与原因，不跳转、不猜测（DEC-033 / GRAPH-026）。
 * 「重新定位」按保存的引文在原文中重新查找，只有唯一命中才更新位置。
 */
export function MismatchDialog({ evidence, runId, onClose }: { evidence: GraphEvidence; runId?: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const showToast = useUi((state) => state.showToast);
  const relocate = async (): Promise<void> => {
    setBusy(true);
    setResult(null);
    try {
      const response = await api.relocateEvidence(evidence.id);
      if (response.status === 'resolved' && response.anchor) {
        if (runId) await queryClient.invalidateQueries({ queryKey: ['graph', runId] });
        showToast({ message: `已重新定位到第 ${response.anchor.chapterOrdinal} 章 §${response.anchor.paragraph}` });
        onClose();
        return;
      }
      setResult(response.candidates > 1 ? `引文在原文中出现了 ${response.candidates} 处以上，无法确定是哪一处，仍保留为待定位。` : '原文中仍然找不到这段引文，仍保留为待定位。');
    } catch (err) {
      setResult(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title="证据无法可靠定位" onClose={onClose} testId="mismatch-dialog">
      <div className="modal-body">
        <span className="badge" data-tone="warn">待定位 · 不跳转</span>
        <section>
          <h4 className="modal-label">保存的原始引文</h4>
          <blockquote className="snapshot-quote">「{evidence.quote}」</blockquote>
        </section>
        <section>
          <h4 className="modal-label">为什么对不上原文</h4>
          <p>{MISMATCH_LABEL[evidence.mismatchReason ?? 'unresolved']}</p>
          <p>系统不会滚动到猜测的位置，历史证据与快照会一直保留。</p>
        </section>
        {result ? <p className="hint-bar" role="status" data-testid="relocate-result">{result}</p> : <p className="modal-hint">重新定位会按保存的引文在原文中逐字查找；只有唯一命中才更新位置，多处命中或找不到都不会猜。</p>}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>保留待定位</button>
        <button type="button" className="btn btn-primary" onClick={() => void relocate()} disabled={busy} data-testid="relocate">{busy ? '正在查找…' : '重新定位原文'}</button>
      </div>
    </Modal>
  );
}
