import type { ProviderProtocol } from '@inkframe/shared';
import { chatUrl } from './chat';
import { mapHttpStatus, mapNetworkError, providerError, ProviderError } from './errors';

/**
 * 流式文字回复（讨论用，不带工具）。onDelta 逐段收到文字；signal 中止时返回已收到的部分，aborted=true。
 * 超时按「多久没有新数据」计算，长回复不会因为总时长被切断。
 */
export interface StreamChatRequest {
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  system: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  maxTokens: number;
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export interface StreamChatResult {
  text: string;
  aborted: boolean;
  usage: { tokensIn: number; tokensOut: number };
}

export type StreamChat = (request: StreamChatRequest, onDelta: (text: string) => void, onThinking?: () => void) => Promise<StreamChatResult>;

function numberOrZero(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export const streamChat: StreamChat = async (request, onDelta, onThinking) => {
  const anthropic = request.protocol === 'anthropic-chat';
  const url = chatUrl(request.baseUrl, anthropic ? '/v1/messages' : '/v1/chat/completions');
  const headers: Record<string, string> = anthropic
    ? { 'x-api-key': request.apiKey, 'anthropic-version': '2023-06-01', ...(request.headers ?? {}) }
    : { Authorization: `Bearer ${request.apiKey}`, ...(request.headers ?? {}) };
  const body = anthropic
    ? { model: request.model, max_tokens: request.maxTokens, system: request.system, messages: request.messages, stream: true }
    : { model: request.model, max_tokens: request.maxTokens, messages: [{ role: 'system', content: request.system }, ...request.messages], stream: true, stream_options: { include_usage: true } };

  const controller = new AbortController();
  const onAbort = (): void => controller.abort(request.signal?.reason);
  if (request.signal?.aborted) onAbort();
  request.signal?.addEventListener('abort', onAbort, { once: true });
  let idle: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const arm = (): void => {
    clearTimeout(idle);
    idle = setTimeout(() => { timedOut = true; controller.abort(new Error('TIMEOUT')); }, request.idleTimeoutMs ?? 60_000);
  };

  let text = '';
  let thinking = false;
  let truncated = false;
  const think = (): void => { if (!thinking) { thinking = true; onThinking?.(); } };
  const usage = { tokensIn: 0, tokensOut: 0 };
  const userAborted = (): boolean => request.signal?.aborted === true && !timedOut;
  try {
    arm();
    let response: Response;
    try {
      response = await (request.fetchImpl ?? fetch)(url, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (userAborted()) return { text, aborted: true, usage };
      throw timedOut ? providerError('TIMEOUT') : mapNetworkError(error);
    }
    const statusError = mapHttpStatus(response.status);
    if (statusError) {
      if (response.status === 400 || response.status === 422) {
        const detail = (await response.text().catch(() => '')).slice(0, 2000);
        if (detail) statusError.message = `${statusError.message}：${detail}`;
      }
      throw statusError;
    }
    if (!response.body) throw providerError('BAD_RESPONSE');
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    const handle = (data: string): void => {
      if (data === '[DONE]') return;
      let parsed: Record<string, unknown>;
      try { parsed = JSON.parse(data) as Record<string, unknown>; } catch { return; }
      if (anthropic) {
        const type = parsed.type;
        if (type === 'content_block_delta') {
          const delta = parsed.delta as { type?: string; text?: unknown } | undefined;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) { text += delta.text; onDelta(delta.text); }
          if (delta?.type === 'thinking_delta') think();
        } else if (type === 'message_start') {
          usage.tokensIn = numberOrZero((parsed.message as { usage?: { input_tokens?: unknown } } | undefined)?.usage?.input_tokens);
        } else if (type === 'message_delta') {
          usage.tokensOut = numberOrZero((parsed.usage as { output_tokens?: unknown } | undefined)?.output_tokens);
          if ((parsed.delta as { stop_reason?: unknown } | undefined)?.stop_reason === 'max_tokens') truncated = true;
        } else if (type === 'error') {
          throw providerError('BAD_RESPONSE');
        }
        return;
      }
      const choice = (parsed.choices as Array<{ delta?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown }; finish_reason?: unknown }> | undefined)?.[0];
      const piece = choice?.delta?.content;
      if (typeof piece === 'string' && piece) { text += piece; onDelta(piece); }
      if (choice?.delta?.reasoning_content || choice?.delta?.reasoning) think();
      if (choice?.finish_reason === 'length') truncated = true;
      const reported = parsed.usage as { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
      if (reported) { usage.tokensIn = numberOrZero(reported.prompt_tokens); usage.tokensOut = numberOrZero(reported.completion_tokens); }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        arm();
        buffer += value.replace(/\r\n/g, '\n');
        let index = buffer.indexOf('\n\n');
        while (index !== -1) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          for (const line of chunk.split('\n')) if (line.startsWith('data:')) handle(line.slice(5).trim());
          index = buffer.indexOf('\n\n');
        }
      }
      for (const line of buffer.split('\n')) if (line.startsWith('data:')) handle(line.slice(5).trim());
    } catch (error) {
      if (userAborted()) return { text, aborted: true, usage };
      if (timedOut) throw providerError('TIMEOUT');
      throw error instanceof Error && error.name === 'ProviderError' ? error : mapNetworkError(error);
    }
    if (!text && !userAborted()) {
      if (truncated || thinking) throw new ProviderError('BAD_RESPONSE', true, '模型在思考阶段就用完了输出上限，没有写出回复。可以重新回复，或换一个不带思考的模型。');
      throw providerError('BAD_RESPONSE');
    }
    return { text, aborted: userAborted(), usage };
  } finally {
    clearTimeout(idle);
    request.signal?.removeEventListener('abort', onAbort);
  }
};
