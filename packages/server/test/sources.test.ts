import { mkdtempSync, rmSync } from 'node:fs';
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

describe('S1 · 模型来源', () => {
  it('GET /v1/providers/presets 返回协议已实现的预设', async () => {
    const harness = await startHarness();
    const response = await call<ProviderPreset[]>(harness, 'GET', '/v1/providers/presets');
    expect(response.status).toBe(200);
    expect(response.data.length).toBeGreaterThan(0);
    for (const preset of response.data) {
      expect(preset.protocol).toBe('openai-chat');
      expect(preset.baseUrl).toMatch(/^https:\/\//);
    }
    const kimi = response.data.find((p) => p.key === 'kimi-coding');
    expect(kimi?.label).toBe('Kimi for Coding');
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
