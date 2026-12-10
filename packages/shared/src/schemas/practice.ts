import { z } from 'zod';

/**
 * S5：练习定义、作答、反馈。
 * 新增一种产物只在 ARTIFACT_KINDS / 内容 schema / core 注册表里加一项，不改 attempt、artifact、feedback 三套体系。
 * AI 只写 feedback，不写 artifact（S5-6）。
 */

export const ArtifactKindSchema = z.enum(['opening', 'prose', 'outline', 'scene_list', 'custom']);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

/** 已实现的产物：创建面板只列这些 */
export const IMPLEMENTED_ARTIFACT_KINDS = ['opening', 'prose'] as const satisfies readonly ArtifactKind[];

export const ARTIFACT_KIND_LABELS: Record<ArtifactKind, string> = {
  opening: '开篇结构',
  prose: '正文',
  outline: '大纲',
  scene_list: '场景清单',
  custom: '自定义',
};

export const OPENING_FIELDS = [
  { key: 'opening', label: '开篇第一段', multiline: true, hint: '写下开篇的第一段，读者最先看到的东西' },
  { key: 'protagonist', label: '主角出现', multiline: false, hint: '主角在哪里、以什么状态出现' },
  { key: 'desire', label: '想要什么', multiline: false, hint: '主角此刻最想要的' },
  { key: 'predicament', label: '困境', multiline: false, hint: '什么挡着他，失败会失去什么' },
  { key: 'firstConflict', label: '首个冲突', multiline: false, hint: '谁和谁、因为什么第一次冲突' },
  { key: 'infoDelivery', label: '信息投放', multiline: false, hint: '世界规则怎样嵌进动作里透露' },
  { key: 'expectation', label: '章末期待', multiline: false, hint: '章末读者最想知道什么' },
  { key: 'hook', label: '章末钩子', multiline: false, hint: '最后一句留下的拉力' },
] as const;
export type OpeningFieldKey = (typeof OPENING_FIELDS)[number]['key'];
export const OPENING_FIELD_KEYS = OPENING_FIELDS.map((field) => field.key) as OpeningFieldKey[];

export const ARTIFACT_FIELD_MAX = 4000;
export const PROSE_PARAGRAPH_MAX = 4000;
export const PROSE_PARAGRAPHS_MAX = 400;

export const OpeningContentSchema = z.object({
  fields: z.object(Object.fromEntries(OPENING_FIELD_KEYS.map((key) => [key, z.string().max(ARTIFACT_FIELD_MAX)])) as Record<OpeningFieldKey, z.ZodString>),
});
export type OpeningContent = z.infer<typeof OpeningContentSchema>;

/** 正文 = 段落数组，段号 §n = 下标 + 1；不做富文本（S5-5） */
export const ProseContentSchema = z.object({
  paragraphs: z.array(z.string().max(PROSE_PARAGRAPH_MAX)).min(1).max(PROSE_PARAGRAPHS_MAX),
});
export type ProseContent = z.infer<typeof ProseContentSchema>;

/** artifact.content 的格式：S6 的版本比较依赖它，不得改 */
export const ArtifactContentSchema = z.union([OpeningContentSchema, ProseContentSchema]);
export type ArtifactContent = z.infer<typeof ArtifactContentSchema>;

export const ExerciseSourceKindSchema = z.enum(['node', 'edge', 'scene_group', 'run', 'lens', 'method', 'conclusion']);
export type ExerciseSourceKind = z.infer<typeof ExerciseSourceKindSchema>;

export const ExerciseConstraintsSchema = z.object({
  chapterCount: z.number().int().min(1).max(20).optional(),
  maxNodes: z.number().int().min(1).max(200).optional(),
  maxChars: z.number().int().min(50).max(50_000).optional(),
  pov: z.string().trim().max(20).optional(),
  forbidden: z.array(z.string().trim().min(1).max(20)).max(20).optional(),
});
export type ExerciseConstraints = z.infer<typeof ExerciseConstraintsSchema>;

