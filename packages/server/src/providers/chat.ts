import type { ProviderProtocol } from '@inkframe/shared';
import { mapHttpStatus, mapNetworkError, providerError, ProviderError } from './errors';

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type ChatContent =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError: boolean };

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string | ChatContent[];
}

export interface ChatRequest {
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  messages: ChatMessage[];
  /** 只供参考板的一次性单轮请求，内容为已确认的 WebP base64。 */
  webpImages?: string[];
  tools: ToolDefinition[];
  maxTokens: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
  followRedirects?: boolean;
}

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
  rawArguments?: string;
}

export interface ChatResponse {
  text: string;
  toolCalls: ToolCall[];
  usage: { tokensIn: number; tokensOut: number };
}

export function completeChat(request: ChatRequest): Promise<ChatResponse> {
  if (request.webpImages && (request.messages.length !== 1 || request.messages[0]?.role !== 'user' ||
      typeof request.messages[0].content !== 'string' || request.tools.length)) throw providerError('BAD_RESPONSE');
  return request.protocol === 'anthropic-chat'
    ? completeAnthropic(request)
    : completeOpenAi(request);
}

/**
 * 拼接对话地址：base URL 自带版本段（`/v1`、`/v2`、`/v4`…）时不再重复插 `/v1`。
 * 智谱（`/api/paas/v4`）、豆包（`/api/v3`）、千帆（`/v2`）的地址都以版本段结尾。
 */
export function chatUrl(baseUrl: string, path: string): string {
  const root = baseUrl.replace(/\/+$/, '');
  if (/\/v\d+[a-z0-9]*$/i.test(root)) {
    return `${root}${path.replace(/^\/v\d+[a-z0-9]*/i, '')}`;
  }
  return `${root}${path}`;
}

async function postJson(
  request: ChatRequest,
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort(request.signal?.reason);
  if (request.signal?.aborted) abort();
  request.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), request.timeoutMs ?? 120_000);
  try {
    let response: Response;
    try {
      response = await (request.fetchImpl ?? fetch)(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
        ...(request.webpImages || request.followRedirects === false ? { redirect:'error' } : {}),
        signal: controller.signal,
      });
    } catch (error) {
      if (request.signal?.aborted) throw error;
      throw mapNetworkError(error);
    }
    const statusError = mapHttpStatus(response.status);
    if (statusError) {
      if (response.status === 400 || response.status === 404 || response.status === 422) {
        const detail = (await response.text()).slice(0, 2000);
        if (detail) statusError.message = `${statusError.message}：${detail}`;
      }
      throw statusError;
    }
    try {
      return await response.json();
    } catch {
      throw providerError('BAD_RESPONSE');
    }
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener('abort', abort);
  }
}

function estimateTokens(messages: ChatMessage[], system: string): number {
  let chars = system.length;
  for (const message of messages) {
    chars += typeof message.content === 'string' ? message.content.length : JSON.stringify(message.content).length;
  }
  return Math.ceil(chars / 2);
}

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

interface AnthropicResponse {
  content?: Array<{ type?: string; text?: unknown; id?: unknown; name?: unknown; input?: unknown }>;
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
}

async function completeAnthropic(request: ChatRequest): Promise<ChatResponse> {
  const body = {
    model: request.model,
    max_tokens: request.maxTokens,
    system: request.system,
    messages: request.messages.map((message) => ({
      role: message.role,
      content: typeof message.content === 'string'
        ? request.webpImages ? [
            ...request.webpImages.map(data => ({ type:'image',source:{ type:'base64',media_type:'image/webp',data } })),
            { type:'text',text:message.content },
          ] : message.content
        : message.content.map((part) => {
            if (part.type === 'text') return part;
            if (part.type === 'tool_use') return part;
            return {
              type: 'tool_result',
              tool_use_id: part.toolUseId,
              content: part.content,
              is_error: part.isError,
            };
          }),
    })),
    ...(request.tools.length > 0 ? {
      tools: request.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        input_schema: tool.inputSchema,
      })),
    } : {}),
  };
  const parsed = await postJson(request, chatUrl(request.baseUrl, '/v1/messages'), {
    'x-api-key': request.apiKey,
    'anthropic-version': '2023-06-01',
    ...(request.headers ?? {}),
  }, body) as AnthropicResponse;
  if (!parsed || !Array.isArray(parsed.content)) throw providerError('BAD_RESPONSE');
  const text: string[] = [];
  const toolCalls: ToolCall[] = [];
  for (const part of parsed.content) {
    if (!part || typeof part !== 'object') throw providerError('BAD_RESPONSE');
    if (part.type === 'text' && typeof part.text === 'string') text.push(part.text);
    if (part.type === 'tool_use') {
      if (typeof part.id !== 'string' || typeof part.name !== 'string') throw providerError('BAD_RESPONSE');
      toolCalls.push({ id: part.id, name: part.name, input: part.input ?? {} });
    }
  }
  return {
    text: text.join(''),
    toolCalls,
    usage: {
      tokensIn: numberOrZero(parsed.usage?.input_tokens) || estimateTokens(request.messages, request.system),
      tokensOut: numberOrZero(parsed.usage?.output_tokens),
    },
  };
}

