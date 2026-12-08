import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Panel, PanelGroup, type ImperativePanelHandle } from 'react-resizable-panels';
import { onCoreStatus, restartCore } from '../lib/api';
import { useUi } from '../store';
import { Rail } from './Rail';
import { Resizer } from './Resizer';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';
import { TopBar } from './TopBar';

export function Shell({ children, inspector }: { children: ReactNode; inspector?: ReactNode }) {
  const sidebarRef = useRef<ImperativePanelHandle>(null);
  const inspectorRef = useRef<ImperativePanelHandle>(null);
  const mainRef = useRef<HTMLElement>(null);
  const sidebarCollapsed = useUi((state) => state.sidebarCollapsed);
  const setSidebarCollapsed = useUi((state) => state.setSidebarCollapsed);
  const inspectorCollapsed = useUi((state) => state.inspectorCollapsed);
  const setInspectorCollapsed = useUi((state) => state.setInspectorCollapsed);
  const [coreDown, setCoreDown] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [compact, setCompact] = useState(() => window.innerWidth < 960);
  const [drawer, setDrawer] = useState<'sidebar' | 'inspector' | null>(null);

  useEffect(() => onCoreStatus((state) => setCoreDown(state === 'down')), []);
  useEffect(() => {
    if (sidebarCollapsed) sidebarRef.current?.collapse();
    else sidebarRef.current?.expand();
  }, [sidebarCollapsed]);
  useEffect(() => {
    if (inspectorCollapsed) inspectorRef.current?.collapse();
    else inspectorRef.current?.expand();
  }, [inspectorCollapsed]);

  useEffect(() => {
    const onResize = (): void => {
      const nextCompact = window.innerWidth < 960;
      setCompact(nextCompact);
      if (nextCompact) {
        setSidebarCollapsed(true);
        setInspectorCollapsed(true);
      } else {
        setDrawer(null);
      }
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setInspectorCollapsed, setSidebarCollapsed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing) return;
      const target = event.target as HTMLElement | null;
      const editable = target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b' && !editable) {
        event.preventDefault();
        if (window.innerWidth < 960) setDrawer((current) => current === 'sidebar' ? null : 'sidebar');
        else useUi.getState().toggleSidebar();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        useUi.getState().setSearchOpen(true);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j' && !editable) {
        event.preventDefault();
        useUi.getState().setSearchOpen(!useUi.getState().searchOpen);
      }
      if (event.key === 'F6' && !editable) {
        event.preventDefault();
        const regions = Array.from(document.querySelectorAll<HTMLElement>('[data-region]')).filter((element) => element.offsetParent !== null);
        if (regions.length === 0) return;
        const current = regions.findIndex((region) => region.contains(document.activeElement));
        const next = regions[(current + (event.shiftKey ? -1 : 1) + regions.length) % regions.length];
        next?.focus();
      }
      if (event.key === 'Escape') {
        if (drawer) setDrawer(null);
        else if (useUi.getState().searchOpen) {
          useUi.getState().setSearchOpen(false);
          mainRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer]);

  return (
    <div className="shell">
      <TopBar />
      <div className="shell-body" onClick={(event) => {
        const target = event.target as HTMLElement;
        if (target.closest('.reader-panel-toggle')) setDrawer((current) => current === 'sidebar' ? null : 'sidebar');
        if (target.closest('.reader-typography-button') && compact) setDrawer((current) => current === 'inspector' ? null : 'inspector');
      }}>
        <Rail />
        <PanelGroup direction="horizontal" autoSaveId="inkframe:workbench:v2" className="workbench-panels">
          <Panel id="sidebar" order={1} defaultSize={16} minSize={13} maxSize={25} collapsible collapsedSize={0} ref={sidebarRef} onCollapse={() => setSidebarCollapsed(true)} onExpand={() => setSidebarCollapsed(false)}>
            <Sidebar />
          </Panel>
          <Resizer />
          <Panel id="main" order={2} minSize={38}>
            <main className="main" tabIndex={-1} ref={mainRef} data-region="main">
              {coreDown ? (
                <div className="offline-banner" role="alert">
                  <span>本地服务已停止，已保存的数据不会丢失。</span>
                  <button type="button" className="btn btn-sm" disabled={restarting} onClick={async () => { setRestarting(true); try { await restartCore(); } finally { setRestarting(false); } }}>
                    {restarting ? '正在重启…' : '重启本地服务'}
                  </button>
                </div>
              ) : null}
              {children}
            </main>
          </Panel>
          {inspector ? <Resizer /> : null}
          {inspector ? (
            <Panel id="inspector" order={3} defaultSize={23} minSize={19} maxSize={32} collapsible collapsedSize={0} ref={inspectorRef} onCollapse={() => setInspectorCollapsed(true)} onExpand={() => setInspectorCollapsed(false)}>
              <aside className="inspector" aria-label="上下文" tabIndex={-1} data-region="inspector">{inspector}</aside>
            </Panel>
          ) : null}
        </PanelGroup>
      </div>
      {compact && drawer ? (
        <div className="drawer-layer">
          <button type="button" className="drawer-scrim" aria-label="关闭抽屉" onClick={() => setDrawer(null)} />
          <div className={`context-drawer context-drawer-${drawer}`} role="dialog" aria-modal="true" aria-label={drawer === 'sidebar' ? '章节目录' : '阅读排版'}>
            {drawer === 'sidebar' ? <Sidebar onSelect={() => setDrawer(null)} /> : inspector}
          </div>
        </div>
      ) : null}
      <StatusBar />
    </div>
  );
}
