import { create } from 'zustand';
import type { MethodSourceRef, PlanReference } from '@inkframe/shared';

export type View =
  | { kind: 'home' }
  | { kind: 'library' }
  | { kind: 'import' }
  | { kind: 'reader'; bookId: string; chapterOrdinal?: number }
  | { kind: 'reslice'; bookId: string }
  | { kind: 'analysis'; bookId: string; runId?: string }
  | { kind: 'outline'; bookId: string }
  | { kind: 'plan'; reflectionId?: string; planId?: string; cardId?: string; reference?: PlanReference }
  | { kind: 'settings' }
  /** 练习：无 exerciseId 时是练习列表；versionId 是回看某个版本（只读）；compare 是两版比较 */
  | { kind: 'practice'; exerciseId?: string; attemptId?: string; versionId?: string; compare?: { left: string; right: string } }
  /** 新建练习：用户确认目标与限制后才创建（PRAC-031）；back 是取消时回到的地方 */
  | { kind: 'practice-new'; source: PracticeSource; back?: View }
  /** 方法库：无 methodId 时是列表 */
  | { kind: 'collection'; id?: string; back?: View }
  | { kind: 'method'; methodId?: string }
  /** 方法编辑器：新建（带来源，可带采纳的 AI 草稿）或编辑已有方法；back 是取消时回到的地方 */
  | { kind: 'method-edit'; source?: MethodSourceRef; methodId?: string; draftId?: string; back?: View }
  /** 记录：最近工作、恢复点、延迟复测 */
  | { kind: 'records' };

export interface PendingRun {
  bookId: string;
  lensKey?: string;
  lensVersion?: number;
  chapterFrom?: number;
  chapterTo?: number;
  /** 自由提问的预填问题（从阅读器选区发起时带上选中的原文） */
  question?: string;
  /** 说明这次分析从哪来，例如「方法 · 失控开场」 */
  reason: string;
}

export interface PracticeSource {
  sourceKind: 'node' | 'conclusion' | 'method' | 'lens';
  reflectionId?: string;
  sourceId: string;
  /** 图谱多选：全部所选节点（含 sourceId） */
  nodeIds?: string[];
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

export const useUi = create<UiState>((set) => ({
  toast: null,
  showToast: (toast) => set({ toast: { ttlMs: 5000, ...toast, id: (toastSeq += 1) } }),
  dismissToast: (id) => set((state) => (id === undefined || state.toast?.id === id ? { toast: null } : {})),
  view: { kind: 'home' },
  setView: (view) => set((state) => ({
    view, searchOpen: false, drawer: null,
    ...(state.view.kind !== view.kind ? { status: { left: '' } } : {}),
    ...(state.view.kind === 'reader' && view.kind !== 'reader' ? { notice: null } : {}),
  })),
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
