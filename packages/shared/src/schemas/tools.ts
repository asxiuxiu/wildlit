import { z } from 'zod';

export const ToolNameSchema = z.enum([
  'list_chapters',
  'read_blocks',
  'search_book',
  'create_node',
  'create_edge',
  'request_scope_expand',
  'conclude',
]);
export type ToolName = z.infer<typeof ToolNameSchema>;

export const ListChaptersInputSchema = z.object({});
export type ListChaptersInput = z.infer<typeof ListChaptersInputSchema>;

export const ListChaptersOutputSchema = z.object({
  chapters: z.array(
    z.object({
      ordinal: z.number().int().positive(),
      title: z.string(),
      chars: z.number().int().nonnegative(),
      /** 章内段号上限：read_blocks 的 from/to 取 1..paragraphs */
      paragraphs: z.number().int().nonnegative(),
    }),
  ),
});
export type ListChaptersOutput = z.infer<typeof ListChaptersOutputSchema>;

/**
 * 按章读取优先：只要给了 chapter 就按章内段号读，from 缺省或 ≤ 0 视为 1，to 缺省读到 from 后 99 段；
 * 混带的 blockFrom/blockTo 会被忽略。按 blockFrom/blockTo 读取只用于跨章连续读取。
 */
export const ReadBlocksInputSchema = z.union([
  z.object({
    chapter: z.number().int().positive(),
    from: z.number().int().nonnegative().optional(),
    to: z.number().int().positive().optional(),
    maxChars: z.number().int().positive().optional(),
  }),
  z.object({
    blockFrom: z.number().int().positive(),
    blockTo: z.number().int().positive(),
    maxChars: z.number().int().positive().optional(),
  }),
]);
export type ReadBlocksInput = z.infer<typeof ReadBlocksInputSchema>;

export const ReadBlocksOutputSchema = z.object({
  blocks: z.array(
    z.object({
      id: z.number().int(),
      chapter: z.number().int().positive(),
      text: z.string(),
    }),
  ),
  truncated: z.boolean(),
  chars: z.number().int().nonnegative(),
  /** 实际读到的章与章内段号范围，供模型续读 */
  chapter: z.number().int().positive().optional(),
  from: z.number().int().positive().optional(),
  to: z.number().int().positive().optional(),
  paragraphs: z.number().int().nonnegative().optional(),
  nextFrom: z.number().int().positive().optional(),
});
export type ReadBlocksOutput = z.infer<typeof ReadBlocksOutputSchema>;

export const SearchBookInputSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().positive().max(50).optional(),
});
export type SearchBookInput = z.infer<typeof SearchBookInputSchema>;

export const SearchBookOutputSchema = z.object({
  hits: z.array(
    z.object({
      blockId: z.number().int(),
      chapter: z.number().int().positive(),
      excerpt: z.string(),
      outOfScope: z.boolean().optional(),
    }),
  ),
});
export type SearchBookOutput = z.infer<typeof SearchBookOutputSchema>;

export const EvidenceInputSchema = z.object({
  quote: z.string().min(12),
  nearBlock: z.number().int().positive().optional(),
});
export type EvidenceInput = z.infer<typeof EvidenceInputSchema>;

export const CreateNodeInputSchema = z.object({
  type: z.string().min(1),
  title: z.string().min(2).max(40),
  summary: z.string().min(10).max(600),
  evidence: z.array(EvidenceInputSchema),
  attrs: z.record(z.unknown()),
});
export type CreateNodeInput = z.infer<typeof CreateNodeInputSchema>;

/** 一句话足够时可以省略补充说明，原文仍需逐字核对。 */
export const ReadingAnswerInputSchema = z.object({
  title: z.string().trim().min(2).max(40),
  summary: z.string().trim().max(600).optional(),
  evidence: z.array(EvidenceInputSchema).min(1).max(2),
});

export const CreateNodeOutputSchema = z.union([
  z.object({
    ok: z.literal(true),
    nodeId: z.string(),
    evidence: z.array(
      z.object({
        index: z.number().int().nonnegative(),
        status: z.enum(['resolved', 'unresolved']),
      }),
    ),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.string(),
    index: z.number().int().nonnegative().optional(),
    quote: z.string().optional(),
    hint: z.string().optional(),
  }),
]);
export type CreateNodeOutput = z.infer<typeof CreateNodeOutputSchema>;

export const CreateEdgeInputSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  type: z.string().min(1),
  note: z.string().trim().min(1),
  /** 关系的理由写在 note；证据可省略 */
  evidence: z.array(EvidenceInputSchema).optional(),
});
export type CreateEdgeInput = z.infer<typeof CreateEdgeInputSchema>;

export const CreateEdgeOutputSchema = z.union([
  z.object({
    ok: z.literal(true),
    edgeId: z.string(),
    duplicate: z.boolean().optional(),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.string(),
    hint: z.string().optional(),
  }),
]);
export type CreateEdgeOutput = z.infer<typeof CreateEdgeOutputSchema>;

export const RequestScopeExpandInputSchema = z.object({
  reason: z.string().min(1),
  chapters: z.array(z.number().int().positive()),
});
export type RequestScopeExpandInput = z.infer<typeof RequestScopeExpandInputSchema>;

export const RequestScopeExpandOutputSchema = z.union([
  z.object({
    ok: z.literal(true),
    allowedChapters: z.array(z.number().int().positive()),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.string(),
  }),
]);
export type RequestScopeExpandOutput = z.infer<typeof RequestScopeExpandOutputSchema>;

export const ConcludeInputSchema = z.object({
  summary: z.string().min(1),
});
export type ConcludeInput = z.infer<typeof ConcludeInputSchema>;

export const ConcludeOutputSchema = z.object({
  ok: z.literal(true),
});
export type ConcludeOutput = z.infer<typeof ConcludeOutputSchema>;
