import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { Repos, SourceRow } from '@inkframe/db';
import {
  ModelTrialRecordSchema, trialCases, trialOutputLimit, trialSystem,
  type ModelTrialRecord, type ModelTrialRequest, type ModelTrialResponse, type TrialKind,
} from '@inkframe/shared';
import { badRequest } from '../http';
import { completeChat } from '../providers/chat';
import { decryptApiKey } from '../secrets';

const records = z.array(ModelTrialRecordSchema).max(128);
const shape = z.object({ label: z.object({ color: z.literal('青') }).strict() }).strict();

export function trialVersion(row: SourceRow) {
  return createHash('sha256').update(JSON.stringify([
    1, row.id, row.protocol, row.baseUrl, row.updatedAt, row.models,
  ])).digest('hex');
}

export function readTrials(repos: Repos): ModelTrialRecord[] {
  try { return records.parse(JSON.parse(repos.settings.getAll().modelTrials ?? '[]')); }
  catch { return []; }
}

function evaluate(kind: TrialKind, text: string): ModelTrialRecord['result'] {
  if (kind === 'short') return 'received';
  if (kind === 'correction') return text === '蓝色' ? 'matched' : 'mismatch';
  try { return shape.safeParse(JSON.parse(text)).success ? 'matched' : 'mismatch'; }
  catch { return 'mismatch'; }
}

/** 只发内置样本。试聊结果是一次观察，不能自动启用能力、授权或模型切换。 */
export async function runModelTrial(
  repos: Repos, input: ModelTrialRequest, signal: AbortSignal, complete = completeChat,
): Promise<ModelTrialResponse> {
  function current() {
    if (signal.aborted) throw badRequest('试聊已停止。');
    const row = repos.sources.get(input.sourceId);
    if (!row || input.version !== trialVersion(row) || !row.models.some(m => m.id === input.modelId)) {
      throw badRequest('模型配置已变化。请重新读取配置并选择模型。');
    }
    const url = new URL(row.baseUrl);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw badRequest('请使用不含登录信息、查询参数或片段的模型地址。');
    }
    return row;
  }
  current();
  const apiKey = await decryptApiKey(input.sourceId).catch(() => {
    throw badRequest('无法读取密钥。请检查本机配置或重新填写。');
  });
  const source = current();
  const start = performance.now();
  const response = await complete({
    protocol: source.protocol, baseUrl: source.baseUrl, headers: source.headers, apiKey,
    model: input.modelId, system: trialSystem,
    messages: [{ role: 'user', content: trialCases[input.kind].prompt }],
    tools: [], maxTokens: trialOutputLimit, timeoutMs: 45_000, followRedirects: false, signal,
  }).catch(() => { throw badRequest('未收到试聊回复。请检查模型与网络，确认用量后再试。'); });
  const elapsedMs = Math.round(performance.now() - start);
  current();
  const text = response.text.trim();
  if (!text || response.toolCalls.length || [apiKey, ...Object.values(source.headers)].some(v => v && text.includes(v))) {
    throw badRequest('回复为空或含有不能显示的内容。请检查模型配置后再试。');
  }
  const record = ModelTrialRecordSchema.parse({
    ...input, at: new Date().toISOString(), result: evaluate(input.kind, text), elapsedMs, ...response.usage,
  });
  // 只留每个样例最近一次完成的统计，不存请求头、样本原文或模型回复。
  const rest = readTrials(repos).filter(r => r.sourceId !== input.sourceId ||
    (r.version === input.version && (r.modelId !== input.modelId || r.kind !== input.kind)));
  repos.settings.putMany({ modelTrials: JSON.stringify([record, ...rest].slice(0, 128)) });
  return { record, sample: text.length > 800 ? text.slice(0, 799) + '…' : text };
}
