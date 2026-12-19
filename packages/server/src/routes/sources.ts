import { randomUUID } from 'node:crypto';
import {
  ERROR_MESSAGES,
  ModelRefSchema,
  ModelTrialRequestSchema,
  type ModelTrialRecord,
  SourceCreateSchema,
  SourcePatchSchema,
  type ModelInfo,
  type ProviderProtocol,
  type SourceSummary,
  type SourceTestResponse,
} from '@inkframe/shared';
import type { AppContext } from '../context';
import { badRequest, HttpError, notFound } from '../http';
import type { Router } from '../router';
import { readAllPresets } from '../presets';
import { devKeyForSource, ensureDevSources } from '../devSources';
import { listModels as listOpenAiModels } from '../providers/openaiChat';
import { listModels as listAnthropicModels } from '../providers/anthropicChat';
import { ProviderError } from '../providers/errors';
import { probeChat } from '../providers/chat';
import { readTrials, runModelTrial, trialVersion } from '../services/modelTrial';
import { decryptApiKey, deleteApiKey, encryptApiKey, hasApiKey } from '../secrets';
import type { SourceRow } from '@inkframe/db';

function listModelsFor(protocol: ProviderProtocol, baseUrl: string, apiKey: string, headers: Record<string, string>): Promise<ModelInfo[]> {
  return protocol === 'anthropic-chat'
    ? listAnthropicModels({ baseUrl, apiKey, headers })
    : listOpenAiModels({ baseUrl, apiKey, headers });
}

function maskDevKey(key: string): string {
  return key.length <= 8 ? '••••' : `${key.slice(0, 3)}…${key.slice(-4)}`;
}

async function toSummary(row: SourceRow, dataDir: string, trials: ModelTrialRecord[] = []): Promise<SourceSummary> {
  let hasKey = false;
  let maskedKey: string | null = null;
  let keyUnreadable = false;
  try {
    const result = await hasApiKey(row.id);
    hasKey = result.maskedKey !== null;
    maskedKey = result.maskedKey;
    keyUnreadable = result.unreadable === true;
  } catch {
    hasKey = false;
    maskedKey = null;
  }
  const devKey = devKeyForSource(dataDir, row);
  const version = trialVersion(row);
  return {
    trialVersion: version,
    trials: trials.filter(t => t.sourceId === row.id && t.version === version),
    id: row.id,
    name: row.name,
    protocol: row.protocol,
    baseUrl: row.baseUrl,
    hasKey: hasKey || Boolean(devKey),
    maskedKey: maskedKey ?? (devKey ? maskDevKey(devKey) : null),
    keyUnreadable,
    hasDevKey: Boolean(devKey),
    models: row.models,
    lastTest: row.lastTest,
  };
}

