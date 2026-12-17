import type { EvidenceRow, NodeRow, Repos } from '@inkframe/db';
import { blockTextOf, computeStaleness, getNodeType, getRelationType, relationIssue, LensSpecSchema, locateQuote, STRUCTURAL_RELATIONS, type LensSpec } from '@inkframe/core';
import type { AddEdgeRequest, AddEvidenceRequest, GraphNode, NodeContentSnapshot, NodeRevision, PatchNodeRequest, RelocateResponse, RevisionOp } from '@inkframe/shared';
import { HttpError, badRequest, notFound } from '../http';
import { anchorIn, buildGraphNode } from './graph';

/**
 * 用户对节点的显式编辑。每次编辑写一条 node_revision；AI 草稿不经过这里。
 * 读取路径不调用本文件的任何写函数（G6）。
 */

export class StaleWriteError extends HttpError {
  constructor(current: GraphNode) {
    super(409, 'STALE_WRITE', '该卡片已被修改', { current });
  }
}

export function snapshotOf(node: NodeRow): NodeContentSnapshot {
  return { type: node.type, title: node.title, summary: node.summary, attrs: JSON.parse(node.attrs) as Record<string, unknown>, review: node.review };
}

function requireNode(repos: Repos, nodeId: string): NodeRow {
  const node = repos.nodes.get(nodeId);
  if (!node) throw notFound('卡片不存在');
  return node;
}

export function lensOfNode(repos: Repos, node: NodeRow): LensSpec {
  const run = repos.runs.get(node.runId);
  const lens = run ? repos.lens.get(run.lensId) : undefined;
  if (!lens) throw notFound('卡片所属拆法不存在');
  return LensSpecSchema.parse(JSON.parse(lens.spec));
}

function view(repos: Repos, nodeId: string): GraphNode {
  const node = buildGraphNode(repos, nodeId);
  if (!node) throw notFound('卡片不存在');
  return node;
}

function record(repos: Repos, node: NodeRow, op: RevisionOp, patch: Record<string, unknown>, note?: string | null): void {
  repos.revisions.insert({ nodeId: node.id, op, patch, before: snapshotOf(node), note: note ?? null });
}

/** 校验并应用字段编辑；返回实际变化的字段（API 口径：summaryMd 对应 summary 列） */
function applyContent(repos: Repos, node: NodeRow, patch: PatchNodeRequest, op: 'edit' | 'revert', extra: Record<string, unknown> = {}): Record<string, unknown> {
  const lens = lensOfNode(repos, node);
  const type = patch.type ?? node.type;
  if (patch.type !== undefined && !lens.nodeTypes.includes(patch.type)) throw badRequest(`类型「${patch.type}」不在拆法「${lens.name}」的白名单内`);
  const def = getNodeType(type);
  if (!def) throw badRequest(`未知卡片类型 ${type}`);
  const attrsInput = patch.attrs ?? (JSON.parse(node.attrs) as Record<string, unknown>);
  const attrs = def.attrsSchema.safeParse(attrsInput);
  if (!attrs.success) {
    throw badRequest(patch.attrs === undefined ? `换成「${def.label}」需要同时填写它的属性` : `属性不符合「${def.label}」的要求`, attrs.error.issues);
  }
  const before = snapshotOf(node);
  const changed: Record<string, unknown> = {};
  if (patch.type !== undefined && patch.type !== before.type) changed.type = patch.type;
  if (patch.title !== undefined && patch.title !== before.title) changed.title = patch.title;
  if (patch.summaryMd !== undefined && patch.summaryMd !== before.summary) changed.summaryMd = patch.summaryMd;
  if (JSON.stringify(attrs.data) !== JSON.stringify(before.attrs) && (patch.attrs !== undefined || patch.type !== undefined)) changed.attrs = patch.type && patch.type !== node.type
    ? attrs.data
    : { ...before.attrs, ...(attrs.data as Record<string, unknown>) };
  if (patch.review !== undefined && patch.review !== before.review) changed.review = patch.review;
  if (Object.keys(changed).length === 0) return changed;
  repos.db.transaction(() => {
    repos.nodes.updateContent(node.id, {
      ...(changed.type !== undefined ? { type: changed.type as string } : {}),
      ...(changed.title !== undefined ? { title: changed.title as string } : {}),
      ...(changed.summaryMd !== undefined ? { summary: changed.summaryMd as string } : {}),
      ...(changed.attrs !== undefined ? { attrs: JSON.stringify(changed.attrs) } : {}),
      ...(changed.review !== undefined ? { review: changed.review as NodeRow['review'] } : {}),
    }, { reviewedByUser: changed.review !== undefined });
    record(repos, node, op, { ...changed, ...extra }, patch.note);
  })();
  return changed;
}

