import { useState } from 'react';
import type { GraphEdge, GraphNode, LensTypesResponse } from '@inkframe/shared';
import { api } from '../../lib/api';
import { useUi } from '../../store';
import { errorText, refreshNode } from '../edit';

interface RelationListProps {
  nodeId: string;
  edges: GraphEdge[];
  nodes: Map<string, GraphNode>;
  onSelect: (id: string) => void;
  /** 给出时可以增删关系（S4 起开放） */
  editable?: { node: GraphNode; types: LensTypesResponse | null };
}

export function RelationList({ nodeId, edges, nodes, onSelect, editable }: RelationListProps) {
  const related = edges.filter((edge) => edge.from === nodeId || edge.to === nodeId);
  const showToast = useUi((state) => state.showToast);
  const [error, setError] = useState<string | null>(null);

  const remove = async (edge: GraphEdge): Promise<void> => {
    if (!editable) return;
    setError(null);
    try {
      const result = await api.removeEdge(nodeId, edge.id);
      refreshNode(editable.node.runId, result.node);
      showToast({
        message: `已删除关系「${edge.typeLabel}」`,
        action: {
          label: '撤销',
          run: async () => {
            const revision = (await api.listRevisions(nodeId)).find((item) => item.op === 'edge.remove' && item.patch.edgeId === edge.id && item.revertible);
            if (revision) refreshNode(editable.node.runId, (await api.revert(nodeId, revision.id)).node);
          },
        },
      });
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <>
      {related.length === 0 ? <p className="inspector-empty">没有与其他卡片的关系。</p> : (
        <ul className="relation-list">
          {related.map((edge) => {
            const outgoing = edge.from === nodeId;
            const other = nodes.get(outgoing ? edge.to : edge.from);
            return (
              <li key={edge.id} className="relation-item">
                <div className="relation-line">
                  <button type="button" className="relation-row" disabled={!other} onClick={() => other && onSelect(other.id)} title={edge.note || undefined}>
                    <span className="relation-dir" aria-label={outgoing ? '指向' : '来自'}>{outgoing ? '→' : '←'}</span>
                    <span className="relation-type" data-structural={edge.type === 'contains'}>{edge.typeLabel}</span>
                    <span className="relation-target">{other ? other.title : '（已不在当前筛选中）'}</span>
                    {edge.origin === 'user' ? <span className="relation-origin" title="我添加的关系">我</span> : null}
                  </button>
                  {editable ? <button type="button" className="relation-remove" aria-label={`删除关系 ${edge.typeLabel} ${other?.title ?? ''}`} title="删除这条关系" onClick={() => void remove(edge)}>×</button> : null}
                </div>
                {edge.note ? <p className="relation-note">{edge.note}</p> : null}
              </li>
            );
          })}
        </ul>
      )}
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      {editable ? <AddRelationForm node={editable.node} types={editable.types} nodes={nodes} edges={edges} /> : null}
    </>
  );
}

function AddRelationForm({ node, types, nodes, edges }: { node: GraphNode; types: LensTypesResponse | null; nodes: Map<string, GraphNode>; edges: GraphEdge[] }) {
  const [open, setOpen] = useState(false);
  const relationTypes = types?.relationTypes ?? [];
  const [type, setType] = useState('');
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const linked = new Set(edges.filter((edge) => edge.from === node.id || edge.to === node.id).map((edge) => (edge.from === node.id ? edge.to : edge.from)));
  const candidates = [...nodes.values()].filter((item) => item.id !== node.id && !linked.has(item.id));
  const chosen = relationTypes.find((item) => item.type === (type || relationTypes[0]?.type));

  if (!open) return <button type="button" className="btn-text relation-add-open" onClick={() => setOpen(true)} disabled={candidates.length === 0} data-testid="relation-add-open">+ 添加关系</button>;
  const submit = async (): Promise<void> => {
    const target = to || candidates[0]?.id;
    if (!chosen || !target) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.addEdge(node.id, { to: target, type: chosen.type, ...(note.trim() ? { note: note.trim() } : {}) });
      refreshNode(node.runId, result.node);
      setOpen(false);
      setNote('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="relation-add" data-testid="relation-add" onSubmit={(event) => { event.preventDefault(); void submit(); }} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); } }}>
      <div className="relation-add-row">
        <span className="meta">这张卡片</span>
        <select className="select" value={chosen?.type ?? ''} onChange={(event) => setType(event.target.value)} aria-label="关系类型" data-testid="relation-type">
          {relationTypes.map((item) => <option key={item.type} value={item.type}>{item.label}{item.structural ? '（结构）' : ''}</option>)}
        </select>
      </div>
      <select className="select" value={to || candidates[0]?.id || ''} onChange={(event) => setTo(event.target.value)} aria-label="目标卡片" data-testid="relation-target">
        {candidates.map((item) => <option key={item.id} value={item.id}>{item.typeLabel} · {item.title}</option>)}
      </select>
      {chosen ? <p className="relation-guide">{chosen.structural ? '结构关系：所选卡片是这个判断的下层。下层以后改动时，这里会提示「可能过期」。' : chosen.guide.replace(/from/g, '这张卡片').replace(/to/g, '所选卡片')}</p> : null}
      <input className="input" value={note} onChange={(event) => setNote(event.target.value)} placeholder="一句话说明（可选）" maxLength={200} aria-label="关系说明" />
      {error ? <p className="field-error" role="alert">{error}</p> : null}
      <div className="editor-actions">
        <button type="button" className="btn btn-sm" onClick={() => setOpen(false)} disabled={busy}>取消</button>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !chosen || candidates.length === 0} data-testid="relation-add-submit">添加</button>
      </div>
    </form>
  );
}
