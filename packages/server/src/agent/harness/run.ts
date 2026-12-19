import type { Repos } from '@inkframe/db';
import type { ModelRef, RunBudget, RunDepth, RunScope, RunEvent } from '@inkframe/shared';
import { RUN_BUDGETS } from '@inkframe/shared';
import type { LensSpec } from '@inkframe/core';
import { blockTextOf, getNodeType, LensSpecSchema } from '@inkframe/core';
import { completeChat, type ChatMessage, type ChatResponse } from '../../providers/chat';
import { decryptApiKey } from '../../secrets';
import { ProviderError } from '../../providers/errors';
import { isSecretError, secretUnreadableMessage } from '../../services/modelFailure';
import { addChars, addStep, addTokens, checkBudget, createBudget, getUsage, type BudgetState } from './budget';
import { createScope, expandScope, type ScopeState } from './scope';
import { RunJournal } from './journal';
import { ANGLE_LIMIT, buildFullPrompt, isReaderQuestion, type RecheckTarget } from './prompt';
import type { ToolContext } from '../tools/context';
import { ToolError } from '../tools/context';
import { toolRegistry } from '../tools/registry';
import { answerToolDefinitions, parseToolInput, toolDefinitions } from '../tools/definitions';
import { randomUUID } from 'node:crypto';

export interface HarnessOptions {
  repos: Repos;
  runId: string;
  bookId: string;
  bookTitle: string;
  lens: LensSpec;
  scope: RunScope;
  model: ModelRef;
  budget: RunBudget;
  /** 不传时取运行记录上的深度 */
  depth?: RunDepth;
  /** 重新检查的目标；不传时按运行记录上的 target_node_id 读取 */
  target?: RecheckTarget;
  /** 自由提问的问题；不传时取运行记录上的 question */
  question?: string;
  provider?: {
    baseUrl: string;
    apiKey: string;
    protocol: 'openai-chat' | 'anthropic-chat';
    headers?: Record<string, string>;
  };
  chat?: (request: Parameters<typeof completeChat>[0]) => Promise<ChatResponse>;
  onEvent?: (event: RunEvent) => void;
  onScopeExpandRequest?: (chapters: number[], reason: string) => Promise<boolean>;
}

export interface HarnessState {
  status: 'running' | 'paused' | 'done' | 'failed' | 'cancelled' | 'awaiting_scope';
  budget: BudgetState;
  scope: ScopeState;
  journal: RunJournal;
  abortController: AbortController;
}

export interface ActiveRun {
  state: HarnessState;
  repos: Repos;
  runId: string;
  wake: () => void;
  resolveScope?: (approved: boolean) => void;
  scopeChapters: number[];
  scopeReason: string;
  readBlocks: Set<number>;
  assistantText: string;
}

const activeRuns = new Map<string, ActiveRun>();

class RunCancelled extends Error {}

/** 运行是否由本进程驱动（CLI 等其他进程驱动的运行不在这里） */
export function isRunInProcess(runId: string): boolean {
  return activeRuns.has(runId);
}

function getActive(runId: string): ActiveRun {
  const active = activeRuns.get(runId);
  if (!active) throw new Error('RUN_NOT_ACTIVE');
  return active;
}

function throwIfCancelled(active: ActiveRun, signal: AbortSignal): void {
  if (signal.aborted || active.state.status === 'cancelled') throw new RunCancelled();
}

async function waitForResume(active: ActiveRun): Promise<void> {
  while (active.state.status !== 'cancelled') {
    const run = active.repos.runs.get(active.runId);
    if (run?.status === 'cancelled') {
      active.state.abortController.abort();
      throw new RunCancelled();
    }
    if (run && !run.paused) return;
    await new Promise<void>((resolve) => {
      active.wake = resolve;
      setTimeout(resolve, 250);
    });
  }
  throw new RunCancelled();
}

function readableError(repos: Repos, error: unknown, sourceId?: string): { code: string; message: string } {
  if (error instanceof ProviderError) return { code: error.code, message: error.message };
  if (error instanceof ToolError) return { code: error.code, message: error.message };
  if (isSecretError(error)) return { code: 'SECRET_UNAVAILABLE', message: secretUnreadableMessage(repos, sourceId) };
  return { code: 'HARNESS_ERROR', message: error instanceof Error ? error.message : String(error) };
}

