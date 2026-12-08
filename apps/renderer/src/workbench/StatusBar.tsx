import { useEffect } from 'react';
import { useSettings } from '../lib/useSettings';
import { useUi } from '../store';

export function StatusBar() {
  const status = useUi((state) => state.status);
  const view = useUi((state) => state.view);
  const searchOpen = useUi((state) => state.searchOpen);
  const setSearchOpen = useUi((state) => state.setSearchOpen);
  const { settings, update } = useSettings();
  const notice = useUi((state) => state.notice);
  const setNotice = useUi((state) => state.setNotice);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice, setNotice]);

  return (
    <footer className="statusbar" tabIndex={-1} data-region="status" aria-label="状态栏">
      <span className="local-status"><span className="status-check">✓</span>{notice ?? status.left ?? '本地工作区 · 已保存'}</span>
      <span className="spacer" />
      {status.right ? <span className="mono status-technical">{status.right}</span> : null}
      {view.kind === 'reader' ? <button type="button" onClick={() => setSearchOpen(!searchOpen)} title="书内搜索（Ctrl+F）">搜索</button> : null}
      <button type="button" onClick={() => update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })} title="切换界面主题">{settings.theme === 'dark' ? '主题 深' : '主题 浅'}</button>
      {view.kind === 'reader' ? <span>字号 {settings.typography.fontSize}</span> : null}
    </footer>
  );
}
