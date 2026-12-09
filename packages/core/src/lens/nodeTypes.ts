import { z } from 'zod';

export const OpeningModeSchema = z.enum([
  '危机切入',
  '身份反差',
  '金手指',
  '谜题',
  '日常异常',
  '强情绪',
  '目标驱动',
  '其他',
]);
export type OpeningMode = z.infer<typeof OpeningModeSchema>;

export const OpeningModeAttrsSchema = z.object({
  mode: OpeningModeSchema,
  skipped: z.array(z.string()),
});
export type OpeningModeAttrs = z.infer<typeof OpeningModeAttrsSchema>;

export const ProtagonistSetupAttrsSchema = z.object({
  appearsAt: z.string(),
  readerKnows: z.array(z.string()),
  unknown: z.array(z.string()),
});
export type ProtagonistSetupAttrs = z.infer<typeof ProtagonistSetupAttrsSchema>;

export const DesireConflictAttrsSchema = z.object({
  want: z.string(),
  obstacle: z.string(),
  stakes: z.string(),
});
export type DesireConflictAttrs = z.infer<typeof DesireConflictAttrsSchema>;

export const FirstConflictAttrsSchema = z.object({
  opponent: z.string(),
  trigger: z.string(),
  escalation: z.string(),
});
export type FirstConflictAttrs = z.infer<typeof FirstConflictAttrsSchema>;

export const InfoDeliveryAttrsSchema = z.object({
  what: z.array(z.string()),
  embeddedIn: z.string(),
  disrupted: z.boolean(),
});
export type InfoDeliveryAttrs = z.infer<typeof InfoDeliveryAttrsSchema>;

export const ExpectationStrengthSchema = z.enum(['weak', 'medium', 'strong']);
export type ExpectationStrength = z.infer<typeof ExpectationStrengthSchema>;

export const ExpectationAttrsSchema = z.object({
  readerWantsToKnow: z.string(),
  formedAt: z.string(),
  strength: ExpectationStrengthSchema,
});
export type ExpectationAttrs = z.infer<typeof ExpectationAttrsSchema>;

export const ChapterHookTypeSchema = z.enum(['悬念', '反转', '威胁', '承诺', '信息缺口']);
export type ChapterHookType = z.infer<typeof ChapterHookTypeSchema>;

export const ChapterHookAttrsSchema = z.object({
  chapter: z.number().int().positive(),
  hookType: ChapterHookTypeSchema,
  pull: z.string(),
});
export type ChapterHookAttrs = z.infer<typeof ChapterHookAttrsSchema>;

export interface NodeTypeDef {
  type: string;
  label: string;
  attrsSchema: z.ZodType;
}

export const NODE_TYPE_REGISTRY: Record<string, NodeTypeDef> = {
  opening_mode: {
    type: 'opening_mode',
    label: '开篇方式',
    attrsSchema: OpeningModeAttrsSchema,
  },
  protagonist_setup: {
    type: 'protagonist_setup',
    label: '主角建立',
    attrsSchema: ProtagonistSetupAttrsSchema,
  },
  desire_conflict: {
    type: 'desire_conflict',
    label: '欲望与困境',
    attrsSchema: DesireConflictAttrsSchema,
  },
  first_conflict: {
    type: 'first_conflict',
    label: '首个冲突',
    attrsSchema: FirstConflictAttrsSchema,
  },
  info_delivery: {
    type: 'info_delivery',
    label: '信息投放',
    attrsSchema: InfoDeliveryAttrsSchema,
  },
  expectation: {
    type: 'expectation',
    label: '期待',
    attrsSchema: ExpectationAttrsSchema,
  },
  chapter_hook: {
    type: 'chapter_hook',
    label: '章末钩子',
    attrsSchema: ChapterHookAttrsSchema,
  },
};

export function getNodeType(type: string): NodeTypeDef | undefined {
  return NODE_TYPE_REGISTRY[type];
}

export function isValidNodeType(type: string): boolean {
  return type in NODE_TYPE_REGISTRY;
}
