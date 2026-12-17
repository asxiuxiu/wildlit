import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type LensSpec } from '@inkframe/core';
import { bootstrap } from '../src/main';
import { commitInspection, inspectFile } from '../src/services/library';
import { completeChat, type ChatRequest } from '../src/providers/chat';
import { streamChat } from '../src/providers/stream';
import { runHarness, pauseRun, resumeRun, cancelRun, decideRunScope } from '../src/agent/harness/run';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';

const dirs: string[] = [];
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  setSecretsBackend(null);
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-agent-'));
  dirs.push(dir);
  const boot = bootstrap(dir);
  const secrets = createInMemoryBackend();
  void secrets.encryptApiKey('source', 'test-key');
  setSecretsBackend(secrets);
  const inspected = inspectFile(boot.ctx, { path: resolve(__dirname, '../../../fixtures/synthetic/utf8-5ch.txt'), charset: 'auto' });
  const committed = commitInspection(boot.ctx, inspected.token, inspected.chapters);
  cleanups.push(boot.close);
  const lens: LensSpec = {
    key: 'test', version: 1, name: '测试', description: '测试镜头', questions: ['开篇如何发生？'],
    scope: 'chapter-range', minChapters: 1, maxChapters: 5,
    nodeTypes: ['opening_mode', 'protagonist_setup'], relationTypes: ['reinforces'], evidencePolicy: 'required',
    outputContract: { minNodes: 2, requireEachNodeType: true },
  };
  boot.ctx.repos.lens.insert({ key: lens.key, version: lens.version, name: lens.name, spec: JSON.stringify(lens), builtin: false });
  boot.ctx.repos.sources.insert({ id: 'source', name: 'test', protocol: 'anthropic-chat', baseUrl: 'https://example.com', models: [] });
  const run = boot.ctx.repos.runs.insert({ bookId: committed.bookId, lensId: boot.ctx.repos.lens.getByKey('test', 1)!.id, lensVersion: 1, scope: JSON.stringify({ bookId: committed.bookId, chapterFrom: 1, chapterTo: 1 }), modelRef: JSON.stringify({ sourceId: 'source', modelId: 'test-model' }) });
  return { ...boot, bookId: committed.bookId, lens, runId: run.id };
}

function harnessOptions(context: ReturnType<typeof setup>, chat: (request: ChatRequest) => Promise<{ text: string; toolCalls: Array<{ id: string; name: string; input: unknown }>; usage: { tokensIn: number; tokensOut: number } }>) {
  return {
    repos: context.ctx.repos, runId: context.runId, bookId: context.bookId, bookTitle: '测试书', lens: context.lens,
    scope: { bookId: context.bookId, chapterFrom: 1, chapterTo: 1 }, model: { sourceId: 'source', modelId: 'test-model' },
    budget: { maxSteps: 20, maxChars: 50_000, maxTokensOut: 100_000 }, chat,
  };
}

