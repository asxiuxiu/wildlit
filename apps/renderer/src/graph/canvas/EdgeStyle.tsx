import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type Edge, type EdgeProps } from '@xyflow/react';

export type SemanticEdgeData = { label: string; note: string; highlighted: boolean };
export type SemanticEdgeType = Edge<SemanticEdgeData, 'semantic'>;

/** 边只表达语义关系：默认 1px borderStrong，与选中节点相连时 accent 1.5px；不用线型冒充证据强弱。 */
function SemanticEdgeImpl({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<SemanticEdgeType>) {
  const [path, labelX, labelY] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10, offset: 18 });
  const highlighted = data?.highlighted ?? false;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className="semantic-edge" data-highlighted={highlighted} interactionWidth={14} />
      {data?.label ? (
        <EdgeLabelRenderer>
          <div
            className="edge-label nodrag nopan"
            data-highlighted={highlighted}
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            title={data.note || data.label}
          >
            {data.label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}

export const SemanticEdge = memo(SemanticEdgeImpl);
