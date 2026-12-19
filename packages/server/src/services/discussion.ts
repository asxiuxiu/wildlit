import type { MessageRow, Repos } from '@inkframe/db';
import { asksForProse, authorship, editorialQuestion } from './authorship';
import { assembleDiscussionContext, blockTextOf, extractQuotes, type DiscussionContextInput } from '@inkframe/core';
import { ModelRefSchema, QUICK_PROMPTS, RunScopeSchema, type DiscussEvent, type DiscussRequest, type MessageRef, type ModelRef, type ThreadMessage } from '@inkframe/shared';
import { decryptApiKey } from '../secrets';
import { ProviderError } from '../providers/errors';
import { streamChat as defaultStreamChat, type StreamChat } from '../providers/stream';
import { notFound } from '../http';
import { buildRunGraph, anchorIn } from './graph';
import { locateInBook } from './nodeEdit';
import { isSecretError, secretUnreadableMessage } from './modelFailure';

/**
 * 节点讨论。只写 message 表：用户消息先落库，AI 回复结束（或被停止）后整条落库。
 * 讨论从不改节点、结论、练习（DEC-045）。
 */

export function toThreadMessage(row: MessageRow): ThreadMessage {
  return { id: row.id, threadId: row.threadId, role: row.role, authorModel: row.authorModel, content: row.content, refs: JSON.parse(row.refs) as MessageRef[], status: row.status, at: row.at };
}

/** 讨论用的模型：默认模型优先，没有就用这次分析的模型 */
export function discussionModel(repos: Repos, runModel: string | undefined): ModelRef | null {
  const raw = repos.settings.getAll()['defaultModelRef'];
  if (raw) {
    const parsed = ModelRefSchema.safeParse(JSON.parse(raw));
    if (parsed.success && repos.sources.get(parsed.data.sourceId)) return parsed.data;
  }
  if (runModel) {
    const parsed = ModelRefSchema.safeParse(JSON.parse(runModel));
    if (parsed.success && repos.sources.get(parsed.data.sourceId)) return parsed.data;
  }
  return null;
}

/** 证据所在段前后各取几段：真实模型跑测里 ±1 段只用了约 650 字，模型常说「给出的原文里看不到」 */
const CONTEXT_RADIUS = 3;

/** 节点、证据、证据所在段与前后段（按章分组）、历史消息 */
export function contextInputFor(repos: Repos, nodeId: string, history: MessageRow[], hint?: string): DiscussionContextInput {
  const node = repos.nodes.get(nodeId)!;
  const run = repos.runs.get(node.runId)!;
  const scope = run.question ? RunScopeSchema.safeParse(JSON.parse(run.scope)).data : undefined;
  const selection = scope?.selection;
  const graph = buildRunGraph(repos, node.runId)!;
  const view = graph.nodes.find((item) => item.id === nodeId)!;
  const evidence = graph.evidence[nodeId] ?? [];
  const text = repos.contents.getText(node.bookId) ?? '';
  const chapters = repos.chapters.list(node.bookId);
  const wanted = new Set<number>();
  for (const item of evidence) if (item.anchor) for (let id = item.anchor.blockId - CONTEXT_RADIUS; id <= item.anchor.blockId + CONTEXT_RADIUS; id += 1) wanted.add(id);
  const blocks = repos.blocks.byIds([...wanted]).filter((block) => block.bookId === node.bookId).sort((a, b) => a.id - b.id);
  const grouped: DiscussionContextInput['chapters'] = [];
  for (const block of blocks) {
    const chapter = chapters.find((item) => block.id >= item.startBlock && block.id <= item.endBlock);
    if (!chapter) continue;
    // 追问章节首尾的句子时，邻近段落也不能带出阅读范围外的剧情。
    if (scope && (chapter.ordinal < scope.chapterFrom || chapter.ordinal > scope.chapterTo)) continue;
    let group = grouped.at(-1);
    if (!group || group.title !== chapter.title) { group = { title: chapter.title, paragraphs: [] }; grouped.push(group); }
    group.paragraphs.push({ label: `§${block.id - chapter.startBlock + 1}`, text: blockTextOf(text, block) });
  }
  return {
    node: { typeLabel: view.typeLabel, question: view.typeQuestion, title: view.title, summary: view.summary, attrs: view.attrs },
    ...(run.question ? { reading: { question: run.question, ...(selection ? { selection } : {}) } } : {}),
    evidence: evidence.map((item) => ({ label: item.anchor ? `第 ${item.anchor.chapterOrdinal} 章 §${item.anchor.paragraph}` : '待定位', quote: item.quote })),
    chapters: grouped,
    history: history.map((message) => ({ role: message.role, content: message.content, interrupted: message.status === 'interrupted' })),
    ...(hint ? { hint } : {}),
  };
}

/**
 * 回复中的 [[ ]] 逐个定位：先在分析范围内，再全书逐字。定位不到的降级为「未定位」，不给跳转。
 * 与节点已有证据重合时带上 evidenceId。
 */
