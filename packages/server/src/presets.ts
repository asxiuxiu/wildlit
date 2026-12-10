import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parsePresets, type ProviderPreset } from '@inkframe/core';
import { BUILTIN_PRESETS } from './builtinPresets';

function appDataBase(): string | null {
  if (process.platform === 'win32' && process.env.APPDATA) return process.env.APPDATA;
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return join(homedir(), '.config');
}

/**
 * 开发模式用 `electron apps/desktop/dist/main.js` 启动时，Electron 的 userData 是 `%APPDATA%\Electron`，
 * 与文档里写的 `%APPDATA%\inkframe` 不同。只要配置目录就在用户数据根下，就把同级的旧目录也读上。
 * 测试与自定义数据目录在临时目录里，不会读到本机真实配置。
 */
function siblingConfigDirs(primary: string): string[] {
  const bases = [appDataBase(), join(homedir(), '.local', 'share')].filter((base): base is string => Boolean(base));
  const base = bases.find((item) => resolve(dirname(primary)) === resolve(item));
  if (!base) return [];
  return [join(base, 'inkframe'), join(base, '墨构 INKFRAME'), join(base, 'Electron')]
    .filter((dir) => resolve(dir) !== resolve(primary));
}

/**
 * 本机模型配置目录：桌面应用的 dataDir 是 `userData/data`，配置放在 userData 里，
 * 这样 `userData` 下和旧的 `data` 下的文件都能读到。独立运行、测试等 dataDir 不是 `data` 时，
 * 配置就放在 dataDir 本身。
 */
export function configDirFor(dataDir: string): string {
  const override = process.env.INKFRAME_CONFIG_DIR?.trim();
  if (override) return resolve(override);
  return basename(dataDir) === 'data' ? dirname(dataDir) : dataDir;
}

/** 先主目录、后 dataDir（兼容历史上把 presets.json 写进 data 的做法），最后是同级的旧用户数据目录 */
export function configDirsFor(dataDir: string): string[] {
  const primary = configDirFor(dataDir);
  const dirs = [primary, resolve(dataDir)];
  const legacy = process.env.INKFRAME_CONFIG_DIR?.trim() ? [] : siblingConfigDirs(primary);
  return [...new Set([...dirs, ...legacy])];
}

/** 个人来源预设（供应商地址、模型清单）只在各自电脑上，不进仓库。 */
export function personalPresetsPath(dataDir: string): string {
  return join(configDirFor(dataDir), 'presets.json');
}

/** 开发环境 API keys（不进仓库，仅本地开发使用） */
export function devKeysPath(dataDir: string): string {
  return join(configDirFor(dataDir), 'dev-keys.json');
}

/** 一个文件里写预设和密钥，skill 和用户手写都用它 */
export function modelsConfigPath(dataDir: string): string {
  return join(configDirFor(dataDir), 'models.json');
}

export interface DevKeys {
  [sourceKey: string]: string;
}

export interface LocalModelConfig {
  presets: ProviderPreset[];
  keys: DevKeys;
  /** `presetKey/modelId`，显式指定默认模型 */
  default: string | null;
}

function readJson(file: string): unknown {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

function keyedPresets(list: ProviderPreset[], into: Map<string, ProviderPreset>): void {
  for (const preset of list) into.set(preset.key, preset);
}

function readKeys(raw: unknown): DevKeys {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: DevKeys = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' && value.trim()) out[key] = value.trim();
  }
  return out;
}

/**
 * 读取本机模型配置。优先级从低到高：旧 data 目录的 presets.json / dev-keys.json、
 * 主配置目录的 presets.json / dev-keys.json、models.json（同目录内后读的覆盖先读的）。
 */
export function readLocalModelConfig(dataDir: string): LocalModelConfig {
  const presets = new Map<string, ProviderPreset>();
  const keys: DevKeys = {};
  let fallback: string | null = null;

  for (const dir of [...configDirsFor(dataDir)].reverse()) {
    keyedPresets(parsePresets(readJson(join(dir, 'presets.json'))), presets);
    Object.assign(keys, readKeys(readJson(join(dir, 'dev-keys.json'))));

    const models = readJson(join(dir, 'models.json'));
    if (Array.isArray(models)) keyedPresets(parsePresets(models), presets);
    else if (models && typeof models === 'object') {
      const record = models as { presets?: unknown; keys?: unknown; default?: unknown };
      keyedPresets(parsePresets(record.presets), presets);
      Object.assign(keys, readKeys(record.keys));
      if (typeof record.default === 'string' && record.default.trim()) fallback = record.default.trim();
    }
  }

  return { presets: [...presets.values()], keys, default: fallback };
}

/** 读不到或格式不对都当作没有个人预设，不阻断使用。 */
export function readPersonalPresets(dataDir: string): ProviderPreset[] {
  return readLocalModelConfig(dataDir).presets;
}

export function readDevKeys(dataDir: string): DevKeys {
  return readLocalModelConfig(dataDir).keys;
}

/**
 * 合并内置预设与本机预设：本机预设优先（同 key 覆盖），内置预设兜底。
 * 这样用户可以在 presets.json 或 models.json 里覆盖内置供应商的地址或模型清单。
 */
export function readAllPresets(dataDir: string): ProviderPreset[] {
  const personal = readPersonalPresets(dataDir);
  const personalKeys = new Set(personal.map((preset) => preset.key));
  const builtin = BUILTIN_PRESETS.filter((preset) => !personalKeys.has(preset.key));
  return [...personal, ...builtin];
}

/** dev-keys.json 里可以写预设 key，也可以写供应商显示名（旧写法） */
export function devKeyForPreset(keys: DevKeys, preset: ProviderPreset): string | undefined {
  return keys[preset.key] ?? keys[preset.label.toLowerCase()];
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
 * 本机开发配置里可用的真实模型：presets.json / models.json 里的预设 + 同名密钥。
 * 默认取 samplegw 预设的第一个模型，可用 INKFRAME_REAL_PRESET / INKFRAME_REAL_MODEL 指定。没有配置时返回 null。
 */
export function findDevModel(dataDir: string, env: NodeJS.ProcessEnv = process.env): DevModel | null {
  const { presets, keys } = readLocalModelConfig(dataDir);
  const all = [...presets, ...BUILTIN_PRESETS.filter((preset) => !presets.some((item) => item.key === preset.key))];
  const wanted = env.INKFRAME_REAL_PRESET ?? 'samplegw';
  const ordered = [...all.filter((preset) => preset.key === wanted), ...all.filter((preset) => preset.key !== wanted)];
  for (const preset of ordered) {
    const apiKey = devKeyForPreset(keys, preset);
    const modelId = env.INKFRAME_REAL_MODEL ?? preset.models[0]?.id;
    if (!apiKey || !modelId) continue;
    return { presetKey: preset.key, label: preset.label, protocol: preset.protocol, baseUrl: preset.baseUrl, modelId, apiKey };
  }
  return null;
}
