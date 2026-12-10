import { z } from 'zod';

export const PLAN_CARD_TYPES = { story: '故事', arc: '大纲阶段', chapter: '章纲', scene: '场景', promise: '期待与兑现' } as const;
export const PLAN_RELATIONS = { contains: '包含', follows: '承接', transitions: '切换', foreshadows: '铺垫', pays_off: '兑现', causes: '因果' } as const;

export const PlanReferenceSchema = z.object({ bookId: z.string().min(1).max(80), runId: z.string().min(1).max(80), nodeId: z.string().min(1).max(80), title: z.string().max(120) });
export const PlanCardSchema = z.object({
  id: z.string().uuid(),
  type: z.enum(['story', 'arc', 'chapter', 'scene', 'promise']),
  title: z.string().trim().min(1).max(100),
  notes: z.string().max(8000),
  chapter: z.number().int().positive().max(10000).nullable(),
  reference: PlanReferenceSchema.optional(),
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
