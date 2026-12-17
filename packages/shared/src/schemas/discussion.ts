import { z } from 'zod';
import { EvidenceAnchorSchema, GraphNodeSchema, NodeReviewSchema } from './graph';
import { RunDepthSchema } from './run';

/**
 * 讨论、用户结论、节点编辑与修订。
 * AI 消息、用户消息、用户结论在不同表、不同写入路径（DEC-044）；讨论从不改节点与结论（DEC-045）。
 */

export const ThreadTargetKindSchema = z.enum(['node', 'edge', 'evidence', 'exercise']);
export type ThreadTargetKind = z.infer<typeof ThreadTargetKindSchema>;

export const QuickAskSchema = z.enum(['basis', 'compare', 'insufficient', 'context', 'counter', 'stance', 'challenge', 'adapt']);
export type QuickAsk = z.infer<typeof QuickAskSchema>;

/**
 * AI 回复中的一处原文引用。模型把逐字原文写在 [[ ]] 里，回复结束后由服务端定位：
 * 定位成功才有 anchor（可跳转）；与节点已有证据重合时带 evidenceId；失败降级为纯文本「未定位」。
 */
export const MessageRefSchema = z.object({
  quote: z.string(),
  located: z.boolean(),
  evidenceId: z.string().nullable(),
  anchor: EvidenceAnchorSchema.nullable(),
});
export type MessageRef = z.infer<typeof MessageRefSchema>;

/** complete：正常结束；interrupted：用户停止或连接中断，已输出部分保留 */
export const MessageStatusSchema = z.enum(['complete', 'interrupted']);
export type MessageStatus = z.infer<typeof MessageStatusSchema>;

export const ThreadMessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  role: z.enum(['user', 'ai']),
  authorModel: z.string().nullable(),
  content: z.string(),
  refs: z.array(MessageRefSchema),
  status: MessageStatusSchema,
  at: z.string(),
});
export type ThreadMessage = z.infer<typeof ThreadMessageSchema>;

export const ThreadSummarySchema = z.object({
  id: z.string(),
  bookId: z.string(),
  targetKind: ThreadTargetKindSchema,
  targetId: z.string(),
  createdAt: z.string(),
  messageCount: z.number().int().nonnegative(),
});
export type ThreadSummary = z.infer<typeof ThreadSummarySchema>;

export const CreateThreadRequestSchema = z.object({
  targetKind: ThreadTargetKindSchema,
  targetId: z.string().min(1),
});
export type CreateThreadRequest = z.infer<typeof CreateThreadRequestSchema>;

export const DISCUSS_MESSAGE_MAX = 2000;

/** regenerate=true 时不新增用户消息，只针对已有的最后一条用户消息重新回复（失败或停止后重试） */
export const DiscussRequestSchema = z.object({
  message: z.string().trim().min(1).max(DISCUSS_MESSAGE_MAX).optional(),
  quick: QuickAskSchema.optional(),
  regenerate: z.boolean().optional(),
}).refine((value) => value.regenerate === true || value.message !== undefined, { message: 'message 必填' });
export type DiscussRequest = z.infer<typeof DiscussRequestSchema>;

export const DiscussEventSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('start'), threadId: z.string(), userMessage: ThreadMessageSchema.nullable(), model: z.string() }),
  /** 推理模型先输出思考再输出正文：收到第一段思考时发一次，界面据此显示「正在思考」，思考内容不转发 */
  z.object({ t: z.literal('thinking') }),
  z.object({ t: z.literal('delta'), text: z.string() }),
  z.object({ t: z.literal('ref'), index: z.number().int().nonnegative(), ref: MessageRefSchema }),
  z.object({ t: z.literal('done'), messageId: z.string(), message: ThreadMessageSchema }),
  z.object({ t: z.literal('error'), code: z.string(), message: z.string() }),
]);
export type DiscussEvent = z.infer<typeof DiscussEventSchema>;