export function patchNode(repos: Repos, nodeId: string, patch: PatchNodeRequest, ifUnmodifiedSince: string | undefined): GraphNode {
  const node = requireNode(repos, nodeId);
  if (!ifUnmodifiedSince) throw new HttpError(428, 'BAD_REQUEST', '编辑卡片需要带 If-Unmodified-Since（卡片的 updatedAt）');
  // 乐观锁：不匹配就返回当前版本，不自动合并
  if (ifUnmodifiedSince !== node.updatedAt) throw new StaleWriteError(view(repos, nodeId));
  applyContent(repos, node, patch, 'edit');
  return view(repos, nodeId);
}

function revertible(repos: Repos, node: NodeRow, op: string, patch: Record<string, unknown>, before: NodeContentSnapshot): boolean {
  if (op === 'edit' || op === 'revert') return JSON.stringify(before) !== JSON.stringify(snapshotOf(node));
  const evidence = typeof patch.evidenceId === 'string' ? repos.evidence.get(patch.evidenceId) : undefined;
  const edge = typeof patch.edgeId === 'string' ? repos.edges.get(patch.edgeId) : undefined;
  if (op === 'evidence.add' || op === 'evidence.restore') return !!evidence && evidence.removedAt === null;
  if (op === 'evidence.remove') return !!evidence && evidence.removedAt !== null;
  if (op === 'edge.add') return !!edge && edge.removedAt === null;
  if (op === 'edge.remove') return !!edge && edge.removedAt !== null;
  return false;
}

export function listRevisions(repos: Repos, nodeId: string): NodeRevision[] {
  const node = requireNode(repos, nodeId);
  return repos.revisions.listByNode(nodeId).map((row) => {
    const patch = JSON.parse(row.patch) as Record<string, unknown>;
    const before = JSON.parse(row.before) as NodeContentSnapshot;
    return { id: row.id, nodeId: row.nodeId, seq: row.seq, op: row.op as RevisionOp, patch, before, note: row.note, at: row.at, revertible: revertible(repos, node, row.op, patch, before) };
  });
}

/** 回滚本身也是一条修订；字段编辑回到修改前，证据与关系做反向操作 */
export function revertRevision(repos: Repos, nodeId: string, revisionId: string): GraphNode {
  const node = requireNode(repos, nodeId);
  const row = repos.revisions.get(revisionId);
  if (!row || row.nodeId !== nodeId) throw notFound('修订不存在');
  const patch = JSON.parse(row.patch) as Record<string, unknown>;
  const before = JSON.parse(row.before) as NodeContentSnapshot;
  if (!revertible(repos, node, row.op, patch, before)) throw badRequest('这条修订已经无法回滚：目标已不存在，或当前内容已与修改前一致');
  const note = `回滚 #${row.seq}`;
  if (row.op === 'edit' || row.op === 'revert') {
    applyContent(repos, node, { type: before.type, title: before.title, summaryMd: before.summary, attrs: before.attrs, review: before.review, note }, 'revert', { revisionId });
  } else if (row.op === 'evidence.add' || row.op === 'evidence.restore') {
    removeEvidence(repos, nodeId, patch.evidenceId as string, note);
  } else if (row.op === 'evidence.remove') {
    restoreEvidence(repos, nodeId, patch.evidenceId as string, note);
  } else if (row.op === 'edge.add') {
    removeEdge(repos, nodeId, patch.edgeId as string, note);
  } else if (row.op === 'edge.remove') {
    restoreEdge(repos, nodeId, patch.edgeId as string, note);
  }
  return view(repos, nodeId);
}

