import { z } from 'zod';
import { MaterialSchema } from './reflection';
import { PersonaNameSchema } from './persona';

export const TOPIC_MODES = {
  follow: '顺着聊', listen: '只听我说', perspective: '换个角度', counter: '找反例', reading: '联想文学作品',
  books: '推荐阅读', craft: '看看写法', spark: '给两个局部可能', ask: '只问一个问题', quiet: '先别问了',
} as const;
export const IDEA_KINDS = {
  quote: '原话', possibility: '可能', question: '未解问题', premise: '前提', craft: '写法', reading: '库外联想 · 未核对原文',
  person: '人物', event: '事件', clue: '伏笔', reference: '材料参照', correction: '更正', rule: '世界规则', feeling: '感受',
} as const;
export const IDEA_STATES = { proposed: '建议', kept: '已留', decided: '已定', parked: '搁置', wrong: '理解有误' } as const;
export const IDEA_RELATIONS = {
  from: '来自', depends: '依赖', causes: '导致', earlier: '先于', other: '另一种可能', opposite: '相反',
  conflict: '可能矛盾', echoes: '呼应', answers: '回应', wants: '向对方寻求', supports: '支持', example: '举例说明', contrasts: '对照',
} as const;
const keys = <T extends Record<string, string>>(obj: T) => z.enum(Object.keys(obj) as [keyof T & string, ...(keyof T & string)[]]);
const id = z.string().uuid();
const text = z.string().max(6000).refine(v => !!v.trim());
const branch = z.string().trim().max(80);
const revision = z.number().int().nonnegative();
export const NewsQuerySchema = z.string().trim().min(1).max(60).regex(/^[^\r\n]+$/);
// 只保存公开报道的 HTTPS 直链。实际读取时还会对每一跳做 DNS 校验。
export const NewsUrlSchema = z.string().max(1600).refine(value => {
  if (!/^https:\/\/[a-z0-9.-]+\//i.test(value) || /[\s\\#<>"\x00-\x1f\x7f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.pathname !== '/' && url.hostname.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) &&
      !/\.(?:local|localhost|internal|localdomain|lan|home|arpa|test|invalid|onion|example)$/.test(url.hostname);
  } catch { return false; }
});
export const NewsItemSchema = z.object({
  title: z.string().trim().min(1).max(180), date: z.string().date(), url: NewsUrlSchema,
  snippet: z.string().trim().min(1).max(220).optional(),
  dateApprox: z.literal(true).optional(), read: z.boolean().optional(), partial: z.literal(true).optional(),
}).strict();
export type NewsItem = z.infer<typeof NewsItemSchema>;
export const TopicNewsSchema = z.object({
  query: NewsQuerySchema, items: z.array(NewsItemSchema).min(1).max(4), automatic: z.boolean().optional(),
}).strict();
export type TopicNews = z.infer<typeof TopicNewsSchema>;
export const TopicSourceSchema = z.union([MaterialSchema, z.object({
  kind: z.literal('topic'), id, item: id, roots: z.array(id).optional(), stamp: z.string().max(100), title: z.string().max(200),
  attribution: z.string().max(240), excerpt: z.string().min(1).max(1200),
})]);
export type TopicSource = z.infer<typeof TopicSourceSchema>;
const options = z.object({
  message: text, mode: keys(TOPIC_MODES), branch, organize: z.boolean(), only: z.boolean(), from: id.optional(),
  focus: id.optional(), replyTo: id.optional(), exclude: z.array(id).max(200), sources: z.array(TopicSourceSchema).max(5),
});
export const TopicStartSchema = options.extend({
  id, revision, purpose: z.enum(['collect','plan']), planId: id.optional(), turnId: id, chat: z.boolean(),
}).strict();
export type TopicStart = z.infer<typeof TopicStartSchema>;
export const TurnSchema = options.extend({
  id, at: z.string(), answer: z.string().max(12000).optional(), model: z.string().max(300).optional(),
  replySourceId: z.string().optional(), personaName: PersonaNameSchema.optional(),
  news: TopicNewsSchema.optional(), newsSuggestion: NewsQuerySchema.optional(), newsFrom: id.optional(),
  newsMiss: z.enum(['empty','offline','unreadable']).optional(),
  chat: z.boolean(), done: z.boolean(), correction: z.boolean(), excluded: z.boolean(), cleared: z.boolean().optional(),
});
export type TopicTurn = z.infer<typeof TurnSchema>;
export const IdeaSchema = z.object({
  id, kind: keys(IDEA_KINDS), body: text, origin: z.enum(['author','ai','source']), state: keys(IDEA_STATES),
  turns: z.array(id).min(1), branch, time: branch, check: z.boolean(), touched: z.boolean(), batch: id,
  parent: id.optional(), source: TopicSourceSchema.optional(), blocked: z.boolean().optional(),
});
export type Idea = z.infer<typeof IdeaSchema>;
export const TieSchema = z.object({
  id, from: id, to: id, type: keys(IDEA_RELATIONS), note: z.string().trim().min(1).max(600),
  batch: id, touched: z.boolean(), accepted: z.boolean(), branch,
});
export type IdeaTie = z.infer<typeof TieSchema>;
const board = z.object({ ideas: z.array(IdeaSchema), ties: z.array(TieSchema) });
export const TopicSchema = board.extend({
  id, revision, updatedAt: z.string(), title: z.string().trim().min(1).max(100), purpose: z.enum(['collect','plan']),
  planId: id.optional(), turns: z.array(TurnSchema), paused: z.boolean(), archived: z.boolean(),
  versions: z.array(board.extend({ revision, at: z.string(), reason: z.string().max(120) })),
  question: z.string().max(500), branches: z.array(branch),
});
export type Topic = z.infer<typeof TopicSchema>;
export const TopicRequestSchema = z.object({
  revision, turnId: id, task: z.enum(['reply','organize']), sourceId: z.string().min(1), modelId: z.string().min(1),
  persona: z.object({ id:z.string().min(1).max(64), revision:revision.optional() }).strict().optional(),
  newsQuery: NewsQuerySchema.optional(), autoNews: z.boolean().optional(),
}).strict().refine(r => r.task === 'reply' || (r.newsQuery === undefined && !r.autoNews), '仅回复时可以检索新闻')
  .refine(r => !(r.autoNews && r.newsQuery), '请只选一种检索方式');
