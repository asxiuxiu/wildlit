import type { GraphEvidence, RunGraphResponse, UndoToken } from '@inkframe/shared';
import { queryClient } from '../lib/queryClient';
import { viewScroll } from '../graph/scroll';
import { useGraphUi } from '../graph/state';
import { useUi, type View } from '../store';

const destinations = new WeakMap<UndoToken, View>();
const inspectorDrawers = new WeakSet<UndoToken>();

function rememberSource(token: UndoToken) {
  const { view, drawer } = useUi.getState();
  if (view.kind === 'analysis' && view.returnTo) destinations.set(token, view.returnTo);
  if (drawer === 'inspector') inspectorDrawers.add(token);
}

/**
 * 跳转与返回协议。
 * goto：先把分析现场快照为 UndoToken 压栈（最多 20 层），再让阅读器定位到证据。
 * back：弹栈并恢复章节、滚动、焦点、画布与视图；全程不触发任何 AI 请求（GRAPH-025）。
 */
export function goto(input: {
  bookId: string;
  runId: string;
  nodeId: string;
  evidence: GraphEvidence[];
  index: number;
  focus: UndoToken['focus']['kind'];
  focusId?: string;
}): UndoToken | null {
  const target = input.evidence[input.index];
  // 待定位证据绝不跳转，也不猜「最像」的位置
  if (!target || !target.located || !target.anchor) return null;
  const graph = useGraphUi.getState();
  const ui = useUi.getState();
  const token: UndoToken = {
    bookId: input.bookId,
    runId: input.runId,
    chapterOrdinal: ui.currentChapter ?? target.anchor.chapterOrdinal,
    scrollTop: Math.max(0, viewScroll.current),
    focus: { kind: input.focus, id: input.focusId ?? (input.focus === 'evidence-row' ? target.id : input.nodeId) },
    canvas: { zoom: graph.canvas.zoom, pan: { x: graph.canvas.x, y: graph.canvas.y } },
    view: graph.view,
    selection: graph.selection,
    filters: graph.filters,
  };
  rememberSource(token);
  graph.push(token);
  graph.setEvidenceFocus({ runId: input.runId, nodeId: input.nodeId, index: input.index });
  showEvidence(input.bookId, target);
  ui.setView({ kind: 'reader', bookId: input.bookId, chapterOrdinal: target.anchor.chapterOrdinal });
  return token;
}

/** 在阅读器内切换到另一条证据（不压栈），供 [ ] 与上一条/下一条使用 */
export function showEvidence(bookId: string, evidence: GraphEvidence): boolean {
  if (!evidence.located || !evidence.anchor) return false;
  useUi.getState().requestJump({
    bookId,
    chapterOrdinal: evidence.anchor.chapterOrdinal,
    blockId: evidence.anchor.blockId,
    highlight: { charStart: evidence.anchor.charStart, charEnd: evidence.anchor.charEnd },
  });
  return true;
}

export function back(): boolean {
  const graph = useGraphUi.getState();
  const token = graph.pop();
  if (!token) return false;
  graph.setRestore(token);
  graph.setView(token.view);
  graph.setFilters(token.filters);
  useGraphUi.setState({ selection: token.selection });
  graph.setCanvas({ zoom: token.canvas.zoom, x: token.canvas.pan.x, y: token.canvas.pan.y });
  if (useGraphUi.getState().stack.length === 0) graph.setEvidenceFocus(null);
  const ui = useUi.getState();
  ui.setCurrentChapter(token.chapterOrdinal);
  const returnTo = destinations.get(token);
  const restored: View = { kind: 'analysis', bookId: token.bookId, ...(returnTo ? { returnTo } : {}), ...(token.runId ? { runId: token.runId } : {}) };
  const prior = ui.previous.at(-1);
  // 核对原文后用返回条、Backspace 或顶栏后退，三种方式都只退一层。
  if (prior?.kind === 'analysis' && prior.bookId === token.bookId) ui.travel('back', restored);
  else ui.setView(restored);
  if (inspectorDrawers.has(token)) ui.revealInspector();
  return true;
}

export function canGoBack(): boolean {
  return useGraphUi.getState().stack.length > 0;
}

/** 阅读器内按剧情顺序切到上一条/下一条已定位证据；返回是否切换成功 */
export function stepEvidence(delta: number): boolean {
  const graph = useGraphUi.getState();
  const focus = graph.evidenceFocus;
  if (!focus) return false;
  const data = queryClient.getQueryData<RunGraphResponse>(['graph', focus.runId]);
  const evidence = data?.evidence[focus.nodeId] ?? [];
  const located = evidence.filter((item) => item.located);
  if (!data || located.length < 2) return false;
  const position = located.indexOf(evidence[focus.index]!);
  const next = located[(position + delta + located.length) % located.length]!;
  const index = evidence.indexOf(next);
  graph.setEvidenceFocus({ ...focus, index });
  if (graph.selection === focus.nodeId) graph.setEvidenceIndex(index);
  return showEvidence(data.bookId, next);
}

/**
 * 从讨论里的原文引用跳转：同样压栈保存现场（检查器停在讨论标签），但不进入「逐条证据」模式，
 * 因为引用不一定是节点的证据。未定位的引用不跳转。
 */
export function gotoRef(input: { bookId: string; runId: string; focusId: string; anchor: GraphEvidence['anchor'] }): boolean {
  const anchor = input.anchor;
  if (!anchor) return false;
  const graph = useGraphUi.getState();
  const ui = useUi.getState();
  const token: UndoToken = {
    bookId: input.bookId,
    runId: input.runId,
    chapterOrdinal: ui.currentChapter ?? anchor.chapterOrdinal,
    scrollTop: Math.max(0, viewScroll.current),
    focus: { kind: 'evidence-row', id: input.focusId },
    canvas: { zoom: graph.canvas.zoom, pan: { x: graph.canvas.x, y: graph.canvas.y } },
    view: graph.view,
    selection: graph.selection,
    filters: graph.filters,
  };
  rememberSource(token);
  graph.push(token);
  graph.setEvidenceFocus(null);
  ui.requestJump({ bookId: input.bookId, chapterOrdinal: anchor.chapterOrdinal, blockId: anchor.blockId, highlight: { charStart: anchor.charStart, charEnd: anchor.charEnd } });
  ui.setView({ kind: 'reader', bookId: input.bookId, chapterOrdinal: anchor.chapterOrdinal });
  return true;
}
