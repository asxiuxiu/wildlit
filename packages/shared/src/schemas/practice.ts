import { z } from 'zod';

/**
 * 练习定义、作答、反馈。
 * 新增一种产物只在 ARTIFACT_KINDS / 内容 schema / core 注册表里加一项，不改 attempt、artifact、feedback 三套体系。
 * AI 只写 feedback，不写 artifact。
 */

export const ArtifactKindSchema = z.enum(['opening', 'prose', 'outline', 'scene_list', 'custom']);
export type ArtifactKind = z.infer<typeof ArtifactKindSchema>;

/** 已实现的产物：创建面板只列这些 */
export const IMPLEMENTED_ARTIFACT_KINDS = ['opening', 'prose', 'scene_list'] as const satisfies readonly ArtifactKind[];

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

/** 正文 = 段落数组，段号 §n = 下标 + 1；不做富文本 */
export const ProseContentSchema = z.object({
  paragraphs: z.array(z.string().max(PROSE_PARAGRAPH_MAX)).min(1).max(PROSE_PARAGRAPHS_MAX),
});
export type ProseContent = z.infer<typeof ProseContentSchema>;

/** 场景清单的每场戏：目标、阻碍、转折、结果、承接（PRAC-042） */
export const SCENE_FIELDS = [
  { key: 'title', label: '这场戏', hint: '一句话：这场戏里发生了什么' },
  { key: 'goal', label: '目标', hint: '推动这场戏的人想要什么' },
  { key: 'obstacle', label: '阻碍', hint: '谁或什么挡着他' },
  { key: 'turn', label: '转折', hint: '局面在哪一刻转向' },
  { key: 'result', label: '结果', hint: '结束时比开始多了或少了什么' },
  { key: 'link', label: '承接', hint: '怎样接到下一场：顺势、因果，还是换了时间地点' },
] as const;
export type SceneFieldKey = (typeof SCENE_FIELDS)[number]['key'];
export const SCENE_FIELD_KEYS = SCENE_FIELDS.map((field) => field.key) as SceneFieldKey[];
/** 场景的稳定 id：移动、删除别的场景时不变，反馈与比较都按它定位（PRAC-051） */
export const SCENE_ID = /^s\d{1,4}$/;
export const SCENES_MAX = 40;

export const SceneSchema = z.object({
  id: z.string().regex(SCENE_ID),
  ...(Object.fromEntries(SCENE_FIELD_KEYS.map((key) => [key, z.string().max(ARTIFACT_FIELD_MAX)])) as Record<SceneFieldKey, z.ZodString>),
});
export type Scene = z.infer<typeof SceneSchema>;

export const SceneListContentSchema = z.object({
  scenes: z.array(SceneSchema).min(1).max(SCENES_MAX).refine((scenes) => new Set(scenes.map((scene) => scene.id)).size === scenes.length, '场景 id 重复'),
});
export type SceneListContent = z.infer<typeof SceneListContentSchema>;

/** artifact.content 的格式：版本比较依赖它，不得改 */
export const ArtifactContentSchema = z.union([OpeningContentSchema, ProseContentSchema, SceneListContentSchema]);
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
  reflectionId: z.string().uuid().optional(),
  reflectionRevision: z.number().int().positive().optional(),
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

/**
 * editing / submitted / frozen 存在 attempt.status；closed 由 attempt.closed_at 推出（重写或结束练习后旧轮只读）。
 * 表上的 CHECK 约束不改（迁移只增），所以 closed 不写进 status 列。
 */
export const AttemptStatusSchema = z.enum(['editing', 'submitted', 'frozen', 'closed']);
export type AttemptStatus = z.infer<typeof AttemptStatusSchema>;

export const FeedbackStatusSchema = z.enum(['pending', 'ready', 'failed']);
export type FeedbackStatus = z.infer<typeof FeedbackStatusSchema>;

/** 来源 → 默认练习定义（GET，不调用模型） */
export const ExerciseDraftQuerySchema = z.object({
  /** method：从方法出发，预填目标与反馈关注 */
  sourceKind: z.enum(['node', 'conclusion', 'method', 'lens']),
  sourceId: z.string().min(1),
  /** 图谱多选：逗号分隔的节点 id，sourceId 为其中第一个 */
  nodeIds: z.string().optional(),
  reflectionId: z.string().uuid().optional(),
});
export type ExerciseDraftQuery = z.infer<typeof ExerciseDraftQuerySchema>;

export const ExerciseDraftSchema = z.object({
  sourceKind: ExerciseSourceKindSchema,
  sourceId: z.string(),
  /** 从方法出发且方法没有关联任何书时为 null */
  bookId: z.string().nullable(),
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
  sourceKind: z.enum(['node', 'conclusion', 'method', 'lens']),
  sourceId: z.string().min(1),
  title: z.string().trim().min(1).max(60).optional(),
  spec: ExerciseSpecSchema,
});
export type CreateExerciseRequest = z.infer<typeof CreateExerciseRequestSchema>;

/** 新一轮作答：content 可省略（服务端建空产物）；给了也必须是空的（防预填） */
export const CreateAttemptRequestSchema = z.object({ content: z.unknown().optional() });
export type CreateAttemptRequest = z.infer<typeof CreateAttemptRequestSchema>;