interface Located {
  blockId: number;
  charStart: number;
  charEnd: number;
  quote: string;
  locatedBy: 'exact' | 'near' | 'scan';
}

/**
 * 在书中定位一段原文：先在节点所属运行的范围内按 harness 规则定位（含归一化），
 * 找不到再在全书做逐字查找。多处命中一律不定位，绝不猜（DEC-033）。
 */
export function locateInBook(repos: Repos, bookId: string, quote: string, options: { scopeChapters?: [number, number]; nearBlock?: number }): { located: Located | null; candidates: number } {
  const text = repos.contents.getText(bookId);
  if (!text) return { located: null, candidates: 0 };
  const offsets = repos.blocks.offsets(bookId);
  const chapters = repos.chapters.list(bookId);
  if (options.scopeChapters) {
    const [from, to] = options.scopeChapters;
    const inScope = chapters.filter((chapter) => chapter.ordinal >= from && chapter.ordinal <= to);
    const first = inScope[0]?.startBlock ?? 0;
    const last = inScope.at(-1)?.endBlock ?? -1;
    const blocks = offsets.filter((block) => block.id >= first && block.id <= last).map((block) => ({ id: block.id, text: blockTextOf(text, block), kind: block.kind }));
    const hit = locateQuote(blocks, quote, options.nearBlock);
    if (hit.status === 'resolved') return { located: { blockId: hit.blockStart, charStart: hit.charStart, charEnd: hit.charEnd, quote: hit.quote, locatedBy: hit.locatedBy as Located['locatedBy'] }, candidates: 1 };
    if (hit.candidates > 1) return { located: null, candidates: hit.candidates };
  }
  const trimmed = quote.trim();
  const first = text.indexOf(trimmed);
  if (first === -1) return { located: null, candidates: 0 };
  if (text.indexOf(trimmed, first + 1) !== -1) return { located: null, candidates: 2 };
  let lo = 0;
  let hi = offsets.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]!.offset <= first) lo = mid; else hi = mid - 1;
  }
  const block = offsets[lo];
  if (!block) return { located: null, candidates: 0 };
  const charStart = first - block.offset;
  return { located: { blockId: block.id, charStart, charEnd: charStart + trimmed.length, quote: trimmed, locatedBy: 'scan' }, candidates: 1 };
}

function scopeOf(repos: Repos, node: NodeRow): [number, number] | undefined {
  const run = repos.runs.get(node.runId);
  if (!run) return undefined;
  const scope = JSON.parse(run.scope) as { chapterFrom?: number; chapterTo?: number };
  return scope.chapterFrom && scope.chapterTo ? [scope.chapterFrom, scope.chapterTo] : undefined;
}

export function addEvidence(repos: Repos, nodeId: string, input: AddEvidenceRequest): { evidenceId: string; node: GraphNode } {
  const node = requireNode(repos, nodeId);
  const current = repos.evidence.listByNode(nodeId);
  const nearBlock = input.nearBlock ?? current.find((item) => item.status === 'resolved')?.blockId;
  const { located, candidates } = locateInBook(repos, node.bookId, input.quote, { scopeChapters: scopeOf(repos, node), nearBlock });
  if (!located) {
    throw new HttpError(422, 'UNRESOLVED_QUOTE', candidates > 1 ? `这段文字在原文中出现了 ${candidates} 处以上，请多复制一些前后文，让它只出现一次` : '原文里没有找到这段文字，请从阅读器逐字复制，不要改写或省略', { candidates });
  }
  if (current.some((item) => item.blockId === located.blockId && item.charStart === located.charStart && item.charEnd === located.charEnd)) {
    throw badRequest('这段原文已经是这张卡片的证据');
  }
  let evidenceId = '';
  repos.db.transaction(() => {
    const row = repos.evidence.insert({ nodeId, blockId: located.blockId, charStart: located.charStart, charEnd: located.charEnd, quote: located.quote, status: 'resolved', locatedBy: located.locatedBy, role: input.role, origin: 'user' });
    evidenceId = row.id;
    record(repos, node, 'evidence.add', { evidenceId, quote: row.quote, role: input.role }, input.reason);
  })();
  return { evidenceId, node: view(repos, nodeId) };
}

