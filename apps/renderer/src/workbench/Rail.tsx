import { useUi } from '../store';
import { Icon } from './Icon';

const ITEMS = [
  { key: 'library', name: '书库', icon: 'library', enabled: true },
  { key: 'practice', name: '练习', icon: 'practice', enabled: true },
  { key: 'method', name: '方法', icon: 'method', enabled: true },
  { key: 'records', name: '记录', icon: 'analysis', enabled: true },
  { key: 'settings', name: '设置', icon: 'settings', enabled: true },
] as const;

export function Rail() {
  const view = useUi((state) => state.view);
  const setView = useUi((state) => state.setView);

  return (
    <nav className="rail" aria-label="主导航" tabIndex={-1} data-region="navigation">
      <div className="rail-main">
        {ITEMS.slice(0, 4).map((item) => {
          const active =
            item.key === 'library'
              ? ['library', 'import', 'reader', 'reslice', 'analysis'].includes(view.kind)
              : item.key === 'practice'
                ? view.kind === 'practice' || view.kind === 'practice-new'
                : item.key === 'method'
                  ? view.kind === 'method' || view.kind === 'method-edit'
                  : item.key === 'records'
                    ? view.kind === 'records'
                    : view.kind === 'future' && view.section === item.key;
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
                else if (item.key === 'method') setView({ kind: 'method' });
                else if (item.key === 'records') setView({ kind: 'records' });
                else setView({ kind: 'future', section: item.key });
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
