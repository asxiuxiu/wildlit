import type { MethodDraftRow, MethodLinkRow, MethodRow, Repos } from '@inkframe/db';
import {
  METHOD_FIELD_LABELS,
  METHOD_REQUIRED_FIELDS,
  ModelRefSchema,
  type CreateMethodRequest,
  type Method,
  type MethodCaseGroup,
  type MethodDetail,
  type MethodDraft,
  type MethodDraftPayload,
  type MethodFields,
  type MethodLink,
  type MethodSourcePreview,
  type MethodSourceRef,
  type ModelRef,
} from '@inkframe/shared';
import { HttpError, badRequest, notFound } from '../http';
import { completeChat as defaultCompleteChat, type ChatRequest, type ChatResponse } from '../providers/chat';
import { decryptApiKey } from '../secrets';
import { buildMethodPrompt, parseMethodSuggestion } from '../agent/method/methodPrompt';
import { discussionModel } from './discussion';
import { buildRunGraph } from './graph';
import { modelFailure } from './modelFailure';

/**
 * 方法库。两条写入路径物理分开：
 * - method / method_link 只由用户的保存、编辑、关联接口写入（origin = user）；
 * - method_draft 只由 AI 建议写入，「采纳并编辑」时表单是空的，用户重写后才走上一条路径（METH-006）。
 * GET 纯读，不调用模型（G7）；AI 只在 POST /v1/methods/suggest 发生。
 */

type LinkInput = Omit<MethodLinkRow, 'methodId' | 'createdAt'>;