function nodeEvidence(repos: Repos, nodeId: string, evidenceId: string): EvidenceRow {
  const evidence = repos.evidence.get(evidenceId);
  if (!evidence || evidence.nodeId !== nodeId) throw notFound('证据不存在');
  return evidence;
}

export function removeEvidence(repos: Repos, nodeId: string, evidenceId: string, reason?: string): GraphNode {
  const node = requireNode(repos, nodeId);
  const evidence = nodeEvidence(repos, nodeId, evidenceId);
  if (evidence.removedAt) return view(repos, nodeId);
  repos.db.transaction(() => {
    repos.evidence.remove(evidenceId, reason);
    record(repos, node, 'evidence.remove', { evidenceId, quote: evidence.quote }, reason);
  })();
  return view(repos, nodeId);
}

export function restoreEvidence(repos: Repos, nodeId: string, evidenceId: string, note?: string): GraphNode {
  const node = requireNode(repos, nodeId);
  const evidence = nodeEvidence(repos, nodeId, evidenceId);
  if (!evidence.removedAt) return view(repos, nodeId);
  repos.db.transaction(() => {
    repos.evidence.restore(evidenceId);
    record(repos, node, 'evidence.restore', { evidenceId, quote: evidence.quote }, note);
  })();
  return view(repos, nodeId);
}

export function relocateEvidence(repos: Repos, evidenceId: string): RelocateResponse {
  const evidence = repos.evidence.get(evidenceId);
  if (!evidence) throw notFound('证据不存在');
  const ownerNode = evidence.nodeId ? repos.nodes.get(evidence.nodeId) : undefined;
  const bookId = ownerNode?.bookId ?? (evidence.edgeId ? repos.edges.get(evidence.edgeId)?.bookId : undefined);
  if (!bookId) throw notFound('证据所属对象不存在');
  const { located, candidates } = locateInBook(repos, bookId, evidence.quote, { scopeChapters: ownerNode ? scopeOf(repos, ownerNode) : undefined, nearBlock: evidence.blockId });
  if (!located) return { status: 'unresolved', candidates };
  repos.db.transaction(() => {
    repos.evidence.relocate(evidenceId, located);
    if (ownerNode) record(repos, ownerNode, 'evidence.relocate', { evidenceId, quote: evidence.quote, from: { blockId: evidence.blockId, charStart: evidence.charStart, charEnd: evidence.charEnd }, to: { blockId: located.blockId, charStart: located.charStart, charEnd: located.charEnd } });
  })();
  const anchor = anchorIn(repos.chapters.list(bookId), located.blockId, located.charStart, located.charEnd);
  return { status: 'resolved', candidates: 1, ...(anchor ? { anchor } : {}) };
}

/** 当前运行内各节点的下层快照（读取时算） */
function runStaleness(repos: Repos, runId: string) {
  const nodes = repos.nodes.listByRun(runId);
  return computeStaleness(
    nodes.map((item) => ({ id: item.id, storedChildrenHash: item.childrenHash, childrenSeen: item.childrenSeen, content: { type: item.type, title: item.title, summary: item.summary, attrs: JSON.parse(item.attrs) as unknown, quotes: repos.evidence.listByNode(item.id).map((evidence) => evidence.quote) } })),
    repos.edges.listByRun(runId).map((edge) => ({ from: edge.fromNode, to: edge.toNode, type: edge.type })),
  );
}

/** 「确认仍有效」：只把下层快照更新为当前值，内容一个字不改，也不推进 updated_at */
export function ackFresh(repos: Repos, nodeId: string): GraphNode {
  const node = requireNode(repos, nodeId);
  const current = runStaleness(repos, node.runId).get(nodeId);
  if (current) repos.nodes.setChildren(nodeId, current.currentHash, current.currentSeen);
  return view(repos, nodeId);
}

