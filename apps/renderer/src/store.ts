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

interface UiState {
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

export const useUi = create<UiState>((set) => ({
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
