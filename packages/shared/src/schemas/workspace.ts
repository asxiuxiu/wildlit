import { z } from 'zod';

/**
 * 备份、恢复、导出、导入、诊断、工作区状态。
 * 备份与导出不含 API Key、源文件路径、数据库路径、日志、临时文件、搜索索引（SET-006）。
 */

export const BACKUP_FORMAT_VERSION = 1;
export const EXPORT_FORMAT_VERSION = 1;

/** manifest 里比对的计数：恢复后逐项核对 */
export const BACKUP_COUNTED = ['book', 'chapter', 'block', 'run', 'node', 'edge', 'evidence', 'thread', 'message', 'conclusion', 'exercise', 'attempt', 'artifact', 'artifact_version', 'feedback', 'method', 'method_link', 'reflection', 'reflection_revision', 'reflection_dialogue', 'writing_plan', 'writing_plan_revision'] as const;
export type BackupCounted = (typeof BACKUP_COUNTED)[number];

export const BackupManifestSchema = z.object({
  version: z.number().int(),
  createdAt: z.string(),
  appVersion: z.string(),
  counts: z.record(z.number().int().nonnegative()),
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export const BackupSummarySchema = z.object({
  /** 备份文件名（不含目录） */
  name: z.string(),
  /** 本机完整路径：只在界面上展示与「在文件夹中显示」用，不进任何导出 */
  path: z.string(),
  size: z.number().int().nonnegative(),
  createdAt: z.string(),
  counts: z.record(z.number().int().nonnegative()).nullable(),
});
export type BackupSummary = z.infer<typeof BackupSummarySchema>;

export const CreateBackupResponseSchema = BackupSummarySchema.extend({ ms: z.number().int() });
export type CreateBackupResponse = z.infer<typeof CreateBackupResponseSchema>;

/** 恢复：必须给一个新目录，不覆盖当前工作区 */
export const RestoreRequestSchema = z.object({
  /** 备份文件：备份目录里的文件名，或用户选的完整路径 */
  backup: z.string().min(1),
  /** 恢复到的目录；省略时在恢复目录下按时间新建 */
  targetDir: z.string().min(1).optional(),
});
export type RestoreRequest = z.infer<typeof RestoreRequestSchema>;

export const RestoreCheckSchema = z.object({
  id: z.enum(['unzip', 'integrity', 'coverage', 'counts']),
  label: z.string(),
  ok: z.boolean(),
  detail: z.string(),
});
export type RestoreCheck = z.infer<typeof RestoreCheckSchema>;

export const RestoreReportSchema = z.object({
  ok: z.boolean(),
  targetDir: z.string(),
  checks: z.array(RestoreCheckSchema),
  manifest: BackupManifestSchema.nullable(),
  ms: z.number().int(),
});
export type RestoreReport = z.infer<typeof RestoreReportSchema>;

export const ExportFormatSchema = z.enum(['json', 'md']);
export type ExportFormat = z.infer<typeof ExportFormatSchema>;

export const ExportRequestSchema = z.object({
  format: ExportFormatSchema,
  /** 省略时导出整个工作区；给了只导出这本书（以及关联到它的方法） */
  bookId: z.string().min(1).optional(),
});
export type ExportRequest = z.infer<typeof ExportRequestSchema>;

export const ExportResultSchema = z.object({
  name: z.string(),
  path: z.string(),
  size: z.number().int(),
  counts: z.record(z.number().int().nonnegative()),
  ms: z.number().int(),
});
export type ExportResult = z.infer<typeof ExportResultSchema>;

export const ImportRequestSchema = z.object({ path: z.string().min(1) });
export type ImportRequest = z.infer<typeof ImportRequestSchema>;

export const ImportResultSchema = z.object({
  counts: z.record(z.number().int().nonnegative()),
  bookIds: z.array(z.string()),
  ms: z.number().int(),
});
export type ImportResult = z.infer<typeof ImportResultSchema>;

/** 导出与备份前列给用户看的包含项 / 排除项 */
export const EXPORT_INCLUDES = ['参考原文与章节归属', '分析运行、节点、关系与证据', 'AI 草稿与用户结论', '讨论、方法、练习与定稿版本', '整个工作区包含个人积累、关联摘录与构思，JSON 另含修订历史与积累讨论', '可读文本（Markdown）与结构 JSON'] as const;
export const EXPORT_EXCLUDES = ['API Key 与请求头', '源文件与数据库的完整路径', '日志、临时文件与搜索索引', '视图状态（面板、缩放、折叠）', '任何云端凭据'] as const;

export const DiagnosticsSummarySchema = z.object({
  enabled: z.boolean(),
  count: z.number().int().nonnegative(),
  limit: z.number().int(),
  /** 已记录的事件码与次数：导出前给用户看 */
  codes: z.array(z.object({ code: z.string(), count: z.number().int() })),
  fields: z.array(z.string()),
});
export type DiagnosticsSummary = z.infer<typeof DiagnosticsSummarySchema>;

export const DiagnosticsToggleSchema = z.object({ enabled: z.boolean() });

export const WorkspaceStatusSchema = z.object({
  /** corrupt：数据库打不开或完整性检查失败，原文件未改动，只能从备份恢复 */
  state: z.enum(['ok', 'corrupt']),
  dataDir: z.string(),
  backupDir: z.string(),
  exportDir: z.string(),
  restoreDir: z.string(),
  dbBytes: z.number().int().nonnegative(),
  version: z.string(),
  /** 损坏时的错误码与说明 */
  problem: z.object({ code: z.string(), message: z.string() }).nullable(),
});
export type WorkspaceStatus = z.infer<typeof WorkspaceStatusSchema>;

export const MaintenanceResultSchema = z.object({ ok: z.boolean(), ms: z.number().int(), count: z.number().int() });
export type MaintenanceResult = z.infer<typeof MaintenanceResultSchema>;

/* ---------- 记录：最近工作与恢复点 ---------- */

export const RecentWorkSchema = z.object({
  kind: z.enum(['run', 'attempt', 'method', 'reading', 'reflection', 'plan']),
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  at: z.string(),
  /** 回到现场需要的 id */
  bookId: z.string().nullable(),
  runId: z.string().nullable(),
  exerciseId: z.string().nullable(),
  attemptId: z.string().nullable(),
  methodId: z.string().nullable(),
});
export type RecentWork = z.infer<typeof RecentWorkSchema>;

export const RecoveryPointSchema = z.object({
  kind: z.enum(['autosave', 'partial_run']),
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  at: z.string(),
  bookId: z.string().nullable(),
  runId: z.string().nullable(),
  exerciseId: z.string().nullable(),
  attemptId: z.string().nullable(),
});
export type RecoveryPoint = z.infer<typeof RecoveryPointSchema>;

export const RecordsResponseSchema = z.object({
  recent: z.array(RecentWorkSchema),
  recovery: z.array(RecoveryPointSchema),
  /** 可以手动复测的练习：最近一轮已提交或定稿、练习未结束（SET-003，只手动） */
  retestable: z.array(z.object({ exerciseId: z.string(), title: z.string(), rounds: z.number().int(), lastAt: z.string() })),
});
export type RecordsResponse = z.infer<typeof RecordsResponseSchema>;
