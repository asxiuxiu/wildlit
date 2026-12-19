import type { GenerateMedia, MediaAsset, MediaProfile, SaveMediaProfile } from '@inkframe/shared';
import type { TopicDirectory, TopicDirectoryQuery, TopicExcerptQuery, TopicExcerpts, TopicReminder } from '@inkframe/shared';
import type { RecallHistory, RecallHistoryQuery } from '@inkframe/shared';
import type { SaveLens, InspectReferences, StudioReference, Topic, TopicAction, TopicMemory, TopicPersonas, TopicPreview, TopicRequest, TopicSource, TopicStart } from '@inkframe/shared';
import type {
  Reflection, ReflectionInput, ReflectionDetail, Material, MaterialKind, PassageInput, PassageLocation, Dialogue, DialogueInput,
  BackupSummary,
  CreateBackupResponse,
  DiagnosticsSummary,
  ExportFormat,
  ExportResult,
  ImportResult,
  MaintenanceResult,
  RecordsResponse,
  RestoreReport,
  WorkspaceStatus,
  CreateMethodRequest,
  Method,
  MethodDetail,
  MethodDraft,
  MethodFields,
  MethodSourcePreview,
  MethodSourceRef,
  AddEdgeRequest,
  AddEvidenceRequest,
  Conclusion,
  CreateConclusionRequest,
  DiscussEvent,
  DiscussRequest,
  GraphNode,
  LensTypesResponse,
  NodeRevision,
  PatchConclusionRequest,
  PatchNodeRequest,
  RecheckRequest,
  RelocateResponse,
  ReviewStatsResponse,
  ThreadMessage,
  ThreadSummary,
  BlockText,
  BookIndex,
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
  DeleteRunResponse,
  SearchHit,
  Settings,
  SettingsPatch,
  SourceCreate,
  ModelTrialRequest,
  ModelTrialResponse,
  SourceSummary,
  SourceTestResponse,
  ViewState,
  ViewStateResponse,
  SyncBook,
  SyncDevice,
  SyncLogEntry,
  SyncPassphraseResponse,
  SyncRecoveryCodeResponse,
  SyncRepoList,
  SyncResolveRequest,
  SyncSelectRepoResponse,
  SyncSettingsPatch,
  SyncStatus,
  SyncUnlockRequest,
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

async function requestResponse(path: string, init?: RequestInit): Promise<Response> {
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
    init?.signal?.throwIfAborted();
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

  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  if (response.status === 204) return null as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** 重新检查运行的目标节点 */
export interface RunTarget {
  nodeId: string;
  runId: string;
  title: string;
  type: string;
}

const node = (id: string): string => `/v1/nodes/${encodeURIComponent(id)}`;
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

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

  bookIndex: (id: string) => request<BookIndex>('/v1/books/' + encodeURIComponent(id) + '/index'),
  listBooks: () => request<BookSummary[]>('/v1/books'),
  getBookOutline: (id: string) => request<import('@inkframe/shared').BookOutline>(`/v1/books/${encodeURIComponent(id)}/outline`),
  startBookOutline: (id: string) => request(`/v1/books/${encodeURIComponent(id)}/outline`, { method: 'POST' }),
  stopBookOutline: (id: string) => request(`/v1/books/${encodeURIComponent(id)}/outline/stop`, { method: 'POST' }),
  getOutlineStage: (id: string, from: number, to: number) => request<{ analysis: import('@inkframe/shared').OutlineStage; stale: boolean } | null>(`/v1/books/${encodeURIComponent(id)}/outline/stage?from=${from}&to=${to}`),
  analyzeOutlineStage: (id: string, from: number, to: number) => request(`/v1/books/${encodeURIComponent(id)}/outline/stage`, { method: 'POST', body: JSON.stringify({ from, to }) }),
  createWorld: (input: import('@inkframe/shared').CreateWorld) => request<Topic>('/v1/worlds', json('POST', input)),
  topicExcerpts: (query:TopicExcerptQuery, signal?:AbortSignal) =>
    request<TopicExcerpts>('/v1/topic-excerpts',{ ...json('POST',query), signal }),
  topic: (id:string, signal?:AbortSignal) => request<Topic>('/v1/topics/' + id,{signal}),
  topicDirectory: (query:TopicDirectoryQuery, signal?:AbortSignal) =>
    request<TopicDirectory>('/v1/topic-directory',{ ...json('POST',query), signal }),
  topicRecallHistory: (query:RecallHistoryQuery, signal?:AbortSignal) =>
    request<RecallHistory>('/v1/topic-recall-history',{ ...json('POST',query), signal }),
  topicRecallCount: (id:string) => request<number>('/v1/topic-memory/count/' + id),
  topicReminders: () => request<TopicReminder[]>('/v1/topic-reminders'),
  startTurn: (input: TopicStart) => request<Topic>('/v1/topics', json('POST', input)),
  previewTurn: (input: TopicStart) => request<TopicPreview>('/v1/topics/preview', json('POST', input)),
  resolveTopicSources: (sources: TopicSource[]) => request<Array<TopicSource | null>>('/v1/topics/resolve', json('POST', sources)),
  changeTopic: (topic: Topic, action: TopicAction) => request<Topic>('/v1/topics/' + topic.id, json('PUT', { revision: topic.revision, action })),
  topicPersonas: () => request<TopicPersonas>('/v1/topic-personas'),
  saveTopicPersonas: (data: TopicPersonas) => request<TopicPersonas>('/v1/topic-personas',json('PUT',data)),
  runTopic: (id: string, input: TopicRequest, signal: AbortSignal) => request<Topic>('/v1/topics/' + id + '/model', { ...json('POST', input), signal }),
  deleteTopic: (topic: Topic, purge: boolean) => request<{ ok: true }>('/v1/topics/' + topic.id + '?revision=' + topic.revision + '&purge=' + (purge ? 'yes' : 'no'), { method: 'DELETE' }),
  inspectReferences: (id: string, input: InspectReferences, signal: AbortSignal) =>
    request<{ answer:string }>('/v1/topics/' + id + '/references/inspect', { ...json('POST', input),signal }),
  studioReferences: (id: string) => request<StudioReference[]>('/v1/topics/' + id + '/references'),
  saveStudioReference: (id: string, item: StudioReference) => request<StudioReference>('/v1/topics/' + id + '/references', json('PUT', item)),
  deleteStudioReference: (id: string, item: StudioReference) =>
    request<{ ok: true }>(`/v1/topics/${id}/references/${item.id}?revision=${item.revision}`, { method:'DELETE' }),
  mediaProfiles: () => request<MediaProfile[]>('/v1/media-profiles'),
  saveMediaProfile: (input: SaveMediaProfile) => request<MediaProfile>('/v1/media-profiles', json('PUT', input)),
  deleteMediaProfile: (profile: MediaProfile) =>
    request<{ ok:true }>(`/v1/media-profiles/${profile.id}?revision=${profile.revision}`, { method:'DELETE' }),
  mediaAssets: (topicId: string) => request<MediaAsset[]>(`/v1/topics/${topicId}/media`),
  generateMedia: (topicId: string, input: GenerateMedia, signal: AbortSignal) =>
    request<MediaAsset>(`/v1/topics/${topicId}/media`, { ...json('POST', input), signal }),
  mediaBlob: async (topicId: string, assetId: string, signal?: AbortSignal) =>
    (await requestResponse(`/v1/topics/${topicId}/media/${assetId}`, { signal })).blob(),
  deleteMediaAsset: (topicId: string, assetId: string) =>
    request<{ ok:true }>(`/v1/topics/${topicId}/media/${assetId}`, { method:'DELETE' }),
  topicMemory: () => request<TopicMemory>('/v1/topic-memory'),
  saveTopicMemory: (memory: TopicMemory) => request<TopicMemory>('/v1/topic-memory', json('PUT', memory)),
  listReflections: (limit?: number) => request<Reflection[]>('/v1/reflections' + (limit ? '?limit=' + limit : '')),
  reflection: (id: string) => request<ReflectionDetail>('/v1/reflections/' + encodeURIComponent(id)),
  saveReflection: (content: ReflectionInput, base?: Reflection) => base
    ? request<Reflection>('/v1/reflections/' + encodeURIComponent(base.id), json('PUT', { content, revision: base.revision }))
    : request<Reflection>('/v1/reflections', json('POST', content)),
  deleteReflection: (note: Reflection) => request<{ ok: true }>(`/v1/reflections/${encodeURIComponent(note.id)}?revision=${note.revision}`, { method: 'DELETE' }),
  discussReflection: (id: string, input: DialogueInput, signal: AbortSignal) => request<Dialogue>('/v1/reflections/' + encodeURIComponent(id) + '/discuss', { ...json('POST', input), signal }),
  materials: (q: string, kind?: MaterialKind) => request<Material[]>('/v1/materials?' + new URLSearchParams({ q, ...(kind ? { kind } : {}) })),
  material: (kind: MaterialKind, id: string) => request<Material>('/v1/materials/' + kind + '/' + encodeURIComponent(id)),
  resolveMaterials: (items: Material[]) => request<Array<Material | null>>('/v1/materials/resolve', json('POST', items)),
  passage: (input: PassageInput, saved?: Material) => request<PassageLocation>('/v1/materials/passage', json('POST', { ...saved, ...input })),
  listPlans: () => request<import('@inkframe/shared').PlanListItem[]>('/v1/plans'),
  getPlan: (id: string, revision?: number) => request<import('@inkframe/shared').Plan>(`/v1/plans/${encodeURIComponent(id)}${revision ? `?revision=${revision}` : ''}`),
  createPlan: (content: import('@inkframe/shared').PlanContent) => request<import('@inkframe/shared').Plan>('/v1/plans', { method: 'POST', body: JSON.stringify(content) }),
  savePlan: (id: string, revision: number, content: import('@inkframe/shared').PlanContent) => request<import('@inkframe/shared').Plan>(`/v1/plans/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ revision, content }) }),
  checkPlan: (id: string, input: import('@inkframe/shared').PlanCheck) =>
    request<{ sentence: number; prompt: number }>(`/v1/plans/${encodeURIComponent(id)}/advice`, json('POST', input)),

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

  /** everywhere：已同步的书同时从其他设备删除 */
  removeBook: (bookId: string, everywhere = false) =>
    request<{ ok: boolean }>(`/v1/books/${encodeURIComponent(bookId)}${everywhere ? '?everywhere=1' : ''}`, { method: 'DELETE' }),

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
  trialModel: (input: ModelTrialRequest, signal: AbortSignal) =>
    request<ModelTrialResponse>('/v1/model-trials', { ...json('POST', input), signal }),

  createSource: (input: SourceCreate) =>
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

  saveLens: (input: SaveLens) => request<{ key:string; version:number }>('/v1/lens/custom', json('POST',input)),
  seedBuiltinLens: () =>
    request<{ seeded: boolean; message?: string }>('/v1/lens/seed-builtins', { method: 'POST' }),

  createRun: (input: { bookId: string; lensKey: string; lensVersion: number; scope: RunScope; model: ModelRef; depth?: RunDepth; budget?: RunBudget; question?: string }) =>
    request<{ runId: string; status: RunStatus }>('/v1/runs', { method: 'POST', body: JSON.stringify(input) }),

  deleteRun: (runId: string) =>
    request<DeleteRunResponse>(`/v1/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' }),

  getRun: (runId: string) =>
    request<{
      id: string;
      bookId: string;
      lensId: string;
      lensVersion: number;
      scope: RunScope;
      modelRef: ModelRef;
      depth: RunDepth;
      question: string | null;
      target: RunTarget | null;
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
    request<Array<{ id: string; lensId: string; lensVersion: number; scope: RunScope; depth: RunDepth; question: string | null; target: RunTarget | null; status: RunStatus; startedAt: string | null; endedAt: string | null }>>(
      `/v1/books/${encodeURIComponent(bookId)}/runs`,
    ),

  getLensTypes: (key: string, version: number) =>
    request<LensTypesResponse>(`/v1/lens/${encodeURIComponent(key)}/${version}/types`),

  getReviewStats: (key: string, version: number, filter: { depth?: RunDepth; modelId?: string } = {}) => {
    const params = new URLSearchParams();
    if (filter.depth) params.set('depth', filter.depth);
    if (filter.modelId) params.set('modelId', filter.modelId);
    const query = params.toString();
    return request<ReviewStatsResponse>(`/v1/lens/${encodeURIComponent(key)}/${version}/review-stats${query ? `?${query}` : ''}`);
  },

  patchNode: (id: string, patch: PatchNodeRequest, updatedAt: string) =>
    request<{ node: GraphNode }>(node(id), { ...json('PATCH', patch), headers: { 'If-Unmodified-Since': updatedAt } }),

  listRevisions: (id: string) => request<NodeRevision[]>(`${node(id)}/revisions`),

  revert: (id: string, revisionId: string) => request<{ node: GraphNode }>(`${node(id)}/revert`, json('POST', { revisionId })),

  addEvidence: (id: string, input: AddEvidenceRequest) => request<{ evidenceId: string; node: GraphNode }>(`${node(id)}/evidence`, json('POST', input)),

  removeEvidence: (id: string, evidenceId: string, reason?: string) =>
    request<{ node: GraphNode }>(`${node(id)}/evidence/${encodeURIComponent(evidenceId)}`, json('DELETE', reason ? { reason } : {})),

  restoreEvidence: (id: string, evidenceId: string) =>
    request<{ node: GraphNode }>(`${node(id)}/evidence/${encodeURIComponent(evidenceId)}/restore`, json('POST')),

  relocateEvidence: (evidenceId: string) => request<RelocateResponse>(`/v1/evidence/${encodeURIComponent(evidenceId)}/relocate`, json('POST')),

  addEdge: (id: string, input: AddEdgeRequest) => request<{ node: GraphNode }>(`${node(id)}/edges`, json('POST', input)),

  removeEdge: (id: string, edgeId: string) => request<{ node: GraphNode }>(`${node(id)}/edges/${encodeURIComponent(edgeId)}`, json('DELETE')),

  ackFresh: (id: string) => request<{ ok: boolean; node: GraphNode }>(`${node(id)}/ack-fresh`, json('POST')),

  recheck: (id: string, input: RecheckRequest) => request<{ runId: string }>(`${node(id)}/recheck`, json('POST', input)),

  ensureThread: (nodeId: string) => request<ThreadSummary>('/v1/threads', json('POST', { targetKind: 'node', targetId: nodeId })),

  listThreads: (nodeId: string) => request<ThreadSummary[]>(`/v1/threads?targetKind=node&targetId=${encodeURIComponent(nodeId)}`),

  listMessages: (threadId: string) => request<ThreadMessage[]>(`/v1/threads/${encodeURIComponent(threadId)}/messages`),

  listConclusions: (nodeId: string) => request<Conclusion[]>(`${node(nodeId)}/conclusions`),

  createConclusion: (threadId: string, input: CreateConclusionRequest) =>
    request<{ conclusionId: string; conclusion: Conclusion }>(`/v1/threads/${encodeURIComponent(threadId)}/conclusions`, json('POST', input)),

  patchConclusion: (id: string, patch: PatchConclusionRequest) => request<Conclusion>(`/v1/conclusions/${encodeURIComponent(id)}`, json('PATCH', patch)),

  deleteConclusion: (id: string) => request<{ ok: boolean; promoted: string | null }>(`/v1/conclusions/${encodeURIComponent(id)}`, json('DELETE')),

  listMethods: (filter: { q?: string; sourceKind?: string; bookId?: string } = {}) => {
    const params = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''));
    const query = params.toString();
    return request<Method[]>(`/v1/methods${query ? `?${query}` : ''}`);
  },

  getMethod: (id: string) => request<MethodDetail>(`/v1/methods/${encodeURIComponent(id)}`),

  methodSourcePreview: (source: MethodSourceRef) => request<MethodSourcePreview>(`/v1/methods/source-preview?kind=${source.kind}${source.id ? `&id=${encodeURIComponent(source.id)}` : ''}`),

  linkedMethods: (kind: string, refId: string) => request<Method[]>(`/v1/methods/linked?kind=${kind}&refId=${encodeURIComponent(refId)}`),

  createMethod: (input: CreateMethodRequest) => request<MethodDetail>('/v1/methods', json('POST', input)),

  updateMethod: (id: string, input: MethodFields) => request<MethodDetail>(`/v1/methods/${encodeURIComponent(id)}`, json('PUT', input)),

  deleteMethod: (id: string) => request<{ ok: true }>(`/v1/methods/${encodeURIComponent(id)}`, json('DELETE')),

  addMethodLink: (id: string, kind: 'conclusion' | 'exercise' | 'node', refId: string) => request<MethodDetail>(`/v1/methods/${encodeURIComponent(id)}/links`, json('POST', { kind, refId })),

  removeMethodLink: (id: string, kind: string, refId: string) => request<MethodDetail>(`/v1/methods/${encodeURIComponent(id)}/links/${kind}/${encodeURIComponent(refId)}`, json('DELETE')),

  suggestMethod: (source: MethodSourceRef) => request<{ draftId: string }>('/v1/methods/suggest', json('POST', { source })),

  listMethodDrafts: (filter: { sourceKind?: string; sourceId?: string } = {}) => {
    const params = new URLSearchParams(Object.entries(filter).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    const query = params.toString();
    return request<MethodDraft[]>(`/v1/method-drafts${query ? `?${query}` : ''}`);
  },

  dismissMethodDraft: (id: string) => request<{ ok: true }>(`/v1/method-drafts/${encodeURIComponent(id)}`, json('DELETE')),

  workspaceStatus: () => request<WorkspaceStatus>('/v1/workspace'),

  syncStatus: () => request<SyncStatus>('/v1/sync'),
  syncSettings: (patch: SyncSettingsPatch) => request<SyncStatus>('/v1/sync/settings', json('PUT', patch)),
  syncStartDeviceAuth: () => request<SyncStatus>('/v1/sync/auth/device', json('POST')),
  syncCancelAuth: () => request<SyncStatus>('/v1/sync/auth/cancel', json('POST')),
  syncUseToken: (token: string) => request<SyncStatus>('/v1/sync/auth/token', json('POST', { token })),
  syncRepos: () => request<SyncRepoList>('/v1/sync/repos'),
  syncCreateRepo: (name: string) => request<SyncSelectRepoResponse>('/v1/sync/repos', json('POST', { name })),
  syncBackToRepos: () => request<SyncStatus>('/v1/sync/repo/back', json('POST')),
  syncSelectRepo: (fullName: string) => request<SyncSelectRepoResponse>('/v1/sync/repo', json('POST', { fullName })),
  syncSetup: (passphrase: string) => request<SyncRecoveryCodeResponse>('/v1/sync/setup', json('POST', { passphrase })),
  syncUnlock: (input: SyncUnlockRequest) => request<SyncStatus>('/v1/sync/unlock', json('POST', input)),
  syncNow: () => request<SyncLogEntry>('/v1/sync/now', json('POST')),
  syncBooks: () => request<SyncBook[]>('/v1/sync/books'),
  syncDownloadBook: (key: string) => request<SyncLogEntry>(`/v1/sync/books/${encodeURIComponent(key)}/download`, json('POST')),
  syncResolveBook: (key: string, keep: SyncResolveRequest['keep']) => request<SyncLogEntry>(`/v1/sync/books/${encodeURIComponent(key)}/resolve`, json('POST', { keep })),
  syncDeleteRemoteBook: (key: string) => request<SyncLogEntry>(`/v1/sync/books/${encodeURIComponent(key)}`, json('DELETE')),
  syncDevices: () => request<SyncDevice[]>('/v1/sync/devices'),
  syncRemoveDevice: (id: string) => request<{ ok: true }>(`/v1/sync/devices/${encodeURIComponent(id)}`, json('DELETE')),
  syncLog: () => request<SyncLogEntry[]>('/v1/sync/log'),
  syncChangePassphrase: (passphrase: string, rotate: boolean) => request<SyncPassphraseResponse>('/v1/sync/passphrase', json('POST', { passphrase, rotate })),
  syncRegenerateRecovery: () => request<SyncRecoveryCodeResponse>('/v1/sync/recovery-code', json('POST')),
  syncDisconnect: () => request<SyncStatus>('/v1/sync/disconnect', json('POST')),
  syncResetRemote: (confirm: string, passphrase: string) => request<SyncRecoveryCodeResponse>('/v1/sync/reset-remote', json('POST', { confirm, passphrase })),

  createBackup: () => request<CreateBackupResponse>('/v1/backup', json('POST')),

  listBackups: () => request<BackupSummary[]>('/v1/backups'),

  restoreBackup: (backup: string, targetDir?: string) => request<RestoreReport>('/v1/restore', json('POST', { backup, ...(targetDir ? { targetDir } : {}) })),

  exportWorkspace: (format: ExportFormat, bookId?: string) => request<ExportResult>('/v1/export', json('POST', { format, ...(bookId ? { bookId } : {}) })),

  importWorkspace: (path: string) => request<ImportResult>('/v1/import', json('POST', { path })),

  diagnostics: () => request<DiagnosticsSummary>('/v1/diagnostics'),

  setDiagnostics: (enabled: boolean) => request<DiagnosticsSummary>('/v1/diagnostics', json('PUT', { enabled })),

  exportDiagnostics: () => request<{ name: string; path: string; count: number }>('/v1/diagnostics/export', json('POST')),

  clearCache: () => request<MaintenanceResult>('/v1/maintenance/clear-cache', json('POST')),

  reindex: () => request<MaintenanceResult>('/v1/maintenance/reindex', json('POST')),

  records: () => request<RecordsResponse>('/v1/records'),
};

/**
 * 节点讨论（SSE over POST）。abort 即停止生成：服务端保留已输出部分并标「未完成」。
 * 返回的 Promise 在流结束（或被中止）时完成。
 */
export async function streamDiscussion(nodeId: string, body: DiscussRequest, onEvent: (event: DiscussEvent) => void, signal: AbortSignal): Promise<void> {
  const { port, token } = getHandshake();
  let response: Response;
  try {
    response = await fetch(`http://127.0.0.1:${port}${node(nodeId)}/discuss`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Inkframe-Token': token },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    if (signal.aborted) return;
    throw new ApiError('SERVICE_DOWN', '本地服务已停止，请点击重启');
  }
  if (!response.ok || !response.body) {
    let detail: { error?: ApiErrorShape } | undefined;
    try { detail = (await response.json()) as { error?: ApiErrorShape }; } catch { detail = undefined; }
    throw new ApiError(detail?.error?.code ?? 'INTERNAL', detail?.error?.message ?? `请求失败（HTTP ${response.status}）`);
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      for (let index = buffer.indexOf('\n\n'); index !== -1; index = buffer.indexOf('\n\n')) {
        const data = buffer.slice(0, index).split('\n').find((line) => line.startsWith('data: '));
        buffer = buffer.slice(index + 2);
        if (data) onEvent(JSON.parse(data.slice(6)) as DiscussEvent);
      }
    }
  } catch (error) {
    if (signal.aborted) return;
    throw error instanceof ApiError ? error : new ApiError('NETWORK', '讨论连接中断，已输出的部分会保留');
  }
}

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

/** 在文件夹中显示：只在桌面应用里可用 */
export async function showItem(path: string): Promise<boolean> {
  return (await window.inkframe?.showItem?.(path)) ?? false;
}

export async function switchWorkspace(dir: string): Promise<{ ok: boolean; message?: string }> {
  return (await window.inkframe?.switchWorkspace?.(dir)) ?? { ok: false, message: '只能在桌面应用里切换工作区' };
}

/** 在系统浏览器里打开 GitHub 页面：桌面应用只放行 https://github.com/ 开头的地址 */
export async function openExternal(url: string): Promise<boolean> {
  if (window.inkframe?.openExternal) return window.inkframe.openExternal(url);
  return window.open(url, '_blank', 'noopener') !== null;
}

export async function pickBackup(): Promise<string | null> {
  return (await window.inkframe?.pickBackup?.()) ?? null;
}

export async function pickImport(): Promise<string | null> {
  return (await window.inkframe?.pickImport?.()) ?? null;
}

export async function restartCore(): Promise<void> {
  await window.inkframe?.restartCore?.();
}
