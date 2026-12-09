import { create } from 'zustand';

export type View =
  | { kind: 'library' }
  | { kind: 'import' }
  | { kind: 'reader'; bookId: string; chapterOrdinal?: number }
  | { kind: 'reslice'; bookId: string }
  | { kind: 'analysis'; bookId: string; runId?: string }
  | { kind: 'settings' }
  | { kind: 'future'; section: 'practice' | 'method' | 'records' | 'settings' };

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
}

let toastSeq = 0;

export const useUi = create<UiState>((set) => ({
  toast: null,
  showToast: (toast) => set({ toast: { ttlMs: 5000, ...toast, id: (toastSeq += 1) } }),
  dismissToast: (id) => set((state) => (id === undefined || state.toast?.id === id ? { toast: null } : {})),
  view: { kind: 'library' },
  setView: (view) => set({ view, searchOpen: false }),
  sidebarCollapsed: false,
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  inspectorCollapsed: false,
  setInspectorCollapsed: (collapsed) => set({ inspectorCollapsed: collapsed }),
  toggleInspector: () => set((state) => ({ inspectorCollapsed: !state.inspectorCollapsed })),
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
}));
