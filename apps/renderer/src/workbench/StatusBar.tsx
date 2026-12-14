import { modifier } from '../lib/shortcut';
import { Icon } from './Icon';
import { useEffect } from 'react';
import { useSettings } from '../lib/useSettings';
import { useUi } from '../store';
import { syncLabel, useSyncStatus } from '../settings/SyncPage';
import { openSettingsPage } from '../settings/SettingsPage';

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
      <span className="local-status"><Icon name="check" /><span>{notice || status.left || '本地工作区'}</span></span>
      <span className="spacer" />
      {status.right ? <span className="mono status-technical">{status.right}</span> : null}
      <SyncIndicator />
      {view.kind === 'reader' ? <button type="button" onClick={() => setSearchOpen(!searchOpen)} title={`书内搜索（${modifier}+F）`}><Icon name="search" />搜索</button> : null}
      <button type="button" onClick={() => update({ theme: settings.theme === 'dark' ? 'light' : 'dark' })} title="切换界面主题">{settings.theme === 'dark' ? '主题 深' : '主题 浅'}</button>
      {view.kind === 'reader' ? <span>字号 {settings.typography.fontSize}</span> : null}
    </footer>
  );
}

/** 同步状态：没开启同步时不显示；点击进入同步设置页 */
function SyncIndicator() {
  const sync = useSyncStatus();
  const setView = useUi((state) => state.setView);
  if (!sync.data || sync.data.phase !== 'ready') return null;
  const state = sync.data.state ?? 'idle';
  return (
    <button type="button" className="sync-indicator" data-state={state} data-testid="sync-indicator" title={sync.data.issue?.message ?? '同步设置'} onClick={() => { openSettingsPage('sync'); setView({ kind: 'settings' }); }}>
      {syncLabel(sync.data)}
    </button>
  );
}
