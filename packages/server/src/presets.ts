import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePresets, type ProviderPreset } from '@inkframe/core';
import { BUILTIN_PRESETS } from './builtinPresets';

/** 个人来源预设（供应商地址、模型清单）只在各自电脑上，不进仓库。 */
export function personalPresetsPath(dataDir: string): string {
  return join(dataDir, 'presets.json');
}

/** 开发环境 API keys（不进仓库，仅本地开发使用） */
export function devKeysPath(dataDir: string): string {
  return join(dataDir, 'dev-keys.json');
}

export interface DevKeys {
  [sourceKey: string]: string;
}

/** 读不到或格式不对都当作没有个人预设，不阻断使用。 */
export function readPersonalPresets(dataDir: string): ProviderPreset[] {
  const file = personalPresetsPath(dataDir);
  if (!existsSync(file)) return [];
  try {
    return parsePresets(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  } catch {
    return [];
  }
}

/** 读取开发环境 API keys */
export function readDevKeys(dataDir: string): DevKeys {
  const file = devKeysPath(dataDir);
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as DevKeys;
  } catch {
    return {};
  }
}

/**
 * 合并内置预设与个人预设：个人预设优先（同 key 覆盖），内置预设兜底。
 * 这样用户可以在 presets.json 里覆盖内置供应商的地址或模型清单。
 */
export function readAllPresets(dataDir: string): ProviderPreset[] {
  const personal = readPersonalPresets(dataDir);
  const personalKeys = new Set(personal.map((p) => p.key));
  const builtin = BUILTIN_PRESETS.filter((p) => !personalKeys.has(p.key));
  return [...personal, ...builtin];
}

export interface DevModel {
  presetKey: string;
  label: string;
  protocol: ProviderPreset['protocol'];
  baseUrl: string;
  modelId: string;
  /** 只传给模型请求，不得写进日志、断言消息或测试报告 */
  apiKey: string;
}

/**
 * 本机开发配置里可用的真实模型：presets.json 里的预设 + dev-keys.json 里同名的密钥。
 * 默认取 samplegw 预设的第一个模型，可用 INKFRAME_REAL_PRESET / INKFRAME_REAL_MODEL 指定。没有配置时返回 null。
 */
export function findDevModel(dataDir: string, env: NodeJS.ProcessEnv = process.env): DevModel | null {
  const keys = readDevKeys(dataDir);
  const presets = readAllPresets(dataDir);
  const wanted = env.INKFRAME_REAL_PRESET ?? 'samplegw';
  const ordered = [...presets.filter((preset) => preset.key === wanted), ...presets.filter((preset) => preset.key !== wanted)];
  for (const preset of ordered) {
    const apiKey = keys[preset.key] ?? keys[preset.label.toLowerCase()];
    const modelId = env.INKFRAME_REAL_MODEL ?? preset.models[0]?.id;
    if (!apiKey || !modelId) continue;
    return { presetKey: preset.key, label: preset.label, protocol: preset.protocol, baseUrl: preset.baseUrl, modelId, apiKey };
  }
  return null;
}
