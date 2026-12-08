import { useUi } from '../store';
import { Icon } from './Icon';

const ITEMS = [
  { key: 'library', name: '书库', icon: 'library', enabled: true },
  { key: 'analysis', name: '分析', icon: 'analysis', enabled: false },
  { key: 'practice', name: '练习', icon: 'practice', enabled: false },
  { key: 'method', name: '方法', icon: 'method', enabled: false },
  { key: 'settings', name: '设置', icon: 'settings', enabled: false },
] as const;

export function Rail() {
  const setView = useUi((state) => state.setView);

  return (
    <nav className="rail" aria-label="主导航">
      {ITEMS.map((item) => {
        const active = item.key === 'library';
        const title = item.enabled ? item.name : `${item.name}：后续阶段开放`;
        return (
          <button
            key={item.key}
            type="button"
            className="rail-item"
            data-active={active}
            disabled={!item.enabled}
            aria-current={active ? 'page' : undefined}
            title={title}
            aria-label={title}
            onClick={() => {
              if (item.key === 'library') {
                window.localStorage.removeItem('inkframe:lastBook');
                setView({ kind: 'library' });
              }
            }}
          >
            <span className="rail-glyph">
              <Icon name={item.icon} />
            </span>
            <span>{item.name}</span>
          </button>
        );
      })}
    </nav>
  );
}
