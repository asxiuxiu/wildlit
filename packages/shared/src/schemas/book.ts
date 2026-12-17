import { z } from 'zod';

export const CharsetSchema = z.enum(['utf-8', 'utf-16le', 'utf-16be', 'gb18030', 'gbk']);
export type Charset = z.infer<typeof CharsetSchema>;

export const CharsetChoiceSchema = z.union([z.literal('auto'), CharsetSchema]);
export type CharsetChoice = z.infer<typeof CharsetChoiceSchema>;

export const BlockKindSchema = z.enum(['paragraph', 'heading', 'blank']);
export type BlockKind = z.infer<typeof BlockKindSchema>;

export const BlockItemSchema = z.object({
  id: z.number().int(),
  kind: BlockKindSchema,
});
export type BlockItem = z.infer<typeof BlockItemSchema>;

export const BlockTextSchema = z.object({
  id: z.number().int(),
  text: z.string(),
  kind: BlockKindSchema,
});
export type BlockText = z.infer<typeof BlockTextSchema>;

export const ChapterDraftSchema = z.object({
  ordinal: z.number().int().positive(),
  title: z.string(),
  chars: z.number().int().nonnegative(),
  confidence: z.number().min(0).max(1),
  reasons: z.array(z.string()),
  startBlock: z.number().int(),
  endBlock: z.number().int(),
  volume: z.string().optional(),
});
export type ChapterDraft = z.infer<typeof ChapterDraftSchema>;

export const ChapterRowSchema = z.object({
  ordinal: z.number().int().positive(),
  title: z.string(),
  chars: z.number().int().nonnegative(),
  startBlock: z.number().int(),
  endBlock: z.number().int(),
  confidence: z.number(),
  source: z.enum(['detected', 'user', 'merged']),
  volume: z.string().optional(),
});
export type ChapterRow = z.infer<typeof ChapterRowSchema>;

export const ReadPositionSchema = z.object({
  chapterOrdinal: z.number().int().positive(),
  blockId: z.number().int(),
  offsetInBlock: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type ReadPosition = z.infer<typeof ReadPositionSchema>;

export const BookSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  charCount: z.number().int(),
  chapterCount: z.number().int(),
  charset: CharsetSchema,
  importedAt: z.string(),
  sourceMissing: z.boolean(),
  readPosition: ReadPositionSchema.nullable(),
});
export type BookSummary = z.infer<typeof BookSummarySchema>;

/** 按书查找已保存的线索。只返回摘要与定位键，不展开其他书或私密对话。 */
export const BookIndexSchema = z.object({
  terms: z.array(z.object({
    nodeId: z.string(), runId: z.string(), term: z.string(), category: z.string(), context: z.string(), usage: z.string(),
    quote: z.string().nullable(), chapter: z.number().int().nullable(),
  })),
  discussions: z.array(z.object({
    nodeId: z.string(), runId: z.string(), title: z.string(), messages: z.number().int(), at: z.string(),
  })),
  notes: z.array(z.object({ topic: z.boolean().optional(), id: z.string(), title: z.string(), updatedAt: z.string() })),
});
export type BookIndex = z.infer<typeof BookIndexSchema>;
