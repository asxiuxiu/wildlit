import { useState } from 'react';
import type { GraphNode } from '@inkframe/shared';
import { api } from '../../lib/api';
import { useUi } from '../../store';
import { StateGlyph } from '../StateBadges';
import { errorText, refreshNode } from '../edit';

interface StaleBannerProps {
  node: GraphNode;
  nodes: Map<string, GraphNode>;
  onSelect: (id: string) => void;
  onRecheck: () => void;
}

/**
 * 可能过期提示条（S4 §5.2）：不是弹窗。说明哪几个下层变了；
 * 「确认仍有效」只更新下层快照，内容一个字不改；「重新检查」发起局部运行，先确认范围。
 */
export function StaleBanner({ node, nodes, onSelect, onRecheck }: StaleBannerProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const showToast = useUi((state) => state.showToast);
  if (node.validity !== 'potentially_stale') return null;
  const changed = node.staleChildren;
  const ack = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.ackFresh(node.id);
      refreshNode(node.runId, result.node);
      showToast({ message: '已确认仍有效，节点内容没有改动' });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="stale-banner" role="status" data-testid="stale-banner">
      <p className="stale-text">
        <StateGlyph kind="stale" />
        <span>{changed === null ? '下层节点已变化' : `下层 ${changed.length} 个节点已变化`}，这个判断可能不再准确。</span>
      </p>
      {changed && changed.length > 0 ? (
        <ul className="stale-children" aria-label="变化的下层节点">
          {changed.map((id) => {
            const child = nodes.get(id);
            return (
              <li key={id}>
                {child ? <button type="button" className="chip-link" onClick={() => onSelect(id)}>「{child.title}」</button> : <span className="meta">已移除的下层节点</span>}
              </li>
            );
          })}
        </ul>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="stale-actions">
        <button type="button" className="btn btn-sm" onClick={onRecheck} disabled={busy} data-testid="stale-recheck">重新检查</button>
        <button type="button" className="btn btn-sm" onClick={() => void ack()} disabled={busy} data-testid="stale-ack">{busy ? '正在确认…' : '确认仍有效'}</button>
      </div>
    </section>
  );
}
