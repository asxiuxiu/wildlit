import { z } from 'zod';

/** DEC-046：来源、审阅、有效性三轴相互独立，不得合并成一个 status。 */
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
});
export type GraphEvidence = z.infer<typeof GraphEvidenceSchema>;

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

export const ViewKeySchema = z.enum(['1', '2', '3']);
export type ViewKey = z.infer<typeof ViewKeySchema>;

/** 跳转前的现场快照；back 用它恢复章节、滚动、焦点、画布与视图（S3 §三）。 */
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