interface OpenAiResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
      tool_calls?: Array<{ id?: unknown; type?: unknown; function?: { name?: unknown; arguments?: unknown } }>;
    };
  }>;
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
}

async function completeOpenAi(request: ChatRequest): Promise<ChatResponse> {
  const messages: unknown[] = [{ role: 'system', content: request.system }];
  for (const message of request.messages) {
    if (typeof message.content === 'string') {
      messages.push({ role: message.role, content: request.webpImages ? [
        ...request.webpImages.map(data => ({ type:'image_url',image_url:{ url:'data:image/webp;base64,' + data } })),
        { type:'text',text:message.content },
      ] : message.content });
      continue;
    }
    if (message.role === 'assistant') {
      const calls = message.content.filter(part => part.type === 'tool_use');
      if (!calls.length && !message.content.some(part => part.type === 'text' && part.text.trim())) continue;
      messages.push({
        role: 'assistant',
        content: message.content.filter((part) => part.type === 'text').map((part) => part.type === 'text' ? part.text : '').join('') || null,
        tool_calls: calls.length ? calls.map((part) => ({
          id: part.type === 'tool_use' ? part.id : '',
          type: 'function',
          function: {
            name: part.type === 'tool_use' ? part.name : '',
            arguments: part.type === 'tool_use' ? JSON.stringify(part.input ?? {}) : '{}',
          },
        })) : undefined,
      });
      continue;
    }
    for (const part of message.content) {
      if (part.type === 'tool_result') {
        messages.push({ role: 'tool', tool_call_id: part.toolUseId, content: part.content });
      } else if (part.type === 'text') {
        messages.push({ role: 'user', content: part.text });
      }
    }
  }
  const parsed = await postJson(request, chatUrl(request.baseUrl, '/v1/chat/completions'), {
    Authorization: `Bearer ${request.apiKey}`,
    ...(request.headers ?? {}),
  }, {
    model: request.model,
    messages,
    ...(request.tools.length > 0 ? {
      tools: request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      })),
      tool_choice: 'auto',
    } : {}),
    max_tokens: request.maxTokens,
    stream: false,
  }) as OpenAiResponse;
  const message = parsed.choices?.[0]?.message;
  if (!message) throw providerError('BAD_RESPONSE');
  const text = typeof message.content === 'string'
    ? message.content
    : Array.isArray(message.content)
      ? message.content.map((part) => (part as { text?: unknown })?.text).filter((part): part is string => typeof part === 'string').join('')
      : '';
  const toolCalls = (message.tool_calls ?? []).map((call) => {
    if (call.type !== 'function' || typeof call.id !== 'string' || typeof call.function?.name !== 'string' || typeof call.function.arguments !== 'string') {
      throw providerError('BAD_RESPONSE');
    }
    return { id: call.id, name: call.function.name, input: {}, rawArguments: call.function.arguments };
  });
  return {
    text,
    toolCalls,
    usage: {
      tokensIn: numberOrZero(parsed.usage?.prompt_tokens) || estimateTokens(request.messages, request.system),
      tokensOut: numberOrZero(parsed.usage?.completion_tokens),
    },
  };
}

export async function probeChat(options: Omit<ChatRequest, 'system' | 'messages' | 'tools' | 'maxTokens'>): Promise<void> {
  const response = await completeChat({
    ...options,
    system: '你是连接测试助手。',
    messages: [{ role: 'user', content: '只回复：连接成功' }],
    tools: [],
    maxTokens: 32,
    timeoutMs: options.timeoutMs ?? 45_000,
  });
  if (!response.text && response.toolCalls.length === 0) throw new ProviderError('BAD_RESPONSE', false);
}
