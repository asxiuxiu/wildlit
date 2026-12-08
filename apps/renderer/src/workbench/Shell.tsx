import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Panel, PanelGroup, type ImperativePanelHandle } from 'react-resizable-panels';
import { onCoreStatus, restartCore } from '../lib/api';
import { useUi } from '../store';
import { Inspector } from './Inspector';
import { Rail } from './Rail';
import { Resizer } from './Resizer';
import { Sidebar } from './Sidebar';
import { StatusBar } from './StatusBar';

export function Shell({ children }: { children: ReactNode }) {
  const sidebarRef = useRef<ImperativePanelHandle>(null);
  const inspectorRef = useRef<ImperativePanelHandle>(null);
  const mainRef = useRef<HTMLElement>(null);

  const sidebarCollapsed = useUi((state) => state.sidebarCollapsed);
  const setSidebarCollapsed = useUi((state) => state.setSidebarCollapsed);
  const searchOpened = useUi((state) => state.setSearchOpen);

  const [coreDown, setCoreDown] = useState(false);
  const [restarting, setRestarting] = useState(false);

  useEffect(() => onCoreStatus((state) => setCoreDown(state === 'down')), []);

  useEffect(() => {
    if (sidebarCollapsed) sidebarRef.current?.collapse();
    else sidebarRef.current?.expand();
  }, [sidebarCollapsed]);

  useEffect(() => {
    const onResize = (): void => {
      if (window.innerWidth < 1100) inspectorRef.current?.collapse();
      else inspectorRef.current?.expand();
      if (window.innerWidth < 900) {
        sidebarRef.current?.collapse();
        setSidebarCollapsed(true);
      }
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setSidebarCollapsed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const editable =
        target !== null &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (event.ctrlKey && event.key.toLowerCase() === 'b' && !editable) {
        event.preventDefault();
        if (sidebarRef.current?.isCollapsed()) sidebarRef.current.expand();
        else sidebarRef.current?.collapse();
      }
      if (event.ctrlKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchOpened(true);
      }
      if (event.ctrlKey && event.key.toLowerCase() === 'j' && !editable) {
        event.preventDefault();
        searchOpened(!useUi.getState().searchOpen);
      }
      if (event.key === 'F6' && !editable) {
        event.preventDefault();
        const regions = Array.from(
          document.querySelectorAll<HTMLElement>('[data-region]'),
        ).filter((element) => element.offsetParent !== null);
        if (regions.length === 0) return;
        const current = regions.indexOf(document.activeElement as HTMLElement);
        const next = regions[(current + (event.shiftKey ? -1 : 1) + regions.length) % regions.length];
        next?.focus();
      }
      if (event.key === 'Escape' && useUi.getState().searchOpen) {
        searchOpened(false);
        mainRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpened]);

  return (
    <div className="shell">
      <div className="shell-body">
        <Rail />
        <PanelGroup
          direction="horizontal"
          autoSaveId="inkframe:workbench:v1"
          style={{ flex: 1, minWidth: 0, height: '100%' }}
        >
          <Panel
            id="sidebar"
            order={1}
            defaultSize={19}
            minSize={14}
            maxSize={30}
            collapsible
            collapsedSize={0}
            ref={sidebarRef}
            onCollapse={() => setSidebarCollapsed(true)}
            onExpand={() => setSidebarCollapsed(false)}
          >
            <Sidebar />
          </Panel>
          <Resizer />
          <Panel id="main" order={2} minSize={40}>
            <main className="main" tabIndex={-1} ref={mainRef} data-region="main">
              {coreDown ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                    padding: '6px 12px',
                    borderBottom: '1px solid var(--danger)',
                    color: 'var(--danger)',
                    fontSize: 12,
                  }}
                >
                  <span>服务已停止</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={restarting}
                    onClick={async () => {
                      setRestarting(true);
                      try {
                        await restartCore();
                      } finally {
                        setRestarting(false);
                      }
                    }}
                  >
                    重启
                  </button>
                </div>
              ) : null}
              {children}
            </main>
          </Panel>
          <Resizer />
          <Panel
            id="inspector"
            order={3}
            defaultSize={22}
            minSize={16}
            maxSize={38}
            collapsible
            collapsedSize={0}
            ref={inspectorRef}
          >
            <Inspector />
          </Panel>
        </PanelGroup>
      </div>
      <StatusBar />
    </div>
  );
}
