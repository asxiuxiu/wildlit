import type { Repos, ChapterRow, EvidenceRow } from '@inkframe/db';
import { blockTextOf, computeStaleness, getNodeType, getRelationType } from '@inkframe/core';
import type { EvidenceAnchor, GraphEdge, GraphEvidence, GraphNode, RunGraphResponse } from '@inkframe/shared';

export function findChapter(chapters: ChapterRow[], blockId: number): ChapterRow | undefined {
  let lo = 0;
  let hi = chapters.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const chapter = chapters[mid]!;
    if (blockId < chapter.startBlock) hi = mid - 1;
    else if (blockId > chapter.endBlock) lo = mid + 1;
    else return chapter;
  }
  return undefined;
}

/**
 * 读取时复核证据（ARCHITECTURE §4.2 漂移复核的只读部分）：
 * 记录的偏移处必须仍是记录的引文，否则判失配，界面只显示「待定位」与快照，不猜位置。
 * 这里不写库（G6）；重新定位是用户显式发起的 POST /v1/evidence/:id/relocate。
 */
function verify(
  evidence: EvidenceRow,
  text: string,
  blocks: Map<number, { offset: number; length: number }>,
): GraphEvidence['mismatchReason'] {
  if (evidence.status !== 'resolved') return 'unresolved';
  const first = blocks.get(evidence.blockId);
  if (!first) return 'block_missing';
  const own = blockTextOf(text, first);
  if (own.slice(evidence.charStart, evidence.charEnd) === evidence.quote) return null;
  // 跨段引文：定位器把相邻段拼接后匹配，偏移相对首段
  let joined = own;
  for (let id = evidence.blockId + 1; joined.length < evidence.charEnd; id += 1) {
    const next = blocks.get(id);
    if (!next) break;
    joined += blockTextOf(text, next);
  }
  return joined.slice(evidence.charStart, evidence.charEnd) === evidence.quote ? null : 'text_mismatch';
}

export function anchorIn(chapters: ChapterRow[], blockId: number, charStart: number, charEnd: number): EvidenceAnchor | null {
  const chapter = findChapter(chapters, blockId);
  if (!chapter) return null;
  return { chapterOrdinal: chapter.ordinal, chapterTitle: chapter.title, paragraph: blockId - chapter.startBlock + 1, blockId, charStart, charEnd };
}

/** 单个节点的图谱视图（编辑接口的返回、409 的 current） */
export function buildGraphNode(repos: Repos, nodeId: string): GraphNode | undefined {
  const node = repos.nodes.get(nodeId);
  if (!node) return undefined;
  return buildRunGraph(repos, node.runId)?.nodes.find((item) => item.id === nodeId);
}

