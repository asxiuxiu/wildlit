#!/usr/bin/env node
/**
 * 给墨构 INKFRAME 配模型：探测配置目录、写 models.json、按供应商 /models 校验并回填真实模型。
 * 不依赖仓库与三方库，随应用分发的 skill 直接用 Node 22 运行。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOG = JSON.parse(readFileSync(join(HERE, '..', 'presets.json'), 'utf8'));

const args = parseArgs(process.argv.slice(2));
const command = args._[0] ?? 'help';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    const eq = arg.indexOf('=');
    if (eq !== -1) {
      out[arg.slice(2, eq)] = arg.slice(eq + 1);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      out[key] = next;
      i += 1;
    } else {
      out[key] = true;
    }
  }
  return out;
}

function expand(path) {
  if (path.startsWith('~/') || path.startsWith('~\\')) return join(homedir(), path.slice(2));
  return resolve(path);
}

function appDataRoots() {
  const roots = [];
  const env = process.env;
  if (env.APPDATA) {
    roots.push(join(env.APPDATA, '墨构 INKFRAME'), join(env.APPDATA, 'inkframe'), join(env.APPDATA, 'Electron'));
  }
  if (process.platform === 'darwin') {
    const support = join(homedir(), 'Library', 'Application Support');
    roots.push(join(support, '墨构 INKFRAME'), join(support, 'inkframe'), join(support, 'Electron'));
  }
  if (process.platform === 'linux') {
    roots.push(join(homedir(), '.config', '墨构 INKFRAME'), join(homedir(), '.config', 'inkframe'), join(homedir(), '.config', 'Electron'), join(homedir(), '.local', 'share', 'inkframe'));
  }
  return [...new Set(roots)];
}

/** 开发模式（electron 直接跑 main.js）会落在 Electron 用户目录，配置可能还写在同级的旧目录里 */
function siblingDirs(configDir) {
  const base = dirname(configDir);
  if (!appDataRoots().some((root) => resolve(dirname(root)) === resolve(base))) return [];
  return ['inkframe', '墨构 INKFRAME', 'Electron']
    .map((name) => join(base, name))
    .filter((dir) => resolve(dir) !== resolve(configDir));
}

function searchDirs(configDir) {
  return [...new Set([configDir, join(configDir, 'data'), ...siblingDirs(configDir)])];
}

function configCandidates() {
  const out = [];
  if (process.env.INKFRAME_CONFIG_DIR) out.push({ dir: expand(process.env.INKFRAME_CONFIG_DIR), reason: 'INKFRAME_CONFIG_DIR' });
  if (process.env.INKFRAME_DATA_DIR) {
    const data = expand(process.env.INKFRAME_DATA_DIR);
    out.push({ dir: basename(data) === 'data' ? dirname(data) : data, reason: 'INKFRAME_DATA_DIR' });
  }
  for (const root of appDataRoots()) {
    let data = null;
    try {
      const chosen = JSON.parse(readFileSync(join(root, 'workspace.json'), 'utf8')).dataDir;
      if (chosen) data = chosen;
    } catch {
      // 没切换过工作区
    }
    if (data) out.push({ dir: basename(data) === 'data' ? dirname(data) : data, reason: 'workspace.json' });
    out.push({ dir: root, reason: '默认用户数据目录' });
  }
  return out;
}

