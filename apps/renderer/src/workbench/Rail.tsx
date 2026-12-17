import { useUi } from '../store';
import { Icon } from './Icon';

const ITEMS = [
  { key: 'home', name: '首页', icon: 'home' },
  { key: 'library', name: '书库', icon: 'library' },
  { key: 'collection', name: '积累', icon: 'method' },
  { key: 'practice', name: '练习', icon: 'practice' },
  { key: 'plan', name: '构思', icon: 'plan' },
  { key: 'records', name: '记录', icon: 'records' },
] as const;

export function Rail() {
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);

  return (
    <nav className="rail" aria-label="主导航" tabIndex={-1} data-region="navigation">
      <div className="rail-main">
        {ITEMS.map((item) => {
          const active =
            item.key === 'library'
              ? ['library', 'import', 'reader', 'reslice', 'analysis', 'outline'].includes(view.kind)
              : item.key === 'practice'
                ? view.kind === 'practice' || view.kind === 'practice-new'
                : item.key === 'collection'
                  ? view.kind === 'collection' || view.kind === 'method' || view.kind === 'method-edit'
                  : view.kind === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className="rail-item"
              data-active={active}
              aria-current={active ? 'page' : undefined}
              title={item.name}
              aria-label={item.name}
              onClick={() => {
                if (item.key === 'library') setView({ kind: 'library' });
                else if (item.key === 'practice') setView({ kind: 'practice' });
                else if (item.key === 'collection') setView({ kind: 'collection' });
                else setView({ kind: item.key });
              }}
            >
              <Icon name={item.icon} />
              <span>{item.name}</span>
            </button>
          );
        })}
      </div>
      <button
        type="button"
        className="rail-item rail-settings"
        data-active={view.kind === 'settings'}
        aria-current={view.kind === 'settings' ? 'page' : undefined}
        aria-label="数据与设置"
        title="数据与设置"
        onClick={() => setView({ kind: 'settings' })}
      >
        <Icon name="settings" />
        <span>设置</span>
      </button>
    </nav>
  );
}