/** 用户自己改了「包含」结构，等于重新声明了上层依赖：记录当时的下层快照 */
function resnapshot(repos: Repos, nodeId: string): void {
  const node = repos.nodes.get(nodeId);
  if (!node) return;
  const current = runStaleness(repos, node.runId).get(nodeId);
  if (current) repos.nodes.setChildren(nodeId, current.currentHash, current.currentSeen);
}

export function addEdge(repos: Repos, nodeId: string, input: AddEdgeRequest): GraphNode {
  const node = requireNode(repos, nodeId);
  const target = requireNode(repos, input.to);
  if (target.runId !== node.runId) throw badRequest('只能连接同一次分析里的卡片');
  if (target.id === node.id) throw badRequest('不能连到自己');
  const lens = lensOfNode(repos, node);
  if (!lens.relationTypes.includes(input.type) && !STRUCTURAL_RELATIONS.includes(input.type)) throw badRequest(`关系「${input.type}」不在拆法「${lens.name}」的白名单内`);
  if (!getRelationType(input.type)) throw badRequest(`未知关系类型 ${input.type}`);
  const issue = relationIssue(input.type, node.type, target.type);
  if (issue) throw badRequest(issue);
  const between = repos.edges.findBetween(node.id, target.id);
  if (between) throw badRequest(`这两张卡片之间已有一条「${getRelationType(between.type)?.label ?? between.type}」关系，先删掉它再连`);
  repos.db.transaction(() => {
    const removed = repos.edges.findDuplicate(node.id, target.id, input.type);
    let edgeId: string;
    if (removed) {
      repos.edges.restore(removed.id, input.note ?? removed.note);
      edgeId = removed.id;
    } else {
      edgeId = repos.edges.insert({ runId: node.runId, bookId: node.bookId, fromNode: node.id, toNode: target.id, type: input.type, note: input.note ?? '', origin: 'user', review: 'confirmed' }).id;
    }
    record(repos, node, 'edge.add', { edgeId, type: input.type, from: node.id, to: target.id, otherTitle: target.title });
    if (STRUCTURAL_RELATIONS.includes(input.type)) resnapshot(repos, node.id);
  })();
  return view(repos, nodeId);
}

export function removeEdge(repos: Repos, nodeId: string, edgeId: string, note?: string): GraphNode {
  const node = requireNode(repos, nodeId);
  const edge = repos.edges.get(edgeId);
  if (!edge || (edge.fromNode !== nodeId && edge.toNode !== nodeId)) throw notFound('关系不存在');
  if (edge.removedAt) return view(repos, nodeId);
  const other = repos.nodes.get(edge.fromNode === nodeId ? edge.toNode : edge.fromNode);
  repos.db.transaction(() => {
    repos.edges.remove(edgeId);
    record(repos, node, 'edge.remove', { edgeId, type: edge.type, from: edge.fromNode, to: edge.toNode, otherTitle: other?.title ?? '' }, note);
    if (STRUCTURAL_RELATIONS.includes(edge.type)) resnapshot(repos, edge.fromNode);
  })();
  return view(repos, nodeId);
}

export function restoreEdge(repos: Repos, nodeId: string, edgeId: string, note?: string): GraphNode {
  const node = requireNode(repos, nodeId);
  const edge = repos.edges.get(edgeId);
  if (!edge || (edge.fromNode !== nodeId && edge.toNode !== nodeId)) throw notFound('关系不存在');
  if (!edge.removedAt) return view(repos, nodeId);
  if (repos.edges.findBetween(edge.fromNode, edge.toNode)) throw badRequest('这两张卡片之间已经有了另一条关系，不能恢复');
  const other = repos.nodes.get(edge.fromNode === nodeId ? edge.toNode : edge.fromNode);
  repos.db.transaction(() => {
    repos.edges.restore(edgeId);
    record(repos, node, 'edge.add', { edgeId, type: edge.type, from: edge.fromNode, to: edge.toNode, otherTitle: other?.title ?? '' }, note);
    if (STRUCTURAL_RELATIONS.includes(edge.type)) resnapshot(repos, edge.fromNode);
  })();
  return view(repos, nodeId);
}
