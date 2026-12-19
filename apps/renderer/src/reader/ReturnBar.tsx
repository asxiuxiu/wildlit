import { useRunGraph } from '../graph/data';
import { useGraphUi } from '../graph/state';
import { back } from './jump';

export function ReturnBar() {
  const top = useGraphUi((state) => state.stack.at(-1));
  const evidence = useGraphUi((state) => state.evidenceFocus);
  const graph = useRunGraph(top?.runId ?? undefined);
  if (!top) return null;
  const nodeId = evidence?.runId === top.runId ? evidence.nodeId
    : top.focus.kind === 'graph-node' ? top.focus.id : top.selection;
  const title = graph.data?.nodes.find((node) => node.id === nodeId)?.title ?? '分析';
  return (
    <div className="return-bar" role="navigation" aria-label="返回分析">
      <button type="button" className="return-button" onClick={() => back()} data-testid="return-bar">
        <span aria-hidden="true">←</span> 返回：{title}<kbd>Backspace</kbd>
      </button>
    </div>
  );
}