function chapterChars(repos: Repos, bookId: string, chapters: number[]): number {
  const text = repos.contents.getText(bookId);
  if (!text) return 0;
  const blocks = repos.blocks.offsets(bookId);
  return repos.chapters.list(bookId)
    .filter((chapter) => chapters.includes(chapter.ordinal))
    .reduce((total, chapter) => total + blocks
      .filter((block) => block.id >= chapter.startBlock && block.id <= chapter.endBlock)
      .reduce((sum, block) => sum + blockTextOf(text, block).length, 0), 0);
}

function toolResultPayload(result: unknown): { value: unknown; error: boolean } {
  if (result && typeof result === 'object' && 'ok' in result && result.ok === false) {
    return { value: result, error: true };
  }
      return { value: result ?? { ok: true }, error: false };
}

function summaryFor(tool: string, result: unknown): string {
  if (result && typeof result === 'object') {
    if ('reason' in result && typeof result.reason === 'string') return result.reason;
    if ('nodeId' in result && typeof result.nodeId === 'string') return `已创建节点 ${result.nodeId}`;
    if ('edgeId' in result && typeof result.edgeId === 'string') return `已连接 ${result.edgeId}`;
    if ('blocks' in result && Array.isArray(result.blocks) && 'chars' in result) return `读取 ${result.blocks.length} 段 · ${String(result.chars)} 字`;
  }
  return tool === 'conclude' ? '分析完成' : '调用完成';
}

function targetForCall(repos: Repos, bookId: string, tool: string, input: unknown): { chapterOrdinal: number; chapterTitle: string; blockId: number; charStart: number; charEnd: number; quote: string } | undefined {
  if (tool !== 'read_blocks' || !input || typeof input !== 'object' || !('chapter' in input) || typeof input.chapter !== 'number') return undefined;
  const chapter = repos.chapters.list(bookId).find((item) => item.ordinal === input.chapter);
  if (!chapter) return undefined;
  const from = 'from' in input && typeof input.from === 'number' && input.from > 0 ? input.from : 1;
  const blockId = chapter.startBlock + from - 1;
  return { chapterOrdinal: chapter.ordinal, chapterTitle: chapter.title, blockId, charStart: 0, charEnd: 0, quote: '' };
}

function effectiveArgs(rawArguments: string | undefined, input: unknown): unknown {
  if (rawArguments === undefined) return input;
  try {
    return JSON.parse(rawArguments || '{}') as unknown;
  } catch {
    return input;
  }
}

/** 进程退出时仍在进行的运行无法续上：标失败并保留已建节点（ARCHITECTURE §八「流中断」） */
export function failInterruptedRuns(repos: Repos, idleMs = 10 * 60_000): number {
  const now = Date.now();
  // 只处理长时间没有任何活动的运行，避免误伤另一个进程（例如 CLI）正在驱动的运行
  const stuck = repos.runs.listActive().filter((run) => {
    if (activeRuns.has(run.id)) return false;
    const row = repos.db.prepare(
      `SELECT MAX(at) AS at FROM (SELECT MAX(at) AS at FROM tool_call WHERE run_id = ? UNION ALL SELECT MAX(at) FROM run_event WHERE run_id = ?)`,
    ).get(run.id, run.id) as { at: string | null };
    const last = Math.max(new Date(row.at ?? 0).getTime(), new Date(run.startedAt ?? 0).getTime());
    return now - last > idleMs;
  });
  for (const run of stuck) {
    repos.nodes.markIncomplete(run.id);
    repos.runs.update(run.id, { status: 'failed', error: 'INTERRUPTED: 本地服务在运行中停止，已保留产生的节点', endedAt: new Date().toISOString() });
  }
  return stuck.length;
}

/**
 * 建节点成功后附上本次运行的进度事实（各类型已建数量、尚缺类型），只提供信息，不拦截建节点。
 * 真实模型走查里出现过同一类型连建十几个的循环：模型看不到自己已经建了什么。
 * 同角度数量超过本档上限（快速 1、深入 3；按章计数的类型用类型自己声明的每章上限）时提醒。
 */
