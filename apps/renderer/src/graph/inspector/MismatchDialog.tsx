import type { GraphEvidence } from '@inkframe/shared';
import { Modal } from '../../components/Modal';
import { MISMATCH_LABEL } from '../labels';

/** 证据失配：只展示保存的原始引文与原因，不跳转、不猜测；重新定位在 S4 开放（DEC-033 / GRAPH-026）。 */
export function MismatchDialog({ evidence, onClose }: { evidence: GraphEvidence; onClose: () => void }) {
  return (
    <Modal title="证据无法可靠定位" onClose={onClose} testId="mismatch-dialog">
      <div className="modal-body">
        <span className="badge" data-tone="warn">待定位 · 不跳转</span>
        <section>
          <h4 className="modal-label">保存的原始引文</h4>
          <blockquote className="snapshot-quote">「{evidence.quote}」</blockquote>
        </section>
        <section>
          <h4 className="modal-label">失配原因</h4>
          <p>{MISMATCH_LABEL[evidence.mismatchReason ?? 'unresolved']}</p>
          <p>系统不会滚动到猜测的位置，历史证据与快照会一直保留。</p>
        </section>
        <p className="modal-hint">重新选择原文范围将在 S4「讨论与结论」阶段开放；在那之前，这条证据保留为待定位。</p>
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onClose}>保留待定位</button>
        <button type="button" className="btn btn-primary" disabled title="S4 开放">重新定位原文</button>
      </div>
    </Modal>
  );
}
