import { useUi } from '../store';

/** 窄窗的标题栏箭头关闭当前抽屉，保留宽窗面板的展开偏好。 */
export function usePanelToggle(side: 'sidebar' | 'inspector') {
  const inDrawer = useUi(state => state.drawer === side);
  const collapsed = useUi(state => side === 'sidebar' ? state.sidebarCollapsed : state.inspectorCollapsed);
  const toggle = useUi(state => side === 'sidebar' ? state.toggleSidebar : state.toggleInspector);
  const setDrawer = useUi(state => state.setDrawer);
  return { collapsed: !inDrawer && collapsed, toggle: inDrawer ? () => setDrawer(null) : toggle };
}
