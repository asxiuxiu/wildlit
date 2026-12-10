import { z } from 'zod';
import { LanguageExampleAttrsSchema } from '@inkframe/shared';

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

export const ChapterOutlineAttrsSchema = z.object({
  chapter: z.number().int().positive(),
  role: z.string(),
  beats: z.array(z.string()),
  endState: z.string(),
});
export type ChapterOutlineAttrs = z.infer<typeof ChapterOutlineAttrsSchema>;

export const SceneAttrsSchema = z.object({
  chapter: z.number().int().positive(),
  time: z.string(),
  place: z.string(),
  goal: z.string(),
  obstacle: z.string(),
  turn: z.string(),
  result: z.string(),
  aftermath: z.string(),
});
export type SceneAttrs = z.infer<typeof SceneAttrsSchema>;

export const FindingConfidenceSchema = z.enum(['low', 'medium', 'high']);

export const FindingAttrsSchema = z.object({
  mechanism: z.string(),
  condition: z.string(),
  uncertainty: z.string(),
  confidence: FindingConfidenceSchema,
});
export type FindingAttrs = z.infer<typeof FindingAttrsSchema>;

const AtmosphereMechanismAttrsSchema = z.object({
  scene: z.string().trim().min(1).max(100),
  signal: z.string().trim().min(1).max(180),
  technique: z.string().trim().min(1).max(220),
  transfer: z.string().trim().min(1).max(220),
});

export interface NodeTypeDef {
  type: string;
  label: string;
  attrsSchema: z.ZodType;
  /** 这个角度要回答的问题。写进提示词，检查器也展示它，让用户判断节点答没答上 */
  question: string;
  /** 回答时该看原文的哪里、问什么。写进提示词，不参与校验 */
  guide: string;
  /** 按章计数：每章的节点上限（快速 / 深入）。attrs 必须有 chapter 字段 */
  perChapter?: { quick: number; deep: number };
  /** 问题来自运行时读者自己提的问题（自由提问），question 只是兜底 */
  askedByReader?: boolean;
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
    perChapter: { quick: 1, deep: 1 },
  },
  chapter_outline: {
    type: 'chapter_outline',
    label: '章纲',
    attrsSchema: ChapterOutlineAttrsSchema,
    question: '这一章做成了什么事，它在推进里起什么作用？',
    guide: '一章一个节点，chapter 写章序号。标题写这一章推进了什么（不是复述情节）；role 写它在这几章里的作用（建立处境、抬高压力、兑现期待、转向等）；beats 按顺序列 3–6 个推进节拍，每个一句；endState 写章末局面和留给下一章的问题。',
    perChapter: { quick: 1, deep: 1 },
  },
  scene: {
    type: 'scene',
    label: '场景',
    attrsSchema: SceneAttrsSchema,
    question: '这场戏谁想要什么、被什么挡住、怎么转、结果如何？',
    guide: '场景以时间、地点或核心人物的变化为界，一场戏一个节点，按原文顺序建，chapter 写章序号。goal 写这场戏里推动的人想要什么；obstacle 写挡住他的人或事；turn 写局面在哪里转向；result 写这场戏结束时比开始时多了或少了什么；aftermath 写它给后面留下的影响。time / place 写原文能确认的时间和地点，看不出写「未交代」。只是过渡的一两段不单独成场，并进前后场景。',
    perChapter: { quick: 6, deep: 8 },
  },
  finding: {
    type: 'finding',
    label: '发现',
    attrsSchema: FindingAttrsSchema,
    question: '读者提出的问题',
    guide: '每个节点回答读者问题的一个方面，标题是一句判断。mechanism 写作者具体怎么做；condition 写它在这里为什么成立（人物处境、信息差、节奏位置等）；uncertainty 写哪里还拿不准、可能有别的解释，拿得准就写「无」；confidence 只能取 low / medium / high。',
    askedByReader: true,
  },
  atmosphere_mechanism: {
    type: 'atmosphere_mechanism',
    label: '时代感写法',
    attrsSchema: AtmosphereMechanismAttrsSchema,
    question: '哪些具体细节一起写出了这个世界的生活方式？',
    guide: '快速档聚焦一到两个机制。scene 写场合；signal 写细节让读者推断出的身份、习俗或规则；technique 解释几个细节如何在动作或对话中共同起作用；transfer 写换到另一种情境还可以怎样使用。保留架空世界的语境，不推断未经证实的历史事实。',
  },
  language_example: {
    type: 'language_example',
    label: '语料',
    attrsSchema: LanguageExampleAttrsSchema,
    question: '这个原文用词或物象在哪里使用，为什么贴合当时场合？',
    guide: '快速档提取三到五条有代表性的语料。每条一个可检索的词或短语，title 和 term 使用同一个原文词，证据引用包含该词的原句，至少 12 字。category 选称谓、器物、场所、动作、话语、制度与习惯之一；context 写场合及人物，usage 写可迁移的用法。同一场合的同一个词避免重复。语料有助于说明某个写法时，用 illustrates 从语料连到写法。',
  },
};

export function getNodeType(type: string): NodeTypeDef | undefined {
  return NODE_TYPE_REGISTRY[type];
}

export function isValidNodeType(type: string): boolean {
  return type in NODE_TYPE_REGISTRY;
}
