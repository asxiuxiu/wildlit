import type { ModelInfo } from '@inkframe/shared';

export interface ModelsListOptions {
  baseUrl: string;
  apiKey: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface OpenAiModelEntry {
  id?: string;
  object?: string;
  owned_by?: string;
}

const CONTEXT_BY_PREFIX: Array<[prefix: string, contextWindow: number]> = [
  ['k3.1-pro', 1048576],
  ['k3.1', 262144],
  ['glm-4.7', 204800],
  ['glm-4-plus', 131072],
  ['glm-4-air', 131072],
  ['glm-4', 131072],
  ['deepseek-chat', 65536],
  ['deepseek-reasoner', 65536],
  ['qwen-max', 32768],
  ['qwen-plus', 131072],
  ['qwen-turbo', 131072],
  ['qwen', 131072],
  ['abab', 245760],
  ['gpt-4o', 131072],
  ['gpt-4-turbo', 131072],
  ['gpt-4', 8192],
  ['gpt-3.5', 16385],
  ['claude-3', 200000],
  ['claude', 100000],
];

export function guessContextWindow(id: string): number | null {
  const lowered = id.toLowerCase();
  for (const [prefix, value] of CONTEXT_BY_PREFIX) {
    if (lowered.startsWith(prefix)) return value;
  }
  return null;
}

export function toModelInfo(entry: OpenAiModelEntry): ModelInfo | null {
  if (!entry.id || typeof entry.id !== 'string') return null;
  const id = entry.id;
  return {
    id,
    displayName: id,
    contextWindow: guessContextWindow(id),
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
