import { BookNavigation } from '../library/BookWorkspace';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { GlossaryDialog, useGlossary } from '../components/Glossary';
import { Panel, PanelGroup, type ImperativePanelHandle } from 'react-resizable-panels';
import { onCoreStatus, restartCore } from '../lib/api';
import { useUi } from '../store';
import { Icon } from './Icon';
import { modifier } from '../lib/shortcut';
import { Rail } from './Rail';
import { Resizer } from './Resizer';
import { StatusBar } from './StatusBar';
import { TopBar } from './TopBar';
import { ToastHost } from './Toast';

interface ShellProps {
  children: ReactNode;
  /** 左侧目录/索引；传入关闭抽屉的回调，窄屏选择后收起 */
  sidebar?: (close: () => void) => ReactNode;
  inspector?: ReactNode;
  /** 内容区底部的运行坞 */
  dock?: ReactNode;
  /** 不同工作台的面板宽度分别记忆 */
  layout?: 'reader' | 'analysis' | 'answer' | 'method';
}

const SIDEBAR_LABEL = { analysis: '分析索引', answer: '分析索引', reader: '章节目录', method: '方法筛选' } as const;
const INSPECTOR_LABEL = { analysis: '卡片详情', answer: '回答详情', reader: '阅读排版', method: 'AI 建议' } as const;

function drawerControls(dialog: HTMLElement) {
  return Array.from(dialog.querySelectorAll<HTMLElement>('button, input, textarea, select, a[href], summary, [tabindex]'))
    .filter(item => item.tabIndex >= 0 && !item.matches(':disabled, [inert] *') && item.checkVisibility({ visibilityProperty: true }));
}

