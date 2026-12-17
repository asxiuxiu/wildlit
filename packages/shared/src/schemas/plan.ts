import { z } from 'zod';
import { MaterialSchema } from './reflection';

export const PLAN_CARD_TYPES = { story: '故事', theme: '命题', character: '人物', world: '世界规则', arc: '大纲阶段', chapter: '章纲', scene: '场景', promise: '期待与兑现' } as const;
export const PLAN_RELATIONS = { contains: '包含', follows: '承接', transitions: '切换', foreshadows: '铺垫', pays_off: '兑现', causes: '因果' } as const;

export const PlanReferenceSchema = z.object({ bookId: z.string().min(1).max(80), runId: z.string().min(1).max(80), nodeId: z.string().min(1).max(80), title: z.string().max(120) });
export const PlanCardSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(['story', 'theme', 'character', 'world', 'arc', 'chapter', 'scene', 'promise']),
  title: z.string().trim().min(1).max(100),
  notes: z.string().max(8000),
  chapter: z.number().int().positive().max(10000).nullable(),
  reference: PlanReferenceSchema.optional(),
  materials: z.array(MaterialSchema).max(16).optional(),
});
/** 编辑中的字段可以有空标题或未输完的章号，提交时仍以 PlanCardSchema 为准。 */
export const PlanCardDraftSchema = PlanCardSchema.pick({ type: true, notes: true, materials: true }).extend({
  title: z.string().max(100),
  chapter: z.number().nullable(),
});

export const PlanLinkSchema = z.object({
  id: z.string().uuid(), from: z.string().uuid(), to: z.string().uuid(),
  type: z.enum(['contains', 'follows', 'transitions', 'foreshadows', 'pays_off', 'causes']),
  note: z.string().max(1000),
});

export const PlanContentSchema = z.object({
  title: z.string().trim().min(1).max(100),
  cards: z.array(PlanCardSchema).max(300),
  links: z.array(PlanLinkSchema).max(800),
}).refine(({ cards, links }) => {
  const ids = new Set(cards.map((card) => card.id));
  return ids.size === cards.length && new Set(links.map((link) => link.id)).size === links.length
    && new Set(links.map(({ from, to, type }) => `${from}/${to}/${type}`)).size === links.length
    && links.every(({ from, to }) => from !== to && ids.has(from) && ids.has(to));
}, '关系的端点必须存在，卡片和关系应当唯一。');

export type PlanCard = z.infer<typeof PlanCardSchema>;
export type PlanLink = z.infer<typeof PlanLinkSchema>;
export type PlanContent = z.infer<typeof PlanContentSchema>;
export type PlanReference = z.infer<typeof PlanReferenceSchema>;
export type Plan = PlanContent & { id: string; revision: number; updatedAt: string };
export type PlanListItem = Pick<Plan, 'id' | 'title' | 'revision' | 'updatedAt'>;

// 只让模型定位作者已写的句子并选题，模型返回的自然语言不进入创作区。
export const PLAN_CHECKS = {
  choice: ['人物选择', '换成另一个人，这个选择还会一样吗？', '他有哪条更容易的路？为什么偏偏没走？', '他最不愿付出的代价，和这个选择有什么关系？'],
  logic: ['因果与信息', '人物在这里掌握的信息，之前从哪里得来？', '删掉上一件事，这一步还会发生吗？', '什么限制让这件事必须发生在此刻？'],
  serial: ['连载与追读', '这一章兑现了读者之前的哪个期待？', '停在这里，读者最想验证什么？', '去掉章末悬念，这一章本身改变了什么？'],
  promise: ['伏笔回收', '第一次读到这处细节，读者能察觉什么？', '回看时，哪条已有信息能支撑这次揭示？', '这条线最晚应该在哪一章给读者一个回应？'],
  theme: ['命题与立场', '谁最有理由反对你？他为此付出了什么？', '把人物的位置对调，你还会作出同样的判断吗？', '删去议论，读者能从哪一次选择看出分歧？'],
  voice: ['个人表达', '这里有什么只有你亲身观察过的细节？', '如果删掉最常见的类型套路，你仍想保留什么？', '你自己最不认同角色的哪一点？'],
} as const;

export const PlanCheckRequest = z.object({
  cardId: z.string().uuid(), revision: z.number().int().positive(),
  focus: z.enum(['choice', 'logic', 'serial', 'promise', 'voice', 'theme']),
  sourceId: z.string().min(1), modelId: z.string().min(1),
}).strict();
export type PlanCheck = z.infer<typeof PlanCheckRequest>;
export function planSentences(notes: string) {
  return notes.split(/(?<=[。！？!?])|\n/u).map(line => line.trim()).filter(Boolean);
}
