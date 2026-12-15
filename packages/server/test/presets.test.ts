import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openStore } from '@inkframe/db';
import type { ProviderPreset } from '@inkframe/shared';
import { BUILTIN_PRESETS } from '../src/builtinPresets';
import { devKeyForSource, ensureDevSources } from '../src/devSources';
import { configDirFor, configDirsFor, readAllPresets, readLocalModelConfig } from '../src/presets';
import { chatUrl } from '../src/providers/chat';
import { modelsUrlFor } from '../src/providers/modelList';

const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  delete process.env.INKFRAME_CONFIG_DIR;
});

const samplegw: ProviderPreset = {
  key: 'samplegw',
  label: 'SampleGW',
  protocol: 'openai-chat',
  baseUrl: 'https://gateway.example.com/v1',
  models: [{ id: 'deepseek-v4.1-flash', displayName: 'DeepSeek v4.1 Flash', contextWindow: 1048576 }],
};

function workspace(prefix: string): { root: string; dataDir: string } {
  const root = mkdtempSync(join(tmpdir(), `inkframe-${prefix}-`));
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return { root, dataDir };
}

describe('本机模型配置', () => {
  it('dataDir 是 userData/data 时配置目录用 userData，兼容旧 data 目录', () => {
    const { root, dataDir } = workspace('config');
    expect(configDirFor(dataDir)).toBe(root);
    process.env.INKFRAME_CONFIG_DIR = join(root, 'custom');
    expect(configDirFor(dataDir)).toBe(join(root, 'custom'));

    writeFileSync(join(dataDir, 'presets.json'), JSON.stringify([samplegw]));
    const config = readLocalModelConfig(dataDir);
    expect(config.presets.map((preset) => preset.key)).toEqual(['samplegw']);
    expect(configDirFor(dataDir)).not.toBe(dataDir);
  });

  it('Electron 开发模式的 userData 会读同级的旧配置目录', () => {
    if (process.platform !== 'win32' || !process.env.APPDATA) return;
    const dirs = configDirsFor(join(process.env.APPDATA, 'Electron', 'data'));
    expect(dirs).toContain(join(process.env.APPDATA, 'inkframe'));
  });

  it('models.json 覆盖 presets.json，密钥可以写在 models.json 里', () => {
    const { root, dataDir } = workspace('merge');
    writeFileSync(join(dataDir, 'presets.json'), JSON.stringify([{ ...samplegw, baseUrl: 'https://old.example.com/v1' }]));
    writeFileSync(join(dataDir, 'dev-keys.json'), JSON.stringify({ samplegw: 'sk-legacy' }));
    writeFileSync(join(root, 'presets.json'), JSON.stringify([{ ...samplegw, baseUrl: 'https://older.example.com/v1' }]));
    writeFileSync(join(root, 'dev-keys.json'), JSON.stringify({ samplegw: 'sk-older' }));
    writeFileSync(join(root, 'models.json'), JSON.stringify({
      presets: [samplegw],
      keys: { samplegw: 'sk-models' },
      default: 'samplegw/deepseek-v4.1-flash',
    }));

    const config = readLocalModelConfig(dataDir);
    expect(config.presets[0]?.baseUrl).toBe(samplegw.baseUrl);
    expect(config.keys.samplegw).toBe('sk-models');
    expect(config.default).toBe('samplegw/deepseek-v4.1-flash');
    expect(readAllPresets(dataDir)[0]?.key).toBe('samplegw');
  });

  it('有密钥的预设自动导入为来源并设默认模型，配置改了下次启动同步', () => {
    const { root, dataDir } = workspace('import');
    writeFileSync(join(root, 'models.json'), JSON.stringify({ presets: [samplegw], keys: { samplegw: 'sk-test-key' } }));
    const repos = openStore(join(dataDir, 'inkframe.db'));
    cleanups.push(() => repos.db.close());

    const first = ensureDevSources(repos, dataDir);
    expect(first.imported).toEqual(['dev:samplegw']);
    expect(first.defaultModel).toEqual({ sourceId: 'dev:samplegw', modelId: 'deepseek-v4.1-flash' });
    const row = repos.sources.get('dev:samplegw');
    expect(row?.baseUrl).toBe(samplegw.baseUrl);
    expect(row?.models).toEqual(samplegw.models);
    expect(JSON.parse(repos.settings.getAll()['defaultModelRef']!)).toEqual({ sourceId: 'dev:samplegw', modelId: 'deepseek-v4.1-flash' });
    expect(devKeyForSource(dataDir, row!)).toBe('sk-test-key');

    const next: ProviderPreset = {
      ...samplegw,
      protocol: 'anthropic-chat',
      baseUrl: 'https://gateway.example.com',
      models: [{ id: 'deepseek-v4.1-flash', displayName: 'DeepSeek v4.1 Flash', contextWindow: 1048576 }],
    };
    writeFileSync(join(root, 'models.json'), JSON.stringify({ presets: [next], keys: { samplegw: 'sk-test-key' } }));
    const second = ensureDevSources(repos, dataDir);
    expect(second.imported).toEqual(['dev:samplegw']);
    expect(repos.sources.get('dev:samplegw')?.protocol).toBe('anthropic-chat');
    expect(repos.sources.get('dev:samplegw')?.baseUrl).toBe('https://gateway.example.com');
  });

  it('用户删掉的配置来源不会被立刻建回来，改了密钥才重新导入', () => {
    const { root, dataDir } = workspace('delete');
    writeFileSync(join(root, 'models.json'), JSON.stringify({ presets: [samplegw], keys: { samplegw: 'sk-test-key' } }));
    const repos = openStore(join(dataDir, 'inkframe.db'));
    cleanups.push(() => repos.db.close());

    expect(ensureDevSources(repos, dataDir).imported).toEqual(['dev:samplegw']);
    repos.sources.delete('dev:samplegw');
    const afterDelete = ensureDevSources(repos, dataDir);
    expect(afterDelete.imported).toEqual([]);
    expect(afterDelete.skipped).toEqual(['dev:samplegw']);
    expect(repos.sources.get('dev:samplegw')).toBeNull();
    expect(repos.settings.getAll()['defaultModelRef']).toBe('');

    writeFileSync(join(root, 'models.json'), JSON.stringify({ presets: [samplegw], keys: { samplegw: 'sk-new-key' } }));
    expect(ensureDevSources(repos, dataDir).imported).toEqual(['dev:samplegw']);
    expect(repos.sources.get('dev:samplegw')).not.toBeNull();
  });

  it('models.json 的自定义请求头随来源导入，并在配置变化时同步', () => {
    const { root, dataDir } = workspace('headers');
    const preset: ProviderPreset = {
      ...samplegw,
      key: 'header-provider',
      label: 'Header Provider',
      headers: { 'x-opencode-session': 'stable-session', 'user-agent': 'inkframe/0.1.0' },
    };
    const repos = openStore(join(dataDir, 'inkframe.db'));
    cleanups.push(() => repos.db.close());

    const write = (value: ProviderPreset) => writeFileSync(
      join(root, 'models.json'),
      JSON.stringify({ presets: [value], keys: { 'header-provider': 'sk-test-key' } }),
    );
    write(preset);
    ensureDevSources(repos, dataDir);
    expect(repos.sources.get('dev:header-provider')?.headers).toEqual({
      'x-opencode-session': 'stable-session',
      'user-agent': 'inkframe/0.1.0',
    });

    write({ ...preset, headers: { 'x-opencode-session': 'next-session' } });
    ensureDevSources(repos, dataDir);
    expect(repos.sources.get('dev:header-provider')?.headers).toEqual({ 'x-opencode-session': 'next-session' });
  });

  it('没有密钥时不导入，已有默认模型不被覆盖', () => {
    const { root, dataDir } = workspace('empty');
    writeFileSync(join(root, 'models.json'), JSON.stringify({ presets: [samplegw] }));
    const repos = openStore(join(dataDir, 'inkframe.db'));
    cleanups.push(() => repos.db.close());

    const result = ensureDevSources(repos, dataDir);
    expect(result.imported).toEqual([]);
    expect(repos.sources.get('dev:samplegw')).toBeNull();
    expect(repos.settings.getAll()['defaultModelRef']).toBeUndefined();
  });
});

