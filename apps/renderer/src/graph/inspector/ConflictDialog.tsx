import { useState } from 'react';
import type { GraphNode, PatchNodeRequest } from '@inkframe/shared';
import { Modal } from '../../components/Modal';
import { REVIEW_LABEL, shortDateTime } from '../labels';
import { DiffText } from './DiffText';

interface ConflictDialogProps {
  mine: PatchNodeRequest;
  current: GraphNode;
  typeLabel: (type: string) => string;
  busy?: boolean;
  onOverwrite: () => void;
  onCancel: () => void;
}

const fieldText = (key: string, value: unknown, typeLabel: (type: string) => string): string => {
  if (value === undefined || value === null) return '';
  if (key === 'type') return typeLabel(String(value));
  if (key === 'review') return REVIEW_LABEL[value as keyof typeof REVIEW_LABEL] ?? String(value);
  if (typeof value === 'object') return Object.entries(value as Record<string, unknown>).map(([k, v]) => `${k}：${Array.isArray(v) ? v.join('、') : String(v)}`).join('\n');
  return String(value);
};

const LABEL: Record<string, string> = { title: '标题', summaryMd: '摘要', type: '类型', attrs: '属性', review: '审阅' };

/**
 * 乐观锁冲突（S4 §4.3）：说明发生了什么，给出「查看差异 / 覆盖 / 取消」。不自动合并（S4-5）。
 * 取消不丢你的草稿：编辑框保持打开，可以对照当前版本重新改。
 */
export function ConflictDialog({ mine, current, typeLabel, busy, onOverwrite, onCancel }: ConflictDialogProps) {
  const [showDiff, setShowDiff] = useState(false);
  const saved: Record<string, unknown> = { title: current.title, summaryMd: current.summary, type: current.type, attrs: current.attrs, review: current.review };
  const fields = (Object.keys(LABEL) as Array<keyof typeof LABEL>).filter((key) => mine[key as keyof PatchNodeRequest] !== undefined);
  return (
    <Modal title="该节点已被修改" onClose={onCancel} width={560} testId="conflict-dialog">
      <div className="modal-body">
        <p>你开始编辑之后，这个节点在别处被保存过（{shortDateTime(current.updatedAt)}）。系统不会自动合并两份修改。</p>
        <button type="button" className="btn btn-sm conflict-toggle" aria-expanded={showDiff} onClick={() => setShowDiff((value) => !value)} data-testid="conflict-diff-toggle">{showDiff ? '收起差异' : '查看差异'}</button>
        {showDiff ? (
          <dl className="conflict-diff" data-testid="conflict-diff">
            {fields.map((key) => (
              <div key={key}>
                <dt>{LABEL[key]}</dt>
                <dd><span className="conflict-legend">已保存 → 你的</span><DiffText before={fieldText(key, saved[key], typeLabel)} after={fieldText(key, mine[key as keyof PatchNodeRequest], typeLabel)} mode={key === 'title' || key === 'summaryMd' ? 'text' : 'lines'} /></dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>取消，继续编辑</button>
        <button type="button" className="btn btn-danger" onClick={onOverwrite} disabled={busy} data-testid="conflict-overwrite">{busy ? '正在保存…' : '用我的覆盖'}</button>
      </div>
    </Modal>
  );
}
