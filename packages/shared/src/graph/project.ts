import type {
  GraphFilters,
  GraphNode,
  GraphViewKind,
  NodeOrigin,
  NodeReview,
  NodeValidity,
  SemanticGraph,
} from '../schemas/graph';

/**
 * 三个主视图共享同一个 SemanticGraph（GRAPH-008）。
 * 这里全是纯函数：筛选只改变投影输入，折叠只改变展平结果，都不改数据。
 */

export function compareNodes(a: GraphNode, b: GraphNode): number {
  const ca = a.chapterOrdinal ?? Number.MAX_SAFE_INTEGER;
  const cb = b.chapterOrdinal ?? Number.MAX_SAFE_INTEGER;
  if (ca !== cb) return ca - cb;
  const ba = a.firstBlockId ?? Number.MAX_SAFE_INTEGER;
  const bb = b.firstBlockId ?? Number.MAX_SAFE_INTEGER;
  if (ba !== bb) return ba - bb;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function emptyFilters(): GraphFilters {
  return { types: [], reviews: [], origins: [], chapter: null };
}

export function isFiltering(filters: GraphFilters): boolean {
  return filters.types.length > 0 || filters.reviews.length > 0 || filters.origins.length > 0 || filters.chapter !== null;
}

export function filterGraph(graph: SemanticGraph, filters: GraphFilters): SemanticGraph {
  if (!isFiltering(filters)) return graph;
  const nodes = graph.nodes.filter((node) =>
    (filters.types.length === 0 || filters.types.includes(node.type))
    && (filters.reviews.length === 0 || filters.reviews.includes(node.review))
    && (filters.origins.length === 0 || filters.origins.includes(node.origin))
    && (filters.chapter === null || node.chapterOrdinal === filters.chapter));
  const ids = new Set(nodes.map((node) => node.id));
  const edges = graph.edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to));
  const owners = new Set<string>([...ids, ...edges.map((edge) => edge.id)]);
  const evidence: SemanticGraph['evidence'] = {};
  for (const [owner, list] of Object.entries(graph.evidence)) if (owners.has(owner)) evidence[owner] = list;
  return { nodes, edges, evidence };
}

// ── 结构树：书 → 卷 → 章 → 节点 ────────────────────────────────

export interface TreeChapterInput {
  ordinal: number;
  title: string;
  volume?: string;
}

export interface TreeChapter {
  key: string;
  ordinal: number;
  title: string;
  nodeIds: string[];
}

export interface TreeVolume {
  key: string;
  title: string | null;
  chapters: TreeChapter[];
  nodeCount: number;
}

export interface StructureTree {
  bookTitle: string;
  volumes: TreeVolume[];
  /** 没有已定位证据、无法归章的节点 */
  unplaced: string[];
  nodeCount: number;
}

export const chapterKey = (ordinal: number): string => `chapter:${ordinal}`;

export function toTree(graph: SemanticGraph, chapters: TreeChapterInput[], bookTitle: string): StructureTree {
  const byChapter = new Map<number, string[]>();
  const unplaced: string[] = [];
  for (const node of [...graph.nodes].sort(compareNodes)) {
    if (node.chapterOrdinal === null) {
      unplaced.push(node.id);
      continue;
    }
    const list = byChapter.get(node.chapterOrdinal) ?? [];
    list.push(node.id);
    byChapter.set(node.chapterOrdinal, list);
  }
  const volumes: TreeVolume[] = [];
  let current: TreeVolume | null = null;
  const sorted = [...chapters].sort((a, b) => a.ordinal - b.ordinal);
  for (const chapter of sorted) {
    const title = chapter.volume ?? null;
    if (!current || current.title !== title) {
      current = { key: `volume:${volumes.length + 1}`, title, chapters: [], nodeCount: 0 };
      volumes.push(current);
    }
    const nodeIds = byChapter.get(chapter.ordinal) ?? [];
    byChapter.delete(chapter.ordinal);
    current.chapters.push({ key: chapterKey(chapter.ordinal), ordinal: chapter.ordinal, title: chapter.title, nodeIds });
    current.nodeCount += nodeIds.length;
  }
  // 章节已不存在（重切后）的节点仍要出现，归入未归章
  for (const ids of byChapter.values()) unplaced.push(...ids);
  return { bookTitle, volumes, unplaced, nodeCount: graph.nodes.length };
}

