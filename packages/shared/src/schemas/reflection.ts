import { z } from 'zod';

export const READING_LABELS: Record<string, string> = {
  observation: '文本细节', interpretation: '一种读法', alternative: '另一种可能', inquiry: '问问自己', transfer: '换个故事',
};
export const REFLECTION_KINDS = { insight: '认知', question: '命题', material: '素材' } as const;
export const REFLECTION_ORIGINS = { life: '生活观察', thought: '个人思考', reading: '阅读笔记', review: '练习复盘' } as const;
export const STANCES = { open: '还在想', agree: '暂时认同', doubt: '有疑问', revise: '改变了看法' } as const;
export const CONNECTIONS = { related: '联想', supports: '支持', challenges: '反例', contrast: '对照' } as const;
export const MATERIAL_KINDS = { reflection: '积累', method: '方法', conclusion: '我的结论', node: '拆书卡片', review: '练习复盘', passage: '原文摘录' } as const;
export const MaterialKindSchema = z.enum(['reflection', 'method', 'conclusion', 'node', 'review', 'passage']);
export type MaterialKind = z.infer<typeof MaterialKindSchema>;
export const MaterialSchema = z.object({
  kind: MaterialKindSchema, id: z.string().min(1).max(100), title: z.string().max(200), excerpt: z.string().max(1200),
  attribution: z.string().max(240), stamp: z.string().max(100),
  bookId: z.string().max(100).optional(), runId: z.string().max(100).optional(), nodeId: z.string().max(100).optional(),
  exerciseId: z.string().max(100).optional(), chapter: z.number().int().positive().optional(),
});
export type Material = z.infer<typeof MaterialSchema>;
export const PassageInputSchema = z.object({
  bookId: z.string().min(1), chapter: z.number().int().positive(), quote: z.string().trim().min(2).max(1200),
});
export type PassageInput = z.infer<typeof PassageInputSchema>;
export const PassageLocationSchema = z.object({
  material: MaterialSchema, blockId: z.number().int(), charStart: z.number().int(), charEnd: z.number().int(),
});
export type PassageLocation = z.infer<typeof PassageLocationSchema>;
export const ConnectionSchema = MaterialSchema.extend({ relation: z.enum(['related', 'supports', 'challenges', 'contrast']) });
export type Connection = z.infer<typeof ConnectionSchema>;
export const ReflectionInputSchema = z.object({
  kind: z.enum(['insight', 'question', 'material']), origin: z.enum(['life', 'thought', 'reading', 'review']),
  title: z.string().trim().min(1).max(80), body: z.string().trim().max(6000),
  stance: z.enum(['open', 'agree', 'doubt', 'revise']),
  exception: z.string().trim().max(2000), application: z.string().trim().max(2000),
  change: z.string().trim().max(500), tags: z.array(z.string().trim().min(1).max(24)).max(12),
  connections: z.array(ConnectionSchema).max(16).refine(items => new Set(items.map(item => item.kind + ':' + item.id)).size === items.length),
}).strict();
export type ReflectionInput = z.infer<typeof ReflectionInputSchema>;
export const ReflectionSchema = ReflectionInputSchema.extend({
  id: z.string().uuid(), revision: z.number().int().positive(), updatedAt: z.string(),
});
export type Reflection = z.infer<typeof ReflectionSchema>;
export const SaveReflectionSchema = z.object({ revision: z.number().int().positive(), content: ReflectionInputSchema });
export const DIALOGUE_MODES = {
  explore: ['追问', '哪些经历影响了我的判断？还有哪些前提没说出来？'],
  compare: ['比较', '这些材料对同一问题给出了哪些不同回答？分歧从哪里来？'],
  challenge: ['反驳', '请站在有理由不同意我的人那边，找出我最难回答的问题。'],
  transpose: ['迁移', '换到我的连载故事里，哪些世界规则、选择与代价需要重设？'],
} as const;
export const DialogueInputSchema = z.object({
  revision: z.number().int().positive(), mode: z.enum(['explore', 'compare', 'challenge', 'transpose']),
  message: z.string().trim().min(1).max(1800), includeSources: z.boolean(), includeHistory: z.boolean(),
  sourceId: z.string().min(1), modelId: z.string().min(1),
}).strict();
export type DialogueInput = z.infer<typeof DialogueInputSchema>;
export const DialogueSchema = DialogueInputSchema.omit({ sourceId: true }).extend({
  id: z.string().uuid(), answer: z.string().min(1).max(10000), at: z.string(),
});
export type Dialogue = z.infer<typeof DialogueSchema>;
export const ReflectionDetailSchema = z.object({
  current: ReflectionSchema, history: z.array(ReflectionSchema), dialogue: z.array(DialogueSchema),
  related: z.array(MaterialSchema), sources: z.array(MaterialSchema.nullable()),
});
export type ReflectionDetail = z.infer<typeof ReflectionDetailSchema>;

export const EXPERIMENTS = {
  humanity: ['人性与关系', '换个身份和处境，用一次请求呈现两种矛盾的愿望。让读者看见他还有另一条路。', '动机是否可信', '矛盾如何外显'],
  theme: ['价值冲突', '让两种合理的立场在同一个决定中相撞，把代价留到后续场景兑现。', '反方是否可信', '选择的代价'],
  society: ['社会机制', '重设一项稀缺资源与分配规则，让承担代价的人也有理由维护它。', '利益如何分配', '制度如何驱动行为'],
  voice: ['情感与留白', '不点破情绪，通过前后两次称呼或动作的变化写出关系的转折。', '细节变化', '潜台词'],
  reverse: ['反向创作', '找出你不认同的前提，改变一个关键条件。用人物的行动和后果挑战原来的读法。', '反例是否成立', '行动与后果'],
  combine: ['跨书重组', '从不同来源各选一个相互抵触的细节，换到新的题材，写出一场迫使人物取舍的戏。', '来源如何重组', '新情境是否成立'],
} as const;
