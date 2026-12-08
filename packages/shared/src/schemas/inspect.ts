import { z } from 'zod';
import { BlockItemSchema, BlockTextSchema, ChapterDraftSchema, CharsetChoiceSchema, CharsetSchema } from './book';

export const InspectRequestSchema = z.object({
  path: z.string().min(1),
  charset: CharsetChoiceSchema.optional(),
  /** 预览阶段可关闭软折行合并，默认开启 */
  mergeSoftWraps: z.boolean().optional(),
});
export type InspectRequest = z.infer<typeof InspectRequestSchema>;

export const InspectMetaSchema = z.object({
  title: z.string(),
  charCount: z.number().int(),
  byteSize: z.number().int(),
  charset: CharsetSchema,
  replacementCount: z.number().int(),
});
export type InspectMeta = z.infer<typeof InspectMetaSchema>;

export const InspectWarningSchema = z.object({
  code: z.string(),
  message: z.string(),
});
export type InspectWarning = z.infer<typeof InspectWarningSchema>;

export const InspectResponseSchema = z.object({
  token: z.string(),
  meta: InspectMetaSchema,
  chapters: z.array(ChapterDraftSchema),
  blocks: z.array(BlockItemSchema),
  warnings: z.array(InspectWarningSchema),
});
export type InspectResponse = z.infer<typeof InspectResponseSchema>;

export const InspectBlocksResponseSchema = z.object({
  blocks: z.array(BlockTextSchema),
});
export type InspectBlocksResponse = z.infer<typeof InspectBlocksResponseSchema>;

export const CommitChapterSchema = z.object({
  ordinal: z.number().int().positive(),
  title: z.string().min(1).max(80),
  startBlock: z.number().int(),
  endBlock: z.number().int(),
});
export type CommitChapter = z.infer<typeof CommitChapterSchema>;

export const CommitRequestSchema = z.object({
  token: z.string().min(1),
  chapters: z.array(CommitChapterSchema).min(1),
});
export type CommitRequest = z.infer<typeof CommitRequestSchema>;

export const CommitResponseSchema = z.object({
  bookId: z.string(),
  chapterCount: z.number().int(),
  elapsedMs: z.number(),
});
export type CommitResponse = z.infer<typeof CommitResponseSchema>;

export const ResliceRequestSchema = z.object({
  chapters: z.array(CommitChapterSchema).min(1),
  reason: z.enum(['split', 'merge', 'rename', 'manual']),
});
export type ResliceRequest = z.infer<typeof ResliceRequestSchema>;

export const ResliceResponseSchema = z.object({
  ok: z.boolean(),
  chapterCount: z.number().int(),
});
export type ResliceResponse = z.infer<typeof ResliceResponseSchema>;