export function registerSourceRoutes(router: Router, ctx: AppContext): void {
  // 私有请求头只留在服务端，表单只需回传预设标识。
  router.get('/v1/providers/presets', () => readAllPresets(ctx.dataDir).map(
    ({ key, label, protocol, baseUrl, models }) => ({ key, label, protocol, baseUrl, models }),
  ));

  router.get('/v1/sources', async () => {
    // 配置文件可能在应用运行期间改过：打开设置页时按最新配置同步来源
    ensureDevSources(ctx.repos, ctx.dataDir);
    const rows = ctx.repos.sources.list();
    const trials = readTrials(ctx.repos);
    return Promise.all(rows.map((row) => toSummary(row, ctx.dataDir, trials)));
  });

  // 仅写本机设置，试聊不触发工作区同步。
  router.add('POST', '/v1/model-trials', async request => {
    const input = ModelTrialRequestSchema.parse(request.body);
    const controller = new AbortController();
    const cancel = () => controller.abort();
    request.res.once('close', cancel);
    try { return await runModelTrial(ctx.repos, input, controller.signal); }
    finally { request.res.off('close', cancel); }
  }, true);

  router.post('/v1/sources', async (request) => {
    const parsed = SourceCreateSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('来源参数不合法', parsed.error.issues);
    const input = parsed.data;
    const preset = input.presetKey ? readAllPresets(ctx.dataDir).find((item) =>
      item.key === input.presetKey && item.protocol === input.protocol && item.baseUrl === input.baseUrl,
    ) : undefined;
    const id = randomUUID();
    try {
      await encryptApiKey(id, input.apiKey);
    } catch (error) {
      if ((error as Error).message === 'SECRET_UNAVAILABLE') {
        throw new HttpError(500, 'SECRET_UNAVAILABLE', ERROR_MESSAGES.SECRET_UNAVAILABLE);
      }
      throw new HttpError(500, 'INTERNAL', '密钥保存失败');
    }
    const row = ctx.repos.sources.insert({
      id,
      name: input.name,
      protocol: input.protocol,
      baseUrl: input.baseUrl,
      headers: preset?.headers,
      models: input.models,
    });
    return { id: row.id };
  });

  router.patch('/v1/sources/:id', async (request) => {
    const id = request.params.id!;
    const parsed = SourcePatchSchema.safeParse(request.body);
    if (!parsed.success) throw badRequest('来源参数不合法', parsed.error.issues);
    const input = parsed.data;
    const existing = ctx.repos.sources.get(id);
    if (!existing) throw notFound('来源不存在');

    if (input.apiKey !== undefined) {
      try {
        await encryptApiKey(id, input.apiKey);
      } catch (error) {
        if ((error as Error).message === 'SECRET_UNAVAILABLE') {
          throw new HttpError(500, 'SECRET_UNAVAILABLE', ERROR_MESSAGES.SECRET_UNAVAILABLE);
        }
        throw new HttpError(500, 'INTERNAL', '密钥保存失败');
      }
    }

    const updated = ctx.repos.sources.update(id, {
      name: input.name,
      baseUrl: input.baseUrl,
      // 同主机不同路径也可能属于其他网关，不能继续携带旧地址的预设头。
      headers: input.baseUrl !== undefined && input.baseUrl !== existing.baseUrl ? {} : undefined,
      models: input.models,
    });
    if (!updated) throw notFound('来源不存在');
    return toSummary(updated, ctx.dataDir);
  });

  router.delete('/v1/sources/:id', async (request) => {
    const id = request.params.id!;
    const ok = ctx.repos.sources.delete(id);
    const trials = readTrials(ctx.repos);
    if (trials.some(t => t.sourceId === id)) {
      ctx.repos.settings.putMany({ modelTrials: JSON.stringify(trials.filter(t => t.sourceId !== id)) });
    }
    try {
      await deleteApiKey(id);
    } catch {
      // 忽略密文删除失败，元数据已删
    }
    return { ok };
  });

  router.post('/v1/sources/:id/test', async (request) => {
    const id = request.params.id!;
    const row = ctx.repos.sources.get(id);
    if (!row) throw notFound('来源不存在');

    let apiKey: string;
    try {
      apiKey = await decryptApiKey(id);
    } catch (error) {
      if ((error as Error).message === 'SECRET_UNAVAILABLE') {
        throw new HttpError(500, 'SECRET_UNAVAILABLE', ERROR_MESSAGES.SECRET_UNAVAILABLE);
      }
      const fail: SourceTestResponse = {
        ok: false,
        code: 'AUTH_401',
        message: ERROR_MESSAGES.AUTH_401,
        retryable: false,
      };
      ctx.repos.sources.update(id, {
        lastTest: { ok: false, at: new Date().toISOString(), code: 'AUTH_401' },
      });
      return fail;
    }

    let result: SourceTestResponse;
    let models: ModelInfo[] | null = null;
    try {
      try {
        models = await listModelsFor(row.protocol, row.baseUrl, apiKey, row.headers);
      } catch (error) {
        // 智谱、豆包、千帆等兼容端点没有 /models：退回配置里的模型，直接探一次对话
        if (!(error instanceof ProviderError) || error.code !== 'MODEL_404' || row.models.length === 0) throw error;
      }
      const defaultModel = ModelRefSchema.nullable().parse(JSON.parse(ctx.repos.settings.getAll()['defaultModelRef'] ?? 'null'));
      const model = defaultModel?.sourceId === id
        ? { id: defaultModel.modelId }
        : models
          ? row.models.find((candidate) => models?.some((modelInfo) => modelInfo.id === candidate.id))
          : row.models[0];
      if (model) await probeChat({ protocol: row.protocol, baseUrl: row.baseUrl, apiKey, model: model.id, headers: row.headers });
      result = { ok: true, models: models ?? row.models };
    } catch (error) {
      if (error instanceof ProviderError) {
        result = {
          ok: false,
          code: error.code,
          message: error.message,
          retryable: error.retryable,
        };
      } else {
        result = {
          ok: false,
          code: 'NETWORK',
          message: ERROR_MESSAGES.NETWORK,
          retryable: true,
        };
      }
    }

    ctx.repos.sources.update(id, {
      ...(models ? { models } : {}),
      lastTest: result.ok
        ? { ok: true, at: new Date().toISOString() }
        : { ok: false, at: new Date().toISOString(), code: result.code },
    });
    return result;
  });

  router.get('/v1/settings/default-model', () => {
    ensureDevSources(ctx.repos, ctx.dataDir);
    const raw = ctx.repos.settings.getAll()['defaultModelRef'];
    if (!raw) return null;
    try {
      return ModelRefSchema.parse(JSON.parse(raw));
    } catch {
      return null;
    }
  });

  router.put('/v1/settings/default-model', (request) => {
    const parsed = ModelRefSchema.nullable().safeParse(request.body);
    if (!parsed.success) throw badRequest('默认模型参数不合法', parsed.error.issues);
    const value = parsed.data;
    if (value === null) {
      ctx.repos.settings.putMany({ defaultModelRef: '' });
      return null;
    }
    const source = ctx.repos.sources.get(value.sourceId);
    if (!source) throw badRequest('来源不存在');
    ctx.repos.settings.putMany({ defaultModelRef: JSON.stringify(value) });
    return value;
  });
}
