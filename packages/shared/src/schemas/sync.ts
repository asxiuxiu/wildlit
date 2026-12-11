import { z } from 'zod';

/**
 * 多设备同步（docs/design/SYNC.md）：云端是用户自己的 GitHub 私有仓库，文件先压缩再加密。
 * 令牌与数据密钥只在系统安全存储里，任何接口都不返回它们。
 */

/** 云端文件格式版本；高于本机认识的版本时同步暂停，提示升级 */
export const SYNC_FORMAT_VERSION = 1;
export const SYNC_PASSPHRASE_MIN = 8;

/**
 * 连接进度：
 * off 未开启；authorizing 正在等用户在 GitHub 上确认；choose_repo 已授权、未选仓库；
 * needs_key 已选仓库、还没设置或输入同步口令；ready 已开启。
 */
export const SyncPhaseSchema = z.enum(['off', 'authorizing', 'choose_repo', 'needs_key', 'ready']);
export type SyncPhase = z.infer<typeof SyncPhaseSchema>;

/** 开启后的运行状态（phase=ready 时才有意义） */
export const SyncStateSchema = z.enum(['idle', 'syncing', 'offline', 'needs_auth', 'needs_passphrase', 'upgrade_required', 'error']);
export type SyncState = z.infer<typeof SyncStateSchema>;

export const SyncProxySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('system') }),
  z.object({ mode: z.literal('none') }),
  z.object({ mode: z.literal('custom'), url: z.string().regex(/^https?:\/\/[^\s/]+(:\d+)?\/?$/, '代理地址形如 http://127.0.0.1:7890') }),
]);
export type SyncProxy = z.infer<typeof SyncProxySchema>;

export const SyncSettingsSchema = z.object({
  /** 自动同步：启动后、定时、本机改动后 */
  auto: z.boolean(),
  /** 是否上传原文（加密）。关闭时其他设备需要自己导入同一个 TXT */
  uploadSource: z.boolean(),
  deviceName: z.string().min(1).max(60),
  proxy: SyncProxySchema,
});
export type SyncSettings = z.infer<typeof SyncSettingsSchema>;

export const SyncSettingsPatchSchema = SyncSettingsSchema.partial();
export type SyncSettingsPatch = z.infer<typeof SyncSettingsPatchSchema>;

export const SyncIssueSchema = z.object({
  code: z.string(),
  message: z.string(),
  /** 只影响某个范围时：书名或「方法与计划」 */
  scope: z.string().nullable(),
});
export type SyncIssue = z.infer<typeof SyncIssueSchema>;

export const SyncAuthProgressSchema = z.object({
  /** 用户在 GitHub 页面上输入的验证码 */
  userCode: z.string(),
  verificationUri: z.string(),
  expiresAt: z.string(),
  /** 授权失败或过期时的说明；成功后整个对象消失 */
  error: z.string().nullable(),
});
export type SyncAuthProgress = z.infer<typeof SyncAuthProgressSchema>;

export const SyncRepoRefSchema = z.object({
  fullName: z.string(),
  private: z.boolean(),
  branch: z.string(),
  url: z.string(),
});
export type SyncRepoRef = z.infer<typeof SyncRepoRefSchema>;

export const SyncStatusSchema = z.object({
  phase: SyncPhaseSchema,
  state: SyncStateSchema.nullable(),
  /** 可用的连接方式：没有配置 GitHub App 的构建只能用个人访问令牌 */
  methods: z.object({ device: z.boolean(), token: z.boolean() }),
  auth: SyncAuthProgressSchema.nullable(),
  account: z.object({ login: z.string() }).nullable(),
  repo: SyncRepoRefSchema.nullable(),
  /** 「授权墨构访问更多仓库」的跳转地址；个人访问令牌方式为 null */
  installUrl: z.string().nullable(),
  device: z.object({ id: z.string(), name: z.string() }),
  settings: SyncSettingsSchema,
  lastSyncAt: z.string().nullable(),
  lastOkAt: z.string().nullable(),
  nextSyncAt: z.string().nullable(),
  /** 整体问题（授权失效、口令更改、需要升级、网络） */
  issue: SyncIssueSchema.nullable(),
  /** 单个范围的问题：解密失败、分段不一致等，其他范围照常同步 */
  scopeIssues: z.array(SyncIssueSchema),
});
export type SyncStatus = z.infer<typeof SyncStatusSchema>;

export const SyncTokenRequestSchema = z.object({ token: z.string().trim().min(20).max(400) });
export type SyncTokenRequest = z.infer<typeof SyncTokenRequestSchema>;

export const SyncRepoSchema = z.object({
  fullName: z.string(),
  private: z.boolean(),
  /** 能推送：只读的仓库不能选 */
  writable: z.boolean(),
  updatedAt: z.string().nullable(),
});
export type SyncRepo = z.infer<typeof SyncRepoSchema>;