function fileTime(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

function inspectDir(dir) {
  const data = join(dir, 'data');
  const db = existsSync(join(data, 'inkframe.db')) ? join(data, 'inkframe.db') : join(dir, 'inkframe.db');
  return {
    dir,
    exists: existsSync(dir),
    hasModels: existsSync(join(dir, 'models.json')),
    hasPresets: existsSync(join(dir, 'presets.json')),
    hasKeys: existsSync(join(dir, 'dev-keys.json')),
    hasDb: existsSync(db),
    modified: Math.max(fileTime(join(dir, 'models.json')), fileTime(join(dir, 'presets.json')), fileTime(join(dir, 'dev-keys.json')), fileTime(db)),
  };
}

function resolveConfigDir(required = true) {
  const candidates = configCandidates().map((item) => ({ ...inspectDir(item.dir), reason: item.reason }));
  const override = candidates.find((item) => item.reason === 'INKFRAME_CONFIG_DIR');
  if (override) return { configDir: override.dir, candidates };

  const configured = candidates.filter((item) => item.hasModels || item.hasPresets || item.hasKeys || item.hasDb);
  if (configured.length > 0) {
    configured.sort((a, b) => b.modified - a.modified);
    return { configDir: configured[0].dir, candidates };
  }
  if (!required) return { configDir: null, candidates };
  const existing = candidates.find((item) => item.exists);
  return { configDir: (existing ?? candidates[0]).dir, candidates };
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function readKeys(configDir) {
  const keys = {};
  for (const dir of searchDirs(configDir)) {
    const dev = readJson(join(dir, 'dev-keys.json'));
    if (dev && typeof dev === 'object') Object.assign(keys, dev);
    const models = readJson(join(dir, 'models.json'));
    if (models && typeof models === 'object' && models.keys && typeof models.keys === 'object') Object.assign(keys, models.keys);
  }
  return keys;
}

function readModelsFile(configDir) {
  const file = join(configDir, 'models.json');
  const raw = readJson(file);
  if (Array.isArray(raw)) return { presets: raw, keys: {}, default: null };
  if (raw && typeof raw === 'object') {
    return {
      presets: Array.isArray(raw.presets) ? raw.presets : [],
      keys: raw.keys && typeof raw.keys === 'object' ? raw.keys : {},
      default: typeof raw.default === 'string' ? raw.default : null,
    };
  }
  return { presets: [], keys: {}, default: null };
}

function writeModelsFile(configDir, config) {
  mkdirSync(configDir, { recursive: true });
  const file = join(configDir, 'models.json');
  const payload = { presets: config.presets, keys: config.keys, ...(config.default ? { default: config.default } : {}) };
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows 上忽略
  }
  return file;
}

function readLegacyPresets(configDir) {
  const presets = [];
  for (const dir of searchDirs(configDir)) {
    const raw = readJson(join(dir, 'presets.json'));
    const list = Array.isArray(raw) ? raw : raw && Array.isArray(raw.presets) ? raw.presets : null;
    if (list) presets.push(...list);
  }
  return presets;
}

function catalogPreset(key) {
  return CATALOG.find((preset) => preset.key === key) ?? null;
}

function keyFor(config, preset) {
  return config.keys[preset.key] ?? config.keys[preset.label.toLowerCase()] ?? null;
}

function mask(key) {
  return key.length <= 8 ? '••••' : `${key.slice(0, 3)}…${key.slice(-4)}`;
}

function modelsUrl(preset) {
  const root = preset.baseUrl.replace(/\/+$/, '');
  if (preset.protocol === 'anthropic-chat') {
    return /\/v\d+[a-z0-9]*$/i.test(root) ? `${root}/models` : `${root}/v1/models`;
  }
  const opencode = /^(https:\/\/opencode\.ai\/inference)\/(go\/)?openai\/v1$/.exec(root);
  if (opencode) return `${opencode[1]}/${opencode[2] ?? ''}v1/models`;
  return `${root}/models`;
}

const NOISE = /(embed|whisper|tts|dall-e|image|audio|realtime|transcri|moderat|rerank|voice|video|ocr|seedream|seedance|seed3d|sora|veo|jimeng|kling|speech|music|hailuo|suno|flux|sdxl|midjourney|ideogram|pika|runway)/i;
const TOOL = /(^|[-/])(search|fetch)([-/]|$)/i;

function noiseModel(id) {
  return NOISE.test(id) || TOOL.test(id) || id.includes(':batch');
}

async function fetchWithRetry(url, headers, attempts = 2) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      lastError = error;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  throw lastError;
}

