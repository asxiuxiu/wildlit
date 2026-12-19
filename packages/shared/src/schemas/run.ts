import { z } from 'zod';
import { ModelRefSchema } from './source';

export const RunStatusSchema = z.enum([
  'queued',
  'running',
  'done',
  'failed',
  'cancelled',
  'awaiting_scope',
]);
export type RunStatus = z.infer<typeof RunStatusSchema>;

export const DeleteRunResponseSchema = z.object({ runId: z.string() });
export type DeleteRunResponse = z.infer<typeof DeleteRunResponseSchema>;

/** 自由提问时单独保留选段，读者可以随时重写问题。选段只提供语境，证据仍须在原文中定位。 */
export const ASK_QUOTE_MAX = 2000;
export const RunSelectionSchema = z.object({
  chapter: z.number().int().positive(),
  /** 章内起始段号，和 read_blocks 的 from 使用同一套编号。 */
  paragraph: z.number().int().positive().optional(),
  quote: z.string().trim().min(1).max(ASK_QUOTE_MAX),
});
export type RunSelection = z.infer<typeof RunSelectionSchema>;

export const RunScopeSchema = z.object({
  bookId: z.string(),
  chapterFrom: z.number().int().positive(),
  chapterTo: z.number().int().positive(),
  selection: RunSelectionSchema.optional(),
});
export type RunScope = z.infer<typeof RunScopeSchema>;

export const RunBudgetSchema = z.object({
  maxSteps: z.number().int().positive(),
  maxChars: z.number().int().positive(),
  maxTokensOut: z.number().int().positive(),
});
export type RunBudget = z.infer<typeof RunBudgetSchema>;

/** 快速：每个角度一个判断；深入：同角度可有多个机制、连出跨章关系、可申请扩大范围 */
export const RunDepthSchema = z.enum(['quick', 'deep']);
export type RunDepth = z.infer<typeof RunDepthSchema>;

/** 每档的默认预算：启动对话框与运行坞展示它，harness 按它停止 */
export const RUN_BUDGETS: Record<RunDepth, RunBudget> = {
  quick: { maxSteps: 60, maxChars: 220_000, maxTokensOut: 180_000 },
  deep: { maxSteps: 100, maxChars: 400_000, maxTokensOut: 320_000 },
};

export const RunUsageSchema = z.object({
  steps: z.number().int().nonnegative(),
  chars: z.number().int().nonnegative(),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
});
export type RunUsage = z.infer<typeof RunUsageSchema>;

export const AnchorSummarySchema = z.object({
  chapterOrdinal: z.number().int().positive(),
  chapterTitle: z.string(),
  blockId: z.number().int(),
  charStart: z.number().int().nonnegative(),
  charEnd: z.number().int().nonnegative(),
  quote: z.string(),
});
export type AnchorSummary = z.infer<typeof AnchorSummarySchema>;

export const RunEventBaseSchema = z.object({
  seq: z.number().int().nonnegative(),
});

export const RunStartEventSchema = RunEventBaseSchema.extend({
  t: z.literal('run.start'),
  runId: z.string(),
  scope: RunScopeSchema,
  model: ModelRefSchema,
  budget: RunBudgetSchema,
  depth: RunDepthSchema.optional(),
});
export type RunStartEvent = z.infer<typeof RunStartEventSchema>;

export const StepStartEventSchema = RunEventBaseSchema.extend({
  t: z.literal('step.start'),
  step: z.number().int().positive(),
});
export type StepStartEvent = z.infer<typeof StepStartEventSchema>;

export const AssistantEventSchema = RunEventBaseSchema.extend({
  t: z.literal('assistant'),
  delta: z.string(),
});
export type AssistantEvent = z.infer<typeof AssistantEventSchema>;

export const ToolStartEventSchema = RunEventBaseSchema.extend({
  t: z.literal('tool.start'),
  callId: z.string(),
  tool: z.string(),
  args: z.unknown(),
  target: AnchorSummarySchema.optional(),
});
export type ToolStartEvent = z.infer<typeof ToolStartEventSchema>;

export const ToolEndEventSchema = RunEventBaseSchema.extend({
  t: z.literal('tool.end'),
  callId: z.string(),
  ok: z.boolean(),
  summary: z.string(),
  durationMs: z.number().int().nonnegative(),
  created: z
    .object({
      kind: z.enum(['node', 'edge']),
      id: z.string(),
      type: z.string(),
      title: z.string(),
    })
    .optional(),
  evidence: z
    .array(
      z.object({
        index: z.number().int().nonnegative(),
        status: z.enum(['resolved', 'unresolved']),
        anchor: AnchorSummarySchema.optional(),
      }),
    )
    .optional(),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});
export type ToolEndEvent = z.infer<typeof ToolEndEventSchema>;

export const ScopeRequestEventSchema = RunEventBaseSchema.extend({
  t: z.literal('scope.request'),
  requestId: z.string(),
  reason: z.string(),
  chapters: z.array(z.number().int().positive()),
  addedChars: z.number().int().nonnegative(),
});
export type ScopeRequestEvent = z.infer<typeof ScopeRequestEventSchema>;

export const BudgetEventSchema = RunEventBaseSchema.extend({
  t: z.literal('budget'),
  used: RunUsageSchema,
});
export type BudgetEvent = z.infer<typeof BudgetEventSchema>;

export const RunEndEventSchema = RunEventBaseSchema.extend({
  t: z.literal('run.end'),
  status: z.enum(['done', 'failed', 'cancelled']),
  stopReason: z.string().optional(),
  usage: z.object({
    tokensIn: z.number().int().nonnegative(),
    tokensOut: z.number().int().nonnegative(),
  }),
  error: z
    .object({
      code: z.string(),
      message: z.string(),
    })
    .optional(),
});
export type RunEndEvent = z.infer<typeof RunEndEventSchema>;

export const RunEventSchema = z.discriminatedUnion('t', [
  RunStartEventSchema,
  StepStartEventSchema,
  AssistantEventSchema,
  ToolStartEventSchema,
  ToolEndEventSchema,
  ScopeRequestEventSchema,
  BudgetEventSchema,
  RunEndEventSchema,
]);
export type RunEvent = z.infer<typeof RunEventSchema>;