export const ExerciseSpecSchema = z.object({
  goal: z.string().trim().min(4).max(300),
  artifactKind: ArtifactKindSchema,
  material: z.enum(['new', 'same']),
  constraints: ExerciseConstraintsSchema,
  feedbackFocus: z.array(z.string().trim().min(1).max(20)).max(8),
  allowReference: z.boolean(),
  sourceEvidenceIds: z.array(z.string()),
  /** 图谱多选创建时的全部来源节点；单节点来源时为空 */
  sourceNodeIds: z.array(z.string()).optional(),
});
export type ExerciseSpec = z.infer<typeof ExerciseSpecSchema>;

/** 创建时记下的来源快照：来源被删或改写后，练习仍说得清它从哪来（PRAC-005） */
export const ExerciseSourceSnapshotSchema = z.object({
  label: z.string(),
  detail: z.string(),
  summary: z.string(),
  runId: z.string().nullable(),
  nodeIds: z.array(z.string()),
  evidence: z.array(z.object({ id: z.string(), label: z.string(), quote: z.string() })),
});
export type ExerciseSourceSnapshot = z.infer<typeof ExerciseSourceSnapshotSchema>;

export const ExerciseStatusSchema = z.enum(['draft', 'active', 'closed']);
export type ExerciseStatus = z.infer<typeof ExerciseStatusSchema>;

export const AttemptStatusSchema = z.enum(['editing', 'submitted', 'frozen']);
export type AttemptStatus = z.infer<typeof AttemptStatusSchema>;

export const FeedbackStatusSchema = z.enum(['pending', 'ready', 'failed']);
export type FeedbackStatus = z.infer<typeof FeedbackStatusSchema>;

/** 来源 → 默认练习定义（GET，不调用模型） */
export const ExerciseDraftQuerySchema = z.object({
  sourceKind: z.enum(['node', 'conclusion']),
  sourceId: z.string().min(1),
  /** 图谱多选：逗号分隔的节点 id，sourceId 为其中第一个 */
  nodeIds: z.string().optional(),
});
export type ExerciseDraftQuery = z.infer<typeof ExerciseDraftQuerySchema>;

export const ExerciseDraftSchema = z.object({
  sourceKind: ExerciseSourceKindSchema,
  sourceId: z.string(),
  bookId: z.string(),
  title: z.string(),
  source: ExerciseSourceSnapshotSchema,
  spec: ExerciseSpecSchema,
  /** 镜头声明支持、且已实现的产物 */
  artifactKinds: z.array(ArtifactKindSchema),
  /** 每种产物的默认限制：切换产物时换成对应的默认值 */
  constraintsByKind: z.record(ExerciseConstraintsSchema),
  /** 每种产物能做机器校验的限制项，创建面板只显示这些 */
  supportedConstraints: z.record(z.array(z.enum(['chapterCount', 'maxNodes', 'maxChars', 'pov', 'forbidden']))),
  /** 推导依据：镜头 exerciseHooks 与节点类型，界面上说明默认值从哪来 */
  derivedFrom: z.string(),
});
export type ExerciseDraft = z.infer<typeof ExerciseDraftSchema>;

export const CreateExerciseRequestSchema = z.object({
  sourceKind: z.enum(['node', 'conclusion']),
  sourceId: z.string().min(1),
  title: z.string().trim().min(1).max(60).optional(),
  spec: ExerciseSpecSchema,
});
export type CreateExerciseRequest = z.infer<typeof CreateExerciseRequestSchema>;

/** 新一轮作答：content 可省略（服务端建空产物）；给了也必须是空的（防预填，S5 §2.3） */
export const CreateAttemptRequestSchema = z.object({ content: z.unknown().optional() });
export type CreateAttemptRequest = z.infer<typeof CreateAttemptRequestSchema>;

export const CreateArtifactRequestSchema = z.object({ kind: ArtifactKindSchema, content: z.unknown() });
export type CreateArtifactRequest = z.infer<typeof CreateArtifactRequestSchema>;

export const AutosaveRequestSchema = z.object({ content: z.unknown() });
export type AutosaveRequest = z.infer<typeof AutosaveRequestSchema>;

/** 提交时带上界面里的最新内容，避免与 3 秒防抖的自动保存赛跑 */
export const SubmitAttemptRequestSchema = z.object({ content: z.unknown().optional() });
export type SubmitAttemptRequest = z.infer<typeof SubmitAttemptRequestSchema>;

