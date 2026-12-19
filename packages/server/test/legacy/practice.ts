import type { AttemptRow, ExerciseRow, FeedbackRow, Repos } from '@inkframe/db';
import { ArtifactNotImplementedError, deriveExerciseDraft, emptyReport, getArtifactDef, machineCheck, mergeReport, parseArtifactContent, registeredArtifactKinds } from '@inkframe/core';
import {
  ExerciseSpecSchema, EXPERIMENTS,
  ModelRefSchema,
  type ArtifactContent,
  type ArtifactKind,
  type Attempt,
  type AttemptSummary,
  type CreateExerciseRequest,
  type Exercise,
  type ExerciseConstraints,
  type ExerciseDraft,
  type ExerciseDraftQuery,
  type ExerciseSourceSnapshot,
  type ExerciseSpec,
  type Feedback,
  type FeedbackReport,
  type ModelRef,
} from '@inkframe/shared';
import { HttpError, badRequest, notFound } from '../../src/http';
import { completeChat as defaultCompleteChat, type ChatRequest, type ChatResponse } from '../../src/providers/chat';
import { decryptApiKey } from '../../src/secrets';
import { buildFeedbackPrompt, parseFeedbackOutput } from './feedbackPrompt';
import { guardFeedback } from './feedbackGuard';
import { discussionModel } from '../../src/services/discussion';
import { buildRunGraph } from '../../src/services/graph';
import { modelFailure } from '../../src/services/modelFailure';

/**
 * 练习。写入路径：
 * - exercise / attempt / artifact 只由用户的显式操作写入，artifact 从空白开始（防预填）；
 * - feedback 由反馈生成写入，从不碰 artifact。
 * 读取路径（GET）不调用模型（G7）。
 */

const prefillRejected = (): HttpError => new HttpError(400, 'PREFILL_REJECTED', '作答区必须从空白开始：不接受预填内容');
const locked = (): HttpError => new HttpError(409, 'ATTEMPT_LOCKED', '这一轮已经提交：点「继续修改」后再改');

/**
 * 作答能不能改：练习已结束、这一轮已关闭或已定稿都拦截，定稿时提示新建一轮。
 * allowSubmitted：定稿与「继续修改」也接受已提交的一轮。
 */
export function assertWritable(attempt: AttemptRow, exercise: ExerciseRow, allowSubmitted = false): void {
  if (exercise.status === 'closed') throw new HttpError(409, 'EXERCISE_CLOSED', '这个练习已结束，只能查看');
  if (attempt.closedAt) throw new HttpError(409, 'ATTEMPT_CLOSED', `第 ${attempt.round} 轮已关闭，只能查看`);
  if (attempt.status === 'frozen') throw new HttpError(409, 'ATTEMPT_FROZEN', `第 ${attempt.round} 轮已定稿：要修改请基于它新建一轮`);
  if (attempt.status === 'submitted' && !allowSubmitted) throw locked();
}

export function kindOrThrow(kind: string): ArtifactKind {
  try {
    return getArtifactDef(kind).kind;
  } catch (error) {
    if (error instanceof ArtifactNotImplementedError) throw new HttpError(400, 'NOT_IMPLEMENTED', error.message);
    throw error;
  }
}

