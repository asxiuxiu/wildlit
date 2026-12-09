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
  /** 这个角度要回答的问题。写进提示词，检查器也展示它，让用户判断节点答没答上 */
  question: string;
  /** 回答时该看原文的哪里、问什么。写进提示词，不参与校验 */
  guide: string;
}

export const NODE_TYPE_REGISTRY: Record<string, NodeTypeDef> = {
  opening_mode: {
    type: 'opening_mode',
    label: '开篇方式',
    attrsSchema: OpeningModeAttrsSchema,
    question: '开篇第一段用什么把读者按进故事里？',
    guide: '第一段到第一次场景转换之间，作者用什么让读者停不下来；同样重要的是跳过了哪些常规交代（写进 skipped）。',
  },
  protagonist_setup: {
    type: 'protagonist_setup',
    label: '主角建立',
    attrsSchema: ProtagonistSetupAttrsSchema,
    question: '主角在第几段出现，读者第一眼知道他什么？',
    guide: '主角在第几段出现，读者第一眼知道他什么、还不知道什么；没交代的那部分往往就是追读的钩子。',
  },
  desire_conflict: {
    type: 'desire_conflict',
    label: '欲望与困境',
    attrsSchema: DesireConflictAttrsSchema,
    question: '他想要什么，什么挡着，失败会失去什么？',
    guide: '他想要什么、什么挡着、失败会失去什么；留意欲望在范围内是否被事件替换或升级。',
  },
  first_conflict: {
    type: 'first_conflict',
    label: '首个冲突',
    attrsSchema: FirstConflictAttrsSchema,
    question: '第一个冲突由谁触发，如何升级？',
    guide: '第一个真正的冲突由谁或什么触发，压力怎样一步步加码；冲突不一定是打斗，也可能是一次信息冲击。',
  },
  info_delivery: {
    type: 'info_delivery',
    label: '信息投放',
    attrsSchema: InfoDeliveryAttrsSchema,
    question: '世界观信息是嵌在行动里，还是停下来讲解？',
    guide: '世界观和设定信息嵌在什么动作或场景里，有没有停下来讲解，信息是否被人物质疑、打断或降级。',
  },
  expectation: {
    type: 'expectation',
    label: '期待',
    attrsSchema: ExpectationAttrsSchema,
    question: '读到这里，读者最想知道的是什么？',
    guide: '此刻读者最想知道的具体问题是什么、在哪一段形成、凭什么强；写成读者会问的那句话。',
  },
  chapter_hook: {
    type: 'chapter_hook',
    label: '章末钩子',
    attrsSchema: ChapterHookAttrsSchema,
    question: '这一章结束时，读者还想知道什么？',
    guide: '每章最后几段留下的未解问题与拉力来源；一章一个节点，chapter 写章序号。',
  },
};

export function getNodeType(type: string): NodeTypeDef | undefined {
  return NODE_TYPE_REGISTRY[type];
}

export function isValidNodeType(type: string): boolean {
  return type in NODE_TYPE_REGISTRY;
}
