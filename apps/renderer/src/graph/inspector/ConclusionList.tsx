import { Capture } from '../../collection/Editor';
import { useState } from 'react';
import type { Conclusion, GraphNode } from '@inkframe/shared';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/queryClient';
import { openCreateExercise } from '../../practice/start';
import { useNodeConclusions } from '../discussion';
import { errorText, refreshNode } from '../edit';
import { ReviewTag, StateGlyph } from '../StateBadges';
import { LinkMethodButton } from '../../methods/LinkMethod';
import { openMethodEditor } from '../../methods/data';

const ORDINAL = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];

interface ConclusionListProps {
  node: GraphNode;
  onWrite: (editing?: Conclusion) => void;
}

/**
 * 我的结论：与 AI 草稿视觉分开——实心圆「我」、左侧实线、独立区块。
 * 可挂多条候选解释（DEC-047），主结论用 ● 标出，切换只改 primary 位。
 */
export function ConclusionList({ node, onWrite }: ConclusionListProps) {
  const query = useNodeConclusions(node.id);
  const [removing, setRemoving] = useState<Conclusion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = query.data ?? [];

  const mutate = async (task: () => Promise<unknown>): Promise<void> => {
    setError(null);
    try {
      await task();
      await queryClient.invalidateQueries({ queryKey: ['conclusions', node.id] });
      refreshNode(node.runId);
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <section className="conclusion-section" aria-label="我的结论" data-testid="conclusion-section">
      <h3>
        <span className="conclusion-heading"><StateGlyph kind="dot" />我的结论{list.length > 0 ? <span className="meta"> · {list.length} 条</span> : null}</span>
        {list.length > 0 ? <button type="button" className="btn-text" onClick={() => onWrite()} data-testid="conclusion-add">+ 添加另一种解释</button> : null}
      </h3>
      {query.isLoading ? <div className="skeleton" style={{ width: '70%' }} /> : null}
      {!query.isLoading && list.length === 0 ? (
        <div className="conclusion-empty">
          <p>还没有你的判断。讨论之后可以整理成自己的结论，AI 和重新分析都不会改写它。</p>
          <button type="button" className="btn btn-sm" onClick={() => onWrite()} data-testid="conclusion-write">写我的结论</button>
        </div>
      ) : null}
      {list.length > 0 ? (
        <ol className="conclusion-list">
          {list.map((item, index) => (
            <li key={item.id} className="conclusion-item" data-primary={item.primary} data-testid={`conclusion-${index}`}>
              <div className="conclusion-row">
                <span className="conclusion-index" aria-hidden="true">{ORDINAL[index] ?? `${index + 1}.`}</span>
                {item.primary ? <span className="conclusion-primary" title="主结论">● 主结论</span> : null}
                <span className="spacer" />
                <ReviewTag review={item.review} />
              </div>
              <p className="conclusion-body">{item.bodyMd}</p>
              {item.appliesWhen || item.notWhen ? (
                <dl className="conclusion-when">
                  {item.appliesWhen ? <><dt>适用</dt><dd>{item.appliesWhen}</dd></> : null}
                  {item.notWhen ? <><dt>不适用</dt><dd>{item.notWhen}</dd></> : null}
                </dl>
              ) : null}
              <div className="conclusion-actions">
                {!item.primary ? <button type="button" className="btn-text" onClick={() => void mutate(() => api.patchConclusion(item.id, { primaryFlag: true }))} data-testid={`conclusion-primary-${index}`}>设为主结论</button> : null}
                <button type="button" className="btn-text" onClick={() => onWrite(item)}>编辑</button>
                <button type="button" className="btn-text" onClick={() => openCreateExercise({ sourceKind: 'conclusion', sourceId: item.id })} data-testid={`conclusion-practice-${index}`}>用这条结论练习</button>
                <Capture kind="conclusion" id={item.id} />
                <button type="button" className="btn-text" onClick={() => openMethodEditor({ source: { kind: 'conclusion', id: item.id } })} data-testid={`conclusion-method-${index}`}>存为方法</button>
                <LinkMethodButton conclusionId={item.id} testId={`conclusion-link-${index}`} />
                <button type="button" className="btn-text btn-text-danger" onClick={() => setRemoving(item)}>删除</button>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {removing ? (
        <ConfirmDialog
          title="删除这条结论？"
          message={removing.primary && list.length > 1 ? '它是主结论，删除后最近的一条候选会成为主结论。记录会保留在数据里，但不再显示。' : '记录会保留在数据里，但不再显示。'}
          confirmLabel="删除"
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => { const target = removing; setRemoving(null); void mutate(() => api.deleteConclusion(target.id)); }}
        />
      ) : null}
    </section>
  );
}
