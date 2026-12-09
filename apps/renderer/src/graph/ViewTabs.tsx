import type { ViewKey } from '@inkframe/shared';

const VIEWS: Array<{ key: ViewKey; label: string }> = [
  { key: '1', label: '结构树' },
  { key: '2', label: '场景流程' },
  { key: '3', label: '列表' },
];

export function ViewTabs({ view, onChange }: { view: ViewKey; onChange: (view: ViewKey) => void }) {
  const index = VIEWS.findIndex((item) => item.key === view);
  return (
    <div className="view-tabs" role="tablist" aria-label="视图（按 1 2 3 切换）" style={{ ['--tab-index' as string]: index }}>
      <span className="view-tabs-indicator" aria-hidden="true" />
      {VIEWS.map((item) => (
        <button key={item.key} type="button" role="tab" aria-selected={view === item.key} className="view-tab" data-testid={`view-tab-${item.key}`} onClick={() => onChange(item.key)} title={`按 ${item.key}`}>
          {item.label}<kbd>{item.key}</kbd>
        </button>
      ))}
    </div>
  );
}