export function Shell({ children, sidebar, inspector, dock, layout = 'reader' }: ShellProps) {
  const page = useUi((state) => state.view.kind);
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
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  // 上下文面板不窄于 280px（交互契约 §2.4：960–1279px 时上下文 280–320px），面板库只认百分比，按可用宽度换算
  const [railOverride, override] = useState<boolean>();
  const autoFold = viewportWidth < 940 || !!sidebar || !!inspector;
  const folded = railOverride ?? autoFold;
  useEffect(() => { override(undefined); },[autoFold]);
  const activeView = useUi(s=>s.view);
  useEffect(() => { if (viewportWidth < 780) override(undefined); },[activeView,viewportWidth]);
  const contentWidth = Math.max(1,viewportWidth - (folded ? 48 : 222) - 32);
  const inspectorMin = Math.min(32, Math.max(19, Math.ceil((280 / contentWidth) * 100)));
  const drawer = useUi((state) => state.drawer);
  const setDrawer = useUi((state) => state.setDrawer);
  const drawerRef = useRef<HTMLDivElement>(null);
  const drawerTrigger = useRef<HTMLElement | null>(null);
  const toggleDrawer = (which: 'sidebar' | 'inspector'): void => setDrawer(useUi.getState().drawer === which ? null : which);
  const sidebarRevealRef = useRef<HTMLButtonElement>(null);
  const inspectorRevealRef = useRef<HTMLButtonElement>(null);
  const hasSidebar = sidebar !== undefined;
  const hasInspector = inspector !== undefined;
  const sidebarLabel = SIDEBAR_LABEL[layout];
  const inspectorLabel = INSPECTOR_LABEL[layout];

  useEffect(() => onCoreStatus((state) => setCoreDown(state === 'down')), []);

  useLayoutEffect(() => {
    const dialog = drawerRef.current;
    if (!compact || !drawer || !dialog) return;
    const active = document.activeElement;
    const view = useUi.getState().view;
    if (active instanceof HTMLElement && active !== document.body && !dialog.contains(active)) drawerTrigger.current = active;
    if (!document.querySelector('.modal-overlay') && !dialog.contains(active)) {
      (dialog.querySelector<HTMLElement>('.chapter-search') ?? drawerControls(dialog)[0] ?? dialog).focus({ preventScroll: true });
    }
    return () => {
      // 切换抽屉时沿用最初的触发点，跨页跳转和内层弹窗自行处理焦点。
      if (useUi.getState().drawer) return;
      const trigger = drawerTrigger.current;
      drawerTrigger.current = null;
      if (useUi.getState().view !== view || document.querySelector('.modal-overlay')) return;
      const fallback = mainRef.current?.querySelector<HTMLElement>(
        drawer === 'sidebar' ? '.reader-panel-toggle, [data-drawer="sidebar"]' : '.reader-typography-button, [data-drawer="inspector"]',
      );
      const target = trigger?.isConnected && trigger.checkVisibility() ? trigger : fallback?.checkVisibility() ? fallback : mainRef.current;
      target?.focus({ preventScroll: true });
    };
  }, [compact, drawer]);

  // onCollapse 触发时展开按钮还没挂载；等 React 提交后再明确接管焦点（交互契约 §4.4）。
  const focusReveal = (which: 'sidebar' | 'inspector'): void => {
    window.setTimeout(() => {
      const reveal = which === 'sidebar' ? sidebarRevealRef.current : inspectorRevealRef.current;
      reveal?.focus({ preventScroll: true });
    }, 50);
  };
  useEffect(() => {
    if (sidebarCollapsed) {
      sidebarRef.current?.collapse();
      focusReveal('sidebar');
    } else sidebarRef.current?.expand();
  }, [sidebarCollapsed]);
  useEffect(() => {
    if (inspectorCollapsed) {
      inspectorRef.current?.collapse();
      focusReveal('inspector');
    } else inspectorRef.current?.expand();
  }, [inspectorCollapsed, hasInspector]);

  useEffect(() => {
    // 窄屏自动收起的面板，回到宽屏时再展开；用户自己收起的保持收起
    let autoCollapsed: { sidebar: boolean; inspector: boolean } | null = null;
    const onResize = (): void => {
      const nextCompact = window.innerWidth < 960;
      setCompact(nextCompact);
      setViewportWidth(window.innerWidth);
      const ui = useUi.getState();
      if (nextCompact) {
        if (!autoCollapsed) autoCollapsed = { sidebar: !ui.sidebarCollapsed, inspector: !ui.inspectorCollapsed };
        setSidebarCollapsed(true);
        setInspectorCollapsed(true);
      } else {
        setDrawer(null);
        if (autoCollapsed) {
          if (autoCollapsed.sidebar) setSidebarCollapsed(false);
          if (autoCollapsed.inspector) setInspectorCollapsed(false);
          autoCollapsed = null;
        }
      }
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [setDrawer, setInspectorCollapsed, setSidebarCollapsed]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.defaultPrevented || document.querySelector('.modal-overlay')) return;
      const target = event.target as HTMLElement | null;
      const editable = target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      const dialog = drawerRef.current;
      if (dialog && (event.key === 'Tab' || event.key === 'F6')) {
        const controls = drawerControls(dialog);
        const first = controls[0] ?? dialog;
        const last = controls.at(-1) ?? dialog;
        if (event.key === 'F6' || !dialog.contains(target) || target === dialog || target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='b' && !hasSidebar) {
        event.preventDefault();
        override(value=>!(value ?? window.innerWidth<940));
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'b' && !editable && hasSidebar) {
        event.preventDefault();
        if (window.innerWidth < 960) toggleDrawer('sidebar');
        else useUi.getState().toggleSidebar();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        const ui = useUi.getState();
        if (ui.view.kind === 'reader') {
          const filter = dialog?.querySelector<HTMLInputElement>('.chapter-search');
          if (filter) { filter.select(); return; }
          if (dialog) setDrawer(null);
          ui.setSearchOpen(true);
          document.querySelector<HTMLInputElement>('.search-head input')?.select();
        } else if (ui.view.kind === 'library') {
          const field = document.querySelector<HTMLInputElement>('.library-search');
          if (field) field.select();
          else document.querySelector<HTMLButtonElement>('[data-testid="import-book"]')?.focus();
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j' && useUi.getState().view.kind === 'reader' && (!editable || useUi.getState().searchOpen)) {
        event.preventDefault();
        if (dialog) setDrawer(null);
        useUi.getState().setSearchOpen(!useUi.getState().searchOpen);
      }
      if (event.key === 'F1') {
        event.preventDefault();
        useGlossary.getState().show();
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
  }, [drawer, hasSidebar, setDrawer]);

  return (
    <div className="shell" data-page={page} data-folded={folded} data-platform={window.inkframe?.platform}>
      <TopBar folded={folded} toggle={()=>override(!folded)} answering={layout === 'answer'} />
      <div className="shell-body" onClick={(event) => {
        const target = event.target as HTMLElement;
        if (compact && target.closest('.reader-panel-toggle, [data-drawer="sidebar"]')) toggleDrawer('sidebar');
        if (target.closest('.reader-typography-button, [data-drawer="inspector"]') && compact) toggleDrawer('inspector');
      }}>
        <Rail />
        <div className="shell-content">
        <BookNavigation />
        <PanelGroup direction="horizontal" autoSaveId={`inkframe:workbench:${layout}:v3`} className="workbench-panels">
          {sidebar ? (
            <Panel id="sidebar" order={1} defaultSize={layout === 'analysis' ? 17 : 16} minSize={13} maxSize={25} collapsible collapsedSize={0} ref={sidebarRef} inert={sidebarCollapsed && !compact} onCollapse={() => setSidebarCollapsed(true)} onExpand={() => setSidebarCollapsed(false)}>
              {sidebar(() => setDrawer(null))}
            </Panel>
          ) : null}
          {sidebar ? <Resizer /> : null}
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
            <Panel id="inspector" order={3} defaultSize={Math.max(inspectorMin, layout === 'analysis' ? 25 : 23)} minSize={inspectorMin} maxSize={32} collapsible collapsedSize={0} ref={inspectorRef} inert={inspectorCollapsed && !compact} onCollapse={() => setInspectorCollapsed(true)} onExpand={() => setInspectorCollapsed(false)}>
              <aside className="inspector" aria-label="上下文" tabIndex={-1} data-region="inspector">{inspector}</aside>
            </Panel>
          ) : null}
        </PanelGroup>
        {!compact && hasSidebar && sidebarCollapsed ? (
          <button type="button" ref={sidebarRevealRef} className="panel-reveal panel-reveal-left" onClick={() => setSidebarCollapsed(false)} aria-label={`展开${sidebarLabel}`} title={`展开${sidebarLabel}（${modifier}+B）`} data-testid="reveal-sidebar">
            <Icon name="right" /><span className="panel-reveal-label">{sidebarLabel}</span>
          </button>
        ) : null}
        {!compact && hasInspector && inspectorCollapsed ? (
          <button type="button" ref={inspectorRevealRef} className="panel-reveal panel-reveal-right" onClick={() => setInspectorCollapsed(false)} aria-label={`展开${inspectorLabel}`} title={`展开${inspectorLabel}`} data-testid="reveal-inspector">
            <Icon name="left" /><span className="panel-reveal-label">{inspectorLabel}</span>
          </button>
        ) : null}
        {dock ? <div className="shell-dock">{dock}</div> : null}
        </div>
      </div>
      {compact && drawer ? (
        <div className="drawer-layer">
          <button type="button" tabIndex={-1} className="drawer-scrim" aria-label="关闭抽屉" onClick={() => setDrawer(null)} />
          <div ref={drawerRef} className={`context-drawer context-drawer-${drawer}`} role="dialog" tabIndex={-1}
            aria-modal="true" aria-label={drawer === 'sidebar' ? sidebarLabel : inspectorLabel}
            onKeyDown={event => {
              // 子菜单、章节筛选和正在生成的讨论可先消费 Esc。门户弹窗有自己的按键处理。
              if (event.defaultPrevented || event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node)) return;
              if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDrawer(null); }
              else if (!event.ctrlKey && !event.metaKey && ['ArrowLeft', 'ArrowRight', ' ', 'j', 'k', '[', ']', 'Backspace'].includes(event.key)) {
                event.stopPropagation();
              }
            }}>
            {drawer === 'sidebar' ? sidebar?.(() => setDrawer(null)) : inspector}
          </div>
        </div>
      ) : null}
      <ToastHost />
      <GlossaryDialog />
      <StatusBar />
    </div>
  );
}
