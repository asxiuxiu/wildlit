import { usePanelToggle } from '../workbench/usePanelToggle';
import { useChapters, useRunDetail, useRunGraph } from '../graph/data';
import { NodeInspector } from '../graph/inspector/NodeInspector';
import { RunDock } from './RunDock';
import { useActiveRun } from './useActiveRun';

/** 工作台右侧：节点检查器 */
export function AnalysisInspector() {
  const { runId } = useActiveRun();
  const graph = useRunGraph(runId);
  const run = useRunDetail(runId);
  const { toggle } = usePanelToggle('inspector');
  const scope = run.data ? { from: run.data.scope.chapterFrom, to: run.data.scope.chapterTo } : null;
  return <NodeInspector answering={!!run.data?.question} graph={graph.data} model={run.data?.modelRef ?? null} lensId={run.data?.lensId} scope={scope} loading={runId !== undefined && graph.isLoading} onCollapse={toggle} />;
}

/** 工作台底部：运行坞 */
export function AnalysisDock() {
  const { bookId, runId } = useActiveRun();
  const run = useRunDetail(runId);
  const graph = useRunGraph(runId);
  const chapters = useChapters(bookId ?? '');
  if (!runId) return null;
  return <RunDock run={run.data} graph={graph.data} chapters={chapters.data ?? []} />;
}
