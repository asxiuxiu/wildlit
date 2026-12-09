import type { GraphNode, ModelRef } from '@inkframe/shared';
import { shortDateTime } from '../labels';

export function SourceBlock({ node, model }: { node: GraphNode; model: ModelRef | null }) {
  return (
    <dl className="source-block">
      <dt>运行</dt><dd className="mono" title={node.runId}>{node.runId.slice(0, 8)}</dd>
      <dt>模型</dt><dd className="mono">{model ? model.modelId : '—'}</dd>
      <dt>创建</dt><dd>{shortDateTime(node.createdAt)}</dd>
      <dt>步骤</dt><dd className="mono">{node.createdBy ? `#${node.createdBy.seq} · ${node.createdBy.tool}` : '—'}</dd>
      <dt>节点 ID</dt><dd className="mono">{node.id}</dd>
    </dl>
  );
}