/** 反馈只定位到字段或段落（S5 §4.2） */
export const FeedbackTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('field'), path: z.string().min(1) }),
  z.object({ kind: z.literal('paragraph'), index: z.number().int().nonnegative() }),
]);
export type FeedbackTarget = z.infer<typeof FeedbackTargetSchema>;

export const HardCheckSchema = z.object({
  id: z.string(),
  ok: z.boolean(),
  rule: z.string(),
  actual: z.string(),
  required: z.string(),
  target: FeedbackTargetSchema.nullable(),
});
export type HardCheck = z.infer<typeof HardCheckSchema>;

export const StructuralObservationSchema = z.object({
  id: z.string(),
  target: FeedbackTargetSchema,
  observation: z.string(),
  evidence: z.string().optional(),
  confidence: z.enum(['low', 'medium', 'high']),
});
export type StructuralObservation = z.infer<typeof StructuralObservationSchema>;

export const SubjectiveObservationSchema = z.object({
  id: z.string(),
  target: FeedbackTargetSchema,
  observation: z.string(),
  note: z.string(),
});
export type SubjectiveObservation = z.infer<typeof SubjectiveObservationSchema>;

/** 没有 score 字段（PRAC-066、S5-2） */
export const FeedbackReportSchema = z.object({
  hard: z.array(HardCheckSchema),
  structural: z.array(StructuralObservationSchema),
  subjective: z.array(SubjectiveObservationSchema),
  gaps: z.array(z.string()),
}).strict();
export type FeedbackReport = z.infer<typeof FeedbackReportSchema>;

export const FeedbackSchema = z.object({
  id: z.string(),
  attemptId: z.string(),
  /** pending：硬性条件已出，模型部分还在生成；failed：模型部分失败，硬性条件仍有效 */
  status: FeedbackStatusSchema,
  report: FeedbackReportSchema,
  modelRef: z.string(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  /** 因代写或无法定位而丢弃的条数（只给数量，内容不外传） */
  dropped: z.number().int().nonnegative(),
  createdAt: z.string(),
  readyAt: z.string().nullable(),
});
export type Feedback = z.infer<typeof FeedbackSchema>;

export const AttemptSchema = z.object({
  id: z.string(),
  exerciseId: z.string(),
  round: z.number().int().positive(),
  status: AttemptStatusSchema,
  kind: ArtifactKindSchema,
  /** 当前内容：编辑中取自动保存，提交后取产物 */
  content: ArtifactContentSchema,
  autosavedAt: z.string().nullable(),
  submittedAt: z.string().nullable(),
  createdAt: z.string(),
  feedbackStatus: FeedbackStatusSchema.nullable(),
});
export type Attempt = z.infer<typeof AttemptSchema>;

export const AttemptSummarySchema = AttemptSchema.omit({ content: true });
export type AttemptSummary = z.infer<typeof AttemptSummarySchema>;

export const ExerciseSchema = z.object({
  id: z.string(),
  bookId: z.string().nullable(),
  sourceKind: ExerciseSourceKindSchema,
  sourceId: z.string(),
  title: z.string(),
  spec: ExerciseSpecSchema,
  source: ExerciseSourceSnapshotSchema,
  status: ExerciseStatusSchema,
  createdAt: z.string(),
  attempts: z.array(AttemptSummarySchema),
});
export type Exercise = z.infer<typeof ExerciseSchema>;

export const CreateExerciseResponseSchema = z.object({ exerciseId: z.string() });
export const CreateAttemptResponseSchema = z.object({ attemptId: z.string(), round: z.number().int().positive() });
export type CreateAttemptResponse = z.infer<typeof CreateAttemptResponseSchema>;
export const AutosaveResponseSchema = z.object({ savedAt: z.string() });
export type AutosaveResponse = z.infer<typeof AutosaveResponseSchema>;
export const SubmitAttemptResponseSchema = z.object({ feedbackId: z.string() });
export type SubmitAttemptResponse = z.infer<typeof SubmitAttemptResponseSchema>;
