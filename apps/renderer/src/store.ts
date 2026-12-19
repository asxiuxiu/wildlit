import { create } from 'zustand';
import type { MethodSourceRef, PlanReference, TopicSource } from '@inkframe/shared';

export type Guide = 'novel' | 'image' | 'video' | 'game';
export type Direction = 'world' | Guide;

export type View =
  | { kind: 'worlds' }
  | { kind: 'world'; id: string; direction?: Direction; branch?: string; preview?: boolean; pendingSources?: {branch:string; items:TopicSource[]} }
  | { kind: 'media'; id?: string; assetId?: string; fromIdeas?: string[]; type?: 'image' | 'video'; initial?: string; branch?: string; direction?: Direction }
  | { kind: 'home' }
  | { kind: 'trails'; id?: string }
  | { kind: 'progress' }
  | { kind: 'studio'; guide?: Guide; purpose: 'collect' | 'plan'; id?: string; branch?: string; target?: string; planId?: string; sources?: TopicSource[]; back?: View; initial?: string }
  | { kind: 'library' }
  | { kind: 'book'; bookId: string; section: 'overview' | 'runs' | 'terms' | 'notes' | 'discussions'; chapter?: number }
  | { kind: 'import' }
  | { kind: 'reader'; bookId: string; chapterOrdinal?: number; returnTo?: View }
  | { kind: 'reslice'; bookId: string }
  | { kind: 'analysis'; bookId: string; runId?: string; returnTo?: View }
  | { kind: 'outline'; bookId: string }
  | { kind: 'plan'; reflectionId?: string; planId?: string; cardId?: string; reference?: PlanReference }
  | { kind: 'settings' }
  /** 方法库：无 methodId 时是列表 */
  | { kind: 'collection'; id?: string; back?: View }
  | { kind: 'method'; methodId?: string; returnTo?: View }
  /** 方法编辑器：新建（带来源，可带采纳的 AI 草稿）或编辑已有方法；back 是取消时回到的地方 */
  | { kind: 'method-edit'; source?: MethodSourceRef; methodId?: string; draftId?: string; back?: View }
  /** 记录：最近工作、恢复点 */
  | { kind: 'records' };

export interface PendingRun {
  bookId: string;
  lensKey?: string;
  lensVersion?: number;
  chapterFrom?: number;
  chapterTo?: number;
  /** 自由提问的预填问题，阅读器的选段独立于问题传递。 */
  question?: string;
  /** 说明这次分析从哪来，例如「方法 · 失控开场」 */
  reason: string;
}

export interface JumpTarget {
  bookId: string;
  chapterOrdinal: number;
  blockId?: number;
  /** 证据跳转：高亮 [charStart, charEnd)，相对 blockId 段文本，可跨段 */
  highlight?: { charStart: number; charEnd: number };
}

/** 轻量结果提示；带撤销时 action 在 ttl 内可点（例如删证据 5 秒内撤销） */
export interface Toast {
  id: number;
  message: string;
  action?: { label: string; run: () => void | Promise<void> };
  ttlMs: number;
}

interface UiState {
  toast: Toast | null;
  showToast: (toast: Omit<Toast, 'id' | 'ttlMs'> & { ttlMs?: number }) => void;
  dismissToast: (id?: number) => void;
  view: View;
  setView: (view: View) => void;
  previous: View[];
  following: View[];
  travel: (direction: 'back' | 'forward', restore?: View) => void;
  forgetViews: (removed: (view: View) => boolean) => void;
  /** 新话题保存首轮后已有 id，无需重挂载正在接收回复的页面。 */
  activeTopic: string | null;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;
  inspectorCollapsed: boolean;
  setInspectorCollapsed: (collapsed: boolean) => void;
  toggleInspector: () => void;
  /** 窄屏下目录/索引与上下文是互斥抽屉 */
  drawer: 'sidebar' | 'inspector' | null;
  setDrawer: (drawer: 'sidebar' | 'inspector' | null) => void;
  /** 让上下文面板可见：宽屏展开右栏，窄屏打开右侧抽屉 */
  revealInspector: () => void;
  currentChapter: number | null;
  setCurrentChapter: (ordinal: number | null) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  jump: JumpTarget | null;
  requestJump: (jump: JumpTarget) => void;
  clearJump: () => void;
  notice: string | null;
  setNotice: (notice: string | null) => void;
  status: { left: string; right?: string };
  setStatus: (status: { left: string; right?: string }) => void;
  /** 从方法或阅读器发起分析：分析页打开开始分析对话框并预选，仍需用户确认（DEC-010） */
  pendingRun: PendingRun | null;
  setPendingRun: (pending: PendingRun | null) => void;
}