export const SyncRepoListSchema = z.object({ repos: z.array(SyncRepoSchema), suggestedName: z.string() });
export type SyncRepoList = z.infer<typeof SyncRepoListSchema>;

export const SyncCreateRepoRequestSchema = z.object({ name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, '仓库名只能包含字母、数字、点、下划线和连字符') });
export type SyncCreateRepoRequest = z.infer<typeof SyncCreateRepoRequestSchema>;

export const SyncSelectRepoRequestSchema = z.object({ fullName: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/) });
export type SyncSelectRepoRequest = z.infer<typeof SyncSelectRepoRequestSchema>;

export const SyncSelectRepoResponseSchema = z.object({
  repo: SyncRepoRefSchema,
  /** 仓库里已有墨构数据：下一步输入口令或恢复码；否则设置新口令 */
  hasData: z.boolean(),
});
export type SyncSelectRepoResponse = z.infer<typeof SyncSelectRepoResponseSchema>;

export const SyncSetupRequestSchema = z.object({ passphrase: z.string().min(SYNC_PASSPHRASE_MIN).max(200) });
export type SyncSetupRequest = z.infer<typeof SyncSetupRequestSchema>;

/** 恢复码只在生成时返回这一次 */
export const SyncRecoveryCodeResponseSchema = z.object({ recoveryCode: z.string() });
export type SyncRecoveryCodeResponse = z.infer<typeof SyncRecoveryCodeResponseSchema>;

export const SyncUnlockRequestSchema = z.union([
  z.object({ passphrase: z.string().min(1).max(200) }),
  z.object({ recoveryCode: z.string().min(1).max(100) }),
]);
export type SyncUnlockRequest = z.infer<typeof SyncUnlockRequestSchema>;

export const SyncPassphraseRequestSchema = z.object({
  passphrase: z.string().min(SYNC_PASSPHRASE_MIN).max(200),
  /** 同时换新数据密钥、重新加密云端文件：其他设备都要输入新口令（设备丢失时用） */
  rotate: z.boolean(),
});
export type SyncPassphraseRequest = z.infer<typeof SyncPassphraseRequestSchema>;

/** 换了数据密钥时旧恢复码也随之失效，返回新的 */
export const SyncPassphraseResponseSchema = z.object({ recoveryCode: z.string().nullable() });
export type SyncPassphraseResponse = z.infer<typeof SyncPassphraseResponseSchema>;

export const SyncResetRemoteRequestSchema = z.object({
  /** 输入仓库全名确认 */
  confirm: z.string(),
  passphrase: z.string().min(SYNC_PASSPHRASE_MIN).max(200),
});
export type SyncResetRemoteRequest = z.infer<typeof SyncResetRemoteRequestSchema>;

export const SyncLogEntrySchema = z.object({
  id: z.number().int(),
  at: z.string(),
  ok: z.boolean(),
  /** startup / timer / change / manual / retry */
  reason: z.string(),
  ms: z.number().int(),
  pushed: z.number().int(),
  pulled: z.number().int(),
  /** 两边都改了、按时间合并的行数 */
  conflicts: z.number().int(),
  code: z.string().nullable(),
  message: z.string().nullable(),
});
export type SyncLogEntry = z.infer<typeof SyncLogEntrySchema>;

/**
 * 云端的书在本机的状态：
 * synced 已同步；remote_only 只在云端（可下载）；excluded 选过「只从这台电脑删除」；
 * missing_source 云端没有原文，需要在本机导入同一个 TXT；conflict 两边分段不同，要选以哪边为准；
 * local_only 只在本机、还没上传（下次同步上传）；deleted 已从所有设备删除。
 */
export const SyncBookStateSchema = z.enum(['synced', 'remote_only', 'excluded', 'missing_source', 'conflict', 'local_only', 'deleted']);
export type SyncBookState = z.infer<typeof SyncBookStateSchema>;

export const SyncBookSchema = z.object({
  key: z.string().nullable(),
  title: z.string(),
  chars: z.number().int().nonnegative(),
  hasSource: z.boolean(),
  state: SyncBookStateSchema,
  localBookId: z.string().nullable(),
});
export type SyncBook = z.infer<typeof SyncBookSchema>;

export const SyncResolveRequestSchema = z.object({ keep: z.enum(['local', 'remote']) });
export type SyncResolveRequest = z.infer<typeof SyncResolveRequestSchema>;

export const SyncDeviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  os: z.string(),
  appVersion: z.string(),
  lastSyncAt: z.string().nullable(),
  current: z.boolean(),
});
export type SyncDevice = z.infer<typeof SyncDeviceSchema>;