describe('模型协议与 Agent 循环', () => {
  it('Anthropic 请求与多轮 tool_result 正确映射', async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: { system: string; messages: unknown[]; tools: Array<{ input_schema: unknown }>; model: string } }> = [];
    const response = await completeChat({
      protocol: 'anthropic-chat', baseUrl: 'https://example.com', apiKey: 'secret', model: 'claude-test', system: 'system',
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call1', name: 'read_blocks', input: { chapter: 1 } }] },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call1', content: '{"blocks":[]}', isError: false }] },
      ],
      tools: [{ name: 'read_blocks', description: 'read', inputSchema: { type: 'object' } }], maxTokens: 100,
      fetchImpl: async (input, init) => {
        requests.push({ url: String(input), headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) });
        return Response.json({ content: [{ type: 'tool_use', id: 'call2', name: 'read_blocks', input: { chapter: 1, from: 1, to: 2 } }], usage: { input_tokens: 20, output_tokens: 10 } });
      },
    });
    expect(requests[0]!.url).toBe('https://example.com/v1/messages');
    expect(requests[0]!.headers['x-api-key']).toBe('secret');
    expect(requests[0]!.body.messages[1]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call1', content: '{"blocks":[]}', is_error: false }] });
    expect(response.toolCalls[0]!.input).toEqual({ chapter: 1, from: 1, to: 2 });
    expect(response.usage).toEqual({ tokensIn: 20, tokensOut: 10 });
  });

  it('OpenAI tool calls 保留参数并在下轮回传 tool 消息', async () => {
    const bodies: Array<{ messages: Array<{ role: string; tool_call_id?: string }> }> = [];
    const response = await completeChat({
      protocol: 'openai-chat', baseUrl: 'https://example.com/v1', apiKey: 'secret', model: 'gpt-test', system: 'system',
      messages: [
        { role: 'assistant', content: [{ type: 'tool_use', id: 'call1', name: 'read_blocks', input: { chapter: 1 } }] },
        { role: 'user', content: [{ type: 'tool_result', toolUseId: 'call1', content: '{"blocks":[]}', isError: false }] },
        { role: 'assistant', content: [] },
        { role: 'assistant', content: [{ type: 'text', text: '已读到这里' }] },
      ],
      tools: [{ name: 'read_blocks', description: 'read', inputSchema: { type: 'object' } }], maxTokens: 100,
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://example.com/v1/chat/completions');
        bodies.push(JSON.parse(String(init?.body)));
        return Response.json({ choices: [{ message: { content: null, tool_calls: [{ id: 'call2', type: 'function', function: { name: 'read_blocks', arguments: '{"chapter":1,"from":1,"to":2}' } }] } }] });
      },
    });
    expect(bodies[0]!.messages[3]).toEqual({ role: 'assistant', content: '已读到这里' });
    expect(bodies[0]!.messages[2]).toMatchObject({ role: 'tool', tool_call_id: 'call1' });
    expect(response.toolCalls[0]!.rawArguments).toContain('chapter');
  });

  it('自定义请求头按来源附加到聊天与流式请求', async () => {
    const chatHeaders: Headers[] = [];
    const chat = (headers?: Record<string, string>) => completeChat({
      protocol: 'openai-chat', baseUrl: 'https://example.com/v1', apiKey: 'secret', model: 'deepseek-v4.1-flash', system: 'system',
      messages: [{ role: 'user', content: 'hi' }], tools: [], maxTokens: 8, headers,
      fetchImpl: async (_input, init) => {
        chatHeaders.push(new Headers(init?.headers));
        return Response.json({ choices: [{ message: { content: 'ok' } }] });
      },
    });
    await chat({ 'x-opencode-session': 'thread-1', 'user-agent': 'inkframe/0.1.0' });
    await chat();

    expect(chatHeaders[0]!.get('x-opencode-session')).toBe('thread-1');
    expect(chatHeaders[0]!.get('user-agent')).toBe('inkframe/0.1.0');
    expect(chatHeaders[0]!.get('authorization')).toBe('Bearer secret');
    expect(chatHeaders[1]!.get('x-opencode-session')).toBeNull();
    expect(chatHeaders[1]!.get('user-agent')).toBeNull();

    let streamHeaders: Headers | null = null;
    const encoder = new TextEncoder();
    await streamChat({
      protocol: 'openai-chat', baseUrl: 'https://example.com/v1', apiKey: 'secret', model: 'deepseek-v4.1-flash',
      system: 'system', messages: [{ role: 'user', content: 'hi' }], maxTokens: 8,
      headers: { 'x-custom-session': 'thread-3' },
      fetchImpl: async (_input, init) => {
        streamHeaders = new Headers(init?.headers);
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      },
    }, () => undefined);
    expect(streamHeaders!.get('x-custom-session')).toBe('thread-3');
    expect(streamHeaders!.get('authorization')).toBe('Bearer secret');
  });

  it('空响应不回传空消息，连续空响应结束运行并保留原因', async () => {
    const context = setup();
    let count = 0;
    await runHarness(harnessOptions(context, async request => {
      count++;
      expect(request.messages.some(message => Array.isArray(message.content) && !message.content.length)).toBe(false);
      return { text: '', toolCalls: [], usage: { tokensIn: 1, tokensOut: 0 } };
    }));
    expect(count).toBe(3);
    expect(context.ctx.repos.runs.get(context.runId)?.error).toContain('连续三轮');
  });

  it('用尽单轮额度且没有任何可见输出时只放宽下一轮，总预算仍然生效', async () => {
    const context = setup();
    const caps: number[] = [];
    const options = harnessOptions(context, async request => {
      caps.push(request.maxTokens);
      return { text: '', toolCalls: [], usage: { tokensIn: 1, tokensOut: caps.length === 1 ? request.maxTokens : 0 } };
    });
    await runHarness({ ...options, budget: { ...options.budget, maxTokensOut: 20000 } });
    expect(caps).toEqual([8192, 11808, 8192]);
  });

  it('真实数据上串行执行 read → node → edge → conclude，失败引文不创建节点', async () => {
    const context = setup();
    try {
      let nodeId = '';
      let protagonistId = '';
      let round = 0;
      const requests: ChatRequest[] = [];
      await runHarness(harnessOptions(context, async (request) => {
        requests.push(request);
        for (const message of request.messages) {
          if (typeof message.content === 'string') continue;
          for (const part of message.content) {
            if (part.type !== 'tool_result') continue;
            const toolResult = JSON.parse(part.content) as { nodeId?: string };
            if (toolResult.nodeId) {
              if (!nodeId) nodeId = toolResult.nodeId;
              else protagonistId = toolResult.nodeId;
            }
          }
        }
        round += 1;
        const responses = [
          { name: 'read_blocks', input: { chapter: 1, from: 1, to: 14 } },
          { name: 'create_node', input: { type: 'opening_mode', title: '错误证据', summary: '这个节点的证据在原文中不存在', evidence: [{ quote: '这是完全不存在的引文，不能创建节点' }], attrs: { mode: '危机切入', skipped: [] } } },
          { name: 'create_node', input: { type: 'opening_mode', title: '夜行切入', summary: '通过夜色与身体感知直接进入故事情境', evidence: [{ quote: '夜色像一层浸了油的布，他醒来时嘴里全是铁锈味。', nearBlock: 10 }], attrs: { mode: '危机切入', skipped: ['环境'] } } },
          { name: 'create_node', input: { type: 'protagonist_setup', title: '主角醒来', summary: '主角在带有铁锈味的身体感受中醒来', evidence: [{ quote: '他醒来时嘴里全是铁锈味。远处传来骨笼的轻响', nearBlock: 10 }], attrs: { appearsAt: '开篇', readerKnows: ['已醒来'], unknown: ['身份'] } } },
          { name: 'create_edge', input: { from: nodeId, to: protagonistId, type: 'reinforces', note: '开篇感知强化主角建立', evidence: [] } },
          { name: 'conclude', input: { summary: '以身体感知进入故事。' } },
        ];
        const response = responses[round - 1]!;
        const result = { text: '', toolCalls: [{ id: `call-${round}`, ...response }], usage: { tokensIn: 100, tokensOut: 50 } };
        return result;
      }));
      expect(context.ctx.repos.runs.get(context.runId)!.error).toBeNull();
      expect(context.ctx.repos.runs.get(context.runId)!.status).toBe('done');
      expect(context.ctx.repos.nodes.listByRun(context.runId)).toHaveLength(2);
      expect(context.ctx.repos.edges.listByRun(context.runId)).toHaveLength(1);
      expect(context.ctx.repos.toolCalls.listByRun(context.runId).map((call) => call.tool)).toEqual(['read_blocks', 'create_node', 'create_node', 'create_node', 'create_edge', 'conclude']);
      expect(context.ctx.repos.runRejected.listByRun(context.runId)).toHaveLength(1);
    } finally { context.close(); }
  });

  it('取消会中断正在等待的模型请求，保留节点并标未完成', async () => {
    const context = setup();
    try {
      const promise = runHarness(harnessOptions(context, async (request) => {
        cancelRun(context.ctx.repos, context.runId);
        expect(request.signal?.aborted).toBe(true);
        throw new Error('aborted');
      }));
      await promise;
      expect(context.ctx.repos.runs.get(context.runId)!.status).toBe('cancelled');
    } finally { context.close(); }
  });

  it('暂停时不请求模型，范围确认只在批准后扩展', async () => {
    const context = setup();
    try {
      pauseRun(context.ctx.repos, context.runId);
      let calls = 0;
      const running = runHarness(harnessOptions(context, async () => {
        calls += 1;
        if (calls === 1) return { text: '', toolCalls: [{ id: 'scope', name: 'request_scope_expand', input: { reason: '需要下一章验证', chapters: [2] } }], usage: { tokensIn: 1, tokensOut: 1 } };
        if (calls === 2) return { text: '', toolCalls: [{ id: 'read', name: 'read_blocks', input: { chapter: 2, from: 1, to: 1 } }], usage: { tokensIn: 1, tokensOut: 1 } };
        return { text: '', toolCalls: [], usage: { tokensIn: 1, tokensOut: 1 } };
      }));
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(calls).toBe(0);
      resumeRun(context.ctx.repos, context.runId);
      for (let i = 0; i < 50 && context.ctx.repos.runs.get(context.runId)?.status !== 'awaiting_scope'; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      expect(context.ctx.repos.runs.get(context.runId)?.status).toBe('awaiting_scope');
      decideRunScope(context.ctx.repos, context.runId, true);
      for (let i = 0; i < 50 && calls < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      for (let i = 0; i < 50 && context.ctx.repos.toolCalls.listByRun(context.runId).length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
      expect(context.ctx.repos.toolCalls.listByRun(context.runId).at(-1)?.tool).toBe('read_blocks');
      cancelRun(context.ctx.repos, context.runId);
      await running;
      expect(context.ctx.repos.toolCalls.listByRun(context.runId).at(-1)?.tool).toBe('read_blocks');
      expect(context.ctx.repos.runs.get(context.runId)?.status).toBe('cancelled');
    } finally { context.close(); }
  });
});