export type TreeRow =
  | { kind: 'book'; key: 'book'; depth: 0; title: string; count: number; expandable: boolean; expanded: boolean }
  | { kind: 'volume'; key: string; depth: 1; title: string; count: number; expandable: boolean; expanded: boolean }
  | { kind: 'chapter'; key: string; depth: number; ordinal: number; title: string; count: number; expandable: boolean; expanded: boolean }
  | { kind: 'unplaced'; key: 'unplaced'; depth: 1; title: string; count: number; expandable: boolean; expanded: boolean }
  | { kind: 'node'; key: string; depth: number; nodeId: string; parentKey: string };

/** 卷只有一个且无标题时不单独成行，章节直接挂在书下。 */
function hasVolumeRows(tree: StructureTree): boolean {
  return tree.volumes.some((volume) => volume.title !== null);
}

export function expandableKeys(tree: StructureTree): string[] {
  const keys = ['book'];
  if (hasVolumeRows(tree)) keys.push(...tree.volumes.map((volume) => volume.key));
  for (const volume of tree.volumes) for (const chapter of volume.chapters) if (chapter.nodeIds.length > 0) keys.push(chapter.key);
  if (tree.unplaced.length > 0) keys.push('unplaced');
  return keys;
}

/**
 * 默认展开：当前章所在卷、当前章，以及所有已有节点的章（节点就是这棵树要看的内容）。
 * 返回值是「默认收起」的键集合，存进 view_state.collapsed。
 */
export function defaultCollapsed(tree: StructureTree, currentChapter: number | null): string[] {
  const expanded = new Set<string>(['book', 'unplaced']);
  for (const volume of tree.volumes) {
    const hasCurrent = volume.chapters.some((chapter) => chapter.ordinal === currentChapter);
    const hasNodes = volume.nodeCount > 0;
    if (hasCurrent || (hasNodes && currentChapter === null)) expanded.add(volume.key);
    for (const chapter of volume.chapters) {
      if (chapter.ordinal === currentChapter || chapter.nodeIds.length > 0) expanded.add(chapter.key);
    }
  }
  return expandableKeys(tree).filter((key) => !expanded.has(key));
}

export function flattenTree(tree: StructureTree, collapsed: ReadonlySet<string>): TreeRow[] {
  const rows: TreeRow[] = [];
  const bookExpanded = !collapsed.has('book');
  rows.push({ kind: 'book', key: 'book', depth: 0, title: tree.bookTitle, count: tree.nodeCount, expandable: true, expanded: bookExpanded });
  if (!bookExpanded) return rows;
  const volumeRows = hasVolumeRows(tree);
  for (const volume of tree.volumes) {
    let chapterDepth = 1;
    if (volumeRows) {
      const expanded = !collapsed.has(volume.key);
      rows.push({ kind: 'volume', key: volume.key, depth: 1, title: volume.title ?? '未分卷', count: volume.nodeCount, expandable: true, expanded });
      if (!expanded) continue;
      chapterDepth = 2;
    }
    for (const chapter of volume.chapters) {
      const expandable = chapter.nodeIds.length > 0;
      const expanded = expandable && !collapsed.has(chapter.key);
      rows.push({ kind: 'chapter', key: chapter.key, depth: chapterDepth, ordinal: chapter.ordinal, title: chapter.title, count: chapter.nodeIds.length, expandable, expanded });
      if (expanded) for (const nodeId of chapter.nodeIds) rows.push({ kind: 'node', key: `node:${nodeId}`, depth: chapterDepth + 1, nodeId, parentKey: chapter.key });
    }
  }
  if (tree.unplaced.length > 0) {
    const expanded = !collapsed.has('unplaced');
    rows.push({ kind: 'unplaced', key: 'unplaced', depth: 1, title: '待定位 · 未归章', count: tree.unplaced.length, expandable: true, expanded });
    if (expanded) for (const nodeId of tree.unplaced) rows.push({ kind: 'node', key: `node:${nodeId}`, depth: 2, nodeId, parentKey: 'unplaced' });
  }
  return rows;
}

export function treeNodeIds(tree: StructureTree): string[] {
  return [...tree.volumes.flatMap((volume) => volume.chapters.flatMap((chapter) => chapter.nodeIds)), ...tree.unplaced];
}

// ── 场景流程 ───────────────────────────────────────────────

export interface SceneFlowNode {
  id: string;
  chapterOrdinal: number | null;
  /** 全局时间顺序，用于分层与增量放置 */
  order: number;
}