export const CreateArtifactRequestSchema = z.object({ kind: ArtifactKindSchema, content: z.unknown() });
export type CreateArtifactRequest = z.infer<typeof CreateArtifactRequestSchema>;

export const AutosaveRequestSchema = z.object({ content: z.unknown() });
export type AutosaveRequest = z.infer<typeof AutosaveRequestSchema>;

/** 提交时带上界面里的最新内容，避免与 3 秒防抖的自动保存赛跑 */
export const SubmitAttemptRequestSchema = z.object({ content: z.unknown().optional() });
export type SubmitAttemptRequest = z.infer<typeof SubmitAttemptRequestSchema>;

/** 反馈只定位到字段或段落 */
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

/** 没有 score 字段（PRAC-066） */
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
  /** 反馈针对的提交版本：每次提交都有版本，之后继续修改不影响它 */
  versionId: z.string().nullable(),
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
  /** 这一轮有定稿快照：之后只读 */
  frozen: z.boolean(),
  closedAt: z.string().nullable(),
  /** 重写时作为初值的版本；空白开始的一轮为 null */
  baseVersionId: z.string().nullable(),
  /** 这一轮已提交或定稿过的版本数 */
  versionCount: z.number().int().nonnegative(),
  /** 可选复盘：不阻断提交与重写（PRAC-074） */
  review: z.string().nullable(),
  reviewedAt: z.string().nullable(),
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
  closedAt: z.string().nullable(),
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

/* ---------- 版本、比较、重写、恢复 ---------- */

/** 每次提交自动生成一条（frozen = false）；定稿生成 frozen = true 的快照。snapshot 是完整内容，不是 diff（PRAC-053） */
export const ArtifactVersionSchema = z.object({
  id: z.string(),
  attemptId: z.string(),
  round: z.number().int().positive(),
  seq: z.number().int().positive(),
  kind: ArtifactKindSchema,
  frozen: z.boolean(),
  label: z.string(),
  createdAt: z.string(),
  /** 针对这个版本的最新反馈状态；定稿快照没有反馈 */
  feedbackStatus: FeedbackStatusSchema.nullable(),
});
export type ArtifactVersion = z.infer<typeof ArtifactVersionSchema>;

export const ArtifactVersionDetailSchema = ArtifactVersionSchema.extend({ content: ArtifactContentSchema });
export type ArtifactVersionDetail = z.infer<typeof ArtifactVersionDetailSchema>;

/** 定稿：编辑中的一轮带上界面里的最新内容；已提交的一轮定稿最近一次提交的内容 */
export const FreezeAttemptRequestSchema = z.object({ content: z.unknown().optional() });
export type FreezeAttemptRequest = z.infer<typeof FreezeAttemptRequestSchema>;

/** 重写 = 新建一轮，内容从用户自己的某个版本复制（不经过客户端，服务端复制）；省略时取最新一轮的当前内容 */
export const RewriteRequestSchema = z.object({ fromVersionId: z.string().min(1).optional() });
export type RewriteRequest = z.infer<typeof RewriteRequestSchema>;

export const REVIEW_MAX = 4000;
export const ReviewRequestSchema = z.object({ body: z.string().max(REVIEW_MAX) });
export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;

/**
 * 比较的一侧：版本 id，或 `attempt:<id>`（这一轮当前的内容，编辑中即自动保存）。
 */
export const CompareRefSchema = z.string().min(1).max(80);

export const ChangeStatusSchema = z.enum(['same', 'modified', 'removed', 'added']);
export type ChangeStatus = z.infer<typeof ChangeStatusSchema>;

/** 结构产物按字段路径逐项；正文按段落（先对齐不变的段，其余按位置配对），PRAC-054 */
export const ComparisonItemSchema = z.object({
  key: z.string(),
  label: z.string(),
  status: ChangeStatusSchema,
  left: z.string().nullable(),
  right: z.string().nullable(),
  /** 正文段落：两侧各自的段号（0 起），没有对应段为 null */
  leftIndex: z.number().int().nonnegative().nullable(),
  rightIndex: z.number().int().nonnegative().nullable(),
});
export type ComparisonItem = z.infer<typeof ComparisonItemSchema>;

export const ComparisonSideSchema = z.object({
  ref: z.string(),
  label: z.string(),
  round: z.number().int().positive(),
  frozen: z.boolean(),
  /** 当前作答内容（还不是版本）时为 true */
  live: z.boolean(),
});
export type ComparisonSide = z.infer<typeof ComparisonSideSchema>;

export const ComparisonSchema = z.object({
  kind: ArtifactKindSchema,
  left: ComparisonSideSchema,
  right: ComparisonSideSchema,
  items: z.array(ComparisonItemSchema),
  counts: z.object({ same: z.number().int(), modified: z.number().int(), removed: z.number().int(), added: z.number().int() }),
});
export type Comparison = z.infer<typeof ComparisonSchema>;

/** 启动时扫描：编辑中、有自动保存、未关闭的作答 */
export const RecoveryItemSchema = z.object({
  attemptId: z.string(),
  exerciseId: z.string(),
  exerciseTitle: z.string(),
  round: z.number().int().positive(),
  kind: ArtifactKindSchema,
  autosavedAt: z.string(),
});
export type RecoveryItem = z.infer<typeof RecoveryItemSchema>;
