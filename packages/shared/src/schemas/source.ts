import { z } from 'zod';

export const ProviderProtocolSchema = z.enum(['openai-chat', 'anthropic-chat']);
export type ProviderProtocol = z.infer<typeof ProviderProtocolSchema>;


export const ModelInfoSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  contextWindow: z.number().int().positive().nullable(),
});
export type ModelInfo = z.infer<typeof ModelInfoSchema>;

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

export const ProviderHeadersSchema = z.record(
  z.string().regex(HEADER_NAME, '请求头名称不合法'),
  z.string().refine((value) => !/[\r\n]/.test(value), '请求头内容不能包含换行'),
);
export type ProviderHeaders = z.infer<typeof ProviderHeadersSchema>;

export const ProviderPresetSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  protocol: ProviderProtocolSchema,
  baseUrl: z.string().url(),
  headers: ProviderHeadersSchema.optional(),
  models: z.array(ModelInfoSchema),
});
export type ProviderPreset = z.infer<typeof ProviderPresetSchema>;

export const SourceTestResultSchema = z.object({
  ok: z.boolean(),
  at: z.string(),
  code: z.string().optional(),
});
export type SourceTestResult = z.infer<typeof SourceTestResultSchema>;

export const TrialKindSchema = z.enum(['short', 'structured', 'correction']);
export type TrialKind = z.infer<typeof TrialKindSchema>;
export const ModelTrialRequestSchema = z.object({
  sourceId: z.string().min(1),
  modelId: z.string().min(1),
  version: z.string().regex(/^[a-f0-9]{64}$/),
  kind: TrialKindSchema,
}).strict();
export type ModelTrialRequest = z.infer<typeof ModelTrialRequestSchema>;
export const ModelTrialRecordSchema = ModelTrialRequestSchema.extend({
  at: z.string().datetime(),
  result: z.enum(['received', 'matched', 'mismatch']),
  elapsedMs: z.number().int().nonnegative(),
  tokensIn: z.number().int().nonnegative(),
  tokensOut: z.number().int().nonnegative(),
});
export type ModelTrialRecord = z.infer<typeof ModelTrialRecordSchema>;
export const ModelTrialResponseSchema = z.object({
  record: ModelTrialRecordSchema,
  sample: z.string().max(800),
});
export type ModelTrialResponse = z.infer<typeof ModelTrialResponseSchema>;

export const SourceSummarySchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  protocol: ProviderProtocolSchema,
  baseUrl: z.string().url(),
  hasKey: z.boolean(),
  maskedKey: z.string().nullable(),
  /** 保存过 Key 但现在解不开：设置里标出，要重新填写 */
  keyUnreadable: z.boolean().optional(),
  hasDevKey: z.boolean().optional(),
  models: z.array(ModelInfoSchema),
  lastTest: SourceTestResultSchema.nullable(),
  trialVersion: z.string().optional(),
  trials: z.array(ModelTrialRecordSchema).optional(),
});
export type SourceSummary = z.infer<typeof SourceSummarySchema>;

export const SourceCreateSchema = z.object({
  presetKey: z.string().min(1).optional(),
  name: z.string().min(1),
  protocol: ProviderProtocolSchema,
  baseUrl: z.string().url(),
  apiKey: z.string().min(1),
  models: z.array(ModelInfoSchema),
});
export type SourceCreate = z.infer<typeof SourceCreateSchema>;

export const SourcePatchSchema = z.object({
  name: z.string().min(1).optional(),
  baseUrl: z.string().url().optional(),
  apiKey: z.string().min(1).optional(),
  models: z.array(ModelInfoSchema).optional(),
});
export type SourcePatch = z.infer<typeof SourcePatchSchema>;

export const SourceTestOkSchema = z.object({
  ok: z.literal(true),
  models: z.array(ModelInfoSchema),
});
export const SourceTestFailSchema = z.object({
  ok: z.literal(false),
  code: z.string(),
  message: z.string(),
  retryable: z.boolean(),
});
export const SourceTestResponseSchema = z.union([SourceTestOkSchema, SourceTestFailSchema]);
export type SourceTestResponse = z.infer<typeof SourceTestResponseSchema>;

export const ModelRefSchema = z.object({
  sourceId: z.string(),
  modelId: z.string(),
});
export type ModelRef = z.infer<typeof ModelRefSchema>;

export const DefaultModelGetSchema = ModelRefSchema.nullable();
export type DefaultModelGet = z.infer<typeof DefaultModelGetSchema>;