export interface SceneFlowEdge {
  id: string;
  from: string;
  to: string;
  type: string;
}

export interface SceneFlow {
  nodes: SceneFlowNode[];
  edges: SceneFlowEdge[];
}

export function toSceneFlow(graph: SemanticGraph): SceneFlow {
  const nodes = [...graph.nodes].sort(compareNodes).map((node, order) => ({ id: node.id, chapterOrdinal: node.chapterOrdinal, order }));
  const ids = new Set(nodes.map((node) => node.id));
  const edges = graph.edges
    .filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to)
    .map((edge) => ({ id: edge.id, from: edge.from, to: edge.to, type: edge.type }));
  return { nodes, edges };
}

// ── 列表 ─────────────────────────────────────────────────

export interface TableRow {
  id: string;
  type: string;
  typeLabel: string;
  title: string;
  review: NodeReview;
  origin: NodeOrigin;
  validity: NodeValidity;
  incomplete: boolean;
  evidenceCount: number;
  locatedCount: number;
  chapterOrdinal: number | null;
  updatedAt: string;
}

export type TableSortKey = 'type' | 'title' | 'review' | 'evidence' | 'origin' | 'updatedAt' | 'chapter';
export interface TableSort {
  key: TableSortKey;
  dir: 'asc' | 'desc';
}

const REVIEW_ORDER: Record<NodeReview, number> = { draft: 0, discussing: 1, needs_reread: 2, disputed: 3, confirmed: 4 };

function compareRows(a: TableRow, b: TableRow, key: TableSortKey): number {
  switch (key) {
    case 'type': return a.typeLabel.localeCompare(b.typeLabel, 'zh-CN');
    case 'title': return a.title.localeCompare(b.title, 'zh-CN');
    case 'review': return REVIEW_ORDER[a.review] - REVIEW_ORDER[b.review];
    case 'evidence': return a.evidenceCount - b.evidenceCount || a.locatedCount - b.locatedCount;
    case 'origin': return a.origin.localeCompare(b.origin);
    case 'updatedAt': return a.updatedAt < b.updatedAt ? -1 : a.updatedAt > b.updatedAt ? 1 : 0;
    case 'chapter': return (a.chapterOrdinal ?? Number.MAX_SAFE_INTEGER) - (b.chapterOrdinal ?? Number.MAX_SAFE_INTEGER);
  }
}

export function toTable(graph: SemanticGraph, sort?: TableSort): TableRow[] {
  const ordered = [...graph.nodes].sort(compareNodes);
  const rows = ordered.map((node): TableRow => {
    const evidence = graph.evidence[node.id] ?? [];
    return {
      id: node.id,
      type: node.type,
      typeLabel: node.typeLabel,
      title: node.title,
      review: node.review,
      origin: node.origin,
      validity: node.validity,
      incomplete: node.incomplete,
      evidenceCount: evidence.length,
      locatedCount: evidence.filter((item) => item.located).length,
      chapterOrdinal: node.chapterOrdinal,
      updatedAt: node.updatedAt,
    };
  });
  if (!sort) return rows;
  const index = new Map(ordered.map((node, position) => [node.id, position]));
  const sign = sort.dir === 'asc' ? 1 : -1;
  return rows.sort((a, b) => (compareRows(a, b, sort.key) * sign) || (index.get(a.id)! - index.get(b.id)!));
}

// ── 视图状态键 ──────────────────────────────────────────────

export type GraphScope = { kind: 'run'; runId: string } | { kind: 'chapter'; bookId: string; ordinal: number };

export function scopeKey(scope: GraphScope): string {
  return scope.kind === 'run' ? `run:${scope.runId}` : `book:${scope.bookId}:chapter:${scope.ordinal}`;
}

export function layoutKey(view: GraphViewKind, scope: GraphScope): string {
  return `${view}:${scopeKey(scope)}`;
}

export function parseLayoutKey(key: string): { view: GraphViewKind; scope: GraphScope } | null {
  const run = /^(tree|flow|table):run:([^:]+)$/.exec(key);
  if (run) return { view: run[1] as GraphViewKind, scope: { kind: 'run', runId: run[2]! } };
  const chapter = /^(tree|flow|table):book:([^:]+):chapter:(\d+)$/.exec(key);
  if (chapter) return { view: chapter[1] as GraphViewKind, scope: { kind: 'chapter', bookId: chapter[2]!, ordinal: Number(chapter[3]) } };
  return null;
}
