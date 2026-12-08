import { create } from 'zustand';

export type View =
  | { kind: 'library' }
  | { kind: 'import' }
  | { kind: 'reader'; bookId: string; chapterOrdinal?: number }
  | { kind: 'reslice'; bookId: string };

export interface JumpTarget {
  bookId: string;
  chapterOrdinal: number;
  blockId?: number;
}

interface UiState {
  view: View;
  setView: (view: View) => void;

  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebar: () => void;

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
  setView: (view) => set({ view }),

  sidebarCollapsed: false,
  setSidebarCollapsed: (collapsed) => set({ sidebarCollapsed: collapsed }),
  toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),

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
