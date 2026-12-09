import type { GraphEdge, GraphNode } from '@inkframe/shared';

interface RelationListProps {
  nodeId: string;
  edges: GraphEdge[];
  nodes: Map<string, GraphNode>;
  onSelect: (id: string) => void;
}

export function RelationList({ nodeId, edges, nodes, onSelect }: RelationListProps) {
  const related = edges.filter((edge) => edge.from === nodeId || edge.to === nodeId);
  if (related.length === 0) return <p className="inspector-empty">没有与其他节点的关系。</p>;
  return (
    <ul className="relation-list">
      {related.map((edge) => {
        const outgoing = edge.from === nodeId;
        const other = nodes.get(outgoing ? edge.to : edge.from);
        return (
          <li key={edge.id}>
            <button type="button" className="relation-row" disabled={!other} onClick={() => other && onSelect(other.id)} title={edge.note || undefined}>
              <span className="relation-dir" aria-label={outgoing ? '指向' : '来自'}>{outgoing ? '→' : '←'}</span>
              <span className="relation-type">{edge.typeLabel}</span>
              <span className="relation-target">{other ? other.title : '（已不在当前筛选中）'}</span>
            </button>
            {edge.note ? <p className="relation-note">{edge.note}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
