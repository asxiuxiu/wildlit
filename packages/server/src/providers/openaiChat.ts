import type { ModelInfo } from '@inkframe/shared';
import { mapNetworkError, mapHttpStatus, providerError } from './errors';
import { toModelInfos, modelsUrlFor, type ModelsListOptions } from './modelList';

interface OpenAiModelsResponse {
  data?: unknown[];
}

function callModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  const { baseUrl, apiKey, timeoutMs = 15_000 } = options;
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = modelsUrlFor(baseUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return (async () => {
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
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

    let parsed: OpenAiModelsResponse;
    try {
      parsed = (await response.json()) as OpenAiModelsResponse;
    } catch {
      throw providerError('BAD_RESPONSE');
    }
    if (!parsed || !Array.isArray(parsed.data)) throw providerError('BAD_RESPONSE');
    const models = toModelInfos(parsed.data);
    // Console 的免费模型要求使用 OpenCode 客户端；墨构作为外部客户端只保留付费模型
    return url === 'https://opencode.ai/inference/v1/models' ? models.filter((model) => !model.id.endsWith('-free')) : models;
  })().finally(() => clearTimeout(timer));
}

export function listModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  return callModels(options);
}

export function listChatModels(options: ModelsListOptions): Promise<ModelInfo[]> {
  return callModels(options);
}