/** 用户结论的审阅状态：用户亲手写的，没有「草稿」一档 */
export const ConclusionReviewSchema = z.enum(['confirmed', 'discussing', 'needs_reread', 'disputed']);
export type ConclusionReview = z.infer<typeof ConclusionReviewSchema>;

export const ConclusionSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  threadId: z.string().nullable(),
  targetKind: ThreadTargetKindSchema,
  targetId: z.string(),
  bodyMd: z.string(),
  appliesWhen: z.string().nullable(),
  notWhen: z.string().nullable(),
  review: ConclusionReviewSchema,
  primary: z.boolean(),
  /** 编辑正文时新起一行，旧行保留并由新行指向 */
  supersedes: z.string().nullable(),
  at: z.string(),
});
export type Conclusion = z.infer<typeof ConclusionSchema>;

export const CONCLUSION_BODY_MAX = 2000;

export const CreateConclusionRequestSchema = z.object({
  bodyMd: z.string().trim().min(1).max(CONCLUSION_BODY_MAX),
  appliesWhen: z.string().trim().max(200).optional(),
  notWhen: z.string().trim().max(200).optional(),
  review: ConclusionReviewSchema,
});
export type CreateConclusionRequest = z.infer<typeof CreateConclusionRequestSchema>;

export const PatchConclusionRequestSchema = z.object({
  bodyMd: z.string().trim().min(1).max(CONCLUSION_BODY_MAX).optional(),
  appliesWhen: z.string().trim().max(200).nullable().optional(),
  notWhen: z.string().trim().max(200).nullable().optional(),
  review: ConclusionReviewSchema.optional(),
  primaryFlag: z.boolean().optional(),
});
export type PatchConclusionRequest = z.infer<typeof PatchConclusionRequestSchema>;

export const NODE_TITLE_MIN = 2;
export const NODE_TITLE_MAX = 40;
export const NODE_SUMMARY_MAX = 600;

export const PatchNodeRequestSchema = z.object({
  title: z.string().trim().min(NODE_TITLE_MIN).max(NODE_TITLE_MAX).optional(),
  summaryMd: z.string().max(NODE_SUMMARY_MAX).optional(),
  type: z.string().min(1).optional(),
  attrs: z.record(z.unknown()).optional(),
  review: NodeReviewSchema.optional(),
  note: z.string().trim().max(200).optional(),
});
export type PatchNodeRequest = z.infer<typeof PatchNodeRequestSchema>;

export const PatchNodeResponseSchema = z.object({ node: GraphNodeSchema });
export type PatchNodeResponse = z.infer<typeof PatchNodeResponseSchema>;

/** 409 STALE_WRITE 的 detail：服务端当前版本，界面据此给出差异，不自动合并 */
export const StaleWriteDetailSchema = z.object({ current: GraphNodeSchema });
export type StaleWriteDetail = z.infer<typeof StaleWriteDetailSchema>;

export const EvidenceRoleSchema = z.enum(['supports', 'contradicts', 'illustrates']);
export type EvidenceRole = z.infer<typeof EvidenceRoleSchema>;

export const AddEvidenceRequestSchema = z.object({
  quote: z.string().trim().min(6).max(600),
  nearBlock: z.number().int().optional(),
  role: EvidenceRoleSchema,
  reason: z.string().trim().max(200).optional(),
});
export type AddEvidenceRequest = z.infer<typeof AddEvidenceRequestSchema>;

export const RemoveEvidenceRequestSchema = z.object({ reason: z.string().trim().max(200).optional() });
export type RemoveEvidenceRequest = z.infer<typeof RemoveEvidenceRequestSchema>;

export const RelocateResponseSchema = z.object({
  status: z.enum(['resolved', 'unresolved']),
  anchor: EvidenceAnchorSchema.optional(),
  candidates: z.number().int().nonnegative(),
});
export type RelocateResponse = z.infer<typeof RelocateResponseSchema>;

