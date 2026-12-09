import type { ModelInfo } from '@inkframe/shared';
import { mapNetworkError, mapHttpStatus, providerError } from './errors';
import { toModelInfos, type ModelsListOptions } from './modelList';

interface OpenAiModelsResponse {
  data?: unknown[];
}

function callModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  const { baseUrl, apiKey, timeoutMs = 15_000 } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `${baseUrl.replace(/\/+$/, '')}/models`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return (async () => {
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
    return toModelInfos(parsed.data);
  })().finally(() => clearTimeout(timer));
}

export function listModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  return callModels(options);
}

export function listChatModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  return callModels(options);
}