export function parseContent(kind: ArtifactKind, raw: unknown): ArtifactContent {
  const parsed = parseArtifactContent(kind, raw);
  if (!parsed.ok) throw badRequest(`产物内容不合法：${parsed.message}`);
  return parsed.content;
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** 从方法出发：目标写明方法主张与不适用条件，反馈关注先取关联练习的，再取节点推导的 */
function withMethod(derived: ReturnType<typeof deriveExerciseDraft>, source: ResolvedSource): ReturnType<typeof deriveExerciseDraft> {
  if (!source.method) return derived;
  const { name, claim, notWhen, focus } = source.method;
  const feedbackFocus = [...new Set([...focus, ...derived.spec.feedbackFocus])].slice(0, 5);
  return {
    ...derived,
    title: clip(`方法 · ${name}`, 60),
    spec: { ...derived.spec, goal: clip(`在新情境中运用「${name}」：${claim.replace(/\s+/g, ' ')}。注意它在这种情况下不成立：${notWhen.replace(/\s+/g, ' ')}`, 300), feedbackFocus: feedbackFocus.length > 0 ? feedbackFocus : ['方法是否成立', '不适用条件'] },
    derivedFrom: `你的方法「${name}」${source.nodes.length > 0 ? ` + ${derived.derivedFrom}` : ''}`,
  };
}

const supportedConstraints = (): Record<string, Array<keyof ExerciseConstraints>> =>
  Object.fromEntries(registeredArtifactKinds().map((kind) => [kind, [...getArtifactDef(kind).constraints]]));

/** 只保留这种产物支持的限制项 */
function pruneConstraints(kind: ArtifactKind, constraints: ExerciseConstraints): ExerciseConstraints {
  const allowed = getArtifactDef(kind).constraints;
  return Object.fromEntries(Object.entries(constraints).filter(([key, value]) => allowed.includes(key as keyof ExerciseConstraints) && value !== undefined && !(Array.isArray(value) && value.length === 0))) as ExerciseConstraints;
}

interface ResolvedSource {
  bookId: string | null;
  runId: string | null;
  lens: { name: string; exerciseHooks?: { artifactKinds: string[]; feedbackFocus: string[] } };
  nodes: Array<{ id: string; type: string; typeLabel: string; title: string; summary: string; attrs: Record<string, unknown> }>;
  conclusion: string | null;
  snapshot: ExerciseSourceSnapshot;
  experiment?: { revision: number; task: string; title: string };
  /** 从方法出发：预填目标与反馈关注 */
  method?: { name: string; claim: string; notWhen: string; focus: string[] };
}

const GENERIC_LENS: ResolvedSource['lens'] = { name: '方法', exerciseHooks: { artifactKinds: ['opening', 'prose', 'scene_list'], feedbackFocus: [] } };

/** 方法 → 第一个还在的关联节点给镜头与证据；方法本身给标签、摘要、目标与关注点 */
function resolveMethodSource(repos: Repos, methodId: string): ResolvedSource {
  const method = repos.methods.getMethod(methodId);
  if (!method) throw notFound('方法不存在');
  const links = repos.methods.listLinks(methodId);
  const nodeId = links.flatMap((link) => (link.kind === 'node' ? [link.refId] : link.kind === 'conclusion' ? [repos.conclusions.get(link.refId)?.targetId ?? ''] : [])).find((id) => id && repos.nodes.get(id));
  const base = nodeId ? resolveSource(repos, { sourceKind: 'node', sourceId: nodeId }) : null;
  const focus: string[] = [];
  for (const link of links) {
    if (link.kind !== 'exercise') continue;
    const exercise = repos.practice.getExercise(link.refId);
    for (const item of exercise ? specOf(exercise).feedbackFocus : []) if (!focus.includes(item)) focus.push(item);
  }
  const cases = links.filter((link) => link.kind !== 'book').length;
  const summary = [method.claim, method.appliesWhen ? `适用：${method.appliesWhen}` : '', `不适用：${method.notWhen}`].filter(Boolean).join('\n');
  return {
    bookId: base?.bookId ?? links.find((link) => link.bookId)?.bookId ?? null,
    runId: base?.runId ?? null,
    lens: base?.lens ?? GENERIC_LENS,
    nodes: base?.nodes ?? [],
    conclusion: null,
    snapshot: {
      label: `方法 · ${method.name}`,
      detail: cases > 0 ? `关联案例 ${cases} 个${base ? ` · ${base.snapshot.detail}` : ''}` : '还没有关联案例',
      summary,
      runId: base?.runId ?? null,
      nodeIds: base?.snapshot.nodeIds ?? [],
      evidence: base?.snapshot.evidence ?? [],
    },
    method: { name: method.name, claim: method.claim, notWhen: method.notWhen, focus },
  };
}

/** 来源（节点、多选节点、结论、方法）→ 节点、镜头、证据与来源快照 */
function resolveSource(repos: Repos, query: ExerciseDraftQuery): ResolvedSource {
  if (query.sourceKind === 'lens') {
    // 练习镜头以稳定的 key 标识，关联的个人材料与版本另存，不依赖本机的镜头 id。
    if (!Object.hasOwn(EXPERIMENTS, query.sourceId)) throw badRequest('请选择创作实验。');
    const [name, task, ...feedbackFocus] = EXPERIMENTS[query.sourceId as keyof typeof EXPERIMENTS];
    const note = query.reflectionId && repos.reflections.get(query.reflectionId);
    if (!note) throw notFound('没有找到这条积累。');
    return {
      bookId: null, runId: null, nodes: [], conclusion: null,
      lens: { name, exerciseHooks: { artifactKinds: ['prose', 'scene_list'], feedbackFocus } },
      experiment: { revision: note.revision, task, title: note.title },
      snapshot: {
        label: name + ' · ' + note.title, detail: '我的积累 · 第 ' + note.revision + ' 版',
        summary: [note.body, note.exception, note.application].filter(Boolean).join('\n').slice(0, 2400), nodeIds: [], runId: null,
        evidence: note.connections.map(link => ({ id: link.kind + ':' + link.id, label: link.attribution + ' · ' + link.title, quote: link.excerpt })),
      },
    };
  }
  if (query.reflectionId) throw badRequest('仅创作实验可指定个人积累。');
  if (query.sourceKind === 'method') return resolveMethodSource(repos, query.sourceId);
  let nodeIds: string[];
  let conclusion: string | null = null;
  if (query.sourceKind === 'conclusion') {
    const row = repos.conclusions.get(query.sourceId);
    if (!row || row.deletedAt || row.targetKind !== 'node') throw notFound('结论不存在');
    conclusion = row.bodyMd;
    nodeIds = [row.targetId];
  } else {
    const extra = (query.nodeIds ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    nodeIds = [...new Set([query.sourceId, ...extra])].slice(0, 12);
  }
  const first = repos.nodes.get(nodeIds[0]!);
  if (!first) throw notFound('卡片不存在');
  const graph = buildRunGraph(repos, first.runId);
  if (!graph) throw notFound('分析不存在');
  const nodes = nodeIds.map((id) => {
    const view = graph.nodes.find((item) => item.id === id);
    if (!view) throw badRequest('所选卡片必须来自同一次分析');
    return view;
  });
  const run = repos.runs.get(first.runId)!;
  const lensRow = repos.lens.get(run.lensId);
  const lensSpec = lensRow ? JSON.parse(lensRow.spec) as { name?: string; exerciseHooks?: { artifactKinds: string[]; feedbackFocus: string[] } } : {};
  const evidence = nodes.flatMap((node) => (graph.evidence[node.id] ?? []).filter((item) => item.located && item.anchor).map((item) => ({
    id: item.id,
    label: `第${item.anchor!.chapterOrdinal}章 §${item.anchor!.paragraph}`,
    quote: item.quote,
  })));
  const labels = nodes.map((node) => `${node.typeLabel} · ${node.title}`);
  const paragraphs = [...new Set(evidence.map((item) => item.label))];
  return {
    bookId: first.bookId,
    runId: first.runId,
    lens: { name: lensRow?.name ?? lensSpec.name ?? '拆法', ...(lensSpec.exerciseHooks ? { exerciseHooks: lensSpec.exerciseHooks } : {}) },
    nodes: nodes.map((node) => ({ id: node.id, type: node.type, typeLabel: node.typeLabel, title: node.title, summary: node.summary, attrs: node.attrs })),
    conclusion,
    snapshot: {
      label: conclusion ? `我的结论 · ${labels[0]}` : labels.join(' / '),
      detail: evidence.length > 0 ? `证据 ${evidence.length} 条 · ${paragraphs.slice(0, 6).join(' ')}${paragraphs.length > 6 ? ' …' : ''}` : '没有已定位的证据',
      summary: conclusion ?? nodes.map((node) => node.summary).filter(Boolean).join('\n'),
      runId: first.runId,
      nodeIds,
      evidence,
    },
  };
}

export function exerciseDraft(repos: Repos, query: ExerciseDraftQuery): ExerciseDraft {
  const source = resolveSource(repos, query);
  const derived = withMethod(deriveExerciseDraft({ lens: source.lens, nodes: source.nodes, ...(source.conclusion ? { conclusion: source.conclusion } : {}), evidenceIds: source.snapshot.evidence.map((item) => item.id) }), source);
  if (source.experiment) {
    derived.title = clip(source.snapshot.label, 60);
    derived.spec.goal = '从「' + source.experiment.title + '」出发。' + source.experiment.task;
    derived.spec.reflectionId = query.reflectionId!;
    derived.spec.reflectionRevision = source.experiment.revision;
    derived.spec.allowReference = false;
    derived.spec.sourceEvidenceIds = [];
  }
  return {
    sourceKind: query.sourceKind,
    sourceId: query.sourceId,
    bookId: source.bookId,
    title: derived.title,
    source: source.snapshot,
    spec: { ...derived.spec, ...(source.nodes.length > 1 ? { sourceNodeIds: source.snapshot.nodeIds } : {}) },
    artifactKinds: derived.artifactKinds,
    constraintsByKind: derived.constraintsByKind as Record<string, ExerciseConstraints>,
    supportedConstraints: supportedConstraints(),
    derivedFrom: derived.derivedFrom,
  };
}

/** 用户确认目标与限制后才创建（PRAC-031）；来源快照由服务端重新算，不信任客户端 */
export function createExercise(repos: Repos, input: CreateExerciseRequest): { exerciseId: string } {
  const kind = kindOrThrow(input.spec.artifactKind);
  const source = resolveSource(repos, { sourceKind: input.sourceKind, sourceId: input.sourceId, ...(input.spec.reflectionId ? { reflectionId: input.spec.reflectionId } : {}), ...(input.spec.sourceNodeIds?.length ? { nodeIds: input.spec.sourceNodeIds.join(',') } : {}) });
  if (source.experiment && source.experiment.revision !== input.spec.reflectionRevision) throw new HttpError(409, 'STALE_WRITE', '积累已有新版本，请返回重新开始。');
  const known = new Set(source.snapshot.evidence.map((item) => item.id));
  const spec: ExerciseSpec = ExerciseSpecSchema.parse({
    ...input.spec,
    constraints: pruneConstraints(kind, input.spec.constraints),
    sourceEvidenceIds: input.spec.sourceEvidenceIds.filter((id) => known.has(id)),
    ...(source.nodes.length > 1 ? { sourceNodeIds: source.snapshot.nodeIds } : {}),
  });
  if (source.nodes.length <= 1) delete spec.sourceNodeIds;
  const derived = withMethod(deriveExerciseDraft({ lens: source.lens, nodes: source.nodes, ...(source.conclusion ? { conclusion: source.conclusion } : {}), evidenceIds: [] }), source);
  let id = '';
  repos.db.transaction(() => {
    const row = repos.practice.insertExercise({
      bookId: source.bookId, sourceKind: input.sourceKind, sourceId: input.sourceId,
      title: input.title ?? derived.title, spec: JSON.stringify(spec), sourceSnapshot: JSON.stringify(source.snapshot),
    });
    id = row.id;
    // 从方法发起的练习自动成为这个方法的案例
    if (input.sourceKind === 'method') repos.methods.addLink({ methodId: input.sourceId, kind: 'exercise', refId: row.id, label: `练习 · ${row.title}`, bookId: source.bookId });
  })();
  return { exerciseId: id };
}

function toAttemptSummary(repos: Repos, row: AttemptRow, kind: ArtifactKind): AttemptSummary {
  const versions = repos.practice.listVersions({ attemptId: row.id });
  return {
    id: row.id, exerciseId: row.exerciseId, round: row.round, status: row.closedAt ? 'closed' : row.status, kind,
    autosavedAt: row.autosavedAt, submittedAt: row.submittedAt, createdAt: row.createdAt,
    feedbackStatus: repos.practice.latestFeedback(row.id)?.status ?? null,
    frozen: versions.some((version) => version.frozen), closedAt: row.closedAt, baseVersionId: row.baseVersionId,
    versionCount: versions.length, review: row.review, reviewedAt: row.reviewedAt,
  };
}

const specOf = (row: ExerciseRow): ExerciseSpec => JSON.parse(row.spec) as ExerciseSpec;

export function toExercise(repos: Repos, row: ExerciseRow): Exercise {
  const spec = specOf(row);
  return {
    id: row.id, bookId: row.bookId, sourceKind: row.sourceKind as Exercise['sourceKind'], sourceId: row.sourceId,
    title: row.title, spec, source: JSON.parse(row.sourceSnapshot) as ExerciseSourceSnapshot, status: row.status, createdAt: row.createdAt, closedAt: row.closedAt,
    attempts: repos.practice.listAttempts(row.id).map((attempt) => toAttemptSummary(repos, attempt, spec.artifactKind)),
  };
}

export function getExercise(repos: Repos, id: string): Exercise {
  const row = repos.practice.getExercise(id);
  if (!row) throw notFound('练习不存在');
  return toExercise(repos, row);
}

export function exerciseOfAttempt(repos: Repos, attemptId: string): { attempt: AttemptRow; exercise: ExerciseRow; spec: ExerciseSpec } {
  const attempt = repos.practice.getAttempt(attemptId);
  if (!attempt) throw notFound('作答不存在');
  const exercise = repos.practice.getExercise(attempt.exerciseId)!;
  return { attempt, exercise, spec: specOf(exercise) };
}

/** 新一轮：产物从空白开始；客户端带了内容也必须是空的（防预填）。之前的轮次关闭、只读 */
export function createAttempt(repos: Repos, exerciseId: string, content?: unknown): { attemptId: string; round: number } {
  const exercise = repos.practice.getExercise(exerciseId);
  if (!exercise) throw notFound('练习不存在');
  if (exercise.status === 'closed') throw new HttpError(409, 'EXERCISE_CLOSED', '这个练习已结束，只能查看');
  const kind = kindOrThrow(specOf(exercise).artifactKind);
  const def = getArtifactDef(kind);
  if (content !== undefined && !def.isEmpty(parseContent(kind, content))) throw prefillRejected();
  let created: AttemptRow | undefined;
  repos.db.transaction(() => {
    const editing = repos.practice.listAttempts(exerciseId).find((item) => item.status === 'editing');
    if (editing) { created = editing; return; }
    created = repos.practice.insertAttempt(exerciseId);
    repos.practice.insertArtifact(created.id, kind, JSON.stringify(def.empty()));
    repos.practice.closeAttempts(exerciseId, created.id);
  })();
  return { attemptId: created!.id, round: created!.round };
}

/** 为还没有产物的作答建空白产物；非空内容 400 PREFILL_REJECTED */
export function createArtifact(repos: Repos, attemptId: string, kind: string, content: unknown): { artifactId: string } {
  const { attempt, spec } = exerciseOfAttempt(repos, attemptId);
  const artifactKind = kindOrThrow(kind);
  if (artifactKind !== spec.artifactKind) throw badRequest(`这次练习的产物是 ${spec.artifactKind}`);
  if (!getArtifactDef(artifactKind).isEmpty(parseContent(artifactKind, content))) throw prefillRejected();
  if (attempt.status !== 'editing') throw locked();
  if (repos.practice.getArtifact(attemptId)) throw new HttpError(409, 'BAD_REQUEST', '这一轮已经有产物');
  return { artifactId: repos.practice.insertArtifact(attemptId, artifactKind, JSON.stringify(content)).id };
}

export function currentContent(repos: Repos, attempt: AttemptRow, kind: ArtifactKind): ArtifactContent {
  const artifact = repos.practice.getArtifact(attempt.id);
  const raw = attempt.status === 'editing' && attempt.autosave ? attempt.autosave : artifact?.content;
  if (!raw) return getArtifactDef(kind).empty();
  const parsed = parseArtifactContent(kind, JSON.parse(raw));
  return parsed.ok ? parsed.content : getArtifactDef(kind).empty();
}

export function getAttempt(repos: Repos, attemptId: string): Attempt {
  const { attempt, spec } = exerciseOfAttempt(repos, attemptId);
  return { ...toAttemptSummary(repos, attempt, spec.artifactKind), content: currentContent(repos, attempt, spec.artifactKind) };
}

export function autosaveAttempt(repos: Repos, attemptId: string, content: unknown): { savedAt: string } {
  const { attempt, exercise, spec } = exerciseOfAttempt(repos, attemptId);
  assertWritable(attempt, exercise);
  const parsed = parseContent(spec.artifactKind, content);
  return { savedAt: repos.practice.autosave(attemptId, JSON.stringify(parsed)) };
}

export function toFeedback(repos: Repos, row: FeedbackRow): Feedback {
  return {
    id: row.id, attemptId: row.attemptId, versionId: row.versionId, status: row.status, report: JSON.parse(row.report) as FeedbackReport,
    modelRef: row.modelRef, error: row.error ? JSON.parse(row.error) as { code: string; message: string } : null,
    dropped: repos.practice.countViolations(row.id), createdAt: row.createdAt, readyAt: row.readyAt,
  };
}

/** 默认取这一轮最新的反馈；带 versionId 时取针对那次提交的反馈 */
export function getFeedback(repos: Repos, attemptId: string, versionId?: string | null): Feedback | null {
  exerciseOfAttempt(repos, attemptId);
  const row = versionId ? repos.practice.latestFeedbackForVersion(versionId) : repos.practice.latestFeedback(attemptId);
  return row ? toFeedback(repos, row) : null;
}

/** 反馈用的模型：默认模型优先，没有就用来源分析的模型 */
function feedbackModel(repos: Repos, exercise: ExerciseRow): ModelRef | null {
  const snapshot = JSON.parse(exercise.sourceSnapshot) as Partial<ExerciseSourceSnapshot>;
  const run = snapshot.runId ? repos.runs.get(snapshot.runId) : undefined;
  return discussionModel(repos, run?.modelRef);
}

export interface FeedbackDeps {
  complete?: (request: ChatRequest) => Promise<ChatResponse>;
  /** 测试用：跳过密钥解密 */
  provider?: { baseUrl: string; apiKey: string; protocol: 'openai-chat' | 'anthropic-chat'; headers?: Record<string, string> };
}

/** 正在生成的反馈；测试与关闭时可等待 */
const inflight = new Map<string, Promise<void>>();

export function feedbackInFlight(feedbackId: string): Promise<void> | undefined {
  return inflight.get(feedbackId);
}

/** 推理模型的思考也计入输出 token；反馈 JSON 本身一般 1500 token 以内 */
const FEEDBACK_MAX_TOKENS = 8000;
const FEEDBACK_TIMEOUT_MS = 240_000;

function startFeedback(repos: Repos, attemptId: string, versionId: string | null, hard: FeedbackReport['hard'], exercise: ExerciseRow, deps: FeedbackDeps): string {
  const model = feedbackModel(repos, exercise);
  if (!model) {
    return repos.practice.insertFeedback({
      attemptId, versionId, report: JSON.stringify(emptyReport(hard)), modelRef: '', status: 'failed',
      error: JSON.stringify({ code: 'NO_MODEL', message: '还没有可用的模型：硬性条件已检查，结构观察与主观效果需要先到「设置 · 模型来源」设好默认模型' }),
    }).id;
  }
  const row = repos.practice.insertFeedback({ attemptId, versionId, report: JSON.stringify(emptyReport(hard)), modelRef: JSON.stringify(model), status: 'pending' });
  const task = generateFeedback(repos, row.id, model, deps).finally(() => inflight.delete(row.id));
  inflight.set(row.id, task);
  return row.id;
}

/**
 * 提交：内容定稿进产物并存一条完整快照版本→ 机器校验（不调用模型）→ 落一条 pending 反馈并立即返回；
 * 模型部分在后台针对这个版本生成，界面轮询 GET /feedback。
 */
export function submitAttempt(repos: Repos, attemptId: string, content: unknown, deps: FeedbackDeps = {}): { feedbackId: string } {
  const { attempt, exercise, spec } = exerciseOfAttempt(repos, attemptId);
  assertWritable(attempt, exercise);
  const final = content === undefined ? currentContent(repos, attempt, spec.artifactKind) : parseContent(spec.artifactKind, content);
  if (getArtifactDef(spec.artifactKind).isEmpty(final)) throw badRequest('还没有写任何内容');
  const hard = machineCheck(spec.artifactKind, final, spec);
  let versionId = '';
  repos.db.transaction(() => {
    const artifact = repos.practice.getArtifact(attemptId) ?? repos.practice.insertArtifact(attemptId, spec.artifactKind, JSON.stringify(final));
    repos.practice.writeArtifact(attemptId, JSON.stringify(final));
    versionId = repos.practice.insertVersion(artifact.id, JSON.stringify(final), false, '提交').id;
    repos.practice.markSubmitted(attemptId);
  })();
  return { feedbackId: startFeedback(repos, attemptId, versionId, hard, exercise, deps) };
}

/** 模型部分失败后重试：针对同一个提交版本新起一条反馈，硬性条件重新计算，产物不动 */
export function retryFeedback(repos: Repos, attemptId: string, deps: FeedbackDeps = {}): { feedbackId: string } {
  const { attempt, exercise, spec } = exerciseOfAttempt(repos, attemptId);
  const latest = repos.practice.latestFeedback(attemptId);
  if (!latest) throw badRequest('这一轮还没有提交');
  if (latest.status === 'pending') return { feedbackId: latest.id };
  const content = feedbackContent(repos, attempt, spec.artifactKind, latest.versionId);
  return { feedbackId: startFeedback(repos, attemptId, latest.versionId, machineCheck(spec.artifactKind, content, spec), exercise, deps) };
}

/** 反馈针对的内容：有版本就用版本快照（提交后继续修改不影响它），否则用这一轮的当前内容 */
function feedbackContent(repos: Repos, attempt: AttemptRow, kind: ArtifactKind, versionId: string | null): ArtifactContent {
  const version = versionId ? repos.practice.getVersion(versionId) : undefined;
  if (!version) return currentContent(repos, attempt, kind);
  const parsed = parseArtifactContent(kind, JSON.parse(version.snapshot));
  return parsed.ok ? parsed.content : currentContent(repos, attempt, kind);
}

async function generateFeedback(repos: Repos, feedbackId: string, model: ModelRef, deps: FeedbackDeps): Promise<void> {
  const row = repos.practice.getFeedback(feedbackId)!;
  const { attempt, exercise, spec } = exerciseOfAttempt(repos, row.attemptId);
  const content = feedbackContent(repos, attempt, spec.artifactKind, row.versionId);
  const hard = (JSON.parse(row.report) as FeedbackReport).hard;
  const fail = (failure: { code: string; message: string }): void => {
    repos.practice.finishFeedback(feedbackId, { report: row.report, status: 'failed', error: JSON.stringify(failure) });
  };
  try {
    const parsedModel = ModelRefSchema.parse(model);
    const provider = deps.provider ?? await (async () => {
      const source = repos.sources.get(parsedModel.sourceId);
      if (!source) throw new Error('模型来源不存在或已删除');
      let apiKey: string;
      try { apiKey = await decryptApiKey(parsedModel.sourceId); } catch { throw new Error('SECRET_UNAVAILABLE'); }
      return { baseUrl: source.baseUrl, protocol: source.protocol, apiKey, headers: source.headers };
    })();
    const prompt = buildFeedbackPrompt({ spec, source: JSON.parse(exercise.sourceSnapshot) as ExerciseSourceSnapshot, kind: spec.artifactKind, content, hard });
    const response = await (deps.complete ?? defaultCompleteChat)({
      ...provider, model: parsedModel.modelId, system: prompt.system, messages: [{ role: 'user', content: prompt.user }], tools: [],
      maxTokens: FEEDBACK_MAX_TOKENS, timeoutMs: FEEDBACK_TIMEOUT_MS,
    });
    const parsed = parseFeedbackOutput(response.text);
    if (!parsed) {
      fail({ code: 'BAD_RESPONSE', message: response.text.trim() ? '模型返回的反馈格式不对，可以重试' : '模型没有返回内容（可能在思考阶段就用完了输出上限），可以重试' });
      return;
    }
    const guarded = guardFeedback(parsed.feedback, spec.artifactKind, content);
    repos.db.transaction(() => {
      for (const item of parsed.untargeted) repos.practice.insertViolation({ feedbackId, kind: 'no_target', section: item.section, excerpt: item.observation.slice(0, 200) });
      for (const item of guarded.violations) repos.practice.insertViolation({ feedbackId, ...item });
      repos.practice.finishFeedback(feedbackId, { report: JSON.stringify(mergeReport(hard, guarded.feedback)), status: 'ready' });
    })();
  } catch (error) {
    fail(modelFailure(repos, error, model.sourceId));
  }
}

export function listExercises(repos: Repos, filter: { status?: string | null; sourceKind?: string | null; sourceId?: string | null; bookId?: string | null }): Exercise[] {
  const status = filter.status === 'draft' || filter.status === 'active' || filter.status === 'closed' ? filter.status : undefined;
  if (filter.status && !status) throw badRequest('status 只能是 draft / active / closed');
  return repos.practice.listExercises({
    ...(status ? { status } : {}),
    ...(filter.sourceKind ? { sourceKind: filter.sourceKind } : {}),
    ...(filter.sourceId ? { sourceId: filter.sourceId } : {}),
    ...(filter.bookId ? { bookId: filter.bookId } : {}),
  }).map((row) => toExercise(repos, row));
}
