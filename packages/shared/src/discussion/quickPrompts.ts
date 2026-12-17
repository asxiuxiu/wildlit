import type { QuickAsk } from '../schemas/discussion';

/**
 * 快捷提问：按钮只把预填文字放进输入框并聚焦，不直接发送，用户可以改。
 * hint 随请求带给服务端，作为这一轮回复的侧重点，不替代用户原话。
 */
export interface QuickPrompt {
  key: QuickAsk;
  label: string;
  prefill: string;
  hint: string;
}

export const QUICK_PROMPTS: Record<QuickAsk, QuickPrompt> = {
  stance: {
    key: 'stance', label: '换个位置看',
    prefill: '换到这段里最少说话的人那边看，原来的判断还成立吗？',
    hint: '区分原文事实与换位假设。指出谁的利益或经历容易被忽略，追问读者从什么位置看这件事，不揣测用户身份。',
  },
  challenge: {
    key: 'challenge', label: '质疑我的读法',
    prefill: '我的读法是：\n请找出我可能忽略的前提，提出最有力的反驳，再问我一个具体问题。',
    hint: '善意准确复述用户的理由，找最难解释的原文或边界，不为反对而反对。不要评判价值观，也不替用户下结论。',
  },
  adapt: {
    key: 'adapt', label: '换题材试试',
    prefill: '我想换到这样的连载故事里：\n哪些条件值得保留？换了世界规则之后，谁的选择会变？',
    hint: '从原文区分可迁移的机制与不能照搬的细节，追问新的资源、代价与延迟兑现，不代写情节。',
  },
  basis: {
    key: 'basis',
    label: '问判断依据',
    prefill: '这个判断的依据是什么？哪几句原文最能撑住它？',
    hint: '用户在问判断依据：逐条指出撑住这个判断的原文，并说明每句为什么能撑住；撑不住的地方直说。',
  },
  compare: {
    key: 'compare',
    label: '比较两种解释',
    prefill: '我想到另一种解释：\n\n这两种读法放在一起比，哪个更贴原文？',
    hint: '用户要比较两种解释：分别找出支持各自的原文，说明各自能解释什么、解释不了什么；可以两者并存，不必判出唯一答案。',
  },
  insufficient: {
    key: 'insufficient',
    label: '指出证据不足',
    prefill: '我觉得现有证据撑不住这个判断。补一段原文：\n',
    hint: '用户认为证据不足并可能补了原文：先看用户补的原文说明了什么，再判断原判断要不要收窄或改写；用户的原话不要改写。',
  },
  context: {
    key: 'context',
    label: '补充上下文',
    prefill: '补充一点上下文：\n',
    hint: '用户在补充上下文：说明这些上下文会让判断更强、更弱，还是需要换个说法。',
  },
  counter: {
    key: 'counter',
    label: '找反例',
    prefill: '原文里有没有和这个判断相反的地方？',
    hint: '用户在找反例：在给出的原文范围内找和判断相反或不一致的句子；找不到就直说找不到。',
  },
};

export const PRIMARY_QUICK: QuickAsk[] = ['basis', 'compare', 'insufficient'];
export const MORE_QUICK: QuickAsk[] = ['stance', 'challenge', 'adapt', 'context', 'counter'];
