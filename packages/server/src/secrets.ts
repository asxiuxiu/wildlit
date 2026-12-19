import { randomInt } from 'node:crypto';

export interface SecretEncryptResult {
  maskedKey: string;
}

export interface SecretHasResult {
  maskedKey: string | null;
  /** 密文在但解不开：要重新填写 */
  unreadable?: boolean;
}

interface PendingEntry {
  resolve: (value: SecretResponse) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface SecretResponse {
  kind: 'secret';
  id: number;
  ok: boolean;
  available: boolean;
  maskedKey?: string | null;
  plaintext?: string;
  unreadable?: boolean;
  error?: string;
}

export interface SecretsBackend {
  encryptApiKey(sourceId: string, apiKey: string): Promise<SecretEncryptResult>;
  decryptApiKey(sourceId: string): Promise<string>;
  hasApiKey(sourceId: string): Promise<SecretHasResult>;
  deleteApiKey(sourceId: string): Promise<void>;
}

const pending = new Map<number, PendingEntry>();
let installed = false;

function maskKey(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length <= 8) return '••••';
  return `${trimmed.slice(0, 3)}…${trimmed.slice(-4)}`;
}

function ensureListener(): void {
  if (installed) return;
  if (typeof process.send !== 'function') return;
  installed = true;
  process.on('message', (message) => {
    const response = message as SecretResponse;
    if (response?.kind !== 'secret') return;
    const entry = pending.get(response.id);
    if (!entry) return;
    pending.delete(response.id);
    clearTimeout(entry.timer);
    entry.resolve(response);
  });
}

export function isSecretIpcAvailable(): boolean {
  return typeof process.send === 'function';
}

function call(
  op: 'encrypt' | 'decrypt' | 'delete' | 'has',
  sourceId: string,
  plaintext?: string,
  timeoutMs = 5000,
): Promise<SecretResponse> {
  if (!isSecretIpcAvailable()) {
    return Promise.reject(new Error('secret IPC not available'));
  }
  ensureListener();
  const id = randomInt(1, 2 ** 31 - 1);
  return new Promise<SecretResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error('secret IPC timeout'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    process.send!({ kind: 'secret', id, op, sourceId, plaintext });
  });
}

const ipcBackend: SecretsBackend = {
  async encryptApiKey(sourceId, apiKey) {
    // 首次保存时要等系统主密钥落盘（见 apps/desktop/src/main.ts），最长约 20 秒
    const response = await call('encrypt', sourceId, apiKey, 25_000);
    if (!response.available) throw new Error('SECRET_UNAVAILABLE');
    if (!response.ok) throw new Error(response.error ?? 'encrypt failed');
    return { maskedKey: response.maskedKey ?? '' };
  },
  async decryptApiKey(sourceId) {
    const response = await call('decrypt', sourceId);
    if (!response.available) throw new Error('SECRET_UNAVAILABLE');
    // 解不开的原始报错（safeStorage 的英文）不往上传，统一成 SECRET_UNAVAILABLE，由调用方给中文提示
    if (!response.ok) throw new Error('SECRET_UNAVAILABLE');
    return response.plaintext ?? '';
  },
  async hasApiKey(sourceId) {
    const response = await call('has', sourceId);
    if (!response.available) throw new Error('SECRET_UNAVAILABLE');
    if (!response.ok) throw new Error(response.error ?? 'has failed');
    return { maskedKey: response.maskedKey ?? null, unreadable: response.unreadable === true };
  },
  async deleteApiKey(sourceId) {
    const response = await call('delete', sourceId);
    // 删除密文不需要解密能力。只在桌面明确确认删除或文件已不存在时视为成功。
    if (!response.ok && !response.available) throw new Error('SECRET_UNAVAILABLE');
    if (!response.ok) throw new Error(response.error ?? 'delete failed');
  },
};

export function createInMemoryBackend(): SecretsBackend {
  const store = new Map<string, string>();
  return {
    async encryptApiKey(sourceId, apiKey) {
      store.set(sourceId, apiKey);
      return { maskedKey: maskKey(apiKey) };
    },
    async decryptApiKey(sourceId) {
      const value = store.get(sourceId);
      if (value === undefined) throw new Error('not found');
      return value;
    },
    async hasApiKey(sourceId) {
      const value = store.get(sourceId);
      return { maskedKey: value === undefined ? null : maskKey(value) };
    },
    async deleteApiKey(sourceId) {
      store.delete(sourceId);
    },
  };
}

let backend: SecretsBackend | null = isSecretIpcAvailable() ? ipcBackend : null;

/** 本机模型配置里的密钥：没有保存过安全存储密钥时兜底，改了配置文件下一次请求就生效 */
let devKeyResolver: ((sourceId: string) => string | undefined) | null = null;

export function setDevKeyResolver(resolver: ((sourceId: string) => string | undefined) | null): void {
  devKeyResolver = resolver;
}

export function setSecretsBackend(next: SecretsBackend | null): void {
  backend = next;
}

function requireBackend(): SecretsBackend {
  if (!backend) {
    throw new Error('SECRET_UNAVAILABLE');
  }
  return backend;
}

export const encryptApiKey: SecretsBackend['encryptApiKey'] = async (sourceId, apiKey) => {
  try {
    return await requireBackend().encryptApiKey(sourceId, apiKey);
  } catch (error) {
    if ((error as Error).message === 'SECRET_UNAVAILABLE') throw error;
    throw error;
  }
};
export const decryptApiKey: SecretsBackend['decryptApiKey'] = async (sourceId) => {
  let failure: unknown = null;
  if (backend) {
    try {
      const value = await backend.decryptApiKey(sourceId);
      if (value) return value;
    } catch (error) {
      failure = error;
    }
  }
  const fallback = devKeyResolver?.(sourceId);
  if (fallback) return fallback;
  if (failure) throw failure;
  return requireBackend().decryptApiKey(sourceId);
};
export const hasApiKey: SecretsBackend['hasApiKey'] = async (sourceId) => {
  const fallback = devKeyResolver?.(sourceId);
  const result = backend ? await backend.hasApiKey(sourceId) : { maskedKey: null };
  if (result.maskedKey || !fallback) return result;
  return { maskedKey: maskKey(fallback), unreadable: false };
};
export const deleteApiKey: SecretsBackend['deleteApiKey'] = async (sourceId) => {
  if (!backend) return;
  return backend.deleteApiKey(sourceId);
};

/** 需要重试删除的凭证不能将服务未连接误判为已删除。 */
export const deleteApiKeyConfirmed: SecretsBackend['deleteApiKey'] = async (sourceId) => {
  return requireBackend().deleteApiKey(sourceId);
};