export const AddEdgeRequestSchema = z.object({
  to: z.string().min(1),
  type: z.string().min(1),
  note: z.string().trim().max(200).optional(),
});
export type AddEdgeRequest = z.infer<typeof AddEdgeRequestSchema>;

/** 修订的操作种类：字段编辑可回滚到修改前；证据、关系操作回滚为反向操作 */
export const RevisionOpSchema = z.enum(['edit', 'revert', 'evidence.add', 'evidence.remove', 'evidence.restore', 'evidence.relocate', 'edge.add', 'edge.remove']);
export type RevisionOp = z.infer<typeof RevisionOpSchema>;

export const NodeContentSnapshotSchema = z.object({
  type: z.string(),
  title: z.string(),
  summary: z.string(),
  attrs: z.record(z.unknown()),
  review: NodeReviewSchema,
});
export type NodeContentSnapshot = z.infer<typeof NodeContentSnapshotSchema>;

export const NodeRevisionSchema = z.object({
  id: z.string(),
  nodeId: z.string(),
  seq: z.number().int().positive(),
  op: RevisionOpSchema,
  /** edit / revert：改动后的字段值；证据、关系操作：{ evidenceId | edgeId, quote | type, ... } */
  patch: z.record(z.unknown()),
  before: NodeContentSnapshotSchema,
  note: z.string().nullable(),
  at: z.string(),
  /** 是否还能回滚（目标已不存在、或已是当前状态时为 false） */
  revertible: z.boolean(),
});
export type NodeRevision = z.infer<typeof NodeRevisionSchema>;

export const RevertRequestSchema = z.object({ revisionId: z.string().min(1) });
export type RevertRequest = z.infer<typeof RevertRequestSchema>;

export const RecheckRequestSchema = z.object({
  chapterFrom: z.number().int().positive(),
  chapterTo: z.number().int().positive(),
  depth: RunDepthSchema.optional(),
});
export type RecheckRequest = z.infer<typeof RecheckRequestSchema>;

/** 节点类型的属性字段描述：渲染层不能引用 core 的 zod schema，按它生成属性编辑器 */
export const AttrFieldSchema = z.object({
  key: z.string(),
  kind: z.enum(['string', 'string[]', 'enum', 'boolean', 'int']),
  options: z.array(z.string()).optional(),
});
export type AttrField = z.infer<typeof AttrFieldSchema>;

export const LensTypesResponseSchema = z.object({
  nodeTypes: z.array(z.object({ type: z.string(), label: z.string(), question: z.string(), fields: z.array(AttrFieldSchema) })),
  /** structural=true 的关系（包含）表示上下层依赖，参与失效计算；其余是叙事关系 */
  relationTypes: z.array(z.object({ type: z.string(), label: z.string(), guide: z.string(), structural: z.boolean() })),
});
export type LensTypesResponse = z.infer<typeof LensTypesResponseSchema>;

export const ReviewCountsSchema = z.object({
  draft: z.number().int().nonnegative(),
  discussing: z.number().int().nonnegative(),
  needs_reread: z.number().int().nonnegative(),
  disputed: z.number().int().nonnegative(),
  confirmed: z.number().int().nonnegative(),
});
export type ReviewCounts = z.infer<typeof ReviewCountsSchema>;

export const ReviewStatsRowSchema = z.object({
  nodeType: z.string(),
  depth: RunDepthSchema,
  modelId: z.string(),
  counts: ReviewCountsSchema,
  /** 用户改过标题或摘要的节点数（来自 node_revision） */
  edited: z.number().int().nonnegative(),
});
export type ReviewStatsRow = z.infer<typeof ReviewStatsRowSchema>;

export const ReviewStatsResponseSchema = z.object({ rows: z.array(ReviewStatsRowSchema) });
export type ReviewStatsResponse = z.infer<typeof ReviewStatsResponseSchema>;
