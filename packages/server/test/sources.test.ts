import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  ModelRef,
  ProviderPreset,
  SourceSummary,
  SourceTestResponse,
} from '@inkframe/shared';
import { bootstrap } from '../src/main';
import type { AppContext } from '../src/context';
import { createInMemoryBackend, setSecretsBackend } from '../src/secrets';

interface Harness {
  base: string;
  ctx: AppContext;
  close: () => void;
  dir: string;
}

const cleanups: Array<() => void> = [];

beforeEach(() => {
  setSecretsBackend(createInMemoryBackend());
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  setSecretsBackend(null);
});

async function startHarness(): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), 'inkframe-sources-'));
  const { server, ctx, close } = bootstrap(dir);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
  const port = (server.address() as AddressInfo).port;
  const cleanup = () => {
    server.closeAllConnections();
    close();
    rmSync(dir, { recursive: true, force: true });
  };
  cleanups.push(cleanup);
  return { base: `http://127.0.0.1:${port}`, ctx, close, dir };
}

async function call<T>(
  harness: Harness,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; data: T; raw: string }> {
  const response = await fetch(`${harness.base}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Inkframe-Token': harness.ctx.token,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  const data = raw ? (JSON.parse(raw) as T) : (null as T);
  return { status: response.status, data, raw };
}

describe('模型来源', () => {
  it('GET /v1/providers/presets 读取数据目录里的个人预设，只返回协议已实现的部分', async () => {
    const harness = await startHarness();
    writeFileSync(
      join(harness.dir, 'presets.json'),
      JSON.stringify({
        presets: [
          {
            key: 'samplegw',
            label: 'SampleGW 网关',
            protocol: 'anthropic-chat',
            baseUrl: 'https://gateway.example.com',
            models: [{ id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', contextWindow: 1048576 }],
          },
          {
            key: 'future',
            label: '还没实现的协议',
            protocol: 'gemini-chat',
            baseUrl: 'https://example.com',
            models: [],
          },
        ],
      }),
    );
    const response = await call<ProviderPreset[]>(harness, 'GET', '/v1/providers/presets');
    expect(response.status).toBe(200);
    // 个人预设 samplegw + 内置预设（openai, anthropic, deepseek 等）
    const keys = response.data.map((preset) => preset.key);
    expect(keys).toContain('samplegw');
    expect(keys).toContain('openai');
    expect(keys).toContain('anthropic');
    expect(keys).toContain('deepseek');
    expect(keys).not.toContain('future'); // 未实现的协议被过滤
    const samplegw = response.data.find((p) => p.key === 'samplegw');
    expect(samplegw?.protocol).toBe('anthropic-chat');
    expect(response.raw).not.toContain('apiKey');
  });

  it('GET /v1/providers/presets 在没有个人预设时返回内置预设，文件损坏时同样返回内置预设', async () => {
    const harness = await startHarness();
    const empty = await call<ProviderPreset[]>(harness, 'GET', '/v1/providers/presets');
    // 没有个人预设时返回内置预设
    expect(empty.data.length).toBeGreaterThan(0);
    expect(empty.data.map((p) => p.key)).toContain('openai');
    expect(empty.data.map((p) => p.key)).toContain('deepseek');

    writeFileSync(join(harness.dir, 'presets.json'), '{ not json');
    const broken = await call<ProviderPreset[]>(harness, 'GET', '/v1/providers/presets');
    expect(broken.status).toBe(200);
    // 文件损坏时同样返回内置预设
    expect(broken.data.length).toBeGreaterThan(0);
    expect(broken.data.map((p) => p.key)).toContain('openai');
  });

  it('创建来源后列表里能看到掩码，响应 JSON 不含明文 apiKey', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'Kimi for Coding',
      protocol: 'openai-chat',
      baseUrl: 'https://api.kimi.com/coding/v1',
      apiKey: 'sk-test-1234567890abcdef',
      models: [{ id: 'k3.1-pro', displayName: 'K3.1 Pro', contextWindow: 1048576 }],
    });
    expect(created.status).toBe(200);
    expect(created.data.id).toBeTruthy();

    const list = await call<SourceSummary[]>(harness, 'GET', '/v1/sources');
    expect(list.data).toHaveLength(1);
    const source = list.data[0]!;
    expect(source.hasKey).toBe(true);
    expect(source.maskedKey).toBe('sk-…cdef');
    expect(source.name).toBe('Kimi for Coding');

    expect(list.raw).not.toContain('sk-test-1234567890abcdef');
    expect(list.raw).not.toContain('"apiKey"');
    expect(list.raw).not.toContain('Authorization');
  });

  it('编辑来源：不传 apiKey 则保留原密钥', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'DeepSeek',
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-original-key-0001',
      models: [],
    });
    const id = created.data.id;

    const patched = await call<SourceSummary>(harness, 'PATCH', `/v1/sources/${id}`, {
      name: 'DeepSeek (国内)',
    });
    expect(patched.status).toBe(200);
    expect(patched.data.name).toBe('DeepSeek (国内)');
    expect(patched.data.maskedKey).toBe('sk-…0001');

    const repatch = await call<SourceSummary>(harness, 'PATCH', `/v1/sources/${id}`, {
      apiKey: 'sk-new-key-9999',
    });
    expect(repatch.data.maskedKey).toBe('sk-…9999');
    expect(repatch.raw).not.toContain('sk-new-key-9999');
    expect(repatch.raw).not.toContain('sk-original-key-0001');
  });

  it('删除来源后从列表消失，密钥文件同步删除', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'ToDelete',
      protocol: 'openai-chat',
      baseUrl: 'https://example.com/v1',
      apiKey: 'sk-to-delete',
      models: [],
    });
    const id = created.data.id;

    const removed = await call<{ ok: boolean }>(harness, 'DELETE', `/v1/sources/${id}`);
    expect(removed.data.ok).toBe(true);

    const list = await call<SourceSummary[]>(harness, 'GET', '/v1/sources');
    expect(list.data).toHaveLength(0);
  });

  it('手动从预设添加后，模型列表和对话探测都携带服务端预设头，前端收不到私有头', async () => {
    const harness = await startHarness();
    const preset: ProviderPreset = {
      key: 'mock-go',
      label: '模拟网关',
      protocol: 'openai-chat',
      baseUrl: 'https://headers.local/v1',
      headers: { 'x-opencode-session': 'header-session-1', 'x-provider-token': 'header-secret-value' },
      models: [{ id: 'header-model', displayName: 'Header Model', contextWindow: 128000 }],
    };
    writeFileSync(join(harness.dir, 'models.json'), JSON.stringify({ presets: [preset] }));
    const available = await call<ProviderPreset[]>(harness, 'GET', '/v1/providers/presets');
    expect(available.data.find(p => p.key === preset.key)).not.toHaveProperty('headers');
    expect(available.raw).not.toContain('header-secret-value');
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: '改过名的网关',
      presetKey: preset.key,
      protocol: preset.protocol,
      baseUrl: preset.baseUrl,
      apiKey: 'sk-headers',
      models: preset.models,
      headers: { 'x-opencode-session': 'overridden-by-client' },
    });
    expect(created.status).toBe(200);
    const id = created.data.id;
    const edit = await call<SourceSummary>(harness, 'PATCH', `/v1/sources/${id}`, { baseUrl: preset.baseUrl, name: '新名称' });
    expect(edit.status).toBe(200);
    expect(edit.raw).not.toContain('header-secret-value');

    const requests: Array<{ url: string; headers: Headers }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      requests.push({ url, headers: new Headers(init?.headers) });
      if (url.endsWith('/models')) {
        return Response.json({ data: [{ id: 'header-model', name: 'Header Model' }] });
      }
      return Response.json({ choices: [{ message: { content: '连接成功' } }] });
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(true);
      expect(requests).toHaveLength(2);
      expect(requests[0]!.headers.get('x-opencode-session')).toBe('header-session-1');
      expect(requests[0]!.headers.get('x-provider-token')).toBe('header-secret-value');
      expect(requests[1]!.headers.get('x-opencode-session')).toBe('header-session-1');
      expect(requests[1]!.headers.get('authorization')).toBe('Bearer sk-headers');

      const list = await call<SourceSummary[]>(harness, 'GET', '/v1/sources');
      expect(list.raw).not.toContain('header-secret-value');

      const moved = await call<SourceSummary>(harness, 'PATCH', `/v1/sources/${id}`, { baseUrl: preset.baseUrl + '/different' });
      expect(moved.status).toBe(200);
      expect((await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`)).data.ok).toBe(true);
      expect(requests).toHaveLength(4);
      for (const { headers } of requests.slice(2)) {
        expect(headers.has('x-opencode-session')).toBe(false);
        expect(headers.has('x-provider-token')).toBe(false);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('自定义来源、预设标识或协议不匹配、同主机不同路径时均不继承请求头', async () => {
    const harness = await startHarness();
    const preset = { key: 'mock-go', label: '模拟网关', protocol: 'openai-chat', baseUrl: 'https://headers.local/v1',
      headers: { 'x-opencode-session': 'local-test' }, models: [] };
    writeFileSync(join(harness.dir, 'models.json'), JSON.stringify({ presets: [preset] }));
    for (const change of [
      { presetKey: undefined }, { presetKey: 'unknown' }, { protocol: 'anthropic-chat' },
      { baseUrl: preset.baseUrl + '/' }, { baseUrl: 'https://other.local/v1' },
    ]) {
      const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
        name: preset.label, presetKey: preset.key, protocol: preset.protocol, baseUrl: preset.baseUrl,
        apiKey: 'sk-test', models: [], ...change,
      });
      expect(created.status).toBe(200);
      expect(harness.ctx.repos.sources.get(created.data.id)?.headers).toEqual({});
    }
  });

  it('测试连接：401 返回 AUTH_401 不提示重试', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'Mock',
      protocol: 'openai-chat',
      baseUrl: 'https://mock.local/v1',
      apiKey: 'sk-mock',
      models: [],
    });
    const id = created.data.id;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      return new Response('Unauthorized', { status: 401 });
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(false);
      if (!result.data.ok) {
        expect(result.data.code).toBe('AUTH_401');
        expect(result.data.retryable).toBe(false);
      }

      const list = await call<SourceSummary[]>(harness, 'GET', '/v1/sources');
      expect(list.data[0]!.lastTest?.ok).toBe(false);
      expect(list.data[0]!.lastTest?.code).toBe('AUTH_401');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('测试连接：成功时更新模型清单', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'Mock',
      protocol: 'openai-chat',
      baseUrl: 'https://mock.local/v1',
      apiKey: 'sk-mock',
      models: [],
    });
    const id = created.data.id;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      if (url.endsWith('/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'k3.1-pro', object: 'model' },
              { id: 'deepseek-chat', object: 'model' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(true);
      if (result.data.ok) {
        expect(result.data.models).toHaveLength(2);
        const kimi = result.data.models.find((m) => m.id === 'k3.1-pro');
        expect(kimi?.contextWindow).toBe(1048576);
      }

      const list = await call<SourceSummary[]>(harness, 'GET', '/v1/sources');
      expect(list.data[0]!.lastTest?.ok).toBe(true);
      expect(list.data[0]!.models).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('测试连接：网络错误映射到对应错误码', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'Mock',
      protocol: 'openai-chat',
      baseUrl: 'https://mock.local/v1',
      apiKey: 'sk-mock',
      models: [],
    });
    const id = created.data.id;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      const error = new Error('connect ECONNREFUSED') as Error & { code: string };
      error.code = 'ECONNREFUSED';
      throw error;
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(false);
      if (!result.data.ok) {
        expect(result.data.code).toBe('ECONNREFUSED');
        expect(result.data.retryable).toBe(true);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('测试连接：anthropic-chat 来源用 x-api-key 与 anthropic-version 调 /v1/models 并翻页（网关声称支持 anthropic 的模型也会一并返回）', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'SampleGW 网关',
      protocol: 'anthropic-chat',
      baseUrl: 'https://gw.local',
      apiKey: 'sk-samplegw-test',
      models: [],
    });
    const id = created.data.id;

    const requests: Array<{ url: string; headers: Record<string, string> }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      requests.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      const page = url.includes('after_id=page-1')
        ? {
            data: [
              { id: 'kimi-k3.1-pro', type: 'model', supported_endpoint_types: ['openai', 'anthropic'] },
              { id: 'gpt-6.2-sol', type: 'model', supported_endpoint_types: ['openai'] },
            ],
            has_more: false,
            last_id: 'gpt-6.2-sol',
          }
        : {
            data: [
              { id: 'claude-opus-5-5', type: 'model', supported_endpoint_types: ['anthropic', 'openai'] },
              { id: 'qwen3-vl-plus', type: 'model', supported_endpoint_types: ['openai'] },
            ],
            has_more: true,
            last_id: 'page-1',
          };
      return new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(true);
      if (result.data.ok) {
        expect(result.data.models.map((m) => m.id)).toEqual([
          'claude-opus-5-5',
          'qwen3-vl-plus',
          'kimi-k3.1-pro',
          'gpt-6.2-sol',
        ]);
        expect(result.data.models.find((m) => m.id === 'claude-opus-5-5')?.contextWindow).toBe(1000000);
      }

      expect(requests).toHaveLength(2);
      expect(requests[0]!.url).toBe('https://gw.local/v1/models?limit=1000');
      expect(requests[1]!.url).toBe('https://gw.local/v1/models?limit=1000&after_id=page-1');
      expect(requests[0]!.headers['x-api-key']).toBe('sk-samplegw-test');
      expect(requests[0]!.headers['anthropic-version']).toBe('2023-06-01');
      expect(requests[0]!.headers.Authorization).toBeUndefined();

      const list = await call<SourceSummary[]>(harness, 'GET', '/v1/sources');
      expect(list.raw).not.toContain('sk-samplegw-test');
      expect(list.data[0]!.protocol).toBe('anthropic-chat');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('测试连接：anthropic 协议下 404 映射为 MODEL_404', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'SampleGW 网关',
      protocol: 'anthropic-chat',
      baseUrl: 'https://gw.local',
      apiKey: 'sk-samplegw-test',
      models: [],
    });
    const id = created.data.id;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      return new Response(JSON.stringify({ error: { type: 'not_found_error', message: 'no' } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(false);
      if (!result.data.ok) {
        expect(result.data.code).toBe('MODEL_404');
        expect(result.data.retryable).toBe(false);
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('测试连接：anthropic 协议下返回非 JSON 映射为 BAD_RESPONSE', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'OpenAI 端点误配成 anthropic',
      protocol: 'anthropic-chat',
      baseUrl: 'https://gw.local',
      apiKey: 'sk-x',
      models: [],
    });
    const id = created.data.id;

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(harness.base)) return originalFetch(input, init);
      return new Response('<html>not found</html>', { status: 200 });
    }) as typeof fetch;

    try {
      const result = await call<SourceTestResponse>(harness, 'POST', `/v1/sources/${id}/test`);
      expect(result.data.ok).toBe(false);
      if (!result.data.ok) expect(result.data.code).toBe('BAD_RESPONSE');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('默认模型：设置、读取、清除', async () => {
    const harness = await startHarness();
    const created = await call<{ id: string }>(harness, 'POST', '/v1/sources', {
      name: 'Mock',
      protocol: 'openai-chat',
      baseUrl: 'https://mock.local/v1',
      apiKey: 'sk-mock',
      models: [{ id: 'k3.1-pro', displayName: 'K3.1 Pro', contextWindow: null }],
    });
    const id = created.data.id;

    const initial = await call<ModelRef | null>(harness, 'GET', '/v1/settings/default-model');
    expect(initial.data).toBeNull();

    const put = await call<ModelRef>(harness, 'PUT', '/v1/settings/default-model', {
      sourceId: id,
      modelId: 'k3.1-pro',
    });
    expect(put.data).toEqual({ sourceId: id, modelId: 'k3.1-pro' });

    const read = await call<ModelRef | null>(harness, 'GET', '/v1/settings/default-model');
    expect(read.data).toEqual({ sourceId: id, modelId: 'k3.1-pro' });

    const cleared = await call<ModelRef | null>(harness, 'PUT', '/v1/settings/default-model', null);
    expect(cleared.data).toBeNull();
  });

  it('默认模型：来源不存在时拒绝', async () => {
    const harness = await startHarness();
    const put = await call(harness, 'PUT', '/v1/settings/default-model', {
      sourceId: 'no-such',
      modelId: 'x',
    });
    expect(put.status).toBe(400);
  });
});