let toastSeq = 0;

// 只在当前窗口记住目的地。一次性摘录、输入内容和待执行的操作不进入前进/后退历史。
function destination(view: View, activeTopic?: string | null): View {
  switch (view.kind) {
    case 'world': return {kind:'world', id:view.id, direction:view.direction, branch:view.branch};
    case 'media': {
      const { initial: _draft, fromIdeas: _ideas, ...page } = view;
      return page;
    }
    case 'studio': {
      const id = activeTopic ?? view.id;
      return { kind: 'studio', purpose: view.purpose, ...(id ? { id, branch:view.branch } : {}) };
    }
    case 'reader': return { kind: 'reader', bookId: view.bookId };
    case 'analysis': return { kind: 'analysis', bookId: view.bookId, runId: view.runId };
    case 'collection': return { kind: 'collection', id: view.id };
    case 'plan': return { kind: 'plan', planId: view.planId, cardId: view.cardId };
    case 'method': case 'method-edit': return { kind: 'method', methodId: view.methodId };
    case 'import': return { kind: 'library' };
    default: return view;
  }
}

function openView(view: View) {
  return { view, searchOpen: false, drawer: null, activeTopic: null, status: { left: '' } };
}

export const useUi = create<UiState>((set) => ({
  toast: null,
  showToast: (toast) => set({ toast: { ttlMs: 5000, ...toast, id: (toastSeq += 1) } }),
  dismissToast: (id) => set((state) => (id === undefined || state.toast?.id === id ? { toast: null } : {})),
  view: { kind: 'studio', purpose:'collect' },
  activeTopic: null,
  previous: [],
  following: [],
  setView: (view) => set((state) => {
    if (view.kind === 'home') view = {kind:'studio',purpose:'collect',target:crypto.randomUUID()};
    const prior = destination(state.view, state.activeTopic);
    const previous = [...state.previous];
    const next = destination(view);
    const same = JSON.stringify(prior) === JSON.stringify(next);
    if (!same && JSON.stringify(previous.at(-1)) !== JSON.stringify(prior)) previous.push(prior);
    return {
      ...openView(view), previous: previous.slice(-40), following: same ? state.following : [],
      ...(state.view.kind === view.kind ? { status: state.status, activeTopic: state.view === view ? state.activeTopic : null } : {}),
      ...(state.view.kind === 'reader' && view.kind !== 'reader' ? { notice: null } : {}),
    };
  }),
  forgetViews: (removed) => set((state) => ({
    previous: state.previous.filter(view => !removed(view)),
    following: state.following.filter(view => !removed(view)),
  })),
  travel: (direction, restore) => set((state) => {
    const backwards = direction === 'back';
    const from = backwards ? state.previous : state.following;
    const to = backwards ? state.following : state.previous;
    const view = from.at(-1);
    if (!view) return state;
    const saved = [...to, destination(state.view, state.activeTopic)];
    const rest = from.slice(0, -1);
    return { ...openView(restore ?? view), notice: null, previous: backwards ? rest : saved, following: backwards ? saved : rest };
  }),
  sidebarCollapsed: false,
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  inspectorCollapsed: false,
  setInspectorCollapsed: (collapsed) => set({ inspectorCollapsed: collapsed }),
  toggleInspector: () => set((state) => ({ inspectorCollapsed: !state.inspectorCollapsed })),
  drawer: null,
  setDrawer: (drawer) => set({ drawer }),
  revealInspector: () => set(window.innerWidth < 960 ? { drawer: 'inspector' } : { inspectorCollapsed: false }),
  currentChapter: null,
  setCurrentChapter: (ordinal) => set({ currentChapter: ordinal }),
  searchOpen: false,
  setSearchOpen: (open) => set({ searchOpen: open }),
  jump: null,
  requestJump: (jump) => set({ jump }),
  clearJump: () => set({ jump: null }),
  notice: null,
  setNotice: (notice) => set({ notice }),
  status: { left: '' },
  setStatus: (status) => set({ status }),
  pendingRun: null,
  setPendingRun: (pendingRun) => set({ pendingRun }),
}));
