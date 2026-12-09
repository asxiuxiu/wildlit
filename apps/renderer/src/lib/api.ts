import type {
  BlockText,
  BookSummary,
  ChapterDraft,
  ChapterRow,
  InspectResponse,
  ModelRef,
  ProviderPreset,
  ReadPosition,
  RunBudget,
  RunScope,
  RunStatus,
  SearchHit,
  Settings,
  SettingsPatch,
  SourceSummary,
  SourceTestResponse,
} from '@inkframe/shared';

export interface Handshake {
  port: number;
  token: string;
  platform?: string;
}

export interface ApiErrorShape {
  code: string;
  message: string;
  detail?: unknown;
}

export class ApiError extends Error {
  readonly code: string;
  readonly detail?: unknown;

  constructor(code: string, message: string, detail?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.detail = detail;
  }
}

function resolveHandshake(): Handshake {
  const bridge = window.inkframe;
  if (bridge?.port && bridge?.token) {
    return { port: bridge.port, token: bridge.token, platform: bridge.platform };
  }
  const params = new URLSearchParams(window.location.search);
  const port = Number(params.get('port'));
  const token = params.get('token');
  if (Number.isFinite(port) && port > 0 && token) {
    return { port, token };
  }
  const stored = window.localStorage.getItem('inkframe:handshake');
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as Handshake;
      if (parsed.port && parsed.token) return parsed;
    } catch {
      // ignore
    }
  }
  throw new ApiError('NO_HANDSHAKE', '没有拿到本地服务地址，请重启应用');
}

let handshake: Handshake | null = null;

export function getHandshake(): Handshake {
  if (!handshake) handshake = resolveHandshake();
  return handshake;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const { port, token } = getHandshake();
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${port}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Inkframe-Token': token,
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    throw new ApiError('SERVICE_DOWN', '本地服务已停止，请点击重启');
  }

  if (!response.ok) {
    let body: { error?: ApiErrorShape } | undefined;
    try {
      body = (await response.json()) as { error?: ApiErrorShape };
    } catch {
      body = undefined;
    }
    const error = body?.error;
    throw new ApiError(
      error?.code ?? 'INTERNAL',
      error?.message ?? `请求失败（HTTP ${response.status}）`,
      error?.detail,
    );
  }

  if (response.status === 204) return null as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