export function resolveRefs(repos: Repos, nodeId: string, content: string): MessageRef[] {
  const node = repos.nodes.get(nodeId)!;
  const run = repos.runs.get(node.runId);
  const scope = run ? JSON.parse(run.scope) as { chapterFrom?: number; chapterTo?: number } : {};
  const evidence = repos.evidence.listByNode(nodeId);
  const chapters = repos.chapters.list(node.bookId);
  const nearBlock = evidence.find((item) => item.status === 'resolved')?.blockId;
  return extractQuotes(content).map(({ quote }): MessageRef => {
    if (quote.length < 6) return { quote, located: false, evidenceId: null, anchor: null };
    const { located } = locateInBook(repos, node.bookId, quote, { scopeChapters: scope.chapterFrom && scope.chapterTo ? [scope.chapterFrom, scope.chapterTo] : undefined, nearBlock });
    if (!located) return { quote, located: false, evidenceId: null, anchor: null };
    const anchor = anchorIn(chapters, located.blockId, located.charStart, located.charEnd);
    if (!anchor) return { quote, located: false, evidenceId: null, anchor: null };
    const same = evidence.find((item) => item.status === 'resolved' && item.blockId === located.blockId && item.charStart < located.charEnd && located.charStart < item.charEnd);
    return { quote, located: true, evidenceId: same?.id ?? null, anchor };
  });
}

export interface DiscussOptions {
  signal: AbortSignal;
  emit: (event: DiscussEvent) => void;
  stream?: StreamChat;
  /** 测试用：跳过密钥解密 */
  provider?: { baseUrl: string; apiKey: string; protocol: 'openai-chat' | 'anthropic-chat'; headers?: Record<string, string> };
}

/** 推理模型先思考再回复，思考也计入输出 token；回复本身一般 300 字以内 */
const REPLY_MAX_TOKENS = 4000;

export async function discussNode(repos: Repos, nodeId: string, request: DiscussRequest, options: DiscussOptions): Promise<void> {
  const node = repos.nodes.get(nodeId);
  if (!node) throw notFound('卡片不存在');
  const run = repos.runs.get(node.runId);
  const model = discussionModel(repos, run?.modelRef);
  const thread = repos.threads.ensure({ bookId: node.bookId, targetKind: 'node', targetId: nodeId });

  let userMessage: MessageRow | null = null;
  if (!request.regenerate) userMessage = repos.messages.insert({ threadId: thread.id, role: 'user', content: request.message! });
  options.emit({ t: 'start', threadId: thread.id, userMessage: userMessage ? toThreadMessage(userMessage) : null, model: model?.modelId ?? '' });

  if (!model) {
    options.emit({ t: 'error', code: 'NO_MODEL', message: '还没有可用的模型。先到「设置 · 模型来源」添加来源并设为默认模型，你的消息已保存。' });
    return;
  }
  const all = repos.messages.listByThread(thread.id);
  const lastUser = all.map((message) => message.role).lastIndexOf('user');
  if (lastUser === -1) {
    options.emit({ t: 'error', code: 'BAD_REQUEST', message: '没有可以回复的消息' });
    return;
  }
  const history = all.slice(0, lastUser + 1);
  // 核对原文的追问按流式返回，展示第一段前就需要挡住代笔请求。
  if (asksForProse(history.at(-1)!.content)) {
    options.emit({t:'error',code:'BAD_REQUEST',message:editorialQuestion()});
    return;
  }
  const context = assembleDiscussionContext(contextInputFor(repos, nodeId, history, request.quick ? QUICK_PROMPTS[request.quick].hint : undefined));

  let text = '';
  let failure: { code: string; message: string } | null = null;
  let aborted = false;
  try {
    const provider = options.provider ?? await (async () => {
      const source = repos.sources.get(model.sourceId)!;
      return { baseUrl: source.baseUrl, protocol: source.protocol, apiKey: await decryptApiKey(model.sourceId), headers: source.headers };
    })();
    const result = await (options.stream ?? defaultStreamChat)({
      ...provider, model: model.modelId, system: context.system + '\n' + authorship, messages: context.messages, maxTokens: REPLY_MAX_TOKENS, signal: options.signal,
    }, (delta) => {
      text += delta;
      options.emit({ t: 'delta', text: delta });
    }, () => options.emit({ t: 'thinking' }));
    text = result.text;
    aborted = result.aborted;
  } catch (error) {
    if (options.signal.aborted) aborted = true;
    else if (error instanceof ProviderError) failure = { code: error.code, message: error.message };
    else if (isSecretError(error)) failure = { code: 'SECRET_UNAVAILABLE', message: secretUnreadableMessage(repos, model.sourceId) };
    else failure = { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error) };
  }

  // 已输出的部分总是保留：停止或中途出错都落库并标「未完成」
  if (text.trim()) {
    const refs = resolveRefs(repos, nodeId, text);
    const saved = repos.messages.insert({ threadId: thread.id, role: 'ai', authorModel: model.modelId, content: text, refs: JSON.stringify(refs), status: aborted || failure ? 'interrupted' : 'complete' });
    refs.forEach((ref, index) => options.emit({ t: 'ref', index, ref }));
    options.emit({ t: 'done', messageId: saved.id, message: toThreadMessage(saved) });
  }
  if (failure) options.emit({ t: 'error', ...failure });
}
