import { describe, expect, it } from 'vitest';
import {
  defaultCollapsed,
  emptyFilters,
  filterGraph,
  flattenTree,
  layoutKey,
  parseLayoutKey,
  parseToken,
  pushToken,
  serializeToken,
  toSceneFlow,
  toTable,
  toTree,
  treeNodeIds,
  type GraphNode,
  type SemanticGraph,
  type UndoToken,
} from '../src';

function node(id: string, chapter: number | null, extra: Partial<GraphNode> = {}): GraphNode {
  return {
    id, runId: 'r1', type: 'expectation', typeLabel: '期待', typeQuestion: null, title: `节点 ${id}`, summary: '摘要摘要摘要摘要摘要',
    attrs: {}, origin: 'ai', review: 'draft', validity: 'fresh', incomplete: false,
    chapterOrdinal: chapter, firstBlockId: chapter === null ? null : chapter * 100 + id.length,
    createdAt: `2026-12-09T00:00:0${id.length}.000Z`, updatedAt: '2026-12-09T00:00:00.000Z', createdBy: null,
    staleChildren: [], reviewedByUser: false, conclusionCount: 0, primaryConclusion: null, messageCount: 0, ...extra,
  };
}

const graph: SemanticGraph = {
  nodes: [
    node('a', 1), node('bb', 1, { type: 'chapter_hook', typeLabel: '章末钩子', review: 'confirmed', origin: 'user' }),
    node('ccc', 2), node('dddd', 3, { review: 'disputed' }), node('eeeee', null),
  ],
  edges: [
    { id: 'e1', runId: 'r1', from: 'a', to: 'bb', type: 'follows', typeLabel: '承接', note: '', origin: 'ai', review: 'draft', createdAt: '' },
    { id: 'e2', runId: 'r1', from: 'bb', to: 'ccc', type: 'causes', typeLabel: '因果', note: '', origin: 'ai', review: 'draft', createdAt: '' },
  ],
  evidence: {
    a: [{ id: 'v1', ownerKind: 'node', ownerId: 'a', quote: 'q', located: true, anchor: null, mismatchReason: null, locatedBy: 'exact', createdAt: '', role: 'supports', origin: 'ai' }],
    eeeee: [{ id: 'v2', ownerKind: 'node', ownerId: 'eeeee', quote: 'q', located: false, anchor: null, mismatchReason: 'text_mismatch', locatedBy: 'exact', createdAt: '', role: 'supports', origin: 'ai' }],
  },
};

const chapters = Array.from({ length: 1213 }, (_, index) => ({ ordinal: index + 1, title: `第${index + 1}章`, volume: index < 600 ? '第一卷' : '第二卷' }));

const sorted = (ids: string[]): string[] => [...ids].sort();

describe('投影纯函数', () => {
  it('三个投影的节点 id 集合完全一致（GRAPH-008）', () => {
    const tree = treeNodeIds(toTree(graph, chapters, '书'));
    const flow = toSceneFlow(graph).nodes.map((item) => item.id);
    const table = toTable(graph).map((row) => row.id);
    expect(sorted(tree)).toEqual(sorted(graph.nodes.map((item) => item.id)));
    expect(sorted(flow)).toEqual(sorted(tree));
    expect(sorted(table)).toEqual(sorted(tree));
  });

  it('筛选只改投影输入，原图不变，三视图仍一致', () => {
    const before = JSON.stringify(graph);
    const filtered = filterGraph(graph, { ...emptyFilters(), reviews: ['draft'] });
    expect(JSON.stringify(graph)).toBe(before);
    const ids = sorted(filtered.nodes.map((item) => item.id));
    expect(ids).toEqual(['a', 'ccc', 'eeeee']);
    expect(sorted(toTable(filtered).map((row) => row.id))).toEqual(ids);
    expect(sorted(toSceneFlow(filtered).nodes.map((item) => item.id))).toEqual(ids);
    expect(sorted(treeNodeIds(toTree(filtered, chapters, '书')))).toEqual(ids);
    expect(toSceneFlow(filtered).edges).toEqual([]);
  });

  it('折叠不影响投影，只影响展平行', () => {
    const tree = toTree(graph, chapters, '书');
    const before = JSON.stringify(tree);
    const all = flattenTree(tree, new Set());
    const folded = flattenTree(tree, new Set(['volume:1']));
    expect(JSON.stringify(tree)).toBe(before);
    expect(folded.length).toBeLessThan(all.length);
    expect(treeNodeIds(tree)).toHaveLength(5);
  });

  it('结构树：章行计数、卷合计、未归章节点', () => {
    const tree = toTree(graph, chapters, '书');
    expect(tree.volumes).toHaveLength(2);
    expect(tree.volumes[0]!.nodeCount).toBe(4);
    expect(tree.volumes[0]!.chapters[0]!.nodeIds).toEqual(['a', 'bb']);
    expect(tree.unplaced).toEqual(['eeeee']);
  });

  it('默认展开当前章所在卷与有节点的章，其他卷收起', () => {
    const tree = toTree(graph, chapters, '书');
    const collapsed = new Set(defaultCollapsed(tree, 1));
    expect(collapsed.has('volume:1')).toBe(false);
    expect(collapsed.has('volume:2')).toBe(true);
    const rows = flattenTree(tree, collapsed);
    expect(rows.filter((row) => row.kind === 'chapter')).toHaveLength(600);
    expect(rows.filter((row) => row.kind === 'node')).toHaveLength(5);
  });

  it('场景流程按章与段落排序，边只连已存在节点', () => {
    const flow = toSceneFlow(graph);
    expect(flow.nodes.map((item) => item.id)).toEqual(['a', 'bb', 'ccc', 'dddd', 'eeeee']);
    expect(flow.edges.map((edge) => edge.id)).toEqual(['e1', 'e2']);
  });

  it('列表排序稳定且不丢行', () => {
    const rows = toTable(graph, { key: 'review', dir: 'desc' });
    expect(rows[0]!.id).toBe('bb');
    expect(rows).toHaveLength(5);
    expect(rows.find((row) => row.id === 'eeeee')!.locatedCount).toBe(0);
  });
});

describe('视图状态键与 UndoToken', () => {
  it('layoutKey 往返', () => {
    const key = layoutKey('flow', { kind: 'run', runId: 'abc-1' });
    expect(key).toBe('flow:run:abc-1');
    expect(parseLayoutKey(key)).toEqual({ view: 'flow', scope: { kind: 'run', runId: 'abc-1' } });
    expect(parseLayoutKey(layoutKey('tree', { kind: 'chapter', bookId: 'b', ordinal: 3 }))).toEqual({ view: 'tree', scope: { kind: 'chapter', bookId: 'b', ordinal: 3 } });
  });

  const token: UndoToken = {
    bookId: 'b', runId: 'r', chapterOrdinal: 3, scrollTop: 420, focus: { kind: 'graph-node', id: 'a' },
    canvas: { zoom: 0.8, pan: { x: -120, y: 40 } }, view: '2', selection: 'a', filters: emptyFilters(),
  };

  it('序列化后恢复完全一致', () => {
    expect(parseToken(serializeToken(token))).toEqual(token);
    expect(parseToken('{"bookId":1}')).toBeNull();
    expect(parseToken('not json')).toBeNull();
  });

  it('跳转栈最多 20 层', () => {
    let stack: UndoToken[] = [];
    for (let i = 0; i < 25; i += 1) stack = pushToken(stack, { ...token, scrollTop: i });
    expect(stack).toHaveLength(20);
    expect(stack[0]!.scrollTop).toBe(5);
    expect(stack.at(-1)!.scrollTop).toBe(24);
  });
});