export const api = {
  health: () => request<{ ok: boolean; version: string }>('/v1/health'),

  inspect: (path: string, charset: 'auto' | string) =>
    request<InspectResponse>('/v1/books/inspect', {
      method: 'POST',
      body: JSON.stringify({ path, charset }),
    }),

  inspectBlocks: (token: string, from: number, to: number, limit = 200) =>
    request<{ blocks: BlockText[] }>(
      `/v1/inspect/${encodeURIComponent(token)}/blocks?from=${from}&to=${to}&limit=${limit}`,
    ),

  commit: (token: string, chapters: Array<Pick<ChapterDraft, 'ordinal' | 'title' | 'startBlock' | 'endBlock'>>) =>
    request<{ bookId: string; chapterCount: number; elapsedMs: number }>('/v1/books/commit', {
      method: 'POST',
      body: JSON.stringify({ token, chapters }),
    }),

  listBooks: () => request<BookSummary[]>('/v1/books'),

  listChapters: (bookId: string) =>
    request<ChapterRow[]>(`/v1/books/${encodeURIComponent(bookId)}/chapters`),

  getBlocks: (bookId: string, from: number, to: number, limit = 500) =>
    request<BlockText[]>(
      `/v1/books/${encodeURIComponent(bookId)}/blocks?from=${from}&to=${to}&limit=${limit}`,
    ),

  reslice: (
    bookId: string,
    chapters: Array<Pick<ChapterDraft, 'ordinal' | 'title' | 'startBlock' | 'endBlock'>>,
    reason: 'split' | 'merge' | 'rename' | 'manual',
  ) =>
    request<{ ok: boolean; chapterCount: number }>(
      `/v1/books/${encodeURIComponent(bookId)}/reslice`,
      { method: 'POST', body: JSON.stringify({ chapters, reason }) },
    ),

  removeBook: (bookId: string) =>
    request<{ ok: boolean }>(`/v1/books/${encodeURIComponent(bookId)}`, { method: 'DELETE' }),

  getPosition: (bookId: string) =>
    request<ReadPosition | null>(`/v1/books/${encodeURIComponent(bookId)}/read-position`),

  putPosition: (
    bookId: string,
    position: { chapterOrdinal: number; blockId: number; offsetInBlock: number },
  ) =>
    request<{ ok: boolean }>(`/v1/books/${encodeURIComponent(bookId)}/read-position`, {
      method: 'PUT',
      body: JSON.stringify(position),
    }),

  getSettings: () => request<Settings>('/v1/settings'),

  putSettings: (patch: SettingsPatch) =>
    request<Settings>('/v1/settings', { method: 'PUT', body: JSON.stringify(patch) }),

  search: (bookId: string, query: string, limit = 20) =>
    request<SearchHit[]>(
      `/v1/books/${encodeURIComponent(bookId)}/search?q=${encodeURIComponent(query)}&limit=${limit}`,
    ),

  listPresets: () => request<ProviderPreset[]>('/v1/providers/presets'),

  listSources: () => request<SourceSummary[]>('/v1/sources'),

  createSource: (input: { name: string; protocol: string; baseUrl: string; apiKey: string; models: SourceSummary['models'] }) =>
    request<{ id: string }>('/v1/sources', { method: 'POST', body: JSON.stringify(input) }),

  patchSource: (id: string, patch: { name?: string; baseUrl?: string; apiKey?: string; models?: SourceSummary['models'] }) =>
    request<SourceSummary>(`/v1/sources/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),

  deleteSource: (id: string) =>
    request<{ ok: boolean }>(`/v1/sources/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  testSource: (id: string) =>
    request<SourceTestResponse>(`/v1/sources/${encodeURIComponent(id)}/test`, { method: 'POST' }),

  getDefaultModel: () => request<ModelRef | null>('/v1/settings/default-model'),

  putDefaultModel: (ref: ModelRef | null) =>
    request<ModelRef | null>('/v1/settings/default-model', { method: 'PUT', body: JSON.stringify(ref) }),

  listLens: () =>
    request<Array<{ id: string; key: string; version: number; name: string; builtin: boolean; spec: unknown }>>('/v1/lens'),

  getLens: (key: string, version: number) =>
    request<{ id: string; key: string; version: number; name: string; builtin: boolean; spec: unknown } | null>(
      `/v1/lens/${encodeURIComponent(key)}/${version}`,
    ),

  seedBuiltinLens: () =>
    request<{ seeded: boolean; message?: string }>('/v1/lens/seed-builtins', { method: 'POST' }),

  createRun: (input: { bookId: string; lensKey: string; lensVersion: number; scope: RunScope; model: ModelRef; budget?: RunBudget }) =>
    request<{ runId: string; status: RunStatus }>('/v1/runs', { method: 'POST', body: JSON.stringify(input) }),

  getRun: (runId: string) =>
    request<{
      id: string;
      bookId: string;
      lensId: string;
      lensVersion: number;
      scope: RunScope;
      modelRef: ModelRef;
      status: RunStatus;
      paused: boolean;
      stopReason: string | null;
      tokenIn: number;
      tokenOut: number;
      startedAt: string | null;
      endedAt: string | null;
      error: string | null;
      scopeRequest: { reason: string; chapters: number[]; addedChars: number } | null;
      nodes: Array<{
        id: string;
        type: string;
        title: string;
        summary: string;
        attrs: Record<string, unknown>;
        status: string;
        incomplete: boolean;
        createdAt: string;
      }>;
      edges: Array<{
        id: string;
        fromNode: string;
        toNode: string;
        type: string;
        note: string;
        createdAt: string;
      }>;
      toolCalls: Array<{
        id: string;
        seq: number;
        tool: string;
        args: unknown;
        result: unknown;
        ok: boolean;
        error: string | null;
        durationMs: number | null;
        at: string;
      }>;
    }>(`/v1/runs/${encodeURIComponent(runId)}`),

  pauseRun: (runId: string) =>
    request<{ ok: boolean }>(`/v1/runs/${encodeURIComponent(runId)}/pause`, { method: 'POST' }),

  resumeRun: (runId: string) =>
    request<{ ok: boolean }>(`/v1/runs/${encodeURIComponent(runId)}/resume`, { method: 'POST' }),

  cancelRun: (runId: string) =>
    request<{ ok: boolean }>(`/v1/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }),

  decideRunScope: (runId: string, approved: boolean) =>
    request<{ ok: boolean }>(`/v1/runs/${encodeURIComponent(runId)}/scope-decision`, { method: 'POST', body: JSON.stringify({ approved }) }),

  listBookRuns: (bookId: string) =>
    request<Array<{ id: string; lensId: string; lensVersion: number; status: RunStatus; startedAt: string | null; endedAt: string | null }>>(
      `/v1/books/${encodeURIComponent(bookId)}/runs`,
    ),
};

export async function pickFile(): Promise<string | null> {
  const bridge = window.inkframe;
  if (bridge?.pickFile) return bridge.pickFile();
  return null;
}

export function onCoreStatus(listener: (state: 'up' | 'down') => void): () => void {
  const bridge = window.inkframe;
  if (!bridge?.onCoreStatus) return () => undefined;
  return bridge.onCoreStatus(listener);
}

export async function restartCore(): Promise<void> {
  await window.inkframe?.restartCore?.();
}
