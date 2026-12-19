import { LanguageExampleAttrsSchema, type SemanticGraph, type ViewKey } from '@inkframe/shared';

const VIEWS: Array<{ key: ViewKey; label: string }> = [
  { key: '1', label: '结构树' },
  { key: '2', label: '图谱' },
  { key: '3', label: '列表' },
  { key: '4', label: '语料' },
];

/** 只看本次完整结果。筛选节点不应移除当前视图或改变数字键的含义。 */
export function availableViews(graph: SemanticGraph, liveGraph: boolean): ViewKey[] {
  const chapters = new Set(graph.nodes.map(node => node.chapterOrdinal).filter(chapter => chapter !== null));
  const views: ViewKey[] = [];
  if (chapters.size > 1) views.push('1');
  if (graph.edges.length || liveGraph) views.push('2');
  if (graph.nodes.length) views.push('3');
  if (graph.nodes.some(node => node.type === 'language_example' && LanguageExampleAttrsSchema.safeParse(node.attrs).success)) views.push('4');
  return views;
}

export function resolveView(preferred: ViewKey, views: ViewKey[]): ViewKey {
  if (views.includes(preferred)) return preferred;
  return views.includes('2') ? '2' : views.includes('4') ? '4' : views.includes('1') ? '1' : '3';
}

export function ViewTabs({ view, available, onChange }: { view: ViewKey; available: ViewKey[]; onChange: (view: ViewKey) => void }) {
  if (available.length < 2) return null;
  const views = VIEWS.filter(item => available.includes(item.key));
  const index = views.findIndex((item) => item.key === view);
  return (
    <div className="view-tabs" role="tablist" aria-label="分析视图" style={{ ['--tab-index' as string]: index, ['--tab-count' as string]: views.length }}>
      <span className="view-tabs-indicator" aria-hidden="true" />
      {views.map((item) => (
        <button key={item.key} type="button" role="tab" aria-selected={view === item.key} className="view-tab" data-testid={`view-tab-${item.key}`} onClick={() => onChange(item.key)} title={`按 ${item.key}`}>
          {item.label}<kbd>{item.key}</kbd>
        </button>
      ))}
    </div>
  );
}
