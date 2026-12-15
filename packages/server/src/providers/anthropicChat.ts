import type { ModelInfo } from '@inkframe/shared';
import { mapNetworkError, mapHttpStatus, providerError } from './errors';
import { toModelInfos, type ModelsListOptions } from './modelList';
import { chatUrl } from './chat';

interface AnthropicModelsResponse {
  data?: unknown[];
  has_more?: boolean;
  last_id?: string | null;
}

const MAX_PAGES = 20;
const ANTHROPIC_VERSION = '2023-06-01';

/** Anthropic 协议：GET {base}/v1/models，x-api-key 鉴权，按 has_more/last_id 翻页。 */
export async function listModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  const { baseUrl, apiKey, timeoutMs = 15_000 } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const root = baseUrl.replace(/\/+$/, '');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const models: ModelInfo[] = [];
    const seen = new Set<string>();
    let afterId: string | null = null;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const query = afterId ? `?limit=1000&after_id=${encodeURIComponent(afterId)}` : '?limit=1000';
      let response: Response;
      try {
        response = await fetchImpl(chatUrl(root, '/v1/models') + query, {
          method: 'GET',
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_VERSION,
            ...(options.headers ?? {}),
            Accept: 'application/json',
          },
          signal: controller.signal,
        });
      } catch (error) {
        throw mapNetworkError(error);
      }

      const statusError = mapHttpStatus(response.status);
      if (statusError) throw statusError;

      let parsed: AnthropicModelsResponse;
      try {
        parsed = (await response.json()) as AnthropicModelsResponse;
      } catch {
        throw providerError('BAD_RESPONSE');
      }
      if (!parsed || !Array.isArray(parsed.data)) throw providerError('BAD_RESPONSE');

      for (const info of toModelInfos(parsed.data)) {
        if (seen.has(info.id)) continue;
        seen.add(info.id);
        models.push(info);
      }

      if (!parsed.has_more || !parsed.last_id) break;
      afterId = parsed.last_id;
    }
    return models;
  } finally {
    clearTimeout(timer);
  }
}
