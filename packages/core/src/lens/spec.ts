import { z } from 'zod';

export const LensScopeSchema = z.enum(['chapter-range', 'whole-book']);
export type LensScope = z.infer<typeof LensScopeSchema>;

export const EvidencePolicySchema = z.enum(['required', 'optional', 'none']);
export type EvidencePolicy = z.infer<typeof EvidencePolicySchema>;

export const OutputContractSchema = z.object({
  minNodes: z.number().int().nonnegative(),
  requireEachNodeType: z.boolean(),
});
export type OutputContract = z.infer<typeof OutputContractSchema>;

export const ExerciseHooksSchema = z.object({
  artifactKinds: z.array(z.string()),
  feedbackFocus: z.array(z.string()),
});
export type ExerciseHooks = z.infer<typeof ExerciseHooksSchema>;

export const LensSpecSchema = z.object({
  key: z.string().min(1),
  baseKey: z.string().min(1).optional(),
  version: z.number().int().positive(),
  name: z.string().min(1),
  description: z.string(),
  questions: z.array(z.string()),
  scope: LensScopeSchema,
  minChapters: z.number().int().positive(),
  maxChapters: z.number().int().positive(),
  nodeTypes: z.array(z.string()),
  relationTypes: z.array(z.string()),
  evidencePolicy: EvidencePolicySchema,
  outputContract: OutputContractSchema,
  exerciseHooks: ExerciseHooksSchema.optional(),
});
export type LensSpec = z.infer<typeof LensSpecSchema>;