export type TopicRequest = z.infer<typeof TopicRequestSchema>;
export const TopicActionSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('settings'), title: z.string().trim().min(1).max(100).optional(), paused: z.boolean().optional(),
    archived: z.boolean().optional(), question: z.string().max(500).optional() }),
  z.object({ op: z.literal('branch'), name: branch, remove: z.boolean().optional() }),
  z.object({ op: z.literal('exclude'), id, value: z.boolean() }),
  z.object({ op: z.literal('quote'), id, body: text, speaker: z.enum(['author','ai']) }),
  z.object({ op: z.literal('change'), id, state: keys(IDEA_STATES).optional(), body: text.optional(), branch: branch.optional(),
    time: branch.optional(), check: z.boolean().optional(), blocked: z.boolean().optional(), kind: keys(IDEA_KINDS).optional() }),
  z.object({ op: z.literal('compose'), ids: z.array(id).min(1).max(12), bodies: z.array(text).min(1).max(12) }),
  z.object({ op: z.literal('tie'), id, remove: z.boolean(), note: z.string().trim().min(1).max(600).optional() }),
  z.object({ op: z.literal('connect'), from: id, to: id, type: keys(IDEA_RELATIONS), note: z.string().trim().min(1).max(600) }),
  z.object({ op: z.literal('undo'), id }),
  z.object({ op: z.literal('restore'), version: revision }),
  z.object({ op: z.literal('refresh'), id, source: TopicSourceSchema }),
]);
export type TopicAction = z.infer<typeof TopicActionSchema>;
export const TopicEditSchema = z.object({ revision, action: TopicActionSchema });
export const TopicOutputSchema = z.object({
  ideas: z.array(z.object({ kind: keys(IDEA_KINDS), body: text, branch: branch.optional(), time: branch.optional() })).max(6),
  ties: z.array(z.object({ from: z.string(), to: z.string(), type: keys(IDEA_RELATIONS), note: z.string().trim().min(1).max(600) })).max(8),
  revise: z.array(id).max(12).optional(),
});
export type TopicOutput = z.infer<typeof TopicOutputSchema>;
export const TopicPreviewSchema = z.object({
  history: z.array(z.object({
    id, message: z.string(), answer: z.string().optional(), personaName:PersonaNameSchema.optional(),
    correction: z.boolean(), selected: z.literal(true).optional(),
    reports: z.array(NewsItemSchema.omit({ url:true })).max(4).optional(),
  })),
  board: z.array(IdeaSchema.pick({ id: true, body: true, kind: true, state: true, origin: true, branch: true, time: true })),
  materials: z.array(z.object({ title: z.string(), attribution: z.string(), excerpt: z.string() })),
  branch, message: z.string(),
});
export type TopicPreview = z.infer<typeof TopicPreviewSchema>;
export const TopicMemorySchema = z.object({ enabled: z.boolean(), home: z.boolean(), allowed: z.array(id), hidden: z.array(id) }).strict();
export type TopicMemory = z.infer<typeof TopicMemorySchema>;
