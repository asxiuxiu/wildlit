import { create } from 'zustand';
import { emptyFilters, pushToken, ViewKeySchema, type GraphFilters, type QuickAsk, type UndoToken, type ViewKey } from '@inkframe/shared';

export interface CanvasViewport {
  zoom: number;
  x: number;
  y: number;
}

/** 读者正在逐条查看的证据（阅读器右侧「原文证据」） */
export interface EvidenceFocus {
  runId: string;
  nodeId: string;
  index: number;
}

export type InspectorTab = 'detail' | 'evidence' | 'discuss' | 'revisions';

interface GraphUiState {
  /** 检查器当前标签：放在这里，跳到原文再返回时能回到同一标签 */
  inspectorTab: InspectorTab;
  setInspectorTab: (tab: InspectorTab) => void;
  /** 讨论输入框草稿，按节点保存；快捷提问只预填这里，不直接发送 */
  drafts: Record<string, { text: string; quick?: QuickAsk }>;
  setDraft: (nodeId: string, text: string, quick?: QuickAsk) => void;
  /** 递增即请求讨论输入框获得焦点（快捷提问、开始讨论） */
  composerFocus: number;
  focusComposer: () => void;
  view: ViewKey;
  setView: (view: ViewKey) => void;
  selection: string | null;
  select: (id: string | null) => void;
  /** 图谱多选（Ctrl/Cmd+点击），可把所选卡片一起带入积累 */
  picks: string[];
  togglePick: (id: string) => void;
  clearPicks: () => void;
  evidenceIndex: number;
  setEvidenceIndex: (index: number) => void;
  filters: GraphFilters;
  setFilters: (filters: GraphFilters) => void;
  dockOpen: boolean;
  setDockOpen: (open: boolean) => void;
  answerDockOpen: boolean;
  setAnswerDockOpen: (open: boolean) => void;
  minimap: boolean;
  setMinimap: (on: boolean) => void;
  follow: boolean;
  setFollow: (on: boolean) => void;
  /** 画布当前视口，由画布实时写入，跳转时进 UndoToken */
  canvas: CanvasViewport;
  setCanvas: (canvas: CanvasViewport) => void;
  stack: UndoToken[];
  push: (token: UndoToken) => void;
  pop: () => UndoToken | undefined;
  /** 返回时待恢复的现场，由分析页消费 */
  restore: UndoToken | null;
  setRestore: (token: UndoToken | null) => void;
  evidenceFocus: EvidenceFocus | null;
  setEvidenceFocus: (focus: EvidenceFocus | null) => void;
}

const storedView = (): ViewKey => {
  const value = ViewKeySchema.safeParse(window.localStorage.getItem('inkframe:graph:view'));
  return value.success ? value.data : '2';
};

export const useGraphUi = create<GraphUiState>((set, get) => ({
  inspectorTab: 'detail',
  setInspectorTab: (tab) => set({ inspectorTab: tab }),
  drafts: {},
  setDraft: (nodeId, text, quick) => set((state) => ({ drafts: { ...state.drafts, [nodeId]: { text, ...(quick ? { quick } : {}) } } })),
  composerFocus: 0,
  focusComposer: () => set((state) => ({ composerFocus: state.composerFocus + 1 })),
  view: storedView(),
  setView: (view) => { window.localStorage.setItem('inkframe:graph:view', view); set({ view }); },
  selection: null,
  select: (id) => set((state) => (state.selection === id ? {} : { selection: id, evidenceIndex: 0 })),
  picks: [],
  togglePick: (id) => set((state) => {
    // 第一次 Ctrl+点击时把当前选中的节点也算进来
    const base = state.picks.length === 0 && state.selection && state.selection !== id ? [state.selection] : state.picks;
    return { picks: base.includes(id) ? base.filter((item) => item !== id) : [...base, id] };
  }),
  clearPicks: () => set({ picks: [] }),
  evidenceIndex: 0,
  setEvidenceIndex: (index) => set({ evidenceIndex: index }),
  filters: emptyFilters(),
  setFilters: (filters) => set({ filters }),
  dockOpen: window.localStorage.getItem('inkframe:graph:dock') !== '0',
  setDockOpen: (open) => { window.localStorage.setItem('inkframe:graph:dock', open ? '1' : '0'); set({ dockOpen: open }); },
  answerDockOpen: false,
  setAnswerDockOpen: (answerDockOpen) => set({ answerDockOpen }),
  minimap: window.localStorage.getItem('inkframe:graph:minimap') !== '0',
  setMinimap: (on) => { window.localStorage.setItem('inkframe:graph:minimap', on ? '1' : '0'); set({ minimap: on }); },
  follow: true,
  setFollow: (on) => set({ follow: on }),
  canvas: { zoom: 1, x: 0, y: 0 },
  setCanvas: (canvas) => set({ canvas }),
  stack: [],
  push: (token) => set((state) => ({ stack: pushToken(state.stack, token) })),
  pop: () => {
    const stack = get().stack;
    const token = stack.at(-1);
    if (token) set({ stack: stack.slice(0, -1) });
    return token;
  },
  restore: null,
  setRestore: (token) => set({ restore: token }),
  evidenceFocus: null,
  setEvidenceFocus: (focus) => set({ evidenceFocus: focus }),
}));
