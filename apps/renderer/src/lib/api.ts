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
  RunDepth,
  RunEvent,
  RunGraphResponse,
  RunScope,
  RunStatus,
  SearchHit,
  Settings,
  SettingsPatch,
  SourceSummary,
  SourceTestResponse,
  ViewState,
  ViewStateResponse,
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

  createRun: (input: { bookId: string; lensKey: string; lensVersion: number; scope: RunScope; model: ModelRef; depth?: RunDepth; budget?: RunBudget }) =>
    request<{ runId: string; status: RunStatus }>('/v1/runs', { method: 'POST', body: JSON.stringify(input) }),

  getRun: (runId: string) =>
    request<{
      id: string;
      bookId: string;
      lensId: string;
      lensVersion: number;
      scope: RunScope;
      modelRef: ModelRef;
      depth: RunDepth;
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

  getRunGraph: (runId: string) =>
    request<RunGraphResponse>(`/v1/runs/${encodeURIComponent(runId)}/graph`),

  getViewState: (key: string) =>
    request<ViewStateResponse | null>(`/v1/view-state/${encodeURIComponent(key)}`),

  putViewState: (key: string, state: ViewState) =>
    request<{ ok: boolean; updatedAt: string }>(`/v1/view-state/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify(state) }),

  listBookRuns: (bookId: string) =>
    request<Array<{ id: string; lensId: string; lensVersion: number; depth: RunDepth; status: RunStatus; startedAt: string | null; endedAt: string | null }>>(
      `/v1/books/${encodeURIComponent(bookId)}/runs`,
    ),
};

/**
 * 订阅运行事件（SSE）。EventSource 不能带 token 头，所以用 fetch 读流。
 * 断线后带 after=<最后 seq> 重连，事件不重不漏；收到 run.end 后结束。
 */
export function streamRunEvents(
  runId: string,
  onEvent: (event: RunEvent) => void,
  options: { after?: number; onEnd?: () => void } = {},
): () => void {
  const controller = new AbortController();
  let last = options.after ?? 0;
  let ended = false;
  let retry = 0;
  const finish = (): void => {
    if (ended) return;
    ended = true;
    options.onEnd?.();
  };
  const connect = async (): Promise<void> => {
    const { port, token } = getHandshake();
    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/runs/${encodeURIComponent(runId)}/events?after=${last}`, {
        headers: { 'X-Inkframe-Token': token },
        signal: controller.signal,
      });
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      retry = 0;
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let index = buffer.indexOf('\n\n');
        while (index !== -1) {
          const chunk = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          const data = chunk.split('\n').find((line) => line.startsWith('data: '));
          if (data) {
            const event = JSON.parse(data.slice(6)) as RunEvent;
            if (event.seq > last) {
              last = event.seq;
              onEvent(event);
              if (event.t === 'run.end') ended = true;
            }
          }
          index = buffer.indexOf('\n\n');
        }
      }
      // 服务端在运行结束后主动关闭
      finish();
    } catch {
      if (controller.signal.aborted || ended) return;
      retry += 1;
      window.setTimeout(() => { if (!controller.signal.aborted) void connect(); }, Math.min(5000, 400 * retry));
    }
  };
  void connect();
  return () => controller.abort();
}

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