describe('供应商地址拼接', () => {
  it('base 自带任意版本段时不再重复插 /v1', () => {
    expect(chatUrl('https://api.openai.com/v1', '/v1/chat/completions')).toBe('https://api.openai.com/v1/chat/completions');
    expect(chatUrl('https://open.bigmodel.cn/api/paas/v4', '/v1/chat/completions')).toBe('https://open.bigmodel.cn/api/paas/v4/chat/completions');
    expect(chatUrl('https://ark.cn-beijing.volces.com/api/v3', '/v1/chat/completions')).toBe('https://ark.cn-beijing.volces.com/api/v3/chat/completions');
    expect(chatUrl('https://qianfan.baidubce.com/v2', '/v1/chat/completions')).toBe('https://qianfan.baidubce.com/v2/chat/completions');
    expect(chatUrl('https://api.anthropic.com', '/v1/messages')).toBe('https://api.anthropic.com/v1/messages');
  });

  it('OpenCode 的对话前缀与模型列表地址分开', () => {
    expect(chatUrl('https://opencode.ai/inference/openai/v1', '/v1/chat/completions')).toBe('https://opencode.ai/inference/openai/v1/chat/completions');
    expect(modelsUrlFor('https://opencode.ai/inference/openai/v1')).toBe('https://opencode.ai/inference/v1/models');
    expect(chatUrl('https://opencode.ai/inference/go/openai/v1', '/v1/chat/completions')).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions');
    expect(modelsUrlFor('https://opencode.ai/inference/go/openai/v1')).toBe('https://opencode.ai/inference/go/v1/models');
  });
});

describe('内置预设与随包 skill 的目录一致', () => {
  it('skill 里的 presets.json 与 builtinPresets 相同', () => {
    const file = join(process.cwd(), 'skills', 'inkframe-model-config', 'presets.json');
    const raw = JSON.parse(readFileSync(file, 'utf8')) as ProviderPreset[];
    expect(raw).toEqual(BUILTIN_PRESETS);
  });
});