async function fetchModels(preset, key) {
  const url = modelsUrl(preset);
  const baseHeaders = preset.protocol === 'anthropic-chat'
    ? { 'x-api-key': key, 'anthropic-version': '2023-06-01' }
    : { Authorization: `Bearer ${key}` };
  const headers = { ...baseHeaders, ...presetHeaders(preset.headers), Accept: 'application/json' };
  const response = await fetchWithRetry(url, headers);
  if (response.status === 401 || response.status === 403) {
    throw new Error('密钥被拒绝（401/403）：检查 API Key 是否有效、是否有该供应商的权限');
  }
  if (response.status === 404) return { supported: false, models: [] };
  if (!response.ok) throw new Error(`拉取模型列表失败：HTTP ${response.status}`);
  const body = await response.json();
  const entries = Array.isArray(body?.data) ? body.data : [];
  const consoleList = url === 'https://opencode.ai/inference/v1/models';
  const models = [];
  const seen = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== 'string' || seen.has(entry.id)) continue;
    if (noiseModel(entry.id)) continue;
    if (typeof entry.type === 'string' && entry.type !== 'chat') continue;
    if (consoleList && entry.id.endsWith('-free')) continue;
    seen.add(entry.id);
    const context = typeof entry.context_length === 'number'
      ? entry.context_length
      : typeof entry.max_input_tokens === 'number'
        ? entry.max_input_tokens
        : typeof entry.limit?.context === 'number'
          ? entry.limit.context
          : null;
    models.push({
      id: entry.id,
      displayName: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : entry.id,
      contextWindow: context,
    });
  }
  return { supported: true, models };
}

function parseModelSpecs(value) {
  return String(value)
    .split(';')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      const [id, displayName, context] = item.split(',').map((part) => part.trim());
      return { id, displayName: displayName || id, contextWindow: context && /^\d+$/.test(context) ? Number(context) : null };
    });
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

function presetHeaders(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const headers = {};
  for (const [name, headerValue] of Object.entries(value)) {
    if (typeof headerValue === 'string') headers[name] = headerValue;
  }
  return headers;
}

function parseHeaderSpecs(value) {
  const headers = {};
  for (const part of String(value).split(';')) {
    const item = part.trim();
    if (!item) continue;
    const eq = item.indexOf('=');
    if (eq <= 0) throw new Error(`请求头格式应为 名称=值：${item}`);
    const name = item.slice(0, eq).trim();
    const headerValue = item.slice(eq + 1).trim();
    if (!HEADER_NAME.test(name)) throw new Error(`请求头名称不合法：${name}`);
    if (/[\r\n]/.test(headerValue)) throw new Error(`请求头内容不能包含换行：${name}`);
    headers[name] = headerValue;
  }
  return headers;
}

async function commandDetect() {
  const { configDir, candidates } = resolveConfigDir(false);
  if (args.json) {
    console.log(JSON.stringify({ configDir, candidates }, null, 2));
    return;
  }
  console.log(configDir ? `配置文件目录：${configDir}` : '没有找到已有的墨构数据目录，可以用 --dir 指定。');
  for (const item of candidates) {
    const marks = [item.hasModels ? 'models.json' : '', item.hasKeys ? 'dev-keys.json' : '', item.hasDb ? 'inkframe.db' : '', item.exists ? '' : '不存在']
      .filter(Boolean)
      .join(', ');
    console.log(`  ${item.dir}${marks ? `  [${marks}]` : ''}`);
  }
}

function commandList() {
  for (const preset of CATALOG) {
    console.log(`${preset.key}\t${preset.label}\t${preset.protocol}\t${preset.baseUrl}\t${preset.models.length} 个模型`);
  }
}

function targetConfigDir() {
  if (args.dir) return expand(args.dir);
  const { configDir } = resolveConfigDir(true);
  return configDir;
}

