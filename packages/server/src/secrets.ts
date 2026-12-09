import { randomInt } from 'node:crypto';

export interface SecretEncryptResult {
  maskedKey: string;
}

export interface SecretHasResult {
  maskedKey: string | null;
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
    const response = await call('encrypt', sourceId, apiKey);
    if (!response.available) throw new Error('SECRET_UNAVAILABLE');
    if (!response.ok) throw new Error(response.error ?? 'encrypt failed');
    return { maskedKey: response.maskedKey ?? '' };
  },
  async decryptApiKey(sourceId) {
    const response = await call('decrypt', sourceId);
    if (!response.available) throw new Error('SECRET_UNAVAILABLE');
    if (!response.ok) throw new Error(response.error ?? 'decrypt failed');
    return response.plaintext ?? '';
  },
  async hasApiKey(sourceId) {
    const response = await call('has', sourceId);
    if (!response.available) throw new Error('SECRET_UNAVAILABLE');
    if (!response.ok) throw new Error(response.error ?? 'has failed');
    return { maskedKey: response.maskedKey ?? null };
  },
  async deleteApiKey(sourceId) {
    const response = await call('delete', sourceId);
    if (!response.available) return;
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
export const decryptApiKey: SecretsBackend['decryptApiKey'] = (sourceId) =>
  requireBackend().decryptApiKey(sourceId);
export const hasApiKey: SecretsBackend['hasApiKey'] = async (sourceId) => {
  if (!backend) return { maskedKey: null };
  return backend.hasApiKey(sourceId);
};
export const deleteApiKey: SecretsBackend['deleteApiKey'] = async (sourceId) => {
  if (!backend) return;
  return backend.deleteApiKey(sourceId);
};