interface ResolvedSource {
  kind: MethodSourceRef['kind'];
  id: string | null;
  label: string;
  bookId: string | null;
  runModel: string | undefined;
  userText: MethodSourcePreview['userText'];
  excerpt: MethodSourcePreview['excerpt'];
  links: LinkInput[];
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
const bookTitle = (repos: Repos, bookId: string | null): string => (bookId ? repos.books.get(bookId)?.title ?? '已删除的书' : '');

/** 节点的标签与所在章：「极道天魔 · 第1章 · 开篇方式 · 以失控切入」 */
function nodeInfo(repos: Repos, nodeId: string): { label: string; bookId: string; runId: string; summary: string; evidence: string[]; runModel: string | undefined } | null {
  const node = repos.nodes.get(nodeId);
  if (!node) return null;
  const graph = buildRunGraph(repos, node.runId);
  const view = graph?.nodes.find((item) => item.id === nodeId);
  if (!graph || !view) return null;
  const evidence = (graph.evidence[nodeId] ?? []).filter((item) => item.anchor);
  const chapters = [...new Set(evidence.map((item) => item.anchor!.chapterOrdinal))].sort((a, b) => a - b);
  const where = chapters.length > 0 ? ` · 第${chapters.join('、')}章` : '';
  return {
    label: `${bookTitle(repos, node.bookId)}${where} · ${view.typeLabel} · ${view.title}`,
    bookId: node.bookId, runId: node.runId, summary: view.summary,
    evidence: evidence.slice(0, 3).map((item) => item.quote),
    runModel: repos.runs.get(node.runId)?.modelRef,
  };
}

const bookLink = (repos: Repos, bookId: string | null): LinkInput[] => (bookId ? [{ kind: 'book', refId: bookId, label: bookTitle(repos, bookId), bookId }] : []);

function conclusionLinks(repos: Repos, conclusionId: string): { links: LinkInput[]; info: ReturnType<typeof nodeInfo>; body: string; appliesWhen: string; notWhen: string } {
  const row = repos.conclusions.get(conclusionId);
  if (!row || row.deletedAt || row.targetKind !== 'node') throw notFound('结论不存在');
  const info = nodeInfo(repos, row.targetId);
  const links: LinkInput[] = [{ kind: 'conclusion', refId: row.id, label: `我的结论 · ${clip(row.bodyMd.replace(/\s+/g, ' '), 30)}`, bookId: row.bookId }];
  if (info) links.push({ kind: 'node', refId: row.targetId, label: info.label, bookId: info.bookId });
  return { links: [...links, ...bookLink(repos, row.bookId)], info, body: row.bodyMd, appliesWhen: row.appliesWhen ?? '', notWhen: row.notWhen ?? '' };
}

function exerciseLinks(repos: Repos, exerciseId: string): { links: LinkInput[]; title: string; bookId: string | null } {
  const exercise = repos.practice.getExercise(exerciseId);
  if (!exercise) throw notFound('练习不存在');
  const snapshot = JSON.parse(exercise.sourceSnapshot) as { nodeIds?: string[] };
  const links: LinkInput[] = [{ kind: 'exercise', refId: exercise.id, label: `练习 · ${exercise.title}`, bookId: exercise.bookId }];
  for (const nodeId of (snapshot.nodeIds ?? []).slice(0, 3)) {
    const info = nodeInfo(repos, nodeId);
    if (info) links.push({ kind: 'node', refId: nodeId, label: info.label, bookId: info.bookId });
  }
  return { links: [...links, ...bookLink(repos, exercise.bookId)], title: exercise.title, bookId: exercise.bookId };
}

/** 来源 → 标签、用户自己的文字、只读摘录、要关联的案例 */
function resolveSource(repos: Repos, ref: MethodSourceRef): ResolvedSource {
  if (ref.kind === 'manual') return { kind: 'manual', id: null, label: '直接新建', bookId: null, runModel: undefined, userText: null, excerpt: [], links: [] };
  if (!ref.id) throw badRequest('需要来源 id');
  if (ref.kind === 'conclusion') {
    const { links, info, body, appliesWhen, notWhen } = conclusionLinks(repos, ref.id);
    const excerpt: ResolvedSource['excerpt'] = [];
    if (info) excerpt.push({ role: 'source', text: `${info.label}：${info.summary}` }, ...info.evidence.map((quote) => ({ role: 'source' as const, text: `原文「${clip(quote, 120)}」` })));
    excerpt.push({ role: 'user', text: `我的结论：${body}${appliesWhen ? `\n适用：${appliesWhen}` : ''}${notWhen ? `\n不适用：${notWhen}` : ''}` });
    return { kind: 'conclusion', id: ref.id, label: `我的结论 · ${info?.label ?? '卡片已删除'}`, bookId: links.find((link) => link.kind === 'book')?.bookId ?? null, runModel: info?.runModel, userText: { claim: body, appliesWhen, notWhen }, excerpt, links };
  }
  if (ref.kind === 'thread') {
    const thread = repos.threads.get(ref.id);
    if (!thread) throw notFound('讨论不存在');
    const info = thread.targetKind === 'node' ? nodeInfo(repos, thread.targetId) : null;
    const messages = repos.messages.listByThread(thread.id).filter((message) => message.content.trim()).slice(-8);
    const excerpt: ResolvedSource['excerpt'] = info ? [{ role: 'source', text: `${info.label}：${info.summary}` }] : [];
    for (const message of messages) excerpt.push({ role: message.role === 'user' ? 'user' : 'ai', text: clip(message.content.trim(), 400) });
    const links: LinkInput[] = info ? [{ kind: 'node', refId: thread.targetId, label: info.label, bookId: info.bookId }, ...bookLink(repos, info.bookId)] : bookLink(repos, thread.bookId);
    return { kind: 'thread', id: thread.id, label: `讨论 · ${info?.label ?? '卡片已删除'}`, bookId: thread.bookId, runModel: info?.runModel, userText: null, excerpt, links };
  }
  const attempt = repos.practice.getAttempt(ref.id);
  if (!attempt) throw notFound('作答不存在');
  const exercise = repos.practice.getExercise(attempt.exerciseId)!;
  const spec = JSON.parse(exercise.spec) as { goal: string };
  const snapshot = JSON.parse(exercise.sourceSnapshot) as { label?: string; summary?: string; runId?: string | null };
  const feedback = repos.practice.latestFeedback(attempt.id);
  const report = feedback?.status === 'ready' ? JSON.parse(feedback.report) as { structural: Array<{ observation: string }> } : null;
  const excerpt: ResolvedSource['excerpt'] = [
    { role: 'source', text: `练习目标：${spec.goal}` },
    { role: 'source', text: `参考机制：${snapshot.label ?? ''}${snapshot.summary ? `：${clip(snapshot.summary, 200)}` : ''}` },
    ...(report?.structural ?? []).slice(0, 3).map((item) => ({ role: 'ai' as const, text: `反馈：${item.observation}` })),
  ];
  if (attempt.review) excerpt.push({ role: 'user', text: `我的复盘：${attempt.review}` });
  const { links } = exerciseLinks(repos, exercise.id);
  return {
    kind: 'review', id: attempt.id, label: `练习 · ${exercise.title} · 第 ${attempt.round} 轮复盘`, bookId: exercise.bookId,
    runModel: snapshot.runId ? repos.runs.get(snapshot.runId)?.modelRef : undefined, userText: null, excerpt, links,
  };
}

export function sourcePreview(repos: Repos, ref: MethodSourceRef): MethodSourcePreview {
  const source = resolveSource(repos, ref);
  return { kind: source.kind, id: source.id, label: source.label, bookId: source.bookId, userText: source.userText, excerpt: source.excerpt };
}

function toMethod(repos: Repos, row: MethodRow, links = repos.methods.listLinks(row.id)): Method {
  return {
    id: row.id, name: row.name, claim: row.claim, appliesWhen: row.appliesWhen, notWhen: row.notWhen, explanation: row.explanation, origin: 'user',
    source: { kind: row.sourceKind as Method['source']['kind'], id: row.sourceId, label: row.sourceLabel },
    bookCount: new Set(links.map((link) => link.bookId).filter(Boolean)).size,
    exerciseCount: links.filter((link) => link.kind === 'exercise').length,
    caseCount: links.filter((link) => link.kind !== 'book').length,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
  };
}

function toLink(repos: Repos, row: MethodLinkRow): MethodLink {
  let runId: string | null = null;
  let nodeId: string | null = null;
  if (row.kind === 'node') { nodeId = row.refId; runId = repos.nodes.get(row.refId)?.runId ?? null; }
  if (row.kind === 'conclusion') { const conclusion = repos.conclusions.get(row.refId); nodeId = conclusion?.targetKind === 'node' ? conclusion.targetId : null; runId = nodeId ? repos.nodes.get(nodeId)?.runId ?? null : null; }
  return { kind: row.kind, refId: row.refId, label: row.label, bookId: row.bookId, runId, nodeId, at: row.createdAt };
}

/** 关联案例按书分组，按关联先后排；不比较哪本书更好（METH-005） */
function caseGroups(repos: Repos, links: MethodLinkRow[]): MethodCaseGroup[] {
  const groups = new Map<string, MethodCaseGroup>();
  for (const link of links) {
    if (link.kind === 'book') continue;
    const key = link.bookId ?? '';
    if (!groups.has(key)) groups.set(key, { bookId: link.bookId, bookTitle: link.bookId ? bookTitle(repos, link.bookId) : '不属于某本书', links: [] });
    groups.get(key)!.links.push(toLink(repos, link));
  }
  return [...groups.values()];
}

/** 从方法发起分析时预选：第一个还在的关联节点的镜头，与它的证据所在章 */
function analysisHint(repos: Repos, links: MethodLinkRow[]): MethodDetail['analysisHint'] {
  for (const link of links) {
    const nodeId = link.kind === 'node' ? link.refId : link.kind === 'conclusion' ? repos.conclusions.get(link.refId)?.targetId : undefined;
    const node = nodeId ? repos.nodes.get(nodeId) : undefined;
    if (!node) continue;
    const run = repos.runs.get(node.runId);
    const lens = run ? repos.lens.get(run.lensId) : undefined;
    if (!run || !lens) continue;
    const graph = buildRunGraph(repos, node.runId);
    const chapters = (graph?.evidence[node.id] ?? []).flatMap((item) => (item.anchor ? [item.anchor.chapterOrdinal] : []));
    const scope = JSON.parse(run.scope) as { chapterFrom?: number; chapterTo?: number };
    const from = chapters.length ? Math.min(...chapters) : scope.chapterFrom ?? 1;
    const to = chapters.length ? Math.max(...chapters) : scope.chapterTo ?? from;
    return { bookId: node.bookId, lensKey: lens.key, lensVersion: lens.version, chapterFrom: from, chapterTo: Math.min(to, from + 4) };
  }
  return null;
}

export function getMethod(repos: Repos, id: string): MethodDetail {
  const row = repos.methods.getMethod(id);
  if (!row) throw notFound('方法不存在');
  const links = repos.methods.listLinks(id);
  return { ...toMethod(repos, row, links), cases: caseGroups(repos, links), analysisHint: analysisHint(repos, links) };
}

export function listMethods(repos: Repos, filter: { q?: string | null; sourceKind?: string | null; bookId?: string | null }): Method[] {
  const q = filter.q?.trim();
  return repos.methods.listMethods().flatMap((row) => {
    const links = repos.methods.listLinks(row.id);
    if (filter.sourceKind && row.sourceKind !== filter.sourceKind) return [];
    if (filter.bookId && !links.some((link) => link.bookId === filter.bookId)) return [];
    if (q && ![row.name, row.claim, row.appliesWhen, row.notWhen, row.explanation].some((text) => text.includes(q))) return [];
    return [toMethod(repos, row, links)];
  });
}

/** 必填项逐项指出：缺「不适用条件」等直接拒绝，不替用户补 */
function checkFields(fields: MethodFields): MethodFields {
  const trimmed = Object.fromEntries((Object.keys(METHOD_FIELD_LABELS) as Array<keyof MethodFields>).map((key) => [key, fields[key].trim()])) as MethodFields;
  const missing = METHOD_REQUIRED_FIELDS.filter((key) => !trimmed[key]);
  if (missing.length > 0) throw new HttpError(400, 'METHOD_INCOMPLETE', `还缺：${missing.map((key) => METHOD_FIELD_LABELS[key]).join('、')}`, { missing });
  return trimmed;
}

/** 用户保存方法：唯一写 method 表的入口 */
export function createMethod(repos: Repos, input: CreateMethodRequest): MethodDetail {
  const fields = checkFields(input);
  const source = resolveSource(repos, input.source);
  if (input.draftId && !repos.methods.getDraft(input.draftId)) throw notFound('AI 建议不存在');
  let id = '';
  repos.db.transaction(() => {
    id = repos.methods.insertMethod({ ...fields, sourceKind: source.kind, sourceId: source.id, sourceLabel: source.label, draftId: input.draftId ?? null }).id;
    for (const link of source.links) repos.methods.addLink({ methodId: id, ...link });
  })();
  return getMethod(repos, id);
}

export function updateMethod(repos: Repos, id: string, input: MethodFields): MethodDetail {
  if (!repos.methods.getMethod(id)) throw notFound('方法不存在');
  repos.methods.updateMethod(id, checkFields(input));
  return getMethod(repos, id);
}

export function deleteMethod(repos: Repos, id: string): { ok: true } {
  if (!repos.methods.getMethod(id)) throw notFound('方法不存在');
  repos.methods.deleteMethod(id);
  return { ok: true };
}

/** 关联案例：结论、练习、节点；同时关联它所在的节点与书，跨书就是在这里发生的（METH-003） */
export function addLink(repos: Repos, methodId: string, kind: 'conclusion' | 'exercise' | 'node', refId: string): MethodDetail {
  if (!repos.methods.getMethod(methodId)) throw notFound('方法不存在');
  let links: LinkInput[];
  if (kind === 'conclusion') links = conclusionLinks(repos, refId).links;
  else if (kind === 'exercise') links = exerciseLinks(repos, refId).links;
  else {
    const info = nodeInfo(repos, refId);
    if (!info) throw notFound('卡片不存在');
    links = [{ kind: 'node', refId, label: info.label, bookId: info.bookId }, ...bookLink(repos, info.bookId)];
  }
  repos.db.transaction(() => { for (const link of links) repos.methods.addLink({ methodId, ...link }); })();
  return getMethod(repos, methodId);
}

export function removeLink(repos: Repos, methodId: string, kind: string, refId: string): MethodDetail {
  if (!repos.methods.getMethod(methodId)) throw notFound('方法不存在');
  repos.methods.removeLink(methodId, kind, refId);
  return getMethod(repos, methodId);
}

export function linkedMethods(repos: Repos, kind: string, refId: string): Method[] {
  return repos.methods.methodsLinkedTo(kind, refId).flatMap((id) => {
    const row = repos.methods.getMethod(id);
    return row ? [toMethod(repos, row)] : [];
  });
}

/* ---------- AI 建议：只写 method_draft ---------- */

function toDraft(row: MethodDraftRow): MethodDraft {
  const payload = row.status === 'ready' ? JSON.parse(row.payload) as MethodDraftPayload | null : null;
  return {
    id: row.id, bookId: row.bookId, source: { kind: row.sourceKind as MethodDraft['source']['kind'], id: row.sourceId, label: row.sourceLabel },
    status: row.status, payload, error: row.error ? JSON.parse(row.error) as { code: string; message: string } : null, createdAt: row.createdAt,
  };
}

export function listDrafts(repos: Repos, filter: { sourceKind?: string | null; sourceId?: string | null }): MethodDraft[] {
  return repos.methods.listDrafts({ ...(filter.sourceKind ? { sourceKind: filter.sourceKind } : {}), ...(filter.sourceId ? { sourceId: filter.sourceId } : {}) }).map(toDraft);
}

export function getDraft(repos: Repos, id: string): MethodDraft {
  const row = repos.methods.getDraft(id);
  if (!row) throw notFound('AI 建议不存在');
  return toDraft(row);
}

export function dismissDraft(repos: Repos, id: string): { ok: true } {
  repos.methods.dismissDraft(id);
  return { ok: true };
}

export interface SuggestDeps {
  complete?: (request: ChatRequest) => Promise<ChatResponse>;
}

const inflight = new Map<string, Promise<void>>();
export const draftInFlight = (id: string): Promise<void> | undefined => inflight.get(id);

/** AI 建议：落一条 pending 草稿立即返回，后台生成；从不写 method 表 */
export function suggestMethod(repos: Repos, ref: MethodSourceRef, deps: SuggestDeps = {}): { draftId: string } {
  if (ref.kind === 'manual') throw badRequest('直接新建的方法没有可供建议的材料');
  const source = resolveSource(repos, ref);
  const model = discussionModel(repos, source.runModel);
  if (!model) {
    const row = repos.methods.insertDraft({ bookId: source.bookId, sourceKind: source.kind, sourceId: source.id, sourceLabel: source.label, modelRef: '', status: 'failed', error: JSON.stringify({ code: 'NO_MODEL', message: '还没有可用的模型：先到「设置 · 模型来源」设好默认模型' }) });
    return { draftId: row.id };
  }
  const row = repos.methods.insertDraft({ bookId: source.bookId, sourceKind: source.kind, sourceId: source.id, sourceLabel: source.label, modelRef: JSON.stringify(model), status: 'pending' });
  const task = generate(repos, row.id, model, source, deps).finally(() => inflight.delete(row.id));
  inflight.set(row.id, task);
  return { draftId: row.id };
}

async function generate(repos: Repos, draftId: string, model: ModelRef, source: ResolvedSource, deps: SuggestDeps): Promise<void> {
  try {
    const parsedModel = ModelRefSchema.parse(model);
    const provider = repos.sources.get(parsedModel.sourceId);
    if (!provider) throw new Error('模型来源不存在或已删除');
    let apiKey: string;
    try { apiKey = await decryptApiKey(parsedModel.sourceId); } catch { throw new Error('SECRET_UNAVAILABLE'); }
    const prompt = buildMethodPrompt({ label: source.label, excerpt: source.excerpt });
    const response = await (deps.complete ?? defaultCompleteChat)({
      baseUrl: provider.baseUrl, protocol: provider.protocol, apiKey, model: parsedModel.modelId,
      system: prompt.system, messages: [{ role: 'user', content: prompt.user }], tools: [], maxTokens: 6000, timeoutMs: 180_000,
      headers: provider.headers,
    });
    const payload = parseMethodSuggestion(response.text);
    if (!payload) {
      repos.methods.finishDraft(draftId, { payload: null, status: 'failed', error: JSON.stringify({ code: 'BAD_RESPONSE', message: '模型返回的建议格式不对，可以重试' }) });
      return;
    }
    repos.methods.finishDraft(draftId, { payload: JSON.stringify(payload), status: 'ready' });
  } catch (error) {
    repos.methods.finishDraft(draftId, { payload: null, status: 'failed', error: JSON.stringify(modelFailure(repos, error, model.sourceId)) });
  }
}