async function commandApply() {
  const configDir = targetConfigDir();
  if (!configDir) throw new Error('找不到配置目录，用 --dir 指定');
  const presetKey = args.preset;
  if (!presetKey) throw new Error('缺少 --preset（先用 list 看可用预设；自定义用 --base-url）');

  const base = catalogPreset(presetKey) ?? null;
  const config = readModelsFile(configDir);
  const fallback = args['base-url']
    ? {
        key: presetKey,
        label: args.label ?? presetKey,
        protocol: args.protocol ?? 'openai-chat',
        baseUrl: args['base-url'],
        models: [],
      }
    : null;
  const existing = config.presets.find((item) => item.key === presetKey) ?? readLegacyPresets(configDir).find((item) => item.key === presetKey) ?? base ?? fallback;
  if (!existing) throw new Error(`没有这个预设：${presetKey}（自定义来源请同时给 --base-url）`);
  const headers = args.headers !== undefined ? parseHeaderSpecs(args.headers) : presetHeaders(existing.headers);

  const preset = {
    key: presetKey,
    label: args.label ?? existing.label,
    protocol: args.protocol ?? existing.protocol,
    baseUrl: args['base-url'] ?? existing.baseUrl,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    models: args.models ? parseModelSpecs(args.models) : existing.models,
  };
  if (!/^https?:\/\//.test(preset.baseUrl)) throw new Error(`地址不像 http(s) URL：${preset.baseUrl}`);

  const key = args.key ?? keyFor({ ...config, keys: { ...readKeys(configDir), ...config.keys } }, preset);
  if (!key) throw new Error('缺少 --key（也可以在 models.json / dev-keys.json 里先写好密钥）');
  config.keys[preset.key] = key;

  let verified = null;
  if (args['no-verify'] !== true) {
    try {
      const result = await fetchModels(preset, key);
      if (result.supported && result.models.length > 0) {
        verified = result.models;
        preset.models = result.models;
        console.log(`已按 ${modelsUrl(preset)} 校验，供应商返回 ${result.models.length} 个可用模型。`);
      } else {
        console.log(`${modelsUrl(preset)} 不提供模型列表，保留预设里的模型。`);
      }
    } catch (error) {
      throw new Error(`校验失败：${error.message}（确认地址和密钥，或加 --no-verify 先写配置）`);
    }
  }

  const chosen = args.model ?? preset.models[0]?.id ?? null;
  if (chosen && !preset.models.some((model) => model.id === chosen)) {
    preset.models.unshift({ id: chosen, displayName: chosen, contextWindow: null });
    console.log(`供应商列表里没有 ${chosen}，仍按指定模型写入。`);
  }

  config.presets = [...config.presets.filter((item) => item.key !== preset.key), preset];
  if (chosen) config.default = `${preset.key}/${chosen}`;
  const file = writeModelsFile(configDir, config);

  console.log(`已写入：${file}`);
  console.log(`供应商：${preset.label}（${preset.key}）· ${preset.protocol} · ${preset.baseUrl}`);
  if (preset.headers) console.log(`请求头：${Object.keys(preset.headers).join(', ')}（只显示名称）`);
  console.log(`密钥：${mask(key)}（不写入日志和仓库）`);
  console.log(`默认模型：${config.default ?? '（未设置）'}`);
  if (chosen && !verified) console.log(`模型清单：${preset.models.length} 个，起点 ${preset.models[0].id}`);
  console.log('打开墨构的「设置 · 模型来源」或重启应用后，会自动导入为来源；默认模型已写好。');
}

async function commandVerify() {
  const configDir = targetConfigDir();
  const config = readModelsFile(configDir);
  const key = args.preset;
  if (!key) throw new Error('缺少 --preset');
  const preset = config.presets.find((item) => item.key === key) ?? readLegacyPresets(configDir).find((item) => item.key === key) ?? catalogPreset(key);
  if (!preset) throw new Error(`没有这个预设：${key}`);
  const apiKey = args.key ?? config.keys[key] ?? readKeys(configDir)[key] ?? readKeys(configDir)[preset.label.toLowerCase()];
  if (!apiKey) throw new Error(`没有 ${key} 的密钥，用 --key 提供`);

  const result = await fetchModels(preset, apiKey);
  if (!result.supported) {
    console.log(`${modelsUrl(preset)} 不提供模型列表（HTTP 404）；这个供应商只能手填模型或在应用里测试连接。`);
    return;
  }
  for (const model of result.models) {
    console.log(`${model.id}\t${model.contextWindow ?? '?'}\t${model.displayName}`);
  }
  if (args.write) {
    preset.models = result.models;
    config.presets = [...config.presets.filter((item) => item.key !== preset.key), preset];
    if (!config.default || !String(config.default).startsWith(`${preset.key}/`)) {
      if (preset.models[0]) config.default = `${preset.key}/${preset.models[0].id}`;
    }
    const file = writeModelsFile(configDir, config);
    console.log(`已更新 ${file}（${result.models.length} 个模型）`);
  }
}

function commandUse() {
  const configDir = targetConfigDir();
  const config = readModelsFile(configDir);
  const key = args.preset;
  const model = args.model;
  if (!key || !model) throw new Error('用法：use --preset <key> --model <id>');
  const preset = config.presets.find((item) => item.key === key) ?? readLegacyPresets(configDir).find((item) => item.key === key) ?? catalogPreset(key);
  if (!preset) throw new Error(`没有这个预设：${key}`);
  if (!preset.models.some((item) => item.id === model)) {
    console.log(`提示：${key} 的清单里没有 ${model}，仍会写入默认模型。`);
  }
  config.default = `${key}/${model}`;
  const file = writeModelsFile(configDir, config);
  console.log(`默认模型已设为 ${config.default}`);
  console.log(`已写入：${file}（打开设置页或重启应用生效）`);
}

function removeFromLegacy(configDir, key, label) {
  const names = new Set([key, ...(label ? [label.toLowerCase()] : [])]);
  for (const dir of searchDirs(configDir)) {
    const presetsFile = join(dir, 'presets.json');
    const raw = readJson(presetsFile);
    if (Array.isArray(raw)) {
      const next = raw.filter((item) => item?.key !== key);
      if (next.length !== raw.length) writeFileSync(presetsFile, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
    } else if (raw && Array.isArray(raw.presets)) {
      const next = raw.presets.filter((item) => item?.key !== key);
      if (next.length !== raw.presets.length) writeFileSync(presetsFile, `${JSON.stringify({ ...raw, presets: next }, null, 2)}\n`, 'utf8');
    }
    const devFile = join(dir, 'dev-keys.json');
    const dev = readJson(devFile);
    if (dev && typeof dev === 'object' && !Array.isArray(dev)) {
      let changed = false;
      for (const name of names) {
        if (name in dev) {
          delete dev[name];
          changed = true;
        }
      }
      if (changed) writeFileSync(devFile, `${JSON.stringify(dev, null, 2)}\n`, 'utf8');
    }
  }
}

function commandRemove() {
  const configDir = targetConfigDir();
  const config = readModelsFile(configDir);
  const key = args.preset;
  if (!key) throw new Error('缺少 --preset');
  const preset = config.presets.find((item) => item.key === key) ?? readLegacyPresets(configDir).find((item) => item.key === key) ?? null;
  const before = config.presets.length;
  config.presets = config.presets.filter((item) => item.key !== key);
  delete config.keys[key];
  if (config.default?.startsWith(`${key}/`)) config.default = null;
  const file = writeModelsFile(configDir, config);
  removeFromLegacy(configDir, key, preset?.label ?? null);
  console.log(`${before === config.presets.length ? '预设不在 models.json 里' : '已删除预设'}：${file}`);
  console.log('同时清理了旧 presets.json / dev-keys.json 里的同名配置。');
}

function help() {
  console.log(`用法：node inkframe-models.mjs <命令> [选项]

命令：
  detect  [--json]                         探测墨构的数据目录与配置文件
  list                                     列出内置供应商预设
  apply   --preset <key> [--key <key>]     校验并写入 models.json，可选 --model、--base-url、--protocol、--models、--headers、--dir、--no-verify
  verify  --preset <key> [--key <key>]     只校验并打印供应商返回的模型；--write 回填到 models.json
  use     --preset <key> --model <id>      只切换默认模型
  remove  --preset <key>                   从 models.json 删除预设与密钥

示例：
  node inkframe-models.mjs apply --preset moonshot --key sk-xxx --model kimi-k3.1-pro
  node inkframe-models.mjs apply --preset opencode-go --key oc-xxx --headers "x-opencode-session=稳定会话ID;user-agent=inkframe/0.1.0"
  node inkframe-models.mjs verify --preset deepseek --write
  node inkframe-models.mjs apply --preset custom --key sk-xxx --base-url https://gateway.example.com/v1 --models gpt-6.2-astra`);
}

try {
  if (command === 'detect') await commandDetect();
  else if (command === 'list') commandList();
  else if (command === 'apply') await commandApply();
  else if (command === 'verify') await commandVerify();
  else if (command === 'use') commandUse();
  else if (command === 'remove') commandRemove();
  else help();
} catch (error) {
  console.error(`错误：${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
