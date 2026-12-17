import { z } from 'zod';

/** DEC-046：来源、审阅、有效性三轴相互独立，不得合并成一个 status。 */
export const SaveLensSchema = z.object({
  sourceId: z.string().min(1), name: z.string().trim().min(1).max(40),
  question: z.string().trim().min(2).max(500), newVersion: z.boolean(),
}).strict();
export type SaveLens = z.infer<typeof SaveLensSchema>;

export const NodeOriginSchema = z.enum(['ai', 'user']);
export type NodeOrigin = z.infer<typeof NodeOriginSchema>;

export const NodeReviewSchema = z.enum(['draft', 'discussing', 'needs_reread', 'disputed', 'confirmed']);
export type NodeReview = z.infer<typeof NodeReviewSchema>;

/** 有效性只由依赖计算得出，读取时算，不提供手工切换。 */
export const NodeValiditySchema = z.enum(['fresh', 'potentially_stale']);
export type NodeValidity = z.infer<typeof NodeValiditySchema>;

export const EvidenceAnchorSchema = z.object({
  chapterOrdinal: z.number().int().positive(),
  chapterTitle: z.string(),
  /** 章内段号，从 1 开始，与 read_blocks 的 from/to 同一口径 */
  paragraph: z.number().int().positive(),
  blockId: z.number().int(),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
});
export type EvidenceAnchor = z.infer<typeof EvidenceAnchorSchema>;

/**
 * located=false 时 anchor 为 null：界面只显示「待定位」与快照，绝不猜位置（DEC-033）。
 * mismatchReason 说明为什么不能跳转。
 */
export const GraphEvidenceSchema = z.object({
  id: z.string(),
  ownerKind: z.enum(['node', 'edge']),
  ownerId: z.string(),
  quote: z.string(),
  located: z.boolean(),
  anchor: EvidenceAnchorSchema.nullable(),
  mismatchReason: z.enum(['unresolved', 'text_mismatch', 'block_missing']).nullable(),
  locatedBy: z.string(),
  createdAt: z.string(),
  /** supports 支持 / contradicts 反对 / illustrates 例证 */
  role: z.enum(['supports', 'contradicts', 'illustrates']),
  /** 谁加的这条证据：AI 建节点时附带，或用户手动添加 */
  origin: NodeOriginSchema,
});
export type GraphEvidence = z.infer<typeof GraphEvidenceSchema>;

export const LanguageExampleAttrsSchema = z.object({
  term: z.string().trim().min(2).max(28),
  category: z.enum(['称谓', '器物', '场所', '动作', '话语', '制度与习惯']),
  context: z.string().trim().min(1).max(150),
  usage: z.string().trim().min(1).max(180),
});

export const GraphNodeSchema = z.object({
  id: z.string(),
  runId: z.string(),
  type: z.string(),
  typeLabel: z.string(),
  /** 这个角度要回答的镜头问题；未知类型为 null */
  typeQuestion: z.string().nullable(),
  title: z.string(),
  summary: z.string(),
  attrs: z.record(z.unknown()),
  origin: NodeOriginSchema,
  review: NodeReviewSchema,
  validity: NodeValiditySchema,
  incomplete: z.boolean(),
  /** 首条已定位证据所在章；没有已定位证据时为 null */
  chapterOrdinal: z.number().int().positive().nullable(),
  /** 首条已定位证据的 blockId，用于章内排序 */
  firstBlockId: z.number().int().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** 创建它的工具调用（RUN-009 反查） */
  createdBy: z.object({ seq: z.number().int(), tool: z.string() }).nullable(),
  /**
   * 可能过期时，记录以来已变化的下层节点 id（读取时算）；
   * 旧数据没有下层快照、无法逐个指出时为 null。有效时为空数组。
   */
  staleChildren: z.array(z.string()).nullable(),
  /** 用户亲手改过审阅状态 */
  reviewedByUser: z.boolean(),
  /** 挂在这个节点上的用户结论（不含已删除与已被新版本取代的） */
  conclusionCount: z.number().int().nonnegative(),
  primaryConclusion: z.object({ id: z.string(), bodyMd: z.string(), review: NodeReviewSchema }).nullable(),
  /** 讨论消息数（用户 + AI） */
  messageCount: z.number().int().nonnegative(),
});
export type GraphNode = z.infer<typeof GraphNodeSchema>;

export const GraphEdgeSchema = z.object({
  id: z.string(),
  runId: z.string(),
  from: z.string(),
  to: z.string(),
  type: z.string(),
  typeLabel: z.string(),
  note: z.string(),
  origin: NodeOriginSchema,
  review: NodeReviewSchema,
  createdAt: z.string(),
});
export type GraphEdge = z.infer<typeof GraphEdgeSchema>;

export const SemanticGraphSchema = z.object({
  nodes: z.array(GraphNodeSchema),
  edges: z.array(GraphEdgeSchema),
  /** by owner id（节点或关系） */
  evidence: z.record(z.array(GraphEvidenceSchema)),
});
export type SemanticGraph = z.infer<typeof SemanticGraphSchema>;

export const RunGraphResponseSchema = SemanticGraphSchema.extend({
  runId: z.string(),
  bookId: z.string(),
});
export type RunGraphResponse = z.infer<typeof RunGraphResponseSchema>;

export const GraphViewKindSchema = z.enum(['tree', 'flow', 'table']);
export type GraphViewKind = z.infer<typeof GraphViewKindSchema>;

export const GraphFiltersSchema = z.object({
  types: z.array(z.string()).default([]),
  reviews: z.array(NodeReviewSchema).default([]),
  origins: z.array(NodeOriginSchema).default([]),
  chapter: z.number().int().positive().nullable().default(null),
});
export type GraphFilters = z.infer<typeof GraphFiltersSchema>;

export const ViewportSchema = z.object({
  zoom: z.number().positive(),
  panX: z.number(),
  panY: z.number(),
});
export type Viewport = z.infer<typeof ViewportSchema>;

/** 只属于视图状态（GRAPH-040）：坐标、缩放、折叠、筛选不进语义表。 */
export const ViewStateSchema = z.object({
  positions: z.record(z.tuple([z.number(), z.number()])),
  viewport: ViewportSchema,
  collapsed: z.array(z.string()),
  filters: z.record(z.unknown()),
});
export type ViewState = z.infer<typeof ViewStateSchema>;

export const ViewStateResponseSchema = ViewStateSchema.extend({
  key: z.string(),
  updatedAt: z.string(),
});
export type ViewStateResponse = z.infer<typeof ViewStateResponseSchema>;

export const ViewKeySchema = z.enum(['1', '2', '3', '4']);
export type ViewKey = z.infer<typeof ViewKeySchema>;

/** 跳转前的现场快照；back 用它恢复章节、滚动、焦点、画布与视图。 */
export const UndoTokenSchema = z.object({
  bookId: z.string(),
  runId: z.string().nullable(),
  chapterOrdinal: z.number().int().positive(),
  scrollTop: z.number().nonnegative(),
  focus: z.object({ kind: z.enum(['graph-node', 'evidence-row']), id: z.string() }),
  canvas: z.object({ zoom: z.number().positive(), pan: z.object({ x: z.number(), y: z.number() }) }),
  view: ViewKeySchema,
  selection: z.string().nullable(),
  filters: GraphFiltersSchema,
});
export type UndoToken = z.infer<typeof UndoTokenSchema>;