function withProgress(result: unknown, nodes: Array<{ id: string; type: string; title: string; attrs: string }>, lens: LensSpec, depth: RunDepth): unknown {
  const counts: Record<string, number> = {};
  for (const node of nodes) counts[node.type] = (counts[node.type] ?? 0) + 1;
  const missing = lens.outputContract.requireEachNodeType ? lens.nodeTypes.filter(type => !counts[type]) : [];
  if (isReaderQuestion(lens)) {
    return { ...(result as object), progress: { created: counts, missing }, note: '回答已保存，请直接调用 conclude 结束。' };
  }
  const latest = nodes.at(-1);
  // 带 chapter 字段的类型（章末钩子、章纲、场景）按章计数：不同章各一个是预期，同章重复才提醒
  const chapterOf = (attrs: string): unknown => { try { return (JSON.parse(attrs) as { chapter?: unknown }).chapter; } catch { return undefined; } };
  const latestChapter = latest ? chapterOf(latest.attrs) : undefined;
  const same = latest ? nodes.filter((node) => node.type === latest.type && (latestChapter === undefined || chapterOf(node.attrs) === latestChapter)).length : 0;
  const limit = latest?.type === 'language_example' ? (depth === 'deep' ? 8 : 5)
    : latest?.type === 'atmosphere_mechanism' ? (depth === 'deep' ? 3 : 2)
      : (latest ? getNodeType(latest.type)?.perChapter?.[depth] : undefined) ?? ANGLE_LIMIT[depth];
  const repeated = latest && same > limit
    ? `本次运行已有 ${same} 个 ${latest.type} 节点${latestChapter !== undefined ? `（第 ${String(latestChapter)} 章）` : ''}，超过${depth === 'deep' ? '深入' : '快速'}分析每个角度 ${limit} 个的约定。只有在它们说明的是不同机制时才保留，不要再建同类节点。`
    : '';
  const next = missing.length > 0
    ? `尚缺类型：${missing.join('、')}。`
    : `${lens.relationTypes.length ? '只在原文能说明直接关系时连线。' : ''}满足输出要求即可 conclude。`;
  // 列出已建节点（含 id），避免批量调用部分失败后重发成功的，也让 create_edge 用真实 id
  const built = nodes.map((node) => `${node.id} ${node.type}「${node.title.slice(0, 16)}」`).join('、');
  return { ...(result as object), progress: { created: counts, missing }, note: `${repeated}已建：${built}。${next}` };
}

type AnchorSummaryShape = { chapterOrdinal: number; chapterTitle: string; blockId: number; charStart: number; charEnd: number; quote: string };

function anchorFor(chapters: Array<{ ordinal: number; title: string; startBlock: number; endBlock: number }>, evidence: { blockId: number; charStart: number; charEnd: number; quote: string }): AnchorSummaryShape | undefined {
  const chapter = chapters.find((item) => evidence.blockId >= item.startBlock && evidence.blockId <= item.endBlock);
  if (!chapter) return undefined;
  return { chapterOrdinal: chapter.ordinal, chapterTitle: chapter.title, blockId: evidence.blockId, charStart: evidence.charStart, charEnd: evidence.charEnd, quote: evidence.quote };
}

/** tool.end 的 created / evidence：画布据此在对象真正落库后才显示节点与边。 */
function createdFor(repos: Repos, bookId: string, tool: string, result: unknown): { created?: { kind: 'node' | 'edge'; id: string; type: string; title: string }; evidence?: Array<{ index: number; status: 'resolved' | 'unresolved'; anchor?: AnchorSummaryShape }> } {
  if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) return {};
  if (tool === 'create_node' && 'nodeId' in result && typeof result.nodeId === 'string') {
    const node = repos.nodes.get(result.nodeId);
    if (!node) return {};
    const chapters = repos.chapters.list(bookId);
    const stored = repos.evidence.listByNode(node.id);
    return {
      created: { kind: 'node', id: node.id, type: node.type, title: node.title },
      evidence: stored.map((item, index) => {
        const anchor = anchorFor(chapters, item);
        return { index, status: item.status, ...(anchor ? { anchor } : {}) };
      }),
    };
  }
  if (tool === 'create_edge' && 'edgeId' in result && typeof result.edgeId === 'string' && !('duplicate' in result && result.duplicate)) {
    const edge = repos.edges.get(result.edgeId);
    if (!edge) return {};
    return { created: { kind: 'edge', id: edge.id, type: edge.type, title: `${edge.fromNode} → ${edge.toNode}` } };
  }
  return {};
}