export function buildRunGraph(repos: Repos, runId: string): RunGraphResponse | undefined {
  const run = repos.runs.get(runId);
  if (!run) return undefined;
  const nodes = repos.nodes.listByRun(runId);
  const edges = repos.edges.listByRun(runId);
  const chapters = repos.chapters.list(run.bookId);
  const text = repos.contents.getText(run.bookId) ?? '';

  const evidenceByOwner = new Map<string, EvidenceRow[]>();
  const blockIds = new Set<number>();
  for (const node of nodes) {
    const list = repos.evidence.listByNode(node.id);
    evidenceByOwner.set(node.id, list);
    for (const item of list) for (let i = 0; i < 4; i += 1) blockIds.add(item.blockId + i);
  }
  for (const edge of edges) {
    const list = repos.evidence.listByEdge(edge.id);
    evidenceByOwner.set(edge.id, list);
    for (const item of list) for (let i = 0; i < 4; i += 1) blockIds.add(item.blockId + i);
  }
  const blocks = new Map(
    repos.blocks.byIds([...blockIds]).filter((block) => block.bookId === run.bookId).map((block) => [block.id, block]),
  );

  const createdBy = new Map<string, { seq: number; tool: string }>();
  for (const call of repos.toolCalls.listByRun(runId)) {
    if (!call.ok || !call.result) continue;
    try {
      const result = JSON.parse(call.result) as { nodeId?: unknown; edgeId?: unknown };
      if (typeof result.nodeId === 'string' && !createdBy.has(result.nodeId)) createdBy.set(result.nodeId, { seq: call.seq, tool: call.tool });
      if (typeof result.edgeId === 'string' && !createdBy.has(result.edgeId)) createdBy.set(result.edgeId, { seq: call.seq, tool: call.tool });
    } catch {
      // 旧记录结果不是 JSON 时跳过反查
    }
  }

  const evidence: Record<string, GraphEvidence[]> = {};
  for (const [owner, list] of evidenceByOwner) {
    const ownerKind = nodes.some((node) => node.id === owner) ? 'node' : 'edge';
    evidence[owner] = list
      .map((item): GraphEvidence => {
        const mismatchReason = verify(item, text, blocks);
        const chapter = mismatchReason === null ? findChapter(chapters, item.blockId) : undefined;
        const located = mismatchReason === null && chapter !== undefined;
        return {
          id: item.id,
          ownerKind,
          ownerId: owner,
          quote: item.quote,
          located,
          anchor: located
            ? { chapterOrdinal: chapter!.ordinal, chapterTitle: chapter!.title, paragraph: item.blockId - chapter!.startBlock + 1, blockId: item.blockId, charStart: item.charStart, charEnd: item.charEnd }
            : null,
          mismatchReason: located ? null : (mismatchReason ?? 'block_missing'),
          locatedBy: item.locatedBy,
          createdAt: item.createdAt,
          role: item.role,
          origin: item.origin,
        };
      })
      .sort((a, b) => {
        // 多证据按剧情顺序（GRAPH-021）：已定位的按位置，待定位的排在后面
        if (a.anchor && b.anchor) return a.anchor.blockId - b.anchor.blockId || a.anchor.charStart - b.anchor.charStart;
        if (a.anchor) return -1;
        if (b.anchor) return 1;
        return a.createdAt < b.createdAt ? -1 : 1;
      });
  }

  const staleness = computeStaleness(
    nodes.map((node) => ({
      id: node.id,
      storedChildrenHash: node.childrenHash,
      childrenSeen: node.childrenSeen,
      content: { type: node.type, title: node.title, summary: node.summary, attrs: JSON.parse(node.attrs) as unknown, quotes: (evidenceByOwner.get(node.id) ?? []).map((item) => item.quote) },
    })),
    edges.map((edge) => ({ from: edge.fromNode, to: edge.toNode, type: edge.type })),
  );
  const nodeIds = nodes.map((node) => node.id);
  const conclusions = new Map<string, { count: number; primary: GraphNode['primaryConclusion'] }>();
  for (const row of repos.conclusions.listActiveByTargets('node', nodeIds)) {
    const entry = conclusions.get(row.targetId) ?? { count: 0, primary: null };
    entry.count += 1;
    if (row.primary) entry.primary = { id: row.id, bodyMd: row.bodyMd, review: row.review };
    conclusions.set(row.targetId, entry);
  }
  const messageCounts = repos.threads.messageCounts('node', nodeIds);

  // 自由提问的节点回答的是读者自己的问题，按运行取
  const questionOf = new Map<string, string | null>();
  const askedQuestion = (runId: string): string | null => {
    if (!questionOf.has(runId)) questionOf.set(runId, repos.runs.get(runId)?.question ?? null);
    return questionOf.get(runId) ?? null;
  };
  const graphNodes = nodes.map((node): GraphNode => {
    const first = (evidence[node.id] ?? []).find((item) => item.anchor);
    return {
      id: node.id,
      runId: node.runId,
      type: node.type,
      typeLabel: getNodeType(node.type)?.label ?? node.type,
      typeQuestion: (getNodeType(node.type)?.askedByReader ? askedQuestion(node.runId) : null) ?? getNodeType(node.type)?.question ?? null,
      title: node.title,
      summary: node.summary,
      attrs: JSON.parse(node.attrs) as Record<string, unknown>,
      origin: node.origin,
      review: node.review,
      validity: staleness.get(node.id)?.validity ?? 'fresh',
      incomplete: node.incomplete,
      chapterOrdinal: first?.anchor?.chapterOrdinal ?? null,
      firstBlockId: first?.anchor?.blockId ?? null,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      createdBy: createdBy.get(node.id) ?? null,
      staleChildren: staleness.get(node.id)?.changedChildren ?? [],
      reviewedByUser: node.reviewedByUser,
      conclusionCount: conclusions.get(node.id)?.count ?? 0,
      primaryConclusion: conclusions.get(node.id)?.primary ?? null,
      messageCount: messageCounts.get(node.id) ?? 0,
    };
  });

  const graphEdges = edges.map((edge): GraphEdge => ({
    id: edge.id,
    runId: edge.runId,
    from: edge.fromNode,
    to: edge.toNode,
    type: edge.type,
    typeLabel: getRelationType(edge.type)?.label ?? edge.type,
    note: edge.note,
    origin: edge.origin,
    review: edge.review,
    createdAt: edge.createdAt,
  }));

  return { runId, bookId: run.bookId, nodes: graphNodes, edges: graphEdges, evidence };
}
