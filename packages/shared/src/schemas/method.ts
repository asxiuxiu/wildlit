import { z } from 'zod';

/**
 * S7：方法库。用户方法与 AI 建议草稿物理分开（method / method_draft 两张表、两条写入路径），
 * AI 只写 method_draft；方法只由用户的保存接口写入（METH-006、S7 §6）。
 */

export const METHOD_NAME_MAX = 40;
export const METHOD_TEXT_MAX = 1200;

/** 方法里不得携带可执行脚本或模板语法（S7 §6）：标签、模板占位、脚本协议一律拒绝 */
export const METHOD_FORBIDDEN_SYNTAX = /<\s*\/?\s*[a-z!][^>]*>|\{\{|\}\}|\$\{|<%|%>|\{%|%\}|javascript:/i;

const plain = (max: number) => z.string().max(max).refine((value) => !METHOD_FORBIDDEN_SYNTAX.test(value), { message: '不能包含标签、模板占位或脚本' });

/** 方法从哪里来：结论卡片、讨论侧栏、练习复盘，或直接新建 */
export const MethodSourceKindSchema = z.enum(['conclusion', 'thread', 'review', 'manual']);
export type MethodSourceKind = z.infer<typeof MethodSourceKindSchema>;

export const MethodLinkKindSchema = z.enum(['conclusion', 'exercise', 'node', 'book']);
export type MethodLinkKind = z.infer<typeof MethodLinkKindSchema>;

export const METHOD_FIELD_LABELS = {
  name: '名称',
  claim: '主张',
  appliesWhen: '适用条件',
  notWhen: '不适用条件',
  explanation: '我的解释',
} as const;
export type MethodField = keyof typeof METHOD_FIELD_LABELS;

/** 「主张」「不适用条件」「我的解释」必填（S7 §1），名称也必填才能在库里找到 */
export const METHOD_REQUIRED_FIELDS: MethodField[] = ['name', 'claim', 'notWhen', 'explanation'];

/** 保存请求：字段先按最大长度与禁用语法校验；缺项由服务端逐项指出（400 METHOD_INCOMPLETE，detail.missing） */
export const MethodFieldsSchema = z.object({
  name: plain(METHOD_NAME_MAX),
  claim: plain(METHOD_TEXT_MAX),
  appliesWhen: plain(METHOD_TEXT_MAX),
  notWhen: plain(METHOD_TEXT_MAX),
  explanation: plain(METHOD_TEXT_MAX),
});
export type MethodFields = z.infer<typeof MethodFieldsSchema>;

export const MethodSourceRefSchema = z.object({
  kind: MethodSourceKindSchema,
  /** conclusion: 结论 id；thread: 讨论线程 id；review: 作答（复盘所在轮次）id；manual: 省略 */
  id: z.string().min(1).optional(),
});
export type MethodSourceRef = z.infer<typeof MethodSourceRefSchema>;

export const CreateMethodRequestSchema = MethodFieldsSchema.extend({
  source: MethodSourceRefSchema,
  /** 采纳的 AI 草稿：只记来源关系，不复制它的内容 */
  draftId: z.string().optional(),
});
export type CreateMethodRequest = z.infer<typeof CreateMethodRequestSchema>;

export const PatchMethodRequestSchema = MethodFieldsSchema;
export type PatchMethodRequest = z.infer<typeof PatchMethodRequestSchema>;

/** 关联一个案例：服务端从它推出所在节点与书，一并关联 */
export const AddMethodLinkRequestSchema = z.object({ kind: z.enum(['conclusion', 'exercise', 'node']), refId: z.string().min(1) });
export type AddMethodLinkRequest = z.infer<typeof AddMethodLinkRequestSchema>;

export const MethodLinkSchema = z.object({
  kind: MethodLinkKindSchema,
  refId: z.string(),
  label: z.string(),
  bookId: z.string().nullable(),
  /** 能跳回去的位置：节点所在的分析、练习 */
  runId: z.string().nullable(),
  nodeId: z.string().nullable(),
  at: z.string(),
});
export type MethodLink = z.infer<typeof MethodLinkSchema>;

/** 关联案例按书分组；不排序「哪本书更好」（METH-005），按关联时间 */
export const MethodCaseGroupSchema = z.object({
  bookId: z.string().nullable(),
  bookTitle: z.string(),
  links: z.array(MethodLinkSchema),
});
export type MethodCaseGroup = z.infer<typeof MethodCaseGroupSchema>;

export const MethodSchema = MethodFieldsSchema.extend({
  id: z.string(),
  origin: z.literal('user'),
  source: z.object({ kind: MethodSourceKindSchema, id: z.string().nullable(), label: z.string() }),
  bookCount: z.number().int().nonnegative(),
  exerciseCount: z.number().int().nonnegative(),
  caseCount: z.number().int().nonnegative(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Method = z.infer<typeof MethodSchema>;

export const MethodDetailSchema = MethodSchema.extend({
  cases: z.array(MethodCaseGroupSchema),
  /** 从方法发起分析时预选的镜头与章节（来自关联节点） */
  analysisHint: z.object({ bookId: z.string(), lensKey: z.string(), lensVersion: z.number().int(), chapterFrom: z.number().int(), chapterTo: z.number().int() }).nullable(),
});
export type MethodDetail = z.infer<typeof MethodDetailSchema>;

/** 方法编辑器的来源说明：用户自己的文字可以作为初值，AI 消息只给摘要不进表单 */
export const MethodSourcePreviewSchema = z.object({
  kind: MethodSourceKindSchema,
  id: z.string().nullable(),
  label: z.string(),
  bookId: z.string().nullable(),
  /** 来源里属于用户自己的文字（结论正文与条件、复盘），界面上可作初值 */
  userText: z.object({ claim: z.string(), appliesWhen: z.string(), notWhen: z.string() }).nullable(),
  /** 只读展示：节点摘要、讨论摘录、练习目标与复盘 */
  excerpt: z.array(z.object({ role: z.enum(['user', 'ai', 'source']), text: z.string() })),
});
export type MethodSourcePreview = z.infer<typeof MethodSourcePreviewSchema>;

/* ---------- AI 建议草稿（只在草稿区，未入库） ---------- */

export const MethodDraftPayloadSchema = z.object({
  name: z.string(),
  claim: z.string(),
  appliesWhen: z.string(),
  notWhen: z.string(),
  /** 来源与不确定性：AI 说明它依据什么、哪里还没验证 */
  uncertainty: z.string(),
});
export type MethodDraftPayload = z.infer<typeof MethodDraftPayloadSchema>;

export const MethodDraftSchema = z.object({
  id: z.string(),
  bookId: z.string().nullable(),
  source: z.object({ kind: MethodSourceKindSchema, id: z.string().nullable(), label: z.string() }),
  status: z.enum(['pending', 'ready', 'failed']),
  payload: MethodDraftPayloadSchema.nullable(),
  error: z.object({ code: z.string(), message: z.string() }).nullable(),
  createdAt: z.string(),
});
export type MethodDraft = z.infer<typeof MethodDraftSchema>;

export const SuggestMethodRequestSchema = z.object({ source: MethodSourceRefSchema });
export type SuggestMethodRequest = z.infer<typeof SuggestMethodRequestSchema>;
