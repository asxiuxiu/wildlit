import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { GraphNode } from '@inkframe/shared';
import { EvidenceCount, OriginTag, ReviewTag, StateGlyph, ValidityTag } from '../StateBadges';

export type NodeCardData = {
  node: GraphNode;
  evidenceTotal: number;
  evidenceLocated: number;
  /** 本次打开后才由真实事件创建的节点，原地淡入 */
  entering: boolean;
  related: boolean;
  /** Ctrl/Cmd+点击多选中 */
  picked?: boolean;
  planning?: boolean;
};

export type NodeCardNode = Node<NodeCardData, 'card'>;

function NodeCardImpl({ data, selected }: NodeProps<NodeCardNode>) {
  const { node, evidenceTotal, evidenceLocated, entering, related, picked = false } = data;
  const stale = node.validity === 'potentially_stale';
  return (
    <div
      className="node-card"
      data-selected={selected}
      data-related={related}
      data-picked={picked}
      data-stale={stale}
      data-incomplete={node.incomplete}
      data-entering={entering}
      data-origin={node.origin}
      data-testid={`flow-node-${node.id}`}
      data-focus-id={node.id}
    >
      <Handle id="l" type="target" position={Position.Left} className="node-handle" isConnectable={false} />
      <Handle id="t" type="target" position={Position.Top} className="node-handle" isConnectable={false} />
      <Handle id="lt" type="source" position={Position.Left} className="node-handle" isConnectable={false} />
      <Handle id="bs" type="source" position={Position.Bottom} className="node-handle" isConnectable={false} />
      <Handle id="ts" type="source" position={Position.Top} className="node-handle" isConnectable={false} />
      <Handle id="bt" type="target" position={Position.Bottom} className="node-handle" isConnectable={false} />
      <Handle id="rt" type="target" position={Position.Right} className="node-handle" isConnectable={false} />
      <div className="node-card-top">
        <span className="node-card-type">{node.typeLabel}</span>
        {node.review === 'disputed' ? <span className="node-card-flag" data-value="disputed">△ 有争议</span> : null}
        {data.planning
          ? node.chapterOrdinal !== null && <span className="meta">第 {node.chapterOrdinal} 章</span>
          : <OriginTag origin={node.origin} />}
      </div>
      <div className="node-card-title" title={node.title}>{node.title}</div>
      {data.planning ? <div className="meta">{node.type === 'idea' ? node.summary : node.summary ? `笔记 · ${node.summary.length} 字` : '待补充笔记'}</div> : <div className="node-card-bottom">
        {node.incomplete ? <span className="state-tag" data-axis="incomplete">未完成</span> : <ReviewTag review={node.review} />}
        <ValidityTag validity={node.validity} />
        {node.conclusionCount > 0 ? <span className="state-tag" data-axis="origin" data-value="user" title={`有我的结论 ${node.conclusionCount} 条`} data-testid="card-mine"><StateGlyph kind="dot" />我</span> : null}
        <span className="spacer" />
        {node.incomplete ? null : <EvidenceCount total={evidenceTotal} located={evidenceLocated} />}
      </div>}
      {stale ? <span className="node-card-fold" aria-hidden="true" /> : null}
      {picked ? <span className="node-card-pick" aria-label="已加入多选">✓</span> : null}
      <Handle id="r" type="source" position={Position.Right} className="node-handle" isConnectable={false} />
    </div>
  );
}

export const NodeCard = memo(NodeCardImpl);
