import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type Edge, type EdgeProps } from '@xyflow/react';
import { routeEdge, type RouteBox } from './route';

export type SemanticEdgeData = { label: string; note: string; highlighted: boolean; muted: boolean; boxes: RouteBox[] };
export type SemanticEdgeType = Edge<SemanticEdgeData, 'semantic'>;

/** 边只表达语义关系：默认 1px borderStrong，与选中节点相连时 accent 1.5px；不用线型冒充证据强弱。 */
function SemanticEdgeImpl({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd }: EdgeProps<SemanticEdgeType>) {
  const route = data && routeEdge([sourceX, sourceY], [targetX, targetY], sourcePosition, targetPosition, data.boxes);
  const [path, labelX, labelY] = route ?? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 10, offset: 18 });
  const highlighted = data?.highlighted ?? false;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} className="semantic-edge" data-highlighted={highlighted} data-muted={data?.muted} interactionWidth={14} />
      {data?.label && !data.muted ? (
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
