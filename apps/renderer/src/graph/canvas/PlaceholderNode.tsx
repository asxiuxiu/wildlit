import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';

export type PlaceholderData = { typeLabel: string; title: string };
export type PlaceholderNodeType = Node<PlaceholderData, 'pending'>;

/**
 * 正在执行的 create_node 调用（真实 tool.start 事件）。明确写着「正在校验证据」，
 * 不冒充结果：校验失败即移除，成功后由实体节点在同一位置接替。
 */
function PlaceholderImpl({ data }: NodeProps<PlaceholderNodeType>) {
  return (
    <div className="node-card node-card-pending" role="status" aria-label={`正在创建：${data.title}`}>
      <Handle type="target" position={Position.Left} className="node-handle" isConnectable={false} />
      <div className="node-card-top"><span className="node-card-type">{data.typeLabel}</span><span className="pending-label">正在校验证据</span></div>
      <div className="node-card-title">{data.title}</div>
      <div className="node-card-bottom"><span className="state-tag" data-axis="pending">尚未创建</span></div>
      <Handle type="source" position={Position.Right} className="node-handle" isConnectable={false} />
    </div>
  );
}

export const PlaceholderNode = memo(PlaceholderImpl);