function recheckTargetOf(repos: Repos, runId: string): RecheckTarget | undefined {
  const targetId = repos.runs.get(runId)?.targetNodeId;
  const node = targetId ? repos.nodes.get(targetId) : undefined;
  if (!node) return undefined;
  const primary = repos.conclusions.listActive('node', node.id).find((item) => item.primary);
  return { type: node.type, typeLabel: getNodeType(node.type)?.label ?? node.type, title: node.title, summary: node.summary, userConclusion: primary?.bodyMd ?? null };
}

export async function runHarness(options: HarnessOptions): Promise<void> {
  const { repos, runId, bookId, bookTitle, scope, model, budget, onEvent, onScopeExpandRequest } = options;
  const existing = activeRuns.get(runId);
  if (existing) return;
  const depth: RunDepth = options.depth ?? repos.runs.get(runId)?.depth ?? 'quick';
  const target = options.target ?? recheckTargetOf(repos, runId);
  // 旧库的 ask:1 仍声明 minNodes=2。新提问和重查都只生成一份回答，不改历史拆法和结果。
  const answering = isReaderQuestion(options.lens);
  const tools = answering ? answerToolDefinitions(depth) : toolDefinitions;
  const lens: LensSpec = target || answering
    ? { ...options.lens, nodeTypes: target ? [target.type] : options.lens.nodeTypes, outputContract: { minNodes: 1, requireEachNodeType: true } }
    : options.lens;
  const budgetState = createBudget(budget);
  const scopeState = createScope(repos, scope);
  const journal = new RunJournal(repos, runId);
  const abortController = new AbortController();
  if (onEvent) journal.onEvent(onEvent);
  const state: HarnessState = { status: 'running', budget: budgetState, scope: scopeState, journal, abortController };
  const active: ActiveRun = { state, repos, runId, wake: () => undefined, scopeChapters: [], scopeReason: '', readBlocks: new Set(), assistantText: '' };
  activeRuns.set(runId, active);

  const finish = (status: 'done' | 'failed' | 'cancelled', stopReason?: string, error?: { code: string; message: string }): void => {
    state.status = status;
    if (status !== 'done') repos.nodes.markIncomplete(runId);
    journal.emit({ t: 'run.end', status, ...(stopReason ? { stopReason } : {}), ...(error ? { error } : {}), usage: { tokensIn: budgetState.used.tokensIn, tokensOut: budgetState.used.tokensOut } });
    repos.runs.update(runId, {
      status,
      ...(stopReason ? { stopReason } : {}),
      ...(error ? { error: `${error.code}: ${error.message}` } : {}),
      endedAt: new Date().toISOString(),
      tokenIn: budgetState.used.tokensIn,
      tokenOut: budgetState.used.tokensOut,
    });
  };

  journal.emit({ t: 'run.start', runId, scope, model, budget, depth });
  repos.runs.update(runId, { status: 'running' });

  try {
    const totalChars = chapterChars(repos, bookId, Array.from(scopeState.allowedChapters));
    const question = options.question ?? repos.runs.get(runId)?.question ?? undefined;
    const prompt = buildFullPrompt({ lens, bookTitle, chapterFrom: scope.chapterFrom, chapterTo: scope.chapterTo, totalChars, depth, target, question, selection: scope.selection });
    const messages: ChatMessage[] = [...prompt.messages];
    const provider = options.provider ?? await (async () => {
      const source = repos.sources.get(model.sourceId);
      if (!source) throw new Error('模型来源不存在');
      return { baseUrl: source.baseUrl, protocol: source.protocol, apiKey: await decryptApiKey(model.sourceId), headers: source.headers };
    })();
    const chat = options.chat ?? completeChat;
    let concluded = false;
    let emptyTurns = 0;
    let exhaustedTurn = false;

    while (!concluded && state.status === 'running') {
      throwIfCancelled(active, abortController.signal);
      const budgetCheck = checkBudget(budgetState);
      if (budgetCheck.exceeded) {
        finish('done', `budget:${budgetCheck.reason}`);
        return;
      }
      await waitForResume(active);
      addStep(budgetState);
      journal.emit({ t: 'step.start', step: budgetState.used.steps });
      // 推理模型可能在发出工具调用前用尽单轮输出。只在这种情况下放宽下一轮，始终服从运行总预算。
      const maxTokens = Math.min(exhaustedTurn ? 16384 : 8192, Math.max(1, budget.maxTokensOut - budgetState.used.tokensOut));
      const response = await chat({
        ...provider,
        model: model.modelId,
        system: prompt.system,
        messages,
        tools,
        maxTokens,
        signal: abortController.signal,
      });
      throwIfCancelled(active, abortController.signal);
      addTokens(budgetState, response.usage.tokensIn, response.usage.tokensOut);
      journal.emit({ t: 'budget', used: getUsage(budgetState) });
      const assistantContent: ChatMessage['content'] = [];
      if (response.text.trim()) {
        active.assistantText += response.text;
        journal.emit({ t: 'assistant', delta: response.text });
        assistantContent.push({ type: 'text', text: response.text });
      }
      for (const call of response.toolCalls) assistantContent.push({ type: 'tool_use', id: call.id, name: call.name, input: effectiveArgs(call.rawArguments, call.input) });
      if (assistantContent.length) messages.push({ role: 'assistant', content: assistantContent });
      exhaustedTurn = !assistantContent.length && response.usage.tokensOut >= maxTokens;
      if (!response.toolCalls.length) {
        if (++emptyTurns >= 3) throw new ProviderError('BAD_RESPONSE', false, '模型连续三轮没有执行分析，请重试或切换模型。');
        messages.push({ role: 'user', content: answering
          ? '请调用工具。用 read_blocks 核对原文后用 create_node 保存回答。若已保存，直接调用 conclude。'
          : exhaustedTurn
            ? '上一轮耗尽了输出额度。请缩小到一个角度，立即调用一次工具。已有证据就先创建一个节点，不要一次规划整张图。'
            : '你没有调用工具。请继续阅读、创建符合镜头要求的节点，完成后调用 conclude。不要只用文字描述。' });
        continue;
      }
      emptyTurns = 0;

      const results: Extract<ChatMessage['content'], unknown[]>[number][] = [];
      for (const call of response.toolCalls) {
        throwIfCancelled(active, abortController.signal);
        // OpenAI 协议的参数在 rawArguments 里；记录与事件都用模型真正给出的参数
        const callArgs = effectiveArgs(call.rawArguments, call.input);
        const target = targetForCall(repos, bookId, call.name, callArgs);
        journal.emit({ t: 'tool.start', callId: call.id, tool: call.name, args: callArgs, ...(target ? { target } : {}) });
        const startedAt = performance.now();
        let result: unknown;
        let ok = true;
        let errorText: string | undefined;
        try {
          if (!tools.some(tool => tool.name === call.name)) {
            throw new ToolError('UNKNOWN_TOOL', `本次只能调用 ${tools.map(tool => tool.name).join('、')}。`);
          }
          const parsed = parseToolInput(call.name, call.rawArguments, call.input, answering);
          if (!parsed.ok) {
            result = { ok: false, reason: parsed.error.code, hint: parsed.error.message };
            errorText = parsed.error.message;
            ok = false;
          } else {
            const context: ToolContext = {
              repos, runId, bookId, scope: scopeState.scope,
              allowedBlocks: scopeState.allowedBlocks,
              allowedChapters: scopeState.allowedChapters,
              readBlocks: active.readBlocks,
              onScopeExpand: async (chapters) => {
                if (onScopeExpandRequest) return onScopeExpandRequest(chapters, '需要读取更多原文');
                const run = repos.runs.get(runId);
                if (!run) throw new Error('运行不存在');
                const requested = chapters.filter((chapter) => !scopeState.allowedChapters.has(chapter));
                if (requested.length === 0) return true;
                active.scopeChapters = requested;
                active.scopeReason = (parsed.input as { reason?: string }).reason ?? '需要读取更多原文';
                state.status = 'awaiting_scope';
                repos.runs.update(runId, { status: 'awaiting_scope' });
                journal.emit({ t: 'scope.request', requestId: randomUUID(), reason: active.scopeReason, chapters: requested, addedChars: chapterChars(repos, bookId, requested) });
                journal.recordRejected({ reason: 'scope_request', payload: { reason: active.scopeReason, chapters: requested, addedChars: chapterChars(repos, bookId, requested) } });
                const approved = await new Promise<boolean>((resolve) => {
                  active.resolveScope = resolve;
                  setTimeout(() => resolve(false), 30 * 60_000);
                });
                active.resolveScope = undefined;
                if (repos.runs.get(runId)?.status === 'cancelled') throw new RunCancelled();
                if (approved) expandScope(scopeState, repos, requested);
                repos.runRejected.listByRun(runId).filter((entry) => entry.reason === 'scope_request').forEach((entry) => repos.db.prepare('DELETE FROM run_rejected WHERE id = ?').run(entry.id));
                state.status = 'running';
                repos.runs.update(runId, { status: 'running' });
                return approved;
              },
            };
            const tool = toolRegistry[call.name as keyof typeof toolRegistry];
            result = await (tool as (ctx: ToolContext, input: never) => unknown)(context, parsed.input as never);
            if (call.name === 'read_blocks') {
              const read = result as { chars: number; blocks: Array<{ id: number }> };
              addChars(budgetState, read.chars);
              for (const block of read.blocks) active.readBlocks.add(block.id);
            }
            const payload = toolResultPayload(result);
            ok = !payload.error;
            if (!ok) {
              if (call.name === 'create_node') journal.recordRejected({ reason: (result as { reason?: string }).reason ?? 'rejected', payload: result });
              errorText = summaryFor(call.name, result);
            }
            if (call.name === 'create_node' && ok) result = withProgress(result, repos.nodes.listByRun(runId), lens, depth);
            if (call.name === 'conclude' && ok) {
              const nodes = repos.nodes.listByRun(runId);
              const missingTypes = lens.nodeTypes.filter((type) => !nodes.some((node) => node.type === type));
              const missingCount = Math.max(0, lens.outputContract.minNodes - nodes.length);
              if (lens.outputContract.requireEachNodeType && missingTypes.length > 0) {
                result = { ok: false, reason: 'incomplete_output', hint: answering
                  ? '尚未保存回答。请先用 read_blocks 核对原文，再用 create_node 保存回答和引文。'
                  : `尚缺节点类型：${missingTypes.join('、')}。请阅读相关原文并创建带证据的节点后再 conclude。` };
                ok = false;
                errorText = (result as { hint: string }).hint;
              } else if (missingCount > 0) {
                result = { ok: false, reason: 'incomplete_output', hint: `还需创建 ${missingCount} 个节点，当前有 ${nodes.length} 个。请继续分析原文。` };
                ok = false;
                errorText = (result as { hint: string }).hint;
              } else concluded = true;
            }
          }
        } catch (error) {
          if (error instanceof RunCancelled) throw error;
          const failure = readableError(repos, error, model.sourceId);
          result = { ok: false, reason: failure.code, hint: failure.message };
          errorText = failure.message;
          ok = false;
        }
        const durationMs = Math.round(performance.now() - startedAt);
        const payload = toolResultPayload(result);
        journal.recordToolCall({ tool: call.name, args: callArgs, result: payload.value, ok, error: errorText, durationMs });
        journal.emit({ t: 'tool.end', callId: call.id, ok, summary: summaryFor(call.name, result), durationMs, ...(ok ? createdFor(repos, bookId, call.name, result) : {}), ...(errorText ? { error: { code: 'TOOL_ERROR', message: errorText } } : {}) });
        results.push({ type: 'tool_result', toolUseId: call.id, content: JSON.stringify(payload.value), isError: payload.error });
      }
      messages.push({ role: 'user', content: results });
    }
    if (concluded) finish('done');
  } catch (error) {
    const cancelled = error instanceof RunCancelled || abortController.signal.aborted || repos.runs.get(runId)?.status === 'cancelled';
    if (cancelled) finish('cancelled', 'user_cancelled');
    else {
      const failure = readableError(repos, error, model.sourceId);
      finish('failed', undefined, failure);
    }
  } finally {
    activeRuns.delete(runId);
  }
}

