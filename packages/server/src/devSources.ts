import { createHash } from 'node:crypto';
import { ModelRefSchema, type ModelRef } from '@inkframe/shared';
import type { Repos } from '@inkframe/db';
import type { SourceRow } from '@inkframe/db';
import type { ProviderPreset } from '@inkframe/core';
import { devKeyForPreset, readAllPresets, readDevKeys, readLocalModelConfig, type DevKeys } from './presets';

/** 本机配置导入的来源用固定 id，重启后仍能对上是哪条预设 */
export const DEV_SOURCE_PREFIX = 'dev:';

/** 记录每条预设导入时的配置指纹：用户删掉来源后，只要配置没变就不再自动建回来 */
const IMPORT_STATE = 'devImportState';

export function devSourceId(presetKey: string): string {
  return `${DEV_SOURCE_PREFIX}${presetKey}`;
}

export function presetKeyOfDevSource(sourceId: string): string | null {
  return sourceId.startsWith(DEV_SOURCE_PREFIX) ? sourceId.slice(DEV_SOURCE_PREFIX.length) : null;
}

/**
 * 本机配置里这个来源对应的密钥：配置导入的来源按预设 key 找，
 * 手动创建的来源按显示名找（兼容旧 dev-keys.json 的写法）。
 */
export function devKeyForSource(dataDir: string, source: Pick<SourceRow, 'id' | 'name'>): string | undefined {
  const keys = readDevKeys(dataDir);
  const presetKey = presetKeyOfDevSource(source.id);
  if (presetKey) {
    const preset = readAllPresets(dataDir).find((item) => item.key === presetKey);
    return keys[presetKey] ?? (preset ? devKeyForPreset(keys, preset) : undefined);
  }
  return keys[source.name.toLowerCase()] ?? keys[source.name];
}

export interface DevImportResult {
  imported: string[];
  skipped: string[];
  defaultModel: ModelRef | null;
}

function readDefault(repos: Repos): ModelRef | null {
  const raw = repos.settings.getAll()['defaultModelRef'];
  if (!raw) return null;
  try {
    return ModelRefSchema.parse(JSON.parse(raw));
  } catch {
    return null;
  }
}

function isUsable(repos: Repos, ref: ModelRef): boolean {
  const source = repos.sources.get(ref.sourceId);
  return Boolean(source?.models.some((model) => model.id === ref.modelId));
}

function fingerprint(preset: ProviderPreset, key: string): string {
  return createHash('sha256')
    .update(JSON.stringify({ key, baseUrl: preset.baseUrl, protocol: preset.protocol, headers: preset.headers ?? {}, models: preset.models }))
    .digest('hex')
    .slice(0, 16);
}

function readState(repos: Repos): Record<string, string> {
  try {
    const parsed = JSON.parse(repos.settings.getAll()[IMPORT_STATE] ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function syncSource(repos: Repos, preset: ProviderPreset, sourceId: string): void {
  const existing = repos.sources.get(sourceId);
  const headers = preset.headers ?? {};
  if (!existing) {
    repos.sources.insert({ id: sourceId, name: preset.label, protocol: preset.protocol, baseUrl: preset.baseUrl, headers, models: preset.models });
    return;
  }
  if (
    existing.protocol === preset.protocol &&
    existing.baseUrl === preset.baseUrl &&
    JSON.stringify(existing.headers ?? {}) === JSON.stringify(headers) &&
    JSON.stringify(existing.models) === JSON.stringify(preset.models)
  ) return;
  repos.sources.update(sourceId, { protocol: preset.protocol, baseUrl: preset.baseUrl, headers, models: preset.models });
}

/**
 * 把本机配置里有密钥的预设同步成模型来源，并在没有可用默认模型时设一个。
 * 每次启动和打开设置页都跑：地址、协议、模型清单以配置文件为准；用户删掉的来源在配置没变时不会被建回来。
 * 密钥本身不落库，请求时再按来源查本机配置。
 */
export function ensureDevSources(repos: Repos, dataDir: string): DevImportResult {
  const presets = readAllPresets(dataDir);
  const keys: DevKeys = readDevKeys(dataDir);
  const state = readState(repos);
  const nextState: Record<string, string> = {};
  const imported: string[] = [];
  const skipped: string[] = [];
  let first: ModelRef | null = null;

  for (const preset of presets) {
    const key = devKeyForPreset(keys, preset);
    if (!key) continue;
    const id = devSourceId(preset.key);
    const stamp = fingerprint(preset, key);
    if (!repos.sources.get(id) && state[preset.key] === stamp) {
      nextState[preset.key] = stamp;
      skipped.push(id);
      continue;
    }
    syncSource(repos, preset, id);
    nextState[preset.key] = stamp;
    imported.push(id);
    if (!first && preset.models[0]) first = { sourceId: id, modelId: preset.models[0].id };
  }

  let applied: ModelRef | null = null;
  const configured = readLocalModelConfig(dataDir).default;
  if (configured) {
    const slash = configured.indexOf('/');
    if (slash > 0) {
      const candidate = { sourceId: devSourceId(configured.slice(0, slash)), modelId: configured.slice(slash + 1) };
      if (isUsable(repos, candidate)) applied = candidate;
    }
  }
  const current = readDefault(repos);
  if (!applied && current && isUsable(repos, current)) applied = current;
  if (!applied) applied = first;

  if (applied) {
    if (!current || current.sourceId !== applied.sourceId || current.modelId !== applied.modelId) {
      repos.settings.putMany({ defaultModelRef: JSON.stringify(applied) });
    }
  } else if (current) {
    repos.settings.putMany({ defaultModelRef: '' });
  }

  if (JSON.stringify(state) !== JSON.stringify(nextState)) {
    repos.settings.putMany({ [IMPORT_STATE]: JSON.stringify(nextState) });
  }

  return { imported, skipped, defaultModel: applied };
}
