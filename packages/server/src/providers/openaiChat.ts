import type { ModelInfo } from '@inkframe/shared';

export interface ListModelsOptions {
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

interface OpenAiModelsResponse {
  data?: OpenAiModelEntry[];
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

function guessContextWindow(id: string): number | null {
  const lowered = id.toLowerCase();
  for (const [prefix, value] of CONTEXT_BY_PREFIX) {
    if (lowered.startsWith(prefix)) return value;
  }
  return null;
}

function toModelInfo(entry: OpenAiModelEntry): ModelInfo | null {
  if (!entry.id || typeof entry.id !== 'string') return null;
  const id = entry.id;
  return {
    id,
    displayName: id,
    contextWindow: guessContextWindow(id),
  };
}

export async function listModels(options: ListModelsOptions): Promise<ModelInfo[]> {
  const { baseUrl, apiKey, timeoutMs = 15_000 } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const trimmed = baseUrl.replace(/\/+$/, '');
  const url = `${trimmed}/models`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { mapNetworkError, mapHttpStatus, providerError } = await import('./errors');
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
    } catch (error) {
      throw mapNetworkError(error);
    }

    const statusError = mapHttpStatus(response.status);
    if (statusError) throw statusError;

    let parsed: OpenAiModelsResponse;
    try {
      parsed = (await response.json()) as OpenAiModelsResponse;
    } catch {
      throw providerError('BAD_RESPONSE');
    }
    if (!parsed || !Array.isArray(parsed.data)) throw providerError('BAD_RESPONSE');

    const models: ModelInfo[] = [];
    for (const entry of parsed.data) {
      const info = toModelInfo(entry);
      if (info) models.push(info);
    }
    return models;
  } finally {
    clearTimeout(timer);
  }
}