export function getRunSnapshot(repos: Repos, runId: string): { scopeRequest: { reason: string; chapters: number[]; addedChars: number } | null } {
  const scopeRequest = repos.runRejected.listByRun(runId).filter((entry) => entry.reason === 'scope_request').at(-1);
  return {
    scopeRequest: repos.runs.get(runId)?.status === 'awaiting_scope' && scopeRequest
      ? JSON.parse(scopeRequest.payload) as { reason: string; chapters: number[]; addedChars: number }
      : null,
  };
}

export async function startRun(repos: Repos, input: { bookId: string; lensKey: string; lensVersion: number; scope: RunScope; model: ModelRef; depth?: RunDepth; budget?: RunBudget; targetNodeId?: string; question?: string }): Promise<{ runId: string; status: 'queued' }> {
  const book = repos.books.get(input.bookId);
  if (!book) throw new Error('BOOK_NOT_FOUND');
  const lens = repos.lens.getByKey(input.lensKey, input.lensVersion);
  if (!lens) throw new Error('LENS_NOT_FOUND');
  if (!repos.sources.get(input.model.sourceId)) throw new Error('SOURCE_NOT_FOUND');
  const spec = LensSpecSchema.parse(JSON.parse(lens.spec));
  const needsQuestion = isReaderQuestion(spec);
  const question = input.question?.trim();
  if (needsQuestion && !question) throw new Error('QUESTION_REQUIRED');
  if (input.scope.bookId !== input.bookId || input.scope.chapterFrom > input.scope.chapterTo) throw new Error('INVALID_SCOPE');
  const { selection, chapterFrom, chapterTo } = input.scope;
  if (selection && (!needsQuestion || selection.chapter < chapterFrom || selection.chapter > chapterTo)) throw new Error('INVALID_SCOPE');
  const chapters = repos.chapters.list(input.bookId);
  if (selection?.paragraph) {
    const chapter = chapters.find(item => item.ordinal === selection.chapter);
    if (!chapter || selection.paragraph > chapter.endBlock - chapter.startBlock + 1) throw new Error('INVALID_SCOPE');
  }
  if (!chapters.some((chapter) => chapter.ordinal === input.scope.chapterFrom) || !chapters.some((chapter) => chapter.ordinal === input.scope.chapterTo)) throw new Error('INVALID_SCOPE');
  const run = repos.runs.insert({ bookId: input.bookId, lensId: lens.id, lensVersion: lens.version, scope: JSON.stringify(input.scope), modelRef: JSON.stringify(input.model), depth: input.depth ?? 'quick', ...(input.targetNodeId ? { targetNodeId: input.targetNodeId } : {}), ...(needsQuestion && question ? { question } : {}) });
  setImmediate(() => void runHarness({
    repos, runId: run.id, bookId: book.id, bookTitle: book.title,
    lens: spec, scope: input.scope, model: input.model,
    depth: input.depth ?? 'quick',
    budget: input.budget ?? RUN_BUDGETS[input.depth ?? 'quick'],
  }));
  return { runId: run.id, status: 'queued' };
}

export function pauseRun(repos: Repos, runId: string): void { repos.runs.update(runId, { paused: true }); }
export function resumeRun(repos: Repos, runId: string): void {
  repos.runs.update(runId, { paused: false });
  activeRuns.get(runId)?.wake();
}
export function cancelRun(repos: Repos, runId: string): void {
  repos.nodes.markIncomplete(runId);
  repos.runs.update(runId, { status: 'cancelled', endedAt: new Date().toISOString() });
  const active = activeRuns.get(runId);
  if (active) {
    active.state.status = 'cancelled';
    active.state.abortController.abort();
    active.resolveScope?.(false);
    active.wake();
  }
}
export function decideRunScope(repos: Repos, runId: string, approved: boolean): void {
  const active = getActive(runId);
  if (repos.runs.get(runId)?.status !== 'awaiting_scope' || !active.resolveScope) throw new Error('NO_SCOPE_REQUEST');
  active.resolveScope(approved);
}
