import type { ModelInfo } from '@inkframe/shared';

export interface ModelsListOptions {
  baseUrl: string;
  apiKey: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface OpenAiModelEntry {
  id?: string;
  object?: string;
  owned_by?: string;
  name?: string;
  context_length?: number;
  max_input_tokens?: number;
  limit?: { context?: number };
}

const CONTEXT_BY_PREFIX: Array<[prefix: string, contextWindow: number]> = [
  ['kimi-k3.1-pro', 1048576],
  ['kimi-k3', 1048576],
  ['k3.1-pro', 1048576],
  ['k3.1', 262144],
  ['kimi-k2.7', 262144],
  ['kimi-k2.6', 262144],
  ['kimi-k2.5', 262144],
  ['glm-5', 1048576],
  ['glm-4.7', 202752],
  ['glm-4.6', 202752],
  ['deepseek-v4', 1048576],
  ['deepseek-flash', 1048576],
  ['deepseek-chat', 163840],
  ['deepseek-reasoner', 163840],
  ['claude-opus-5', 1000000],
  ['claude-sonnet-5', 1000000],
  ['claude-haiku-5', 1000000],
  ['claude-fable-5', 1000000],
  ['claude-mythos-5', 1000000],
  ['claude-opus-4.6', 1000000],
  ['claude-opus-4.7', 1000000],
  ['claude-opus-4.8', 1000000],
  ['claude-opus-4.5', 200000],
  ['claude-sonnet-4', 200000],
  ['claude-haiku-4', 200000],
  ['claude-3', 200000],
  ['gpt-6', 1050000],
  ['gpt-5.6', 1050000],
  ['gpt-5.5', 1050000],
  ['gpt-5.4', 1050000],
  ['gpt-5.3', 400000],
  ['gpt-5', 400000],
  ['gpt-4.1', 1047576],
  ['gpt-4o', 131072],
  ['gpt-4-turbo', 131072],
  ['gpt-4', 8192],
  ['gpt-3.5', 16385],
  ['gemini-4', 1048576],
  ['grok-4.7', 500000],
  ['grok-4.6', 500000],
  ['grok-4.5', 500000],
  ['grok', 256000],
  ['longcat-2.5', 1000000],
  ['mimo-v2', 1048576],
  ['muse-spark', 1048576],
  ['muse-ember', 1048576],
  ['hy4', 1048576],
  ['step-5', 1000000],
  ['amazon-ergo', 1048576],
  ['qwen4', 1000000],
  ['qwen3.8', 1000000],
  ['qwen3.7', 1000000],
  ['qwen3.6', 1000000],
  ['qwen3.5', 262144],
  ['qwen3', 262144],
  ['qwen-max', 1000000],
  ['qwen-plus', 1000000],
  ['qwen-turbo', 1000000],
  ['qwen-long', 1048576],
  ['minimax-m4', 1000000],
  ['minimax-m3.1', 1000000],
  ['minimax-m3', 1000000],
  ['minimax-m2', 196608],
  ['abab', 245760],
  ['doubao-seed', 1048576],
  ['doubao', 262144],
  ['ernie-5', 131072],
  ['ernie', 131072],
];

/**
 * 模型列表地址。OpenCode 的 OpenAI 兼容前缀和列表地址不在同一层：
 * Console 用 `/inference/openai/v1` 对话、`/inference/v1/models` 列表；
 * Go 用 `/inference/go/openai/v1` 对话、`/inference/go/v1/models` 列表。
 */
export function modelsUrlFor(baseUrl: string): string {
  const root = baseUrl.replace(/\/+$/, '');
  const opencode = /^(https:\/\/opencode\.ai\/inference)\/(go\/)?openai\/v1$/.exec(root);
  if (opencode) return `${opencode[1]}/${opencode[2] ?? ''}v1/models`;
  return `${root}/models`;
}

export function guessContextWindow(id: string): number | null {  const lowered = id.toLowerCase();
  for (const [prefix, value] of CONTEXT_BY_PREFIX) {
    if (lowered.startsWith(prefix)) return value;
  }
  return null;
}

export function toModelInfo(entry: OpenAiModelEntry): ModelInfo | null {
  if (!entry.id || typeof entry.id !== 'string') return null;
  const id = entry.id;
  const declared = entry.context_length ?? entry.max_input_tokens ?? entry.limit?.context;
  const displayName = typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : id;
  return {
    id,
    displayName,
    contextWindow: typeof declared === 'number' && Number.isFinite(declared) && declared > 0 ? declared : guessContextWindow(id),
  };
}

export function toModelInfos(entries: unknown): ModelInfo[] {
  if (!Array.isArray(entries)) return [];
  const models: ModelInfo[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const info = toModelInfo(entry as OpenAiModelEntry);
    if (info) models.push(info);
  }
  return models;
}
